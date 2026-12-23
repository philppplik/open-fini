//! The files a single web page loads (ADR 0040): someone opens `page.html` alone, and its styles, scripts, images and
//! fonts next to it (or above it) should show in the preview without opening the folder.
//!
//! The page of the app may already read `page.html`; that must not become a way to read other files. So this module does not
//! take paths. It takes a reference and the document it stands in, and checks both itself:
//!
//! - the page must be a file the person opened (or that the app may read anyway);
//! - the reference must really stand in the text of the page, or of a stylesheet, script or image that was loaded the
//!   same way, as this module read it from the disk;
//! - only types a web page loads; no names that start with a dot;
//! - a file outside the folder of the page (also through a link) needs the person's yes in a native dialog, once per page;
//! - reading only, with limits for one file, for all files and for their number.

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_fs::FsExt;

use crate::fileaccess::display;
use crate::preview_server::random_token;
use crate::proc_cmds::{app_window, ask, german};
use crate::workspace_files::{framed, windows_name_ok};

const MAX_FILE: u64 = 25 * 1024 * 1024;
const MAX_TOTAL: u64 = 100 * 1024 * 1024;
const MAX_FILES: usize = 500;
const MAX_PAGES: usize = 50;

/// What a page loads. Documents and data are not in the list: JSON next to a downloaded page may hold keys.
const TYPES: [&str; 32] = [
    "css",
    "js",
    "mjs",
    "map",
    "svg",
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "avif",
    "ico",
    "bmp",
    "apng",
    "woff",
    "woff2",
    "ttf",
    "otf",
    "eot",
    "mp4",
    "webm",
    "ogv",
    "mov",
    "m4v",
    "mp3",
    "wav",
    "ogg",
    "m4a",
    "flac",
    "vtt",
    "wasm",
    "webmanifest",
];

struct Page {
    /// Canonical folder of the page: its tree is free.
    dir: PathBuf,
    /// Key (path relative to `dir`, "" for the page) → place and text of documents that can hold references.
    docs: HashMap<String, (PathBuf, String)>,
    files: usize,
    bytes: u64,
    /// The answer to "outside its folder?".
    outside: Option<bool>,
}

#[derive(Default)]
pub struct Pages(Mutex<Vec<(String, Page)>>);

impl Pages {
    fn lock(&self) -> MutexGuard<'_, Vec<(String, Page)>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Does `text` load `reference`? It has to stand there as a whole value, not as a part of a longer one.
fn stands_in(text: &str, reference: &str) -> bool {
    let before = |c: Option<char>| {
        c.is_some_and(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '=' | '(' | ',' | '`'))
    };
    let after = |c: Option<char>| {
        c.is_none_or(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '>' | ')' | ',' | '`'))
    };
    let find = |r: &str| {
        text.match_indices(r).any(|(i, _)| {
            before(text[..i].chars().next_back()) && after(text[i + r.len()..].chars().next())
        })
    };
    !reference.is_empty()
        && (find(reference) || (reference.contains('&') && find(&reference.replace('&', "&amp;"))))
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| s.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8(out).ok()
}

/// The path a reference points to, from the folder `base`; `/x` counts from the folder of the page.
fn locate(dir: &Path, base: &Path, reference: &str) -> Result<PathBuf, String> {
    let bad = || format!("“{reference}” is not a file a page can load.");
    let path = reference.split(['?', '#']).next().unwrap_or("");
    let path = percent_decode(path).ok_or_else(bad)?;
    if path.is_empty()
        || path.starts_with("//")
        || path.contains(['\\', ':'])
        || path.chars().any(char::is_control)
    {
        return Err(bad());
    }
    let mut at = if path.starts_with('/') { dir } else { base }.to_path_buf();
    for name in path.split('/') {
        match name {
            "" | "." => {}
            ".." => {
                if !at.pop() {
                    return Err(bad());
                }
            }
            n if n.starts_with('.') || !windows_name_ok(n) => return Err(bad()),
            n => at.push(n),
        }
    }
    let ext = at
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if !TYPES.contains(&ext.as_str()) {
        return Err(bad());
    }
    Ok(at)
}

/// `to` as seen from `dir`, with `..` for the way up. None when there is no such way (another drive).
fn seen_from(dir: &Path, to: &Path) -> Option<String> {
    let (a, b): (Vec<_>, Vec<_>) = (dir.components().collect(), to.components().collect());
    let same = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    if same == 0 {
        return None;
    }
    let mut out = vec!["..".to_string(); a.len() - same];
    for c in &b[same..] {
        let Component::Normal(n) = c else { return None };
        out.push(n.to_str()?.to_string());
    }
    Some(out.join("/"))
}

struct Found {
    path: PathBuf,
    key: String,
    /// The file is not below the folder of the page.
    outside: bool,
}

