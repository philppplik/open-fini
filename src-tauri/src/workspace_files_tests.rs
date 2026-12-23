use super::*;
use crate::workspace::register;

struct Dir(PathBuf);
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn setup() -> (Dir, Workspace) {
    let d = std::env::temp_dir().join(format!("of-files-{}", random_token()));
    for (p, text) in [
        ("p/index.html", "<p>"),
        ("p/css/a.css", "a{}"),
        ("p/.gitignore", "*.log\n/private\n"),
        ("p/x.log", "x"),
        ("p/private/k.txt", "x"),
        ("p/node_modules/m/i.js", "x"),
        ("p/dist/o.js", "x"),
        ("p/.git/config", "x"),
        ("outside/secret.txt", "secret"),
        ("p-2/x.txt", "x"),
    ] {
        let f = d.join(p);
        fs::create_dir_all(f.parent().unwrap()).unwrap();
        fs::write(f, text).unwrap();
    }
    fs::create_dir_all(d.join("p/empty/deep")).unwrap();
    let w = register(&mut Vec::new(), &d.join("p")).unwrap();
    (Dir(d), w)
}

/// A link to a folder; on Windows a junction, which needs no special right.
fn link_dir(to: &Path, at: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(to, at).unwrap();
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd")
        .args(["/c", "mklink", "/J"])
        .arg(at.to_string_lossy().replace('/', "\\"))
        .arg(to.to_string_lossy().replace('/', "\\"))
        .output()
        .unwrap()
        .status
        .success());
}

#[test]
fn only_plain_names_are_paths() {
    for ok in ["a", "a/b.css", ".env", "ü/ß 1.html", "a..b"] {
        assert!(parts(ok).is_ok(), "{ok}");
    }
    for bad in [
        "",
        ".",
        "..",
        "../a",
        "a/../../b",
        "a/./b",
        "a//b",
        "/etc/passwd",
        "//server/share/x",
        "\\\\server\\share\\x",
        "\\\\?\\C:\\x",
        "a\\..\\b",
        "a/",
        "a\0b",
        "a\nb",
        ".git/hooks/pre-commit",
        "sub/.GIT/config",
        ".git./config",
        ".g\u{200c}it/config",
        ".svn/x",
    ] {
        assert!(parts(bad).is_err(), "{bad:?}");
    }
    #[cfg(windows)]
    for bad in ["C:/x", "C:x", "a:stream", "NUL", "sub/con.txt", "a.", "a "] {
        assert!(parts(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn names_with_a_meaning_in_windows() {
    for bad in [
        "CON", "nul", "Aux.txt", "com1", "LPT9.log", "COM¹", "nul .txt", "CONIN$", "a.", "a ",
        "a:b", "a|b", "a?", "a*", "\u{1}",
    ] {
        assert!(!windows_name_ok(bad), "{bad:?}");
    }
    for ok in [
        "console", "com", "com10", "null.txt", "a.con", ".env", "lpt",
    ] {
        assert!(windows_name_ok(ok), "{ok:?}");
    }
}

#[test]
fn links_do_not_lead_outside() {
    let (d, w) = setup();
    link_dir(&d.0.join("outside"), &d.0.join("p/link"));
    link_dir(&d.0.join("p/.git"), &d.0.join("p/meta"));
    link_dir(&d.0.join("p/css"), &d.0.join("p/styles"));
    assert!(read(&w, "link/secret.txt", 100).is_err());
    assert!(write(&w, "link/new.txt", b"x", "new").is_err());
    assert!(write(&w, "link/sub/new.txt", b"x", "new").is_err());
    assert!(remove(&w, "link/secret.txt", None, true).is_err());
    assert!(rename(&w, "index.html", "link/i.html").is_err());
    assert!(rename(&w, "link/secret.txt", "s.txt").is_err());
    assert!(read(&w, "meta/config", 100).is_err());
    assert!(write(&w, "meta/hook", b"x", "new").is_err());
    // a link that stays inside works, and links are not listed
    assert_eq!(read(&w, "styles/a.css", 100).unwrap().0, b"a{}");
    let l = list(&w.path, true, 100);
    assert!(!l.files.iter().any(|f| f.0.starts_with("link")));
    // deleting a link leaves its target alone
    #[cfg(unix)]
    {
        remove(&w, "link", None, true).unwrap();
        assert!(d.0.join("outside/secret.txt").exists());
    }
    assert!(d.0.join("outside/secret.txt").exists());
}

#[test]
#[cfg(windows)]
fn short_names_do_not_reach_version_control() {
    let (_d, w) = setup();
    // "GIT~1" is the short name of ".git" where the drive has short names; elsewhere it does not exist
    assert!(read(&w, "GIT~1/config", 100).is_err());
    // also not as the entry itself, which is not resolved when it is a link
    let _ = remove(&w, "GIT~1", None, true);
    let _ = rename(&w, "GIT~1", "moved");
    let root = root_of(&w).unwrap();
    assert!(root.join(".git").is_dir() && !root.join("moved").exists());
}

#[test]
#[cfg(windows)]
fn the_new_text_survives_when_the_old_file_is_gone() {
    let (_d, w) = setup();
    let root = root_of(&w).unwrap();
    let (tmp, target) = (root.join("t.openfini-tmp"), root.join("gone.txt"));
    fs::write(&tmp, "new").unwrap();
    replace(&tmp, &target).unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), "new");
}

#[test]
fn listing_honours_the_rules() {
    let (d, w) = setup();
    let names = |l: &Listing| l.files.iter().map(|f| f.0.clone()).collect::<Vec<_>>();
    let l = list(&w.path, false, 100);
    assert_eq!(names(&l), [".gitignore", "css/a.css", "index.html"]);
    assert_eq!(l.empty, ["empty/deep"]);
    assert_eq!(l.skipped, ["dist", "node_modules"]);
    assert!(!l.truncated);
    let all = names(&list(&w.path, true, 100));
    for p in ["x.log", "private/k.txt", "node_modules/m/i.js", "dist/o.js"] {
        assert!(all.contains(&p.to_string()), "{p}");
    }
    assert!(!all.iter().any(|p| p.starts_with(".git/")));
    assert!(list(&w.path, true, 2).truncated);
    // rules outside the folder do not hide the project
    fs::write(d.0.join(".gitignore"), "*\n").unwrap();
    assert_eq!(list(&w.path, false, 100).files.len(), 3);
}

#[test]
fn a_write_needs_the_version_it_replaces() {
    let (d, w) = setup();
    let (bytes, s) = read(&w, "index.html", 100).unwrap();
    assert_eq!(bytes, b"<p>");
    let one = write(&w, "index.html", b"one", &hash(b"<p>")).unwrap();
    assert_eq!(
        (one.conflict, one.hash.as_str()),
        (None, hash(b"one").as_str())
    );
    // the old stamp and the old hash are not this version any more
    assert_eq!(
        write(&w, "index.html", b"x", &s).unwrap().conflict,
        Some("changed")
    );
    assert_eq!(
        write(&w, "index.html", b"x", &hash(b"<p>"))
            .unwrap()
            .conflict,
        Some("changed")
    );
    assert!(write(&w, "index.html", b"two", &one.stamp)
        .unwrap()
        .conflict
        .is_none());
    assert_eq!(fs::read(d.0.join("p/index.html")).unwrap(), b"two");
    assert_eq!(
        write(&w, "index.html", b"x", "new").unwrap().conflict,
        Some("exists")
    );
    assert_eq!(
        write(&w, "gone.css", b"x", &hash(b"x")).unwrap().conflict,
        Some("deleted")
    );
    assert!(write(&w, "new/deep/a.css", b"n", "new")
        .unwrap()
        .conflict
        .is_none());
    assert_eq!(
        remove(&w, "index.html", Some(&hash(b"one")), true)
            .unwrap()
            .conflict,
        Some("changed")
    );
    assert!(d.0.join("p/index.html").exists());
    let left = |p: &Path| {
        fs::read_dir(p)
            .unwrap()
            .flatten()
            .any(|e| e.file_name().to_string_lossy().ends_with(TMP))
    };
    assert!(!left(&d.0.join("p")) && !left(&d.0.join("p/new/deep")));
}

#[test]
fn a_write_keeps_what_the_file_was() {
    let (d, w) = setup();
    let f = d.0.join("p/index.html");
    let v = hash(b"<p>");
    // another name of the same file outside the folder keeps its text
    fs::hard_link(&f, d.0.join("outside/same.html")).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&f, fs::Permissions::from_mode(0o750)).unwrap();
        write(&w, "index.html", b"new", &v).unwrap();
        assert_eq!(
            fs::metadata(&f).unwrap().permissions().mode() & 0o777,
            0o750
        );
    }
    #[cfg(windows)]
    {
        let born = fs::metadata(&f).unwrap().created().unwrap();
        fs::write(d.0.join("p/index.html:note"), "stream").unwrap();
        write(&w, "index.html", b"new", &v).unwrap();
        assert_eq!(fs::metadata(&f).unwrap().created().unwrap(), born);
        assert_eq!(fs::read(d.0.join("p/index.html:note")).unwrap(), b"stream");
    }
    assert_eq!(fs::read(d.0.join("outside/same.html")).unwrap(), b"<p>");
    // write protection is respected
    let mut p = fs::metadata(&f).unwrap().permissions();
    p.set_readonly(true);
    fs::set_permissions(&f, p.clone()).unwrap();
    assert!(write(&w, "index.html", b"x", &hash(b"new")).is_err());
    assert_eq!(fs::read(&f).unwrap(), b"new");
    #[allow(clippy::permissions_set_readonly_false)]
    p.set_readonly(false);
    fs::set_permissions(&f, p).unwrap();
}

