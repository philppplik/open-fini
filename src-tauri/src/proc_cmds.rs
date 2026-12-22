//! The page's way to the process host (`proc.rs`): checks who may start what, then starts it. Trust comes from
//! `workspace.rs`, the rules from `proc_policy.rs`.
//!
//! What holds even if the page is wrong:
//! - a program starts only in a workspace folder, which the person opened natively, and only when it is trusted;
//! - trust and looser settings need an answer in a native dialog with a fixed text;
//! - a command of the assistant is described first and started with the ticket of that description. The ticket works
//!   once, and only while the program, arguments, folder and the scripts behind the command are unchanged;
//! - only the view that opened a terminal has the key to type into it.
//!
//! What the page is trusted with: telling the person's commands from the assistant's, and showing the question for a
//! command of the assistant. Every start, refusal and change of a setting is logged (`native/programs.jsonl`).

use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State, WebviewWindow};

use crate::fileaccess::display;
use crate::preview_server::random_token;
use crate::proc::{
    self, now_ms, program_name, which, Event, Host, Meta, Origin, Output, Running, Shell, Spec,
    Stream,
};
use crate::proc_policy::{self as rules, Approval, Policy};
use crate::workspace::{native_dir, write_atomic, Workspace, Workspaces};

const FILE: &str = "programs.json";
const LOG: &str = "programs.jsonl";
const MAX_LOG: u64 = 2 * 1024 * 1024;
const MAX_APPROVED: usize = 500;
const TICKET_LIFE: Duration = Duration::from_secs(15 * 60);
const MAX_TICKETS: usize = 100;
const MAX_OUTPUT: usize = 4 * 1024 * 1024;
const SHELLS: &[&str] = &[
    "sh",
    "bash",
    "zsh",
    "fish",
    "dash",
    "ksh",
    "csh",
    "cmd",
    "powershell",
    "pwsh",
    "wsl",
];

// ------------------------------------------------------------------ state

/// A command that may run again without a question (approval "once").
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Approved {
    hash: String,
    /// For people; the hash decides.
    command: String,
    folder: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Stored {
    policy: Policy,
    approved: Vec<Approved>,
}

struct Ticket {
    made: Instant,
    hash: String,
    workspace: String,
    argv: Vec<String>,
    cwd: PathBuf,
}

#[derive(Default)]
struct Inner {
    stored: Option<Stored>,
    tickets: HashMap<String, Ticket>,
    asking: bool,
}

#[derive(Default)]
pub struct Programs(Mutex<Inner>);

impl Programs {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn stored(&self, app: &AppHandle) -> Stored {
        let mut i = self.lock();
        i.stored
            .get_or_insert_with(|| {
                native_dir(app)
                    .ok()
                    .and_then(|d| fs::read(d.join(FILE)).ok())
                    .and_then(|b| serde_json::from_slice(&b).ok())
                    .unwrap_or_default()
            })
            .clone()
    }

    fn save(&self, app: &AppHandle, s: Stored) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&s).map_err(|e| e.to_string())?;
        write_atomic(&native_dir(app)?.join(FILE), &bytes)?;
        self.lock().stored = Some(s);
        Ok(())
    }
}

// ------------------------------------------------------------------ shared helpers

/// Only the app's own full windows: not the Collaboration window, the splash or the computer use bar.
pub fn app_window(w: &WebviewWindow) -> Result<(), String> {
    let l = w.label();
    if l == "main" || l.starts_with("popout-") {
        Ok(())
    } else {
        Err("This window cannot start programs.".into())
    }
}

pub fn german(locale: &Option<String>) -> bool {
    locale.as_deref().is_some_and(|l| l.starts_with("de"))
}

/// A native question. One at a time; the default answer is no.
pub async fn ask(
    app: &AppHandle,
    window: &WebviewWindow,
    title: String,
    message: String,
    yes: String,
    no: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::{
        DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
    };
    {
        let state = app.state::<Programs>();
        let mut i = state.lock();
        if i.asking {
            return Err("A question is already waiting for an answer.".into());
        }
        i.asking = true;
    }
    let dialog = app
        .dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .parent(window)
        .buttons(MessageDialogButtons::OkCancelCustom(yes.clone(), no));
    let answer =
        tauri::async_runtime::spawn_blocking(move || dialog.blocking_show_with_result()).await;
    app.state::<Programs>().lock().asking = false;
    // custom buttons are reported by label on some platforms and by role on others
    Ok(match answer.map_err(|e| e.to_string())? {
        MessageDialogResult::Ok | MessageDialogResult::Yes => true,
        MessageDialogResult::Custom(label) => label == yes,
        _ => false,
    })
}

