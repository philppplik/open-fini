//! OpenFini desktop shell.
//!
//! The whole application is the web frontend in `app/`. This crate hosts it in
//! the system WebView and adds what a browser cannot do on its own: native file
//! dialogs, file associations, opening files from the OS, a single running
//! instance and the native clipboard.
//!
//! The frontend talks to this crate through the plugins registered in [`run`]
//! and a few commands: `take_launch_files`, `quit_app` (see `app/src/platform/tauri.js`), the OAuth
//! loopback (`oauth.rs`), the built-in collaboration relay (`relay.rs`) and the FTP/FTPS and SMTP
//! clients (`ftp.rs`, `smtp.rs`; shared plumbing in `netio.rs` and `wire.rs`), native window materials
//! (`effects.rs`), the Code studio's local preview server (`preview_server.rs`) and LaTeX compiling with an
//! installed TeX engine (`latex.rs`), the process host for every program of a project (`proc.rs`, `proc_cmds.rs`,
//! `proc_policy.rs`) with the workspace folders and their trust (`workspace.rs`), the files of those folders
//! (`workspace_files.rs`, `workspace_watch.rs`), the files a single web page loads (`linked.rs`), the assistant's native web GET (`webfetch.rs`) and its per-folder local file
//! access with an audit log (`fileaccess.rs`) and computer use: screenshots and mouse and keyboard
//! input behind a session grant (`computer.rs`). `inference.rs` runs downloaded models with llama.cpp (`packs.rs`:
//! checked downloads, `device.rs`: what this computer can run). `clitool.rs` looks after the command line tool that ships with the app.

mod cli;
mod clitool;
mod computer;
mod device;
mod effects;
mod fileaccess;
mod ftp;
mod inference;
mod latex;
mod linked;
mod mcp_server;
mod native_door;
mod netio;
mod oauth;
mod ollama;
mod packs;
mod preview_server;
mod proc;
mod proc_cmds;
mod proc_policy;
mod relay;
mod smtp;
mod tunnel;
mod updater;
mod webfetch;
mod wire;
mod workspace;
mod workspace_files;
mod workspace_watch;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_fs::FsExt;

use cli::{paths_from_args, Action};

/// Event sent to the frontend when the OS asks OpenFini to open files.
/// The payload is a `string[]` of absolute paths; a folder ends with a path separator.
const OPEN_FILES_EVENT: &str = "openfini://open-files";

/// Label of the main window (see `app.windows` in `tauri.conf.json`).
const MAIN_WINDOW: &str = "main";
/// Label of the Collaboration window (created by the web side: `WINDOW_LABEL` in `app/src/collab/remote-ui.js`).
const COLLAB_WINDOW: &str = "collab";
/// Label prefix of torn-off panel windows (`app/src/ui/docking/windows.js`, ADR 0033): `panel-<id>`.
const PANEL_WINDOW_PREFIX: &str = "panel-";

/// The label of the panel window with this id. Ids come from the page, so only short plain ones count.
fn panel_window_label(id: &str) -> Option<String> {
    let plain = (1..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric());
    plain.then(|| format!("{PANEL_WINDOW_PREFIX}{id}"))
}

/// The main window opens a torn-off panel window with `window.open("about:blank#openfini-panel-<id>")`. Only that
/// address becomes a panel window (with the returned label); every other `window.open` keeps the default behavior.
fn panel_window_of_url(url: &tauri::Url) -> Option<String> {
    if url.scheme() != "about" || url.path() != "blank" {
        return None;
    }
    panel_window_label(url.fragment()?.strip_prefix("openfini-panel-")?)
}