#[test]
fn renaming_never_replaces() {
    let (d, w) = setup();
    fs::write(d.0.join("p/b.css"), "b").unwrap();
    assert_eq!(
        rename(&w, "css/a.css", "b.css").unwrap().conflict,
        Some("exists")
    );
    assert_eq!(
        rename(&w, "none", "c.css").unwrap().conflict,
        Some("deleted")
    );
    assert!(rename(&w, "css", "css/in").is_err());
    assert!(rename(&w, "css", "styles/main").unwrap().conflict.is_none());
    assert_eq!(fs::read(d.0.join("p/styles/main/a.css")).unwrap(), b"a{}");
    assert!(rename(&w, "b.css", "B.css").unwrap().conflict.is_none());
    let names: Vec<_> = list(&w.path, false, 100)
        .files
        .into_iter()
        .map(|f| f.0)
        .collect();
    assert!(names.contains(&"B.css".to_string()) && !names.contains(&"b.css".to_string()));
}

/// Puts a file into the real trash of this computer, so it runs only on request (`cargo test -- --ignored`).
#[test]
#[ignore]
fn deleted_files_go_to_the_trash() {
    let (d, w) = setup();
    remove(&w, "css/a.css", Some(&hash(b"a{}")), false).unwrap();
    remove(&w, "empty", None, false).unwrap();
    assert!(!d.0.join("p/css/a.css").exists() && !d.0.join("p/empty").exists());
}

#[test]
fn sizes_are_limited() {
    let (_d, w) = setup();
    assert!(read(&w, "index.html", 2).is_err());
    assert!(read(&w, "css", 100).is_err());
}