#[derive(Serialize)]
struct Row<'a> {
    time: u64,
    event: &'a str,
    folder: &'a str,
    detail: &'a str,
}

/// Appends to the log of programs. Changes of settings are logged even when the log of programs is off.
pub fn log(app: &AppHandle, event: &str, folder: &str, detail: &str) {
    let settings = matches!(event, "trust" | "untrust" | "settings" | "log-cleared");
    if !settings && !app.state::<Programs>().stored(app).policy.log {
        return;
    }
    let Ok(dir) = native_dir(app) else { return };
    let _ = fs::create_dir_all(&dir);
    let file = dir.join(LOG);
    if fs::metadata(&file).is_ok_and(|m| m.len() > MAX_LOG) {
        let _ = fs::rename(&file, dir.join(format!("{LOG}.1")));
    }
    let row = Row {
        time: now_ms(),
        event,
        folder,
        detail,
    };
    if let (Ok(mut f), Ok(line)) = (
        OpenOptions::new().create(true).append(true).open(&file),
        serde_json::to_string(&row),
    ) {
        let _ = writeln!(f, "{line}");
    }
}

/// Events for the page: output as raw bytes behind one byte for the stream (0 = output, 1 = errors), the rest as JSON.
pub fn to_page(
    channel: Channel<InvokeResponseBody>,
    then: impl Fn(&Event) + Send + Sync + 'static,
) -> proc::Sink {
    Arc::new(move |e| {
        then(&e);
        let body = match e {
            Event::Data(s, mut d) => {
                d.insert(0, u8::from(s == Stream::Err));
                InvokeResponseBody::Raw(d)
            }
            Event::Port(l, open) => InvokeResponseBody::Json(
                serde_json::json!({ "kind": "port", "port": l.port, "exposed": l.exposed, "open": open })
                    .to_string(),
            ),
            Event::Exit { code, reason } => InvokeResponseBody::Json(
                serde_json::json!({ "kind": "exit", "code": code, "reason": reason }).to_string(),
            ),
        };
        let _ = channel.send(body);
    })
}

/// The workspace and folder of a start, when programs may run there.
fn place(
    app: &AppHandle,
    policy: &Policy,
    workspace: &str,
    cwd: &str,
) -> Result<(Workspace, PathBuf), String> {
    let (w, dir) = app.state::<Workspaces>().resolve(app, workspace, cwd)?;
    if !dir.is_dir() {
        return Err(format!("“{cwd}” is not a folder."));
    }
    if policy.trust && !w.trusted {
        return Err("Programs may not run in this folder yet.".into());
    }
    Ok((w, dir))
}

/// Checks an argv and finds its program: by name on PATH, never a shell.
fn find_program(argv: &[String]) -> Result<PathBuf, String> {
    let first = argv.first().ok_or("Empty command.")?;
    if argv.iter().any(|a| a.contains('\0')) {
        return Err("Arguments cannot contain NUL characters.".into());
    }
    if SHELLS.contains(&program_name(first).as_str()) {
        return Err("Shells are never run here.".into());
    }
    which(first).ok_or_else(|| format!("“{first}” was not found on PATH."))
}

fn env_for(
    policy: &Policy,
    person: bool,
    terminal: bool,
) -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    let mut extra: Vec<(&str, &str)> = Vec::new();
    if terminal {
        extra.extend([
            ("TERM", "xterm-256color"),
            ("COLORTERM", "truecolor"),
            ("TERM_PROGRAM", "OpenFini"),
        ]);
    } else if policy.loopback {
        // many development servers take their address from here
        extra.extend([("HOST", "127.0.0.1"), ("HOSTNAME", "127.0.0.1")]);
    }
    rules::environment(std::env::vars_os(), policy, person, &extra)
}

