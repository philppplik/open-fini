//! Workspace folders and trust (ADR 0037, points 2 and 3). A folder becomes a workspace only through the native folder
//! picker opened HERE or an open request of the operating system. The page gets an id; commands take the id, never a path
//! list from the page. A workspace starts untrusted: nothing in it may start a program until the person agrees in a
//! native dialog with a fixed text, which the page and the assistant cannot answer.
//!
//! The list lives in the app's private folder (`native/workspaces.json`), which the page's file access excludes
//! (`src-tauri/capabilities/default.json`), never in the folder itself.
//!
//! Editing files on disk (task C0.2) builds on [`Workspaces::resolve`]: it takes a workspace id and a path and returns a
//! canonical path inside the folder, or an error.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_fs::FsExt;

use crate::fileaccess::display;
use crate::preview_server::random_token;
use crate::proc::now_ms;
use crate::proc_cmds;

const FILE: &str = "workspaces.json";
/// Untrusted folders beyond this number are forgotten, the oldest first.
const MAX_KNOWN: usize = 200;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    /// Canonical absolute path.
    pub path: PathBuf,
    #[serde(default)]
    pub trusted: bool,
    /// Last time it was opened or its trust changed (ms).
    #[serde(default)]
    pub used: u64,
}

/// What the page gets to see.
#[derive(Clone, Debug, Serialize)]
pub struct Info {
    pub id: String,
    pub path: String,
    pub trusted: bool,
}

impl From<&Workspace> for Info {
    fn from(w: &Workspace) -> Self {
        Info {
            id: w.id.clone(),
            path: display(&w.path),
            trusted: w.trusted,
        }
    }
}

/// The app's private folder for security decisions and their log.
pub fn native_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("native"))
}

/// Writes a file in one step (temporary file, then rename).
pub fn write_atomic(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = file.parent().ok_or("no folder")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = file.with_extension(format!("{}.tmp", random_token()));
    fs::write(&tmp, bytes)
        .and_then(|_| fs::rename(&tmp, file))
        .map_err(|e| {
            let _ = fs::remove_file(&tmp);
            e.to_string()
        })
}

// ------------------------------------------------------------------ the list (no Tauri, unit tested)

/// Adds a folder or returns the entry that exists. None for a file, a missing folder or a whole drive.
pub fn register(list: &mut Vec<Workspace>, folder: &Path) -> Option<Workspace> {
    let path = fs::canonicalize(folder).ok()?;
    if !path.is_dir() || path.parent().is_none() {
        return None;
    }
    if let Some(w) = list.iter_mut().find(|w| w.path == path) {
        w.used = now_ms();
        return Some(w.clone());
    }
    let w = Workspace {
        id: format!("w{}", random_token()),
        path,
        trusted: false,
        used: now_ms(),
    };
    list.push(w.clone());
    while list.iter().filter(|w| !w.trusted).count() > MAX_KNOWN {
        let oldest = list
            .iter()
            .enumerate()
            .filter(|(_, w)| !w.trusted)
            .min_by_key(|(_, w)| w.used)
            .map(|(i, _)| i)?;
        list.remove(oldest);
    }
    Some(w)
}

/// `path` (absolute, or relative to the workspace; empty for the folder itself) as an existing canonical path inside the
/// workspace. `..` and symbolic links are resolved first, so they cannot lead out of it.
pub fn resolve_in(w: &Workspace, path: &str) -> Result<PathBuf, String> {
    // the folder may have been replaced by a link since it was opened
    let root = fs::canonicalize(&w.path)
        .map_err(|e| format!("The folder {} is not usable: {e}", display(&w.path)))?;
    if root != w.path {
        return Err(format!(
            "The folder {} was replaced. Open it again.",
            display(&w.path)
        ));
    }
    let full =
        fs::canonicalize(root.join(path)).map_err(|e| format!("“{path}” is not usable: {e}"))?;
    if !full.starts_with(&root) {
        return Err(format!("“{path}” is outside the project folder."));
    }
    Ok(full)
}

// ------------------------------------------------------------------ state

#[derive(Default)]
pub struct Workspaces(Mutex<Option<Vec<Workspace>>>);

impl Workspaces {
    fn with<T>(
        &self,
        app: &AppHandle,
        f: impl FnOnce(&mut Vec<Workspace>) -> T,
    ) -> Result<T, String> {
        let mut slot = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let file = native_dir(app)?.join(FILE);
        let list = slot.get_or_insert_with(|| {
            fs::read(&file)
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default()
        });
        let before = list.clone();
        let out = f(list);
        if *list != before {
            write_atomic(
                &file,
                &serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?,
            )?;
        }
        Ok(out)
    }

    pub fn get(&self, app: &AppHandle, id: &str) -> Result<Workspace, String> {
        self.with(app, |l| l.iter().find(|w| w.id == id).cloned())?
            .ok_or_else(|| "Open the folder with File ▸ Open Folder first.".into())
    }

