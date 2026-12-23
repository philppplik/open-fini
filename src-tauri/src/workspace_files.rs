//! Files of a workspace folder (ADR 0040): list, read, write, create, rename and delete, always by workspace id and a
//! path relative to the folder. This module is the boundary: it holds even if the page is wrong.
//!
//! - A path is a list of plain names. `..`, `.`, absolute, drive, UNC and verbatim paths, backslashes, colons and names
//!   that Windows gives a meaning (`CON`, `a.txt.`, `a:stream`) are refused before the disk is touched.
//! - Then symbolic links (and junctions) are resolved, and the result must lie inside the folder.
//! - The data of version control (`.git`, `.hg`, `.svn`) is out of reach, also through short names and links: a hook
//!   written there would run later without a question.
//! - A write names the version it replaces. When the file is not that version any more, nothing is written.
//! - A write is a new file next to the old one that takes its place in one step, with the old permissions.
//! - Deleting moves to the system's trash. Deleting for good is a separate request.

use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::fileaccess::display;
use crate::preview_server::random_token;
use crate::proc_cmds::app_window;
use crate::wire;
use crate::workspace::{resolve_in, Workspace, Workspaces};

pub const MAX_FILE: u64 = 100 * 1024 * 1024;
const MAX_LIST: usize = 20_000;
const MAX_DEPTH: usize = 40;
const MAX_STAT: usize = 5_000;
/// End of the names of our temporary files; the watcher and the list leave them out.
pub const TMP: &str = ".openfini-tmp";

const VCS: [&str; 3] = [".git", ".hg", ".svn"];
/// Folders with installed packages, build output and caches: left out unless the person asks for everything.
const HEAVY: [&str; 20] = [
    "node_modules",
    "bower_components",
    "dist",
    "build",
    "out",
    "target",
    "coverage",
    "__pycache__",
    "venv",
    ".venv",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".astro",
    ".cache",
    ".parcel-cache",
    ".turbo",
    ".gradle",
    "$RECYCLE.BIN",
    "System Volume Information",
];

pub fn is_vcs(name: &str) -> bool {
    // characters some file systems ignore must not hide the name
    let plain: String = name
        .chars()
        .filter(|c| {
            !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
        })
        .collect();
    let plain = plain.trim_end_matches(['.', ' ']);
    VCS.iter().any(|v| plain.eq_ignore_ascii_case(v))
}

pub fn is_skipped(name: &str, all: bool) -> bool {
    is_vcs(name) || (!all && HEAVY.contains(&name))
}

/// A name Windows takes literally: no device (`CON`, `com1.txt`), no reserved character, no dot or space at the end.
pub fn windows_name_ok(name: &str) -> bool {
    if name.ends_with(['.', ' '])
        || name.chars().any(|c| {
            (c as u32) < 32 || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*' | '\\' | '/')
        })
    {
        return false;
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$"
    ) {
        return false;
    }
    let mut c = stem.chars();
    let port = c.by_ref().take(3).collect::<String>();
    let rest: Vec<char> = c.collect();
    !(matches!(port.as_str(), "COM" | "LPT")
        && rest.len() == 1
        && matches!(rest[0], '0'..='9' | '¹' | '²' | '³'))
}

/// Takes a path from the page apart. Every part is a plain name.
pub fn parts(path: &str) -> Result<Vec<&str>, String> {
    let bad = |why: &str| Err(format!("“{path}” is not a usable path: {why}"));
    if path.is_empty() || path.len() > 2048 {
        return bad("it is empty or too long.");
    }
    if path.contains('\\') || path.chars().any(char::is_control) {
        return bad("it contains characters that are not allowed.");
    }
    let list: Vec<&str> = path.split('/').collect();
    for p in &list {
        if p.is_empty() || *p == "." || *p == ".." {
            return bad("only names inside the project folder are allowed.");
        }
        if cfg!(windows) && !windows_name_ok(p) {
            return bad("Windows does not allow this name.");
        }
        if is_vcs(p) {
            return bad("the data of version control is off limits.");
        }
    }
    Ok(list)
}

/// The folder's canonical path (an error when it was moved or replaced).
fn root_of(w: &Workspace) -> Result<PathBuf, String> {
    resolve_in(w, "")
}

/// A canonical path must be inside the folder and not in the data of version control.
fn inside(root: &Path, full: &Path, path: &str) -> Result<(), String> {
    let rel = full
        .strip_prefix(root)
        .map_err(|_| format!("“{path}” leads outside the project folder."))?;
    if rel
        .components()
        .any(|c| matches!(c, Component::Normal(n) if is_vcs(&n.to_string_lossy())))
    {
        return Err(format!("“{path}” is part of version control."));
    }
    Ok(())
}