/// Logs the start, runs `start` and logs the end.
#[allow(clippy::too_many_arguments)]
fn launch(
    app: &AppHandle,
    meta: Meta,
    folder: String,
    channel: Channel<InvokeResponseBody>,
    start: impl FnOnce(&Host, Meta, proc::Sink) -> Result<u64, String>,
) -> Result<u64, String> {
    let origin = match meta.origin {
        Origin::Person => "person",
        Origin::Agent => "assistant",
        Origin::App => "openfini",
    };
    let line = format!("{origin}: {}", meta.title);
    let (a, f, l) = (app.clone(), folder.clone(), line.clone());
    let sink = to_page(channel, move |e| {
        if let Event::Exit { code, reason } = e {
            let how = match (reason, code) {
                (proc::Reason::Ended, Some(c)) => format!("exit code {c}"),
                (r, _) => format!("{r:?}").to_lowercase(),
            };
            log(&a, "end", &f, &format!("{l} ({how})"));
        }
    });
    // before the start, so a very short run cannot log its end first
    log(app, "start", &folder, &line);
    let started = start(&app.state::<Host>(), meta, sink);
    if let Err(e) = &started {
        log(app, "failed", &folder, &format!("{line} ({e})"));
    }
    started
}

fn output_cap(n: Option<usize>) -> Output {
    Output::Cap(n.unwrap_or(256 * 1024).min(MAX_OUTPUT))
}

fn limit(ms: Option<u64>) -> Option<Duration> {
    ms.filter(|n| *n > 0)
        .map(|n| Duration::from_millis(n.max(1000)))
}

// ------------------------------------------------------------------ commands: the person

/// The shells on this computer.
#[tauri::command(async)]
pub fn proc_shells(window: WebviewWindow) -> Result<Vec<Shell>, String> {
    app_window(&window)?;
    Ok(proc::shells())
}

#[derive(Serialize)]
pub struct Terminal {
    id: u64,
    /// Needed to type into the terminal and to resize it.
    key: String,
}

/// Opens one of [`proc_shells`] in a terminal.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn proc_terminal(
    app: AppHandle,
    window: WebviewWindow,
    workspace: String,
    shell: String,
    cols: u16,
    rows: u16,
    channel: Channel<InvokeResponseBody>,
) -> Result<Terminal, String> {
    app_window(&window)?;
    let policy = app.state::<Programs>().stored(&app).policy;
    let (w, dir) = place(&app, &policy, &workspace, "")?;
    let shell = proc::shells()
        .into_iter()
        .find(|s| s.id == shell)
        .ok_or("This shell is not installed.")?;
    let key = random_token();
    let meta = Meta {
        origin: Origin::Person,
        workspace: Some(w.id.clone()),
        window: window.label().into(),
        title: shell.label.clone(),
        // the person may start what they like; the terminal shows open ports
        loopback_only: false,
    };
    let spec = Spec {
        program: shell.program,
        args: shell.args,
        cwd: PathBuf::from(display(&dir)),
        env: env_for(&policy, true, true),
        timeout: None,
        output: Output::Flow,
    };
    let k = key.clone();
    let id = launch(&app, meta, display(&w.path), channel, |h, m, s| {
        h.open_pty(m, spec, k, (cols, rows), s)
    })?;
    Ok(Terminal { id, key })
}

/// Runs one program without a shell for the person (the console).
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn proc_run(
    app: AppHandle,
    window: WebviewWindow,
    workspace: String,
    argv: Vec<String>,
    cwd: String,
    timeout_ms: Option<u64>,
    max_output: Option<usize>,
    channel: Channel<InvokeResponseBody>,
) -> Result<u64, String> {
    app_window(&window)?;
    let policy = app.state::<Programs>().stored(&app).policy;
    let (w, dir) = place(&app, &policy, &workspace, &cwd)?;
    let program = find_program(&argv)?;
    start_program(
        &app,
        &window,
        &policy,
        Origin::Person,
        &w,
        program,
        &argv,
        dir,
        (limit(timeout_ms), output_cap(max_output)),
        channel,
    )
}

#[allow(clippy::too_many_arguments)]
fn start_program(
    app: &AppHandle,
    window: &WebviewWindow,
    policy: &Policy,
    origin: Origin,
    w: &Workspace,
    program: PathBuf,
    argv: &[String],
    dir: PathBuf,
    (timeout, output): (Option<Duration>, Output),
    channel: Channel<InvokeResponseBody>,
) -> Result<u64, String> {
    let meta = Meta {
        origin,
        workspace: Some(w.id.clone()),
        window: window.label().into(),
        title: rules::command_line(&rules::mask(argv)),
        loopback_only: policy.loopback,
    };
    let spec = Spec {
        program,
        args: argv[1..].to_vec(),
        cwd: PathBuf::from(display(&dir)),
        env: env_for(policy, origin == Origin::Person, false),
        timeout,
        output,
    };
    launch(app, meta, display(&w.path), channel, |h, m, s| {
        h.spawn(m, spec, random_token(), s)
    })
}