fn find(p: &Page, from: &str, reference: &str) -> Result<Found, String> {
    let (at, text) = p
        .docs
        .get(from)
        .ok_or("This document was not loaded by the page.")?;
    if !stands_in(text, reference) {
        return Err(format!("The page does not load “{reference}”."));
    }
    let base = at.parent().ok_or("no folder")?;
    let path = locate(&p.dir, base, reference)?;
    let path = fs::canonicalize(&path).map_err(|_| format!("“{reference}” does not exist."))?;
    // a link may give another type of file the name of an image
    let ext = |p: &Path| p.extension().map(|e| e.to_string_lossy().to_lowercase());
    if !path.is_file() || !ext(&path).is_some_and(|e| TYPES.contains(&e.as_str())) {
        return Err(format!("“{reference}” is not a file a page can load."));
    }
    Ok(Found {
        key: seen_from(&p.dir, &path).ok_or("It is on another drive.")?,
        outside: !path.starts_with(&p.dir),
        path,
    })
}

fn load(p: &mut Page, f: &Found) -> Result<Vec<u8>, String> {
    let size = fs::metadata(&f.path).map_err(|e| e.to_string())?.len();
    if size > MAX_FILE {
        return Err(format!("“{}” is larger than 25 MB.", f.key));
    }
    if p.files >= MAX_FILES || p.bytes + size > MAX_TOTAL {
        return Err("The page loads more files than OpenFini reads for one page.".into());
    }
    let bytes = fs::read(&f.path).map_err(|e| format!("“{}”: {e}", f.key))?;
    p.files += 1;
    p.bytes += bytes.len() as u64;
    let holds = ["css", "js", "mjs", "svg"].iter().any(|e| {
        f.path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case(e))
    });
    if holds {
        p.docs.insert(
            f.key.clone(),
            (f.path.clone(), String::from_utf8_lossy(&bytes).into_owned()),
        );
    }
    Ok(bytes)
}

fn open(path: &Path) -> Result<Page, String> {
    let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
    let html = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
    let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if !html || !path.is_file() || size > MAX_FILE {
        return Err("This is not a web page OpenFini can read.".into());
    }
    let text = String::from_utf8_lossy(&fs::read(&path).map_err(|e| e.to_string())?).into_owned();
    Ok(Page {
        dir: path.parent().ok_or("no folder")?.to_path_buf(),
        docs: HashMap::from([(String::new(), (path, text))]),
        files: 0,
        bytes: 0,
        outside: None,
    })
}

/// Reads a page again and gives back an id for [`linked_read`].
#[tauri::command(async)]
pub fn linked_open(
    app: AppHandle,
    window: WebviewWindow,
    pages: State<'_, Pages>,
    path: String,
) -> Result<String, String> {
    app_window(&window)?;
    let path = PathBuf::from(path);
    if !app.fs_scope().is_allowed(&path) {
        return Err("Open the page with File ▸ Open first.".into());
    }
    let page = open(&path)?;
    let id = random_token();
    let mut l = pages.lock();
    if l.len() >= MAX_PAGES {
        l.remove(0);
    }
    l.push((id.clone(), page));
    Ok(id)
}

#[tauri::command]
pub fn linked_close(
    window: WebviewWindow,
    pages: State<'_, Pages>,
    id: String,
) -> Result<(), String> {
    app_window(&window)?;
    pages.lock().retain(|(i, _)| *i != id);
    Ok(())
}

/// The file `reference` stands for in the document `from` ("" is the page). The answer carries the key of the file, to
/// use as `from` for what it loads in turn.
#[tauri::command]
pub async fn linked_read(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    from: String,
    reference: String,
    locale: Option<String>,
) -> Result<Response, String> {
    app_window(&window)?;
    let closed = "The page was closed.";
    let (found, answer, dir) = {
        let state = app.state::<Pages>();
        let l = state.lock();
        let p = &l.iter().find(|(i, _)| *i == id).ok_or(closed)?.1;
        let f = find(p, &from, &reference)?;
        (f, p.outside, p.dir.clone())
    };
    if found.outside && answer != Some(true) {
        let yes = match answer {
            Some(a) => a,
            None => {
                let place = display(found.path.parent().unwrap_or(&found.path));
                let (title, message, yes, no) =
                    outside_text(&display(&dir), &place, german(&locale));
                ask(&app, &window, title, message, yes, no).await?
            }
        };
        if let Some((_, p)) = app
            .state::<Pages>()
            .lock()
            .iter_mut()
            .find(|(i, _)| *i == id)
        {
            p.outside = Some(yes);
        }
        if !yes {
            return Err(
                "outside: The file is outside the folder of the page and was not allowed.".into(),
            );
        }
    }
    let state = app.state::<Pages>();
    let mut l = state.lock();
    let p = &mut l.iter_mut().find(|(i, _)| *i == id).ok_or(closed)?.1;
    let bytes = load(p, &found)?;
    Ok(framed(serde_json::json!({ "key": found.key }), &bytes))
}