/// An existing file or folder. Links are followed as long as they stay inside.
pub fn existing(w: &Workspace, path: &str) -> Result<PathBuf, String> {
    let root = root_of(w)?;
    let mut p = root.clone();
    p.extend(parts(path)?);
    let full = fs::canonicalize(&p).map_err(|e| format!("“{path}” is not usable: {e}"))?;
    inside(&root, &full, path)?;
    Ok(full)
}

/// The place of an entry itself: folders on the way are resolved, the last name is not, so deleting or renaming a link
/// never touches what it points to. Folders that do not exist yet are allowed.
pub fn place(w: &Workspace, path: &str) -> Result<PathBuf, String> {
    let root = root_of(w)?;
    let names = parts(path)?;
    let (name, dirs) = names.split_last().ok_or("no name")?;
    let mut at = root.clone();
    let mut rest = dirs.iter();
    for d in rest.by_ref() {
        let next = at.join(d);
        if fs::symlink_metadata(&next).is_err() {
            at = next;
            break;
        }
        at = fs::canonicalize(&next).map_err(|e| format!("“{path}” is not usable: {e}"))?;
        inside(&root, &at, path)?;
        if !at.is_dir() {
            return Err(format!("“{path}” is inside a file."));
        }
    }
    at.extend(rest);
    let at = at.join(name);
    // another spelling of an entry (a short name such as GIT~1) must not get around the rules for its real name
    if fs::symlink_metadata(&at).is_ok_and(|m| !m.file_type().is_symlink()) {
        let full = fs::canonicalize(&at).map_err(|e| format!("“{path}” is not usable: {e}"))?;
        inside(&root, &full, path)?;
    }
    Ok(at)
}

// ------------------------------------------------------------------ versions

/// Time and size: tells cheaply that a file was touched. On Unix also the file number: the clock of a file system ticks
/// only every few milliseconds, and a file replaced within one tick can have the same size.
fn stamp(m: &fs::Metadata) -> String {
    let t = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    #[cfg(unix)]
    let id = format!("-{}", std::os::unix::fs::MetadataExt::ino(m));
    #[cfg(not(unix))]
    let id = "";
    format!("{t}-{}{id}", m.len())
}

pub fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Is the file still the version the page knows? A version is a stamp or a content hash.
fn is_version(file: &Path, m: &fs::Metadata, version: &str) -> Result<bool, String> {
    if version.contains('-') {
        return Ok(stamp(m) == version);
    }
    Ok(hash(&fs::read(file).map_err(|e| e.to_string())?) == version)
}

/// What a change did. `conflict` is set when nothing was changed because the file is not the expected version:
/// `changed`, `deleted` or `exists`.
#[derive(Debug, Default, Serialize, PartialEq, Eq)]
pub struct Outcome {
    pub hash: String,
    pub stamp: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict: Option<&'static str>,
}

fn conflict(kind: &'static str) -> Outcome {
    Outcome {
        conflict: Some(kind),
        ..Default::default()
    }
}

// ------------------------------------------------------------------ list

#[derive(Default, Serialize)]
pub struct Listing {
    /// Path, size, stamp.
    pub files: Vec<(String, u64, String)>,
    /// Folders without a listed file.
    pub empty: Vec<String>,
    /// Folders left out by name.
    pub skipped: Vec<String>,
    pub truncated: bool,
}

fn relative(root: &Path, p: &Path) -> Option<String> {
    let mut out = Vec::new();
    for c in p.strip_prefix(root).ok()?.components() {
        let Component::Normal(n) = c else { return None };
        out.push(n.to_str()?);
    }
    let s = out.join("/");
    (!s.contains('\\')).then_some(s)
}

/// The walk both the list and the watcher use: no links, no version control; without `all` also no heavy folders and
/// nothing a `.gitignore` inside the folder excludes. Rules outside the folder do not count.
pub fn walker(root: &Path, all: bool) -> ignore::Walk {
    let mut b = ignore::WalkBuilder::new(root);
    b.hidden(false)
        .ignore(false)
        .parents(false)
        .git_global(false)
        .git_exclude(!all)
        .git_ignore(!all)
        .require_git(false)
        .follow_links(false)
        .max_depth(Some(MAX_DEPTH))
        .sort_by_file_name(|a, b| a.cmp(b))
        .filter_entry(move |e| {
            e.depth() == 0
                || !e.file_type().is_some_and(|t| t.is_dir())
                || !is_skipped(&e.file_name().to_string_lossy(), all)
        });
    b.build()
}

