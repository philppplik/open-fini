//! Tells the page that something in a workspace folder changed (ADR 0040). The message says only *that*: the page then
//! asks for the list and compares versions, so a lost, merged or reordered event cannot leave it with a wrong picture.
//!
//! Events are merged until the folder was quiet for a moment. Changes in version control data, installed packages and
//! build output do not wake the page. Linux needs one watch per folder, so there only the folders of the list are
//! watched; Windows and macOS watch the whole tree with one handle.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::ipc::Channel;
use tauri::{AppHandle, State, WebviewWindow};

use crate::proc_cmds::app_window;
use crate::workspace::Workspaces;
use crate::workspace_files::{is_skipped, TMP};

/// The folder has to be quiet for this long …
const QUIET: Duration = Duration::from_millis(200);
/// … but a busy one is reported at least this often.
const LONGEST: Duration = Duration::from_millis(1500);
const MAX_WATCHES: usize = 32;

enum Msg {
    Event(notify::Result<notify::Event>),
    Stop,
}

struct Entry {
    window: String,
    stop: Sender<Msg>,
}

#[derive(Default)]
pub struct Watches(Mutex<(u64, HashMap<u64, Entry>)>);

impl Watches {
    fn lock(&self) -> MutexGuard<'_, (u64, HashMap<u64, Entry>)> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn stop_where(&self, f: impl Fn(u64, &Entry) -> bool) {
        self.lock().1.retain(|id, e| {
            let gone = f(*id, e);
            if gone {
                let _ = e.stop.send(Msg::Stop);
            }
            !gone
        });
    }

    /// The window closed or its page reloaded.
    pub fn window_gone(&self, label: &str) {
        self.stop_where(|_, e| e.window == label);
    }
}

/// Is this path one the page cares about?
fn matters(root: &Path, path: &Path, all: bool) -> bool {
    let Ok(rel) = path.strip_prefix(root) else {
        return true;
    };
    !path.to_string_lossy().ends_with(TMP)
        && !rel
            .components()
            .any(|c| matches!(c, Component::Normal(n) if is_skipped(&n.to_string_lossy(), all)))
}

fn wakes(root: &Path, e: &notify::Result<notify::Event>, all: bool) -> bool {
    match e {
        Ok(e) => {
            e.need_rescan()
                || (!matches!(e.kind, EventKind::Access(_))
                    && e.paths.iter().any(|p| matters(root, p, all)))
        }
        Err(_) => true, // something was missed: better look
    }
}