/// Title, message, yes, no.
fn outside_text(dir: &str, place: &str, german: bool) -> (String, String, String, String) {
    if german {
        (
            "Dateien außerhalb des Ordners laden?".into(),
            format!("Die Seite in\n{dir}\nlädt Dateien aus\n{place}\n\nOpenFini liest nur Dateien, die die Seite selbst einbindet (Stile, Skripte, Bilder, Schriften), und ändert sie nicht. Skripte der Seite können den Inhalt sehen. Stimme nur zu, wenn du der Seite vertraust."),
            "Laden".into(),
            "Nicht laden".into(),
        )
    } else {
        (
            "Load files outside the folder?".into(),
            format!("The page in\n{dir}\nloads files from\n{place}\n\nOpenFini reads only files the page itself includes (styles, scripts, images, fonts) and does not change them. Scripts of the page can see what is in them. Allow this only if you trust the page."),
            "Load".into(),
            "Don't Load".into(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> PathBuf {
        let d = std::env::temp_dir().join(format!("of-linked-{}", random_token()));
        for (p, text) in [
            (
                "site/page.html",
                r#"<link href="css/a.css?v=1&amp;x=2"><img src='../up.png'><a href="notes.txt">see secret.css</a><img src=".hidden.png"><script src="/root.js"></script><img src="a%20b.png"><img src="../../../../../../../../../../../../../../../../x.png">"#,
            ),
            (
                "site/css/a.css",
                "@import 'b.css'; a{background:url(../img/x.png)}",
            ),
            ("site/css/b.css", "b{}"),
            ("site/img/x.png", "png"),
            ("site/a b.png", "png"),
            ("site/root.js", ""),
            ("site/secret.css", "s{}"),
            ("site/notes.txt", "x"),
            ("site/.hidden.png", "x"),
            ("up.png", "up"),
        ] {
            let f = d.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, text).unwrap();
        }
        d
    }

    #[test]
    fn only_what_the_page_loads() {
        let d = setup();
        let mut p = open(&d.join("site/page.html")).unwrap();
        let f = find(&p, "", "css/a.css?v=1&x=2").unwrap();
        assert_eq!((f.key.as_str(), f.outside), ("css/a.css", false));
        // nested files only after the stylesheet was loaded
        assert!(find(&p, "css/a.css", "b.css").is_err());
        assert!(load(&mut p, &f).unwrap().starts_with(b"@import"));
        assert_eq!(find(&p, "css/a.css", "b.css").unwrap().key, "css/b.css");
        assert_eq!(
            find(&p, "css/a.css", "../img/x.png").unwrap().key,
            "img/x.png"
        );
        assert_eq!(find(&p, "", "/root.js").unwrap().key, "root.js");
        assert_eq!(find(&p, "", "a%20b.png").unwrap().key, "a b.png");
        let up = find(&p, "", "../up.png").unwrap();
        assert_eq!((up.key.as_str(), up.outside), ("../up.png", true));
        for (from, r) in [
            ("", "secret.css"), // in the text, but not as a value
            ("", "css/b.css"),  // not in the page
            ("", "up.png"),     // a part of a reference
            ("", "notes.txt"),  // not a type a page loads
            ("", ".hidden.png"),
            ("css/b.css", "x"),
            ("", ""),
            ("", "../../../../../../../../../../../../../../../../x.png"),
        ] {
            assert!(find(&p, from, r).is_err(), "{from} {r}");
        }
        assert!(open(&d.join("site/notes.txt")).is_err());
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn no_absolute_paths_or_devices() {
        let d = Path::new("/a/b");
        for bad in [
            "C:/x.png",
            "file:///x.png",
            "//server/share/x.png",
            "\\\\server\\x.png",
            "..%5c..%5cx.png",
            "a%00.png",
            "NUL.png",
            "%2e%2e/.ssh/x.png",
            "x.png/",
            "id_rsa",
            "client_secret.json",
        ] {
            assert!(bad == "x.png/" || locate(d, d, bad).is_err(), "{bad}");
        }
        assert_eq!(locate(d, d, "%2e%2e/x.png").unwrap(), Path::new("/a/x.png"));
    }

    #[test]
    #[cfg(unix)]
    fn a_link_out_of_the_folder_counts_as_outside() {
        let d = setup();
        fs::remove_file(d.join("site/root.js")).unwrap();
        fs::write(d.join("other.js"), "x").unwrap();
        std::os::unix::fs::symlink(d.join("other.js"), d.join("site/root.js")).unwrap();
        let p = open(&d.join("site/page.html")).unwrap();
        assert!(find(&p, "", "/root.js").unwrap().outside);
        // and not to another type of file
        fs::remove_file(d.join("site/root.js")).unwrap();
        fs::write(d.join("id_rsa"), "x").unwrap();
        std::os::unix::fs::symlink(d.join("id_rsa"), d.join("site/root.js")).unwrap();
        assert!(find(&p, "", "/root.js").is_err());
        let _ = fs::remove_dir_all(d);
    }
}