    /// The workspace and a path inside it (see [`resolve_in`]).
    pub fn resolve(
        &self,
        app: &AppHandle,
        id: &str,
        path: &str,
    ) -> Result<(Workspace, PathBuf), String> {
        let w = self.get(app, id)?;
        let p = resolve_in(&w, path)?;
        Ok((w, p))
    }

    fn set_trust(&self, app: &AppHandle, id: &str, trusted: bool) -> Result<Workspace, String> {
        self.with(app, |l| {
            l.iter_mut().find(|w| w.id == id).map(|w| {
                w.trusted = trusted;
                w.used = now_ms();
                w.clone()
            })
        })?
        .ok_or_else(|| "This folder is not known any more.".into())
    }
}

/// Registers a folder the person opened through the operating system.
pub fn opened_by_system(app: &AppHandle, folder: &Path) {
    let _ = app
        .state::<Workspaces>()
        .with(app, |l| register(l, folder).is_some());
}

// ------------------------------------------------------------------ commands

/// The native folder picker. The page may read the chosen folder, and it becomes a workspace (`id` is empty for a whole
/// drive, where nothing can run).
#[tauri::command]
pub async fn workspace_pick(
    app: AppHandle,
    window: WebviewWindow,
    default_path: Option<String>,
) -> Result<Option<Info>, String> {
    use tauri_plugin_dialog::DialogExt;
    proc_cmds::app_window(&window)?;
    let mut dialog = app.dialog().file().set_parent(&window);
    if let Some(p) = default_path.filter(|p| Path::new(p).is_dir()) {
        dialog = dialog.set_directory(p);
    }
    let picked = tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_folder())
        .await
        .map_err(|e| e.to_string())?;
    let Some(folder) = picked else {
        return Ok(None);
    };
    let path = folder.into_path().map_err(|e| e.to_string())?;
    app.fs_scope()
        .allow_directory(&path, true)
        .map_err(|e| e.to_string())?;
    let known = app
        .state::<Workspaces>()
        .with(&app, |l| register(l, &path))?;
    // the page keeps the path as the picker returned it; the canonical one is only for checks
    Ok(Some(Info {
        id: known.as_ref().map(|w| w.id.clone()).unwrap_or_default(),
        path: path.to_string_lossy().into_owned(),
        trusted: known.is_some_and(|w| w.trusted),
    }))
}

/// The workspace of a folder the person opened before, or null. Never adds one.
#[tauri::command]
pub fn workspace_find(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Workspaces>,
    path: String,
) -> Result<Option<Info>, String> {
    proc_cmds::app_window(&window)?;
    let Ok(path) = fs::canonicalize(&path) else {
        return Ok(None);
    };
    state.with(&app, |l| l.iter().find(|w| w.path == path).map(Info::from))
}

/// Every trusted folder.
#[tauri::command]
pub fn workspace_trusted(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Workspaces>,
) -> Result<Vec<Info>, String> {
    proc_cmds::app_window(&window)?;
    state.with(&app, |l| {
        l.iter().filter(|w| w.trusted).map(Info::from).collect()
    })
}

/// Asks the person, in a native dialog, whether programs may run in this folder. True when they may.
#[tauri::command]
pub async fn workspace_trust(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    locale: Option<String>,
) -> Result<bool, String> {
    proc_cmds::app_window(&window)?;
    let state = app.state::<Workspaces>();
    let w = state.get(&app, &id)?;
    if w.trusted {
        return Ok(true);
    }
    let (title, message, yes, no) = trust_text(&display(&w.path), proc_cmds::german(&locale));
    if !proc_cmds::ask(&app, &window, title, message, yes, no).await? {
        proc_cmds::log(&app, "trust-declined", &display(&w.path), "");
        return Ok(false);
    }
    state.set_trust(&app, &id, true)?;
    proc_cmds::log(&app, "trust", &display(&w.path), "");
    Ok(true)
}

/// Takes trust back and ends what runs in the folder.
#[tauri::command]
pub fn workspace_untrust(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, Workspaces>,
    id: String,
    related: Option<bool>,
) -> Result<(), String> {
    proc_cmds::app_window(&window)?;
    let list = if related == Some(true) {
        state.with(&app, |l| untrust_around(l, &id))?
    } else {
        vec![state.set_trust(&app, &id, false)?]
    };
    app.state::<crate::proc::Host>().stop_where(|m| {
        list.iter()
            .any(|w| m.workspace.as_deref() == Some(w.id.as_str()))
    });
    for w in &list {
        proc_cmds::log(&app, "untrust", &display(&w.path), "");
    }
    Ok(())
}