#[tauri::command]
pub fn proc_write(host: State<'_, Host>, id: u64, key: String, data: String) -> Result<(), String> {
    host.write(id, &key, data.into_bytes())
}

#[tauri::command]
pub fn proc_resize(host: State<'_, Host>, id: u64, key: String, cols: u16, rows: u16) {
    host.resize(id, &key, cols, rows);
}

#[tauri::command]
pub fn proc_ack(host: State<'_, Host>, id: u64, bytes: usize) {
    host.ack(id, bytes);
}

/// Ends a program and everything it started.
#[tauri::command]
pub fn proc_stop(host: State<'_, Host>, window: WebviewWindow, id: u64) -> Result<bool, String> {
    app_window(&window)?;
    Ok(host.stop(id))
}

#[tauri::command]
pub fn proc_list(host: State<'_, Host>, window: WebviewWindow) -> Result<Vec<Running>, String> {
    app_window(&window)?;
    Ok(host.list())
}

// ------------------------------------------------------------------ commands: the assistant

#[derive(Serialize)]
pub struct Description {
    /// Starts exactly this command, once.
    ticket: String,
    /// True when the person has to agree first.
    ask: bool,
    /// True when agreeing also covers later runs of the same command.
    remember: bool,
    command: String,
    program: String,
    folder: String,
    /// Names of the files whose change ends an approval.
    scripts: Vec<String>,
}

fn hash_of(
    w: &Workspace,
    program: &std::path::Path,
    argv: &[String],
    dir: &std::path::Path,
) -> Result<(String, Vec<PathBuf>), String> {
    let files = rules::definition_files(argv, dir, &w.path);
    let hash = rules::command_hash(program, &argv[1..], dir, &w.path, &files)?;
    Ok((hash, files))
}

/// Describes a command of the assistant and says whether the person has to agree. Starts nothing.
#[tauri::command(async)]
pub fn proc_describe(
    app: AppHandle,
    window: WebviewWindow,
    workspace: String,
    argv: Vec<String>,
    cwd: String,
) -> Result<Description, String> {
    app_window(&window)?;
    let state = app.state::<Programs>();
    let stored = state.stored(&app);
    let (w, dir) = place(&app, &stored.policy, &workspace, &cwd)?;
    let program = find_program(&argv)?;
    let (hash, files) = hash_of(&w, &program, &argv, &dir)?;
    let before = stored.approved.iter().any(|a| a.hash == hash);
    let ticket = random_token();
    let out = Description {
        ticket: ticket.clone(),
        ask: rules::needs_question(&stored.policy, &argv, before),
        remember: stored.policy.approval == Approval::Once,
        command: rules::command_line(&argv),
        program: display(&program),
        folder: display(&dir),
        scripts: files
            .iter()
            .filter_map(|f| f.file_name().map(|n| n.to_string_lossy().into_owned()))
            .collect(),
    };
    let mut i = state.lock();
    i.tickets.retain(|_, t| t.made.elapsed() < TICKET_LIFE);
    if i.tickets.len() >= MAX_TICKETS {
        return Err("Too many commands are waiting for an answer.".into());
    }
    i.tickets.insert(
        ticket,
        Ticket {
            made: Instant::now(),
            hash,
            workspace,
            argv,
            cwd: dir,
        },
    );
    Ok(out)
}