pub fn list(root: &Path, all: bool, max: usize) -> Listing {
    let mut out = Listing::default();
    let mut dirs = std::collections::BTreeSet::new();
    for e in walker(root, all).flatten() {
        let Some(t) = e.file_type() else { continue };
        if e.depth() == 0 || t.is_symlink() {
            continue;
        }
        let Some(rel) = relative(root, e.path()) else {
            continue;
        };
        if t.is_dir() {
            if dirs.len() < max {
                if !all && out.skipped.len() < 50 {
                    skipped_in(e.path(), &rel, &mut out.skipped);
                }
                dirs.insert(rel);
            }
            continue;
        }
        if !t.is_file() || rel.ends_with(TMP) {
            continue;
        }
        if out.files.len() >= max {
            out.truncated = true;
            break;
        }
        if let Ok(m) = e.metadata() {
            out.files.push((rel, m.len(), stamp(&m)));
        }
    }
    if !all {
        skipped_in(root, "", &mut out.skipped);
        out.skipped.sort();
    }
    if !out.truncated {
        for (f, ..) in &out.files {
            let mut d = f.as_str();
            while let Some(i) = d.rfind('/') {
                d = &d[..i];
                if !dirs.remove(d) {
                    break;
                }
            }
        }
        let all_dirs: Vec<String> = dirs.iter().cloned().collect();
        out.empty = all_dirs
            .into_iter()
            .filter(|d| {
                let under = format!("{d}/");
                !dirs
                    .range(under.clone()..)
                    .next()
                    .is_some_and(|n| n.starts_with(&under))
            })
            .collect();
    }
    out
}

fn skipped_in(dir: &Path, rel: &str, out: &mut Vec<String>) {
    for name in HEAVY {
        if dir.join(name).is_dir() {
            out.push(if rel.is_empty() {
                name.into()
            } else {
                format!("{rel}/{name}")
            });
        }
    }
}

// ------------------------------------------------------------------ changes

pub fn read(w: &Workspace, path: &str, max: u64) -> Result<(Vec<u8>, String), String> {
    let full = existing(w, path)?;
    if !full.is_file() {
        return Err(format!("“{path}” is not a file."));
    }
    let f = fs::File::open(&full).map_err(|e| format!("“{path}”: {e}"))?;
    let m = f.metadata().map_err(|e| e.to_string())?;
    let max = max.min(MAX_FILE);
    if m.len() > max {
        return Err(format!(
            "“{path}” is larger than {} MB.",
            max / (1024 * 1024)
        ));
    }
    let mut buf = Vec::with_capacity(m.len() as usize);
    f.take(max + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("“{path}”: {e}"))?;
    if buf.len() as u64 > max {
        return Err(format!("“{path}” grows while it is read."));
    }
    Ok((buf, stamp(&m)))
}

/// Writes `bytes` over the version `expected`, or creates the file when `expected` is `new`.
pub fn write(w: &Workspace, path: &str, bytes: &[u8], expected: &str) -> Result<Outcome, String> {
    if bytes.len() as u64 > MAX_FILE {
        return Err(format!("“{path}” is too large to write."));
    }
    let new = expected == "new";
    let at = place(w, path)?;
    let old = fs::symlink_metadata(&at).ok();
    let target = match (&old, new) {
        (Some(_), true) => return Ok(conflict("exists")),
        (None, false) => return Ok(conflict("deleted")),
        (None, true) => {
            let dir = at.parent().ok_or("no folder")?;
            fs::create_dir_all(dir).map_err(|e| format!("“{path}”: {e}"))?;
            at
        }
        // a link inside the folder stays a link: its target gets the text
        (Some(_), false) => existing(w, path)?,
    };
    let mut keep = None;
    if !new {
        let m = fs::metadata(&target).map_err(|e| e.to_string())?;
        if !m.is_file() {
            return Err(format!("“{path}” is not a file."));
        }
        if !is_version(&target, &m, expected)? {
            return Ok(conflict("changed"));
        }
        if m.permissions().readonly() {
            return Err(format!("“{path}” is write-protected."));
        }
        keep = Some(m);
    }
    let dir = target.parent().ok_or("no folder")?;
    let tmp = dir.join(format!(".{}{TMP}", random_token()));
    let done = (|| -> std::io::Result<bool> {
        // create_new: a file or link planted at this name is never followed
        let mut f = OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        #[cfg(unix)]
        if let Some(m) = &keep {
            f.set_permissions(m.permissions())?;
        }
        drop(f);
        if keep.is_some() {
            replace(&tmp, &target).map(|_| true)
        } else {
            create(&tmp, &target)
        }
    })();
    // a step that failed halfway may leave the new text as the only copy: then it stays
    if done.is_ok() || new || fs::symlink_metadata(&target).is_ok() {
        let _ = fs::remove_file(&tmp);
    }
    if !done.map_err(|e| format!("“{path}” could not be written: {e}"))? {
        return Ok(conflict("exists"));
    }
    let m = fs::metadata(&target).map_err(|e| e.to_string())?;
    Ok(Outcome {
        hash: hash(bytes),
        stamp: stamp(&m),
        conflict: None,
    })
}