/// Starts watching. `tell(true)`: something changed. `tell(false)`: watching ended by itself, the page has to look on
/// its own. Ends with `Stop`.
fn watch(
    root: PathBuf,
    all: bool,
    tell: impl Fn(bool) + Send + 'static,
) -> Result<Sender<Msg>, String> {
    let (tx, rx) = channel();
    let events = tx.clone();
    let mut watcher = notify::recommended_watcher(move |e| {
        let _ = events.send(Msg::Event(e));
    })
    .map_err(|e| e.to_string())?;
    let mut seen = std::collections::HashSet::new();
    add(&mut watcher, &root, all, &mut seen)?;
    std::thread::Builder::new()
        .name("workspace-watch".into())
        .spawn(move || loop {
            match rx.recv() {
                Ok(Msg::Event(e)) if wakes(&root, &e, all) => {}
                Ok(Msg::Event(_)) => continue,
                Ok(Msg::Stop) | Err(_) => return,
            }
            let first = Instant::now();
            let mut until = first + QUIET;
            loop {
                let now = Instant::now();
                let end = until.min(first + LONGEST);
                if now >= end {
                    break;
                }
                match rx.recv_timeout(end - now) {
                    // only events that matter keep us waiting
                    Ok(Msg::Event(e)) if wakes(&root, &e, all) => until = Instant::now() + QUIET,
                    Ok(Msg::Event(_)) => {}
                    Err(RecvTimeoutError::Timeout) => break,
                    Ok(Msg::Stop) | Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            if !root.is_dir() || add(&mut watcher, &root, all, &mut seen).is_err() {
                tell(false);
                return;
            }
            tell(true);
        })
        .map_err(|e| e.to_string())?;
    Ok(tx)
}

#[cfg(not(target_os = "linux"))]
fn add(
    w: &mut RecommendedWatcher,
    root: &Path,
    _all: bool,
    seen: &mut std::collections::HashSet<PathBuf>,
) -> Result<(), String> {
    if seen.insert(root.to_path_buf()) {
        w.watch(root, RecursiveMode::Recursive)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Adds the folders that are new since the last time.
#[cfg(target_os = "linux")]
fn add(
    w: &mut RecommendedWatcher,
    root: &Path,
    all: bool,
    seen: &mut std::collections::HashSet<PathBuf>,
) -> Result<(), String> {
    seen.retain(|d| d.is_dir());
    for e in crate::workspace_files::walker(root, all).flatten() {
        if e.file_type().is_some_and(|t| t.is_dir()) && !seen.contains(e.path()) {
            w.watch(e.path(), RecursiveMode::NonRecursive)
                .map_err(|e| e.to_string())?;
            seen.insert(e.path().to_path_buf());
        }
    }
    Ok(())
}

/// Watches a workspace. The channel gets `true` when something changed and `false` when watching stopped by itself.
/// Returns the number to end it with.
#[tauri::command(async)]
pub fn workspace_watch(
    app: AppHandle,
    window: WebviewWindow,
    workspaces: State<'_, Workspaces>,
    watches: State<'_, Watches>,
    id: String,
    all: bool,
    channel: Channel<bool>,
) -> Result<u64, String> {
    app_window(&window)?;
    let (_, root) = workspaces.resolve(&app, &id, "")?;
    if watches.lock().1.len() >= MAX_WATCHES {
        return Err("Too many folders are open.".into());
    }
    let stop = watch(root, all, move |ok| {
        let _ = channel.send(ok);
    })?;
    let mut l = watches.lock();
    l.0 += 1;
    let n = l.0;
    l.1.insert(
        n,
        Entry {
            window: window.label().into(),
            stop,
        },
    );
    Ok(n)
}

#[tauri::command]
pub fn workspace_unwatch(window: WebviewWindow, watches: State<'_, Watches>, watch: u64) {
    let label = window.label();
    watches.stop_where(|id, e| id == watch && e.window == label);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::preview_server::random_token;
    use std::fs;

    #[test]
    fn changes_are_merged_and_noise_is_left_out() {
        let d = std::env::temp_dir().join(format!("of-watch-{}", random_token()));
        for p in ["src", "node_modules", ".git"] {
            fs::create_dir_all(d.join(p)).unwrap();
        }
        let root = fs::canonicalize(&d).unwrap();
        let (tx, rx) = channel();
        let stop = watch(root, false, move |ok| {
            let _ = tx.send(ok);
        })
        .unwrap();
        std::thread::sleep(Duration::from_millis(400));
        while rx.try_recv().is_ok() {}
        for i in 0..30 {
            fs::write(d.join(format!("node_modules/{i}.js")), "x").unwrap();
            fs::write(d.join(".git/index"), i.to_string()).unwrap();
        }
        fs::write(d.join(format!("src/a{TMP}")), "x").unwrap();
        // touching a file changes its folder's time, which some systems report for the skipped folder itself
        assert!(rx.recv_timeout(Duration::from_millis(1200)).is_err());
        for i in 0..30 {
            fs::write(d.join(format!("src/{i}.js")), "x").unwrap();
        }
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(true));
        std::thread::sleep(Duration::from_millis(600));
        let more = rx.try_iter().count();
        assert!(more <= 2, "{more} more messages");
        // a new folder is watched as well
        fs::create_dir(d.join("src/new")).unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(true));
        std::thread::sleep(Duration::from_millis(600));
        while rx.try_recv().is_ok() {}
        fs::write(d.join("src/new/x.js"), "x").unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Ok(true));
        stop.send(Msg::Stop).unwrap();
        std::thread::sleep(Duration::from_millis(500));
        while rx.try_recv().is_ok() {}
        fs::write(d.join("src/after.js"), "x").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(700)).is_err());
        let _ = fs::remove_dir_all(d);
    }
}