/// Closes one panel window, for the main window only. The page's own `window.close()` is not enough: the webview
/// goes away, but its native window stays open and empty (Windows, Linux) or nothing happens at all (macOS).
#[tauri::command]
fn panel_window_close(window: tauri::WebviewWindow, id: String) -> Result<(), String> {
    if window.label() != MAIN_WINDOW {
        return Err("only the main window closes panel windows".into());
    }
    let label = panel_window_label(&id).ok_or("not a panel window")?;
    match window.app_handle().get_webview_window(&label) {
        Some(panel) => panel.destroy().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Closes all panel windows: they show panels of the page in the main window and never outlive it.
fn close_panel_windows(app: &AppHandle) {
    for (label, panel) in app.webview_windows() {
        if label.starts_with(PANEL_WINDOW_PREFIX) {
            let _ = panel.destroy();
        }
    }
}

/// Builds the main window from its entry in `tauri.conf.json` (`create: false` there) so it can answer `window.open`
/// for panel windows: a native window that keeps the opener relationship, so the main window moves a panel's live
/// element into the empty same-origin page and keeps running it (no second copy of the document, no sync protocol).
/// Panel windows need no permissions of their own: all code runs in the main window.
fn build_main_window(app: &AppHandle) -> tauri::Result<()> {
    let Some(config) = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
        .cloned()
    else {
        return Ok(());
    };
    let handle = app.clone();
    tauri::WebviewWindowBuilder::from_config(app, &config)?
        .on_new_window(move |url, features| {
            let Some(label) = panel_window_of_url(&url) else {
                return tauri::webview::NewWindowResponse::Allow;
            };
            let built =
                tauri::WebviewWindowBuilder::new(&handle, label, tauri::WebviewUrl::External(url))
                    .window_features(features)
                    .title("OpenFini")
                    .min_inner_size(200.0, 140.0)
                    .on_document_title_changed(|window, title| {
                        let _ = window.set_title(&title);
                    })
                    .build();
            match built {
                Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                Err(_) => tauri::webview::NewWindowResponse::Deny,
            }
        })
        .build()?;
    Ok(())
}

/// Files handed to the app by the OS (launch arguments, a second launch, the
/// macOS "Open With" events) that the frontend has not picked up yet.
#[derive(Default)]
struct OpenQueue(Mutex<QueueState>);

#[derive(Default)]
struct QueueState {
    /// Becomes true once the frontend has called `take_launch_files`. From then
    /// on files are emitted as events instead of being queued.
    ready: bool,
    pending: Vec<String>,
}

impl OpenQueue {
    fn lock(&self) -> MutexGuard<'_, QueueState> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Label of the launch splash window (`app/splash.html`, see `app.windows` in `tauri.conf.json`).
const SPLASH_WINDOW: &str = "splash";
/// The main window starts hidden behind the splash window. It is shown when the frontend says it is ready
/// (`launch_ready`) or, at the latest, after this many seconds, so a failing start never leaves it invisible.
const LAUNCH_TIMEOUT: Duration = Duration::from_secs(10);

/// Whether the main window was revealed yet (docs/launch-screen.md, ADR 0031).
#[derive(Default)]
struct Launch {
    revealed: AtomicBool,
}

/// Shows the main window and closes the splash window, once. Every failure here is ignored: the splash window is
/// decoration and must never keep the app from starting.
fn reveal_main_window(app: &AppHandle) {
    // without a main window there is nothing to reveal: the next one must not count as shown
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    if app.state::<Launch>().revealed.swap(true, Ordering::SeqCst) {
        return;
    }
    let _ = window.show();
    let _ = window.set_focus();
    if let Some(splash) = app.get_webview_window(SPLASH_WINDOW) {
        let _ = splash.destroy();
    }
}

/// Called by the main window when the app is ready (or right away when the launch screen is turned off, or when a
/// prompt such as the app lock must be visible). Idempotent. Second windows load the same page and call it too: they
/// say nothing about the main window, which may have been closed and be starting again.
#[tauri::command]
fn launch_ready(window: tauri::WebviewWindow) {
    if [MAIN_WINDOW, SPLASH_WINDOW].contains(&window.label()) {
        reveal_main_window(window.app_handle());
    }
}

/// Closing the main window leaves its pop-out windows open. They look like it, but computer use and the MCP server
/// belong to the main window alone: starting OpenFini again, or a pop-out that needs it (`native_door.rs`), opens a new
/// one. In a thread of its own: a window cannot be built inside the event that asks for it (Windows).
fn reopen_main_window(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        if build_main_window(&handle).is_ok() {
            std::thread::sleep(LAUNCH_TIMEOUT);
            reveal_main_window(&handle);
        }
    });
}

/// Shows the main window, or opens it again when it was closed.
fn show_main_window(app: &AppHandle) {
    if app.get_webview_window(MAIN_WINDOW).is_some() {
        focus_main_window(app);
    } else {
        reopen_main_window(app);
    }
}

/// Brings the main window to the front. While the app is still starting (main window hidden behind the splash
/// window) it stays hidden: `reveal_main_window` shows and focuses it when the app is ready.
fn focus_main_window(app: &AppHandle) {
    if !app.state::<Launch>().revealed.load(Ordering::SeqCst) {
        return;
    }
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Grants the frontend access to files the OS asked us to open and delivers
/// them: right away when the frontend is listening, otherwise on its first
/// `take_launch_files` call.
fn deliver_paths(app: &AppHandle, paths: Vec<PathBuf>) {
    let scope = app.fs_scope();
    let mut accepted = Vec::new();
    for path in paths {
        // The user opened this file or folder through the OS, so it may be read
        // and saved even when it lives outside the static scopes of the
        // capability. A folder is granted recursively for this session only and
        // is sent with a trailing path separator (see `cli::mark_if_dir`).
        if path.is_dir() {
            if scope.allow_directory(&path, true).is_ok() {
                workspace::opened_by_system(app, &path);
                accepted.push(cli::mark_if_dir(&path));
            }
        } else if scope.allow_file(&path).is_ok() {
            accepted.push(path.to_string_lossy().into_owned());
        }
    }
    if accepted.is_empty() {
        return;
    }

    let queue = app.state::<OpenQueue>();
    let emit_now = {
        let mut state = queue.lock();
        if !state.ready {
            state.pending.extend(accepted.iter().cloned());
        }
        state.ready
    };
    if emit_now {
        let _ = app.emit(OPEN_FILES_EVENT, accepted);
    }
    show_main_window(app);
}

/// Called by the frontend once it listens for [`OPEN_FILES_EVENT`]. Returns the
/// files that arrived before that (for example the file that launched the app).
#[tauri::command]
fn take_launch_files(queue: State<'_, OpenQueue>) -> Vec<String> {
    let mut state = queue.lock();
    state.ready = true;
    std::mem::take(&mut state.pending)
}

/// Exits the application (the frontend asks the user about unsaved work first).
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/// Linux: WebKitGTK's DMA-BUF renderer shows a blank or flickering window on the proprietary NVIDIA
/// driver. Turn it off there unless the user already chose (docs/platform-notes.md).
fn linux_webkit_workarounds() {
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
        && std::path::Path::new("/proc/driver/nvidia/version").exists()
    {
        // Called at the very start of `run`, before any other thread exists.
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

/// Builds and runs the application.
pub fn run() {
    // before `--help`, which belongs to the command in `openfini export --help`
    #[cfg(unix)]
    clitool::run_instead(&std::env::args().skip(1).collect::<Vec<_>>());

    // `--version` and `--help` are answered before anything else starts (also before the single-instance
    // check, so they never reach a running instance).
    if let Action::Print(text) =
        cli::action_for(std::env::args().skip(1), env!("CARGO_PKG_VERSION"))
    {
        cli::print(&text);
        return;
    }

    linux_webkit_workarounds();
    clitool::refresh_appimage_copy();

    let mut builder = tauri::Builder::default();

    // A second launch (for example opening another file through the OS) hands
    // its arguments to the running instance. This plugin must be registered first.
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let cwd = PathBuf::from(cwd);
            let paths = paths_from_args(args.into_iter().skip(1), Some(cwd.as_path()));
            if paths.is_empty() {
                show_main_window(app);
            } else {
                deliver_paths(app, paths);
            }
        }));
    }

    builder = computer::plugin(builder);

    // In-app updates (docs/updates.md): relaunch after an install, and the updater plugin only when this build carries
    // a minisign public key; without one the frontend finds no updater and points to the release page.
    let context = tauri::generate_context!();
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_process::init());
        if updater::configured(context.config()) {
            builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
        }
    }

    let app = builder
        .manage(OpenQueue::default())
        .manage(Launch::default())
        .manage(oauth::Loopback::default())
        .manage(relay::Relay::default())
        .manage(preview_server::PreviewServer::default())
        .manage(mcp_server::McpServer::default())
        .manage(proc::Host::default())
        .manage(proc_cmds::Programs::default())
        .manage(workspace::Workspaces::default())
        .manage(workspace_watch::Watches::default())
        .manage(linked::Pages::default())
        .manage(inference::LocalAi::default())
        .manage(fileaccess::FileGrants::default())
        .manage(computer::Computer::default())
        .manage(native_door::Door::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            take_launch_files,
            quit_app,
            updater::update_install_kind,
            clitool::cli_setup,
            launch_ready,
            panel_window_close,
            oauth::oauth_loopback_start,
            oauth::oauth_loopback_wait,
            relay::relay_start,
            relay::relay_stop,
            relay::relay_status,
            tunnel::tunnel_detect,
            tunnel::tunnel_start,
            tunnel::tunnel_stop,
            workspace::workspace_pick,
            workspace::workspace_find,
            workspace::workspace_trusted,
            workspace::workspace_trust,
            workspace::workspace_untrust,
            workspace_files::workspace_list,
            workspace_files::workspace_read,
            workspace_files::workspace_stat,
            workspace_files::workspace_write,
            workspace_files::workspace_mkdir,
            workspace_files::workspace_rename,
            workspace_files::workspace_remove,
            workspace_watch::workspace_watch,
            workspace_watch::workspace_unwatch,
            linked::linked_open,
            linked::linked_read,
            linked::linked_close,
            proc_cmds::proc_shells,
            proc_cmds::proc_terminal,
            proc_cmds::proc_run,
            proc_cmds::proc_write,
            proc_cmds::proc_resize,
            proc_cmds::proc_ack,
            proc_cmds::proc_stop,
            proc_cmds::proc_list,
            proc_cmds::proc_describe,
            proc_cmds::proc_run_described,
            proc_cmds::proc_policy,
            proc_cmds::proc_policy_set,
            proc_cmds::proc_approvals_clear,
            proc_cmds::proc_log,
            proc_cmds::proc_log_clear,
            ftp::ftp_test,
            ftp::ftp_upload,
            smtp::smtp_test,
            smtp::smtp_send,
            netio::net_cancel,
            effects::window_materials,
            effects::set_window_material,
            preview_server::preview_server_start,
            preview_server::preview_server_put,
            preview_server::preview_server_stop,
            preview_server::preview_dir_stamps,
            mcp_server::mcp_server_start,
            mcp_server::mcp_server_stop,
            mcp_server::mcp_server_status,
            mcp_server::mcp_server_reply,
            mcp_server::mcp_server_notify,
            mcp_server::mcp_server_close_session,
            latex::latex_engines,
            latex::latex_compile,
            webfetch::web_get,
            ollama::ollama_fetch,
            inference::local_ai_state,
            inference::local_ai_download,
            inference::local_ai_delete,
            inference::local_ai_folder,
            inference::local_ai_processor,
            inference::local_ai_stop,
            inference::local_ai_chat,
            fileaccess::files_grants,
            fileaccess::files_grant_pick,
            fileaccess::files_grant_set_write,
            fileaccess::files_grant_revoke,
            fileaccess::files_list,
            fileaccess::files_read,
            fileaccess::files_write,
            fileaccess::files_audit,
            fileaccess::files_audit_clear,
            computer::computer_status,
            computer::computer_grant_request,
            computer::computer_stop,
            computer::computer_pause,
            computer::computer_resume,
            computer::computer_open_settings,
            computer::computer_policy,
            computer::computer_policy_set,
            computer::computer_displays,
            computer::computer_windows,
            computer::computer_screenshot,
            computer::computer_cursor,
            computer::computer_input,
            computer::computer_audit,
            computer::computer_audit_clear,
            native_door::native_door_open,
            native_door::native_door_ask,
            native_door::native_door_answer,
            native_door::native_door_main_window,
        ])
        // The Collaboration window is a remote view of the main window's room and a panel window shows a panel the
        // main window runs: neither outlives it.
        // A reloaded page has lost its terminals and commands: end them instead of leaving them without a view.
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
                && matches!(payload.url().scheme(), "tauri" | "http" | "https")
            {
                let label = webview.label();
                webview
                    .app_handle()
                    .state::<proc::Host>()
                    .stop_where(|m| m.window == label);
                webview
                    .app_handle()
                    .state::<workspace_watch::Watches>()
                    .window_gone(label);
                if label == MAIN_WINDOW {
                    close_panel_windows(webview.app_handle()); // their panels belonged to the page before
                }
            }
        })
        .on_window_event(|window, event| {
            // diagnosis only, on a test branch
            let what = match event {
                tauri::WindowEvent::CloseRequested { .. } => "close-requested",
                tauri::WindowEvent::Destroyed => "destroyed",
                _ => "",
            };
            if !what.is_empty() {
                use std::io::Write;
                let ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or_default();
                if let Ok(mut f) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(std::env::temp_dir().join("ofini-trace.txt"))
                {
                    let _ = writeln!(f, "{ms} {} {what}", window.label());
                }
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let label = window.label();
                window
                    .app_handle()
                    .state::<proc::Host>()
                    .stop_where(|m| m.window == label);
                window
                    .app_handle()
                    .state::<workspace_watch::Watches>()
                    .window_gone(label);
            }
            if window.label() == MAIN_WINDOW && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(collab) = window.app_handle().get_webview_window(COLLAB_WINDOW) {
                    let _ = collab.destroy();
                }
                close_panel_windows(window.app_handle());
                // the next main window starts like the first: hidden until it is ready, files wait for it
                let app = window.app_handle();
                app.state::<Launch>()
                    .revealed
                    .store(false, Ordering::SeqCst);
                app.state::<OpenQueue>().lock().ready = false;
                app.state::<native_door::Door>().close();
                if let Some(splash) = window.app_handle().get_webview_window(SPLASH_WINDOW) {
                    let _ = splash.destroy();
                }
            }
        })
        .setup(|app| {
            build_main_window(app.handle())?;
            // Fallback for the launch screen: whatever happens in the frontend, the main window shows.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(LAUNCH_TIMEOUT);
                reveal_main_window(&handle);
            });
            let args = std::env::args_os()
                .skip(1)
                .map(|arg| arg.to_string_lossy().into_owned());
            deliver_paths(app.handle(), paths_from_args(args, None));
            Ok(())
        })
        .build(context)
        .expect("failed to build the OpenFini application");

    app.run(|app_handle, event| {
        // the MCP server's endpoint file must not outlive the app (src/mcp_server.rs)
        if let tauri::RunEvent::Exit = event {
            mcp_server::shutdown(app_handle);
            // and no program may outlive it either (src/proc.rs)
            app_handle.state::<proc::Host>().shutdown();
        }
        // On macOS, Finder and the Dock deliver "open with" requests as events.
        #[cfg(target_os = "macos")]
        {
            if let tauri::RunEvent::Opened { urls } = event {
                let mut paths = Vec::new();
                for url in &urls {
                    if let Ok(path) = url.to_file_path() {
                        paths.push(path);
                    }
                }
                deliver_paths(app_handle, paths);
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (app_handle, event);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{panel_window_label, panel_window_of_url};

    #[test]
    fn only_the_panel_address_opens_a_panel_window() {
        let label = |s: &str| panel_window_of_url(&tauri::Url::parse(s).unwrap());
        assert_eq!(
            label("about:blank#openfini-panel-m1abc2").as_deref(),
            Some("panel-m1abc2")
        );
        assert_eq!(label("about:blank"), None);
        assert_eq!(label("about:blank#other"), None);
        assert_eq!(label("about:blank#openfini-panel"), None);
        assert_eq!(label("https://example.com/#openfini-panel-1"), None);
        assert_eq!(
            label("http://tauri.localhost/index.html?popout=vector"),
            None
        );
    }

    #[test]
    fn a_panel_id_names_no_other_window() {
        assert_eq!(panel_window_label("7k").as_deref(), Some("panel-7k"));
        for id in ["", "../main", "a b", "a-b", "\u{e4}", &"x".repeat(33)] {
            assert_eq!(panel_window_label(id), None, "{id}");
        }
    }
}