/// Gives the finished file its name only if the name is free. False when it is taken.
fn create(tmp: &Path, target: &Path) -> std::io::Result<bool> {
    match fs::hard_link(tmp, target) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(false),
        // file systems without hard links (FAT, some network drives)
        Err(_) if fs::symlink_metadata(target).is_ok() => Ok(false),
        Err(_) => fs::rename(tmp, target).map(|_| true),
    }
}

#[cfg(not(windows))]
fn replace(tmp: &Path, target: &Path) -> std::io::Result<()> {
    fs::rename(tmp, target)
}

/// ReplaceFileW keeps the access rules, attributes, creation time and streams of the old file; a plain rename does not.
#[cfg(windows)]
fn replace(tmp: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let wide = |p: &Path| -> Vec<u16> { p.as_os_str().encode_wide().chain([0]).collect() };
    let (from, to) = (wide(tmp), wide(target));
    let mut last = std::io::Error::other("busy");
    // virus scanners and build tools hold a file for a moment
    for wait in [0, 20, 60, 150, 300] {
        std::thread::sleep(std::time::Duration::from_millis(wait));
        let ok = unsafe {
            windows_sys::Win32::Storage::FileSystem::ReplaceFileW(
                to.as_ptr(),
                from.as_ptr(),
                std::ptr::null(),
                0,
                std::ptr::null(),
                std::ptr::null(),
            )
        };
        if ok != 0 {
            return Ok(());
        }
        last = std::io::Error::last_os_error();
        // 5 access denied, 32 sharing violation, 1175 unable to remove the replaced file: both files are untouched
        if !matches!(last.raw_os_error(), Some(5 | 32 | 1175)) {
            break;
        }
    }
    // 50 not supported, 1 invalid function: file systems without this call. 1176: Windows removed the old file but could
    // not give the new one its name.
    let gone = matches!(fs::symlink_metadata(target), Err(e) if e.kind() == ErrorKind::NotFound);
    if gone || matches!(last.raw_os_error(), Some(1 | 50)) {
        return fs::rename(tmp, target);
    }
    Err(last)
}

fn same_entry(a: &Path, b: &Path) -> bool {
    matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

pub fn rename(w: &Workspace, from: &str, to: &str) -> Result<Outcome, String> {
    let (a, b) = (place(w, from)?, place(w, to)?);
    if fs::symlink_metadata(&a).is_err() {
        return Ok(conflict("deleted"));
    }
    // "a.css" to "A.css" is the same entry where case does not count
    if fs::symlink_metadata(&b).is_ok() && !same_entry(&a, &b) {
        return Ok(conflict("exists"));
    }
    if b.starts_with(&a) && a != b {
        return Err("A folder cannot be moved into itself.".into());
    }
    if let Some(dir) = b.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("“{to}”: {e}"))?;
    }
    fs::rename(&a, &b).map_err(|e| format!("“{from}” could not be renamed: {e}"))?;
    Ok(Outcome::default())
}

/// `expected` (files only): nothing is deleted when the file is not that version.
pub fn remove(
    w: &Workspace,
    path: &str,
    expected: Option<&str>,
    forever: bool,
) -> Result<Outcome, String> {
    let at = place(w, path)?;
    let Ok(m) = fs::symlink_metadata(&at) else {
        return Ok(Outcome::default()); // gone already
    };
    if let (Some(v), true) = (expected, m.is_file()) {
        if !is_version(&at, &m, v)? {
            return Ok(conflict("changed"));
        }
    }
    if forever {
        if m.is_dir() {
            fs::remove_dir_all(&at)
        } else {
            fs::remove_file(&at)
        }
        .map_err(|e| format!("“{path}” could not be deleted: {e}"))?;
    } else {
        to_trash(&at).map_err(|e| {
            format!("trash: “{path}” could not be moved to the trash of this computer: {e}")
        })?;
    }
    Ok(Outcome::default())
}