/// Takes the trust of a folder back and of every folder that contains it or lies in it: their programs read its files too.
/// Returns all of them, because programs can also run without trust when the person switched the question off.
fn untrust_around(l: &mut [Workspace], id: &str) -> Vec<Workspace> {
    let Some(root) = l.iter().find(|w| w.id == id).map(|w| w.path.clone()) else {
        return Vec::new();
    };
    l.iter_mut()
        .filter(|w| w.path.starts_with(&root) || root.starts_with(&w.path))
        .map(|w| {
            w.trusted = false;
            w.clone()
        })
        .collect()
}

/// Title, message, yes, no.
fn trust_text(folder: &str, german: bool) -> (String, String, String, String) {
    if german {
        (
            "Programme in diesem Ordner erlauben?".into(),
            format!("{folder}\n\nProgramme aus diesem Ordner laufen mit deinen Rechten: Sie können deine Dateien lesen und ändern und das Internet nutzen. Stimme nur zu, wenn du weißt, woher der Ordner stammt.\n\nDu kannst das unter Einstellungen ▸ Sicherheit und Datenschutz zurücknehmen."),
            "Erlauben".into(),
            "Nicht erlauben".into(),
        )
    } else {
        (
            "Allow programs in this folder?".into(),
            format!("{folder}\n\nPrograms from this folder run with your rights: they can read and change your files and use the internet. Allow this only if you know where the folder comes from.\n\nYou can take it back in Settings ▸ Security and privacy."),
            "Allow".into(),
            "Don't Allow".into(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("of-ws-{}", random_token()));
        fs::create_dir_all(d.join("project/sub")).unwrap();
        fs::create_dir_all(d.join("project-2")).unwrap();
        fs::write(d.join("secret.txt"), "x").unwrap();
        d
    }

    #[test]
    fn folders_register_once_and_start_untrusted() {
        let d = temp();
        let mut l = Vec::new();
        let a = register(&mut l, &d.join("project")).unwrap();
        let b = register(&mut l, &d.join("project/sub/..")).unwrap();
        assert_eq!((a.id == b.id, l.len(), a.trusted), (true, 1, false));
        assert!(register(&mut l, &d.join("secret.txt")).is_none());
        assert!(register(&mut l, &d.join("missing")).is_none());
        let drive = fs::canonicalize(&d).unwrap();
        assert!(register(&mut l, drive.ancestors().last().unwrap()).is_none());
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn old_untrusted_folders_are_forgotten_and_trusted_ones_stay() {
        let d = temp();
        let mut l: Vec<_> = (0..MAX_KNOWN + 5)
            .map(|i| Workspace {
                id: i.to_string(),
                path: PathBuf::from(format!("/x{i}")),
                trusted: i == 0,
                used: i as u64,
            })
            .collect();
        register(&mut l, &d).unwrap();
        assert_eq!(l.len(), MAX_KNOWN + 1);
        assert!(l[0].trusted && l[1].id != "1");
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn trust_goes_for_folders_above_and_below_too() {
        let d = temp();
        let mut l = Vec::new();
        let top = register(&mut l, &d).unwrap();
        let mid = register(&mut l, &d.join("project")).unwrap();
        let sub = register(&mut l, &d.join("project/sub")).unwrap();
        let other = register(&mut l, &d.join("project-2")).unwrap();
        l.iter_mut().for_each(|w| w.trusted = true);
        let mut ids: Vec<_> = untrust_around(&mut l, &mid.id)
            .into_iter()
            .map(|w| w.id)
            .collect();
        ids.sort();
        let mut want = vec![top.id, mid.id, sub.id];
        want.sort();
        assert_eq!(ids, want);
        let left: Vec<_> = l.iter().filter(|w| w.trusted).map(|w| &w.id).collect();
        assert_eq!(left, [&other.id]);
        assert!(untrust_around(&mut l, "nobody").is_empty());
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn paths_cannot_leave_the_folder() {
        let d = temp();
        let mut l = Vec::new();
        let w = register(&mut l, &d.join("project")).unwrap();
        assert_eq!(resolve_in(&w, "").unwrap(), w.path);
        assert_eq!(resolve_in(&w, "sub").unwrap(), w.path.join("sub"));
        assert!(resolve_in(&w, "sub/..").is_ok());
        let outside = d.join("secret.txt");
        for bad in [
            "..",
            "../secret.txt",
            "sub/../../secret.txt",
            "../project-2",
            outside.to_str().unwrap(),
            "missing",
        ] {
            assert!(resolve_in(&w, bad).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&d, d.join("project/link")).unwrap();
            assert!(resolve_in(&w, "link").is_err());
        }
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    #[cfg(unix)]
    fn a_folder_swapped_for_a_link_is_refused() {
        let d = temp();
        let mut l = Vec::new();
        let w = register(&mut l, &d.join("project")).unwrap();
        fs::remove_dir_all(d.join("project")).unwrap();
        std::os::unix::fs::symlink(d.join("project-2"), d.join("project")).unwrap();
        assert!(resolve_in(&w, "").is_err());
        let _ = fs::remove_dir_all(d);
    }
}