/// Starts a described command. `approved` says that the person agreed to it.
#[tauri::command(async)]
pub fn proc_run_described(
    app: AppHandle,
    window: WebviewWindow,
    ticket: String,
    approved: bool,
    timeout_ms: Option<u64>,
    max_output: Option<usize>,
    channel: Channel<InvokeResponseBody>,
) -> Result<u64, String> {
    app_window(&window)?;
    let state = app.state::<Programs>();
    let t = state
        .lock()
        .tickets
        .remove(&ticket)
        .filter(|t| t.made.elapsed() < TICKET_LIFE)
        .ok_or("This approval was used or is too old. Ask again.")?;
    let mut stored = state.stored(&app);
    // trust, the folder, the program and the scripts are checked again: they may have changed since the question
    let (w, _) = place(&app, &stored.policy, &t.workspace, "")?;
    let dir = crate::workspace::resolve_in(&w, &t.cwd.to_string_lossy())?;
    let program = find_program(&t.argv)?;
    let (hash, _) = hash_of(&w, &program, &t.argv, &dir)?;
    let line = rules::command_line(&rules::mask(&t.argv));
    if hash != t.hash {
        log(
            &app,
            "refused",
            &display(&w.path),
            &format!("assistant: {line} (changed after the question)"),
        );
        return Err(
            "The command or a script behind it changed after the question. Ask again.".into(),
        );
    }
    let before = stored.approved.iter().any(|a| a.hash == hash);
    if rules::needs_question(&stored.policy, &t.argv, before) {
        if !approved {
            log(
                &app,
                "refused",
                &display(&w.path),
                &format!("assistant: {line} (not approved)"),
            );
            return Err("The user has to approve this command.".into());
        }
        if stored.policy.approval == Approval::Once {
            stored.approved.push(Approved {
                hash,
                command: line,
                folder: display(&w.path),
            });
            let n = stored.approved.len();
            stored.approved.drain(..n.saturating_sub(MAX_APPROVED));
            state.save(&app, stored.clone())?;
        }
    }
    start_program(
        &app,
        &window,
        &stored.policy,
        Origin::Agent,
        &w,
        program,
        &t.argv,
        dir,
        (limit(timeout_ms), output_cap(max_output)),
        channel,
    )
}

// ------------------------------------------------------------------ commands: settings

#[derive(Serialize)]
pub struct Settings {
    policy: Policy,
    /// Commands approved once, for people.
    approved: Vec<String>,
}

#[tauri::command]
pub fn proc_policy(app: AppHandle, window: WebviewWindow) -> Result<Settings, String> {
    app_window(&window)?;
    let s = app.state::<Programs>().stored(&app);
    Ok(Settings {
        policy: s.policy,
        approved: s.approved.into_iter().map(|a| a.command).collect(),
    })
}

/// Changes the settings. Anything looser than before needs the person's agreement in a native dialog that says what it
/// exposes. Returns the settings that hold afterwards.
#[tauri::command]
pub async fn proc_policy_set(
    app: AppHandle,
    window: WebviewWindow,
    policy: Policy,
    locale: Option<String>,
) -> Result<Settings, String> {
    app_window(&window)?;
    let state = app.state::<Programs>();
    let mut stored = state.stored(&app);
    let new = rules::clean(policy);
    let de = german(&locale);
    let looser = rules::loosened(&stored.policy, &new, de);
    if !looser.is_empty() {
        let (title, yes, no) = if de {
            ("Schutz lockern?", "Lockern", "Abbrechen")
        } else {
            ("Loosen this protection?", "Loosen", "Cancel")
        };
        if !ask(
            &app,
            &window,
            title.into(),
            looser.join("\n\n"),
            yes.into(),
            no.into(),
        )
        .await?
        {
            return proc_policy(app, window);
        }
        stored = state.stored(&app); // approvals may have changed while the question was open
    }
    if stored.policy != new {
        stored.policy = new;
        let detail = serde_json::to_string(&stored.policy).unwrap_or_default();
        state.save(&app, stored)?;
        log(&app, "settings", "", &detail);
    }
    proc_policy(app, window)
}

/// Forgets every command approved once.
#[tauri::command]
pub fn proc_approvals_clear(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    app_window(&window)?;
    let state = app.state::<Programs>();
    let mut s = state.stored(&app);
    s.approved.clear();
    state.save(&app, s)
}

/// The newest log rows, newest first.
#[tauri::command(async)]
pub fn proc_log(app: AppHandle, window: WebviewWindow) -> Result<Vec<serde_json::Value>, String> {
    app_window(&window)?;
    let text = fs::read_to_string(native_dir(&app)?.join(LOG)).unwrap_or_default();
    Ok(text
        .lines()
        .rev()
        .filter_map(|l| serde_json::from_str(l).ok())
        .take(500)
        .collect())
}

#[tauri::command]
pub fn proc_log_clear(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    app_window(&window)?;
    let dir = native_dir(&app)?;
    for f in [LOG.to_string(), format!("{LOG}.1")] {
        match fs::remove_file(dir.join(f)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    // an emptied log says so
    log(&app, "log-cleared", "", "");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shells_and_paths_are_refused() {
        let v = |s: &str| vec![s.to_string()];
        for bad in ["bash", "CMD.exe", "pwsh", "/bin/ls", "..\\x", "", "wsl"] {
            assert!(find_program(&v(bad)).is_err(), "{bad}");
        }
        assert!(find_program(&[]).is_err());
        assert!(find_program(&["git".into(), "a\0b".into()]).is_err());
    }
}