/// Windows: the shell's own delete with undo. Where a drive has no recycle bin, Windows itself asks before it deletes for
/// good (`FOF_WANTNUKEWARNING`).
#[cfg(windows)]
fn to_trash(at: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
        FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW,
    };
    // without the verbatim prefix, which the shell does not take; a list that ends with an empty entry
    let from: Vec<u16> = std::ffi::OsString::from(display(at))
        .encode_wide()
        .chain([0, 0])
        .collect();
    let mut op: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    op.wFunc = FO_DELETE;
    op.pFrom = from.as_ptr();
    op.fFlags =
        (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOF_WANTNUKEWARNING)
            as u16;
    let code = unsafe { SHFileOperationW(&mut op) };
    if code != 0 || op.fAnyOperationsAborted != 0 {
        return Err(format!("error {code}"));
    }
    Ok(())
}

#[cfg(not(windows))]
fn to_trash(at: &Path) -> Result<(), String> {
    #[allow(unused_mut)]
    let mut t = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        t.set_delete_method(DeleteMethod::NsFileManager); // asks for no control over the Finder
    }
    t.delete(display(at)).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ commands

fn ws(app: &AppHandle, window: &WebviewWindow, id: &str) -> Result<Workspace, String> {
    app_window(window)?;
    app.state::<Workspaces>().get(app, id)
}

/// Adds a small header in front of raw bytes: 4 bytes length (little endian), JSON, then the data.
pub fn framed(header: serde_json::Value, bytes: &[u8]) -> Response {
    let head = header.to_string();
    let mut out = Vec::with_capacity(4 + head.len() + bytes.len());
    out.extend((head.len() as u32).to_le_bytes());
    out.extend(head.as_bytes());
    out.extend(bytes);
    Response::new(out)
}

#[tauri::command(async)]
pub fn workspace_list(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    all: bool,
) -> Result<Listing, String> {
    let w = ws(&app, &window, &id)?;
    Ok(list(&root_of(&w)?, all, MAX_LIST))
}

#[tauri::command(async)]
pub fn workspace_read(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    path: String,
    max: Option<u64>,
) -> Result<Response, String> {
    let w = ws(&app, &window, &id)?;
    let (bytes, stamp) = read(&w, &path, max.unwrap_or(MAX_FILE))?;
    Ok(framed(
        serde_json::json!({ "hash": hash(&bytes), "stamp": stamp }),
        &bytes,
    ))
}

/// The stamps of files, null for one that does not exist (or is no file).
#[tauri::command(async)]
pub fn workspace_stat(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    paths: Vec<String>,
) -> Result<Vec<Option<String>>, String> {
    let w = ws(&app, &window, &id)?;
    root_of(&w)?;
    if paths.len() > MAX_STAT {
        return Err("Too many files at once.".into());
    }
    Ok(paths
        .iter()
        .map(|p| {
            let m = fs::metadata(existing(&w, p).ok()?).ok()?;
            m.is_file().then(|| stamp(&m))
        })
        .collect())
}

#[tauri::command(async)]
pub fn workspace_write(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    path: String,
    body: String,
    expected: String,
) -> Result<Outcome, String> {
    let w = ws(&app, &window, &id)?;
    write(&w, &path, &wire::b64_decode(&body)?, &expected)
}

#[tauri::command(async)]
pub fn workspace_mkdir(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    path: String,
) -> Result<(), String> {
    let w = ws(&app, &window, &id)?;
    fs::create_dir_all(place(&w, &path)?).map_err(|e| format!("“{path}”: {e}"))
}

#[tauri::command(async)]
pub fn workspace_rename(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    from: String,
    to: String,
) -> Result<Outcome, String> {
    rename(&ws(&app, &window, &id)?, &from, &to)
}

#[tauri::command(async)]
pub fn workspace_remove(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    path: String,
    expected: Option<String>,
    forever: bool,
) -> Result<Outcome, String> {
    remove(
        &ws(&app, &window, &id)?,
        &path,
        expected.as_deref(),
        forever,
    )
}

#[cfg(test)]
#[path = "workspace_files_tests.rs"]
mod tests;
