//! `ofini setup`: puts the two commands within reach of a terminal, checks them, repairs them and removes them. The
//! Windows installer, the app's settings and `ofini doctor` all use this one implementation.
//!
//! Where the program runs from decides what there is to do (`Kind`):
//!
//! * Windows installer: `<install folder>\bin` holds both commands (hard links of `<install folder>\ofini.exe`) and is
//!   on the user's PATH. The folder of the app itself is not, because it has the app's own `openfini.exe`.
//! * macOS app: symbolic links in /usr/local/bin to the program inside OpenFini.app.
//! * Linux packages: /usr/bin has both, the package manager owns them.
//! * AppImage: a copy in ~/.local/bin (the image is only mounted while the app runs), and a record of it.
//!
//! `plan` decides and is pure enough to test; `apply` changes the computer. Files that something else put at one of
//! these places are never touched.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::host::{home, plain};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const NAMES: [&str; 2] = ["ofini", "openfini"];
const APP_ID: &str = "io.github.philppplik.openfini";
const MAC_DIR: &str = "/usr/local/bin";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    Windows { root: PathBuf },
    Mac { bundle: PathBuf },
    Package,
    AppImage { image: PathBuf },
    Portable,
}

#[derive(Debug, Clone)]
pub struct Place {
    kind: Kind,
    /// This program, without links.
    exe: PathBuf,
    home: PathBuf,
    /// The record of the copies an AppImage made.
    record: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Step {
    MakeDir(PathBuf),
    /// A second name for the same file (a copy where the file system has no links).
    Link {
        from: PathBuf,
        to: PathBuf,
    },
    Copy {
        from: PathBuf,
        to: PathBuf,
    },
    Symlink {
        target: PathBuf,
        link: PathBuf,
    },
    Remove(PathBuf),
    RemoveEmptyDir(PathBuf),
    AddToPath(PathBuf),
    RemoveFromPath(PathBuf),
    Record {
        file: PathBuf,
        text: String,
    },
}

impl Step {
    fn text(&self) -> String {
        match self {
            Step::MakeDir(p) => format!("create folder {}", p.display()),
            Step::Link { from, to } => format!("link {} to {}", to.display(), from.display()),
            Step::Copy { from, to } => format!("copy {} to {}", from.display(), to.display()),
            Step::Symlink { target, link } => {
                format!("link {} to {}", link.display(), target.display())
            }
            Step::Remove(p) => format!("remove {}", p.display()),
            Step::RemoveEmptyDir(p) => format!("remove folder {} if empty", p.display()),
            Step::AddToPath(p) => format!("add {} to the user's PATH", p.display()),
            Step::RemoveFromPath(p) => format!("remove {} from the user's PATH", p.display()),
            Step::Record { file, .. } => format!("write {}", file.display()),
        }
    }
}

fn exe_name(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        let key = |p: &Path| {
            p.to_string_lossy()
                .replace('/', "\\")
                .trim_end_matches('\\')
                .to_lowercase()
        };
        key(a) == key(b)
    } else {
        a == b
    }
}

fn real(p: &Path) -> Option<PathBuf> {
    fs::canonicalize(p).ok().map(plain)
}

fn exists(p: &Path) -> bool {
    fs::symlink_metadata(p).is_ok()
}

impl Place {
    pub fn here() -> Place {
        let exe = std::env::current_exe().unwrap_or_default();
        let exe = real(&exe).unwrap_or(exe);
        let data = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home().join(".local/share"));
        let image = std::env::var_os("APPIMAGE")
            .zip(std::env::var_os("APPDIR"))
            .filter(|(_, dir)| exe.starts_with(real(Path::new(dir)).unwrap_or_default()))
            .map(|(image, _)| PathBuf::from(image));
        Place::new(exe, home(), data, image)
    }

    fn new(exe: PathBuf, home: PathBuf, data: PathBuf, image: Option<PathBuf>) -> Place {
        let record = data.join(APP_ID).join("cli.json");
        let kind = Place::kind(&exe, &record, image);
        Place {
            kind,
            exe,
            home,
            record,
        }
    }

    fn kind(exe: &Path, record: &Path, image: Option<PathBuf>) -> Kind {
        let dir = exe.parent().unwrap_or(Path::new(""));
        if cfg!(windows) {
            let has = |d: &Path| d.join("openfini.exe").is_file() && d.join("ofini.exe").is_file();
            if dir
                .file_name()
                .is_some_and(|n| n.eq_ignore_ascii_case("bin"))
            {
                if let Some(root) = dir.parent().filter(|r| has(r)) {
                    return Kind::Windows { root: root.into() };
                }
            }
            return if has(dir) {
                Kind::Windows { root: dir.into() }
            } else {
                Kind::Portable
            };
        }
        if dir.ends_with("Contents/MacOS") {
            if let Some(bundle) = dir.ancestors().nth(2) {
                return Kind::Mac {
                    bundle: bundle.into(),
                };
            }
        }
        if let Some(image) = image {
            return Kind::AppImage { image };
        }
        if let Some((image, _, files)) = read_record(record) {
            if files.iter().any(|f| real(f).as_deref() == Some(exe)) {
                return Kind::AppImage { image };
            }
        }
        if dir == Path::new("/usr/bin") && dir.join("openfini").is_file() {
            return Kind::Package;
        }
        Kind::Portable
    }

    /// The desktop app that belongs to this program.
    pub fn app(&self) -> Option<PathBuf> {
        let app = match &self.kind {
            Kind::Windows { root } => root.join("openfini.exe"),
            Kind::Mac { bundle } => bundle.clone(),
            Kind::Package => PathBuf::from("/usr/bin/openfini"),
            Kind::AppImage { image } => image.clone(),
            Kind::Portable => return None,
        };
        app.exists().then_some(app)
    }

    /// The folder of the two commands.
    fn dir(&self) -> PathBuf {
        match &self.kind {
            Kind::Windows { root } => root.join("bin"),
            Kind::Mac { .. } => MAC_DIR.into(),
            Kind::AppImage { .. } => self.home.join(".local/bin"),
            Kind::Package | Kind::Portable => {
                self.exe.parent().map(Path::to_path_buf).unwrap_or_default()
            }
        }
    }

    fn commands(&self) -> [PathBuf; 2] {
        NAMES.map(|n| self.dir().join(exe_name(n)))
    }

    /// Whether a file at one of our places is ours to replace or remove.
    fn ours(&self, p: &Path) -> bool {
        match &self.kind {
            // the bin folder inside the install folder is ours altogether
            Kind::Windows { .. } => true,
            Kind::Mac { .. } => {
                fs::read_link(p).is_ok_and(|t| t.ends_with("OpenFini.app/Contents/MacOS/ofini"))
            }
            Kind::AppImage { .. } => {
                read_record(&self.record).is_some_and(|(_, _, files)| files.iter().any(|f| f == p))
            }
            _ => false,
        }
    }

    /// Whether a command is there and runs this version.
    fn works(&self, p: &Path) -> bool {
        match &self.kind {
            Kind::Windows { root } => same_file(&root.join("ofini.exe"), p),
            Kind::Mac { bundle } => real(p) == real(&bundle.join("Contents/MacOS/ofini")),
            Kind::AppImage { .. } => p.is_file() && self.ours(p),
            _ => p.is_file(),
        }
    }

    /// macOS runs a freshly downloaded app from a random read-only place, and a disk image goes away: links to
    /// either would break.
    fn temporary(&self) -> bool {
        let Kind::Mac { bundle } = &self.kind else {
            return false;
        };
        bundle.starts_with("/Volumes") || bundle.to_string_lossy().contains("/AppTranslocation/")
    }

    fn state(&self, path: &SearchPath) -> &'static str {
        match self.kind {
            Kind::Package => return "managed",
            Kind::Portable => return "portable",
            _ => {}
        }
        let commands = self.commands();
        if commands.iter().any(|c| exists(c) && !self.ours(c)) {
            return "conflict";
        }
        if commands.iter().all(|c| !exists(c)) {
            return if self.temporary() { "move" } else { "missing" };
        }
        if matches!(self.kind, Kind::AppImage { .. }) {
            if let Some((image, version, _)) = read_record(&self.record) {
                let moved = matches!(&self.kind, Kind::AppImage { image: now } if *now != image);
                if version != VERSION || moved {
                    return "outdated";
                }
            }
        }
        // on Windows the PATH entry is part of the installation; elsewhere the folder is the system's business
        let reachable = !cfg!(windows) || path.has(&self.dir());
        if commands.iter().all(|c| self.works(c)) && reachable {
            "installed"
        } else {
            "broken"
        }
    }

    fn install(&self) -> Result<Vec<Step>, Failure> {
        let dir = self.dir();
        if !matches!(self.kind, Kind::Windows { .. }) {
            if let Some(c) = self.commands().iter().find(|c| exists(c) && !self.ours(c)) {
                return Err(Failure::new(
                    "conflict",
                    format!(
                        "{} belongs to something else. Remove it first.",
                        c.display()
                    ),
                ));
            }
        }
        let [ofini, openfini] = self.commands();
        Ok(match &self.kind {
            Kind::Windows { root } => {
                let from = root.join("ofini.exe");
                let mut steps = vec![Step::MakeDir(dir.clone())];
                for to in [ofini, openfini] {
                    if !same_file(&from, &to) {
                        steps.push(Step::Link {
                            from: from.clone(),
                            to,
                        });
                    }
                }
                steps.push(Step::AddToPath(dir));
                steps
            }
            Kind::Mac { bundle } => {
                if self.temporary() {
                    return Err(Failure::new(
                        "move",
                        "Move OpenFini to the Applications folder and start it from there first."
                            .into(),
                    ));
                }
                let target = bundle.join("Contents/MacOS/ofini");
                let mut steps = vec![Step::MakeDir(dir)];
                steps.extend([ofini, openfini].map(|link| Step::Symlink {
                    target: target.clone(),
                    link,
                }));
                steps
            }
            Kind::AppImage { image } => vec![
                Step::MakeDir(dir),
                // the record first: a copy without one would look like someone else's file
                Step::Record {
                    file: self.record.clone(),
                    text: json!({ "version": VERSION, "app": image, "files": [&ofini, &openfini] })
                        .to_string(),
                },
                Step::Copy {
                    from: self.exe.clone(),
                    to: ofini.clone(),
                },
                Step::Symlink {
                    target: "ofini".into(),
                    link: openfini,
                },
            ],
            Kind::Package => {
                return Err(Failure::new(
                    "managed",
                    "The commands belong to the installed package. Reinstall the package to repair them."
                        .into(),
                ))
            }
            Kind::Portable => {
                return Err(Failure::new(
                    "portable",
                    "This copy of ofini does not belong to an installed OpenFini app.".into(),
                ))
            }
        })
    }

    fn remove(&self) -> Result<Vec<Step>, Failure> {
        if matches!(self.kind, Kind::Package | Kind::Portable) {
            return self.install();
        }
        let mut steps: Vec<Step> = self
            .commands()
            .into_iter()
            .filter(|c| exists(c) && self.ours(c))
            .map(Step::Remove)
            .collect();
        match &self.kind {
            Kind::Windows { .. } => {
                steps.insert(0, Step::RemoveFromPath(self.dir()));
                steps.push(Step::RemoveEmptyDir(self.dir()));
            }
            Kind::AppImage { .. } if exists(&self.record) => {
                steps.push(Step::Remove(self.record.clone()));
            }
            _ => {}
        }
        Ok(steps)
    }

    fn status(&self) -> Value {
        let path = SearchPath::read();
        let state = self.state(&path);
        let dir = self.dir();
        let commands = self.commands();
        // another ofini that a terminal finds first
        let other = path
            .first(&exe_name("ofini"))
            .filter(|p| !commands.iter().any(|c| same_path(c, p)) && real(p) != real(&commands[0]));
        let system = matches!(&self.kind, Kind::Windows { .. }) && path.system_has(&dir);
        json!({
            "version": VERSION,
            "method": match self.kind {
                Kind::Windows { .. } if system => "msi",
                Kind::Windows { .. } => "windows",
                Kind::Mac { .. } => "macos",
                Kind::Package => "package",
                Kind::AppImage { .. } => "appimage",
                Kind::Portable => "portable",
            },
            "state": state,
            "dir": dir,
            "onPath": path.has(&dir),
            "commands": commands.iter().zip(NAMES).map(|(p, name)| json!({ "name": name, "path": p, "ok": self.works(p) })).collect::<Vec<_>>(),
            "app": self.app(),
            "other": other,
        })
    }
}

/// Whether two names show the same bytes.
fn same_file(a: &Path, b: &Path) -> bool {
    let size = |p: &Path| {
        fs::metadata(p)
            .ok()
            .filter(|m| m.is_file())
            .map(|m| m.len())
    };
    size(a).is_some() && size(a) == size(b) && fs::read(a).ok() == fs::read(b).ok()
}

/// The record of an AppImage's copies: the image, the version, the files.
fn read_record(file: &Path) -> Option<(PathBuf, String, Vec<PathBuf>)> {
    let v: Value = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    let files = v["files"].as_array()?;
    Some((
        v["app"].as_str()?.into(),
        v["version"].as_str()?.into(),
        files
            .iter()
            .filter_map(|f| f.as_str())
            .map(PathBuf::from)
            .collect(),
    ))
}

#[derive(Debug)]
struct Failure {
    code: &'static str,
    message: String,
}

impl Failure {
    fn new(code: &'static str, message: String) -> Failure {
        Failure { code, message }
    }
}

/// `status`, `install`, `repair` (the same), `remove`, or `refresh`: repairs only what an update of the app left
/// behind. The answer is the status afterwards, with the steps taken, or `error`.
pub fn run(action: &str, dry_run: bool) -> Value {
    let place = Place::here();
    let steps = match action {
        "status" => Ok(vec![]),
        "refresh" if place.state(&SearchPath::read()) != "outdated" => Ok(vec![]),
        "install" | "repair" | "refresh" => place.install(),
        "remove" => place.remove(),
        _ => Err(Failure::new("usage", format!("Unknown action “{action}”."))),
    };
    let done = steps.and_then(|steps| {
        if !dry_run {
            apply(&place, &steps)?;
        }
        Ok(steps)
    });
    let mut out = place.status();
    match done {
        Ok(steps) => out["steps"] = steps.iter().map(Step::text).collect(),
        Err(e) => out["error"] = json!({ "code": e.code, "message": e.message }),
    }
    out
}

fn apply(place: &Place, steps: &[Step]) -> Result<(), Failure> {
    for (i, step) in steps.iter().enumerate() {
        match apply_step(step) {
            Ok(()) => {}
            // /usr/local/bin usually belongs to the administrator: do the rest with the system's password dialog
            Err(e)
                if cfg!(target_os = "macos")
                    && e.kind() == io::ErrorKind::PermissionDenied
                    && matches!(place.kind, Kind::Mac { .. }) =>
            {
                return elevated(&steps[i..]);
            }
            Err(e) => {
                return Err(Failure::new(
                    "io",
                    format!("Could not {}: {e}", step.text()),
                ));
            }
        }
    }
    Ok(())
}

/// Deletes a file; a program that is running is moved out of the way instead (Windows does not delete it) and
/// removed the next time.
fn clear(p: &Path) -> io::Result<()> {
    if cfg!(windows) {
        if let Some(dir) = p.parent() {
            for old in fs::read_dir(dir).into_iter().flatten().flatten() {
                if old.path().extension().is_some_and(|e| e == "old") {
                    let _ = fs::remove_file(old.path());
                }
            }
        }
    }
    match fs::remove_file(p) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) if cfg!(windows) => {
            fs::rename(p, p.with_extension(format!("{}.old", std::process::id()))).map_err(|_| e)
        }
        r => r,
    }
}

fn apply_step(step: &Step) -> io::Result<()> {
    match step {
        Step::MakeDir(p) => fs::create_dir_all(p),
        Step::Link { from, to } => {
            clear(to)?;
            fs::hard_link(from, to).or_else(|_| fs::copy(from, to).map(|_| ()))
        }
        Step::Copy { from, to } => {
            let part = to.with_extension(format!("{}.part", std::process::id()));
            let r = fs::copy(from, &part).and_then(|_| {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    fs::set_permissions(&part, fs::Permissions::from_mode(0o755))?;
                }
                fs::rename(&part, to)
            });
            if r.is_err() {
                let _ = fs::remove_file(&part);
            }
            r
        }
        Step::Symlink { target, link } => {
            clear(link)?;
            #[cfg(unix)]
            return std::os::unix::fs::symlink(target, link);
            #[cfg(not(unix))]
            {
                let _ = target;
                Err(io::ErrorKind::Unsupported.into())
            }
        }
        Step::Remove(p) => clear(p),
        Step::RemoveEmptyDir(p) => {
            let _ = fs::remove_dir(p);
            Ok(())
        }
        Step::AddToPath(p) => {
            let system = user_path::system().unwrap_or_default();
            if user_path::read()?.is_some_and(|(user, _)| breaks_cmd(&system, &user, p)) {
                return Err(io::Error::other(
                    "the PATH is so long that cmd.exe would no longer find any of its programs; remove old entries first",
                ));
            }
            user_path::change(|raw| path_add(raw, p))
        }
        Step::RemoveFromPath(p) => user_path::change(|raw| path_remove(raw, p)),
        Step::Record { file, text } => {
            fs::create_dir_all(file.parent().unwrap_or(file))?;
            fs::write(file, text)
        }
    }
}

// ---- macOS: administrator rights through the system's dialog

fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// The steps as one shell command.
fn shell_script(steps: &[Step]) -> String {
    let q = |p: &Path| shell_quote(&p.to_string_lossy());
    steps
        .iter()
        .filter_map(|s| match s {
            Step::MakeDir(p) => Some(format!("/bin/mkdir -p {}", q(p))),
            Step::Symlink { target, link } => {
                Some(format!("/bin/ln -sfn {} {}", q(target), q(link)))
            }
            Step::Remove(p) => Some(format!("/bin/rm -f {}", q(p))),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join(" && ")
}

fn apple_script(shell: &str) -> String {
    let s = shell.replace('\\', r"\\").replace('"', "\\\"");
    format!("do shell script \"{s}\" with prompt \"OpenFini wants to change the command line tool in {MAC_DIR}.\" with administrator privileges")
}

fn elevated(steps: &[Step]) -> Result<(), Failure> {
    let out = std::process::Command::new("/usr/bin/osascript")
        .arg("-e")
        .arg(apple_script(&shell_script(steps)))
        .output()
        .map_err(|e| Failure::new("io", format!("osascript could not be started: {e}")))?;
    if out.status.success() {
        return Ok(());
    }
    let text = String::from_utf8_lossy(&out.stderr);
    Err(if text.contains("-128") {
        Failure::new("cancelled", "Cancelled.".into())
    } else {
        Failure::new("io", text.trim().to_string())
    })
}

// ---- PATH

/// The folders a new terminal searches, in order.
struct SearchPath {
    system: Vec<PathBuf>,
    user: Vec<PathBuf>,
}

fn split(raw: &str) -> Vec<PathBuf> {
    std::env::split_paths(&expand(raw))
        .filter(|p| !p.as_os_str().is_empty())
        .collect()
}

impl SearchPath {
    fn read() -> SearchPath {
        let env = std::env::var("PATH").unwrap_or_default();
        #[cfg(windows)]
        {
            // the registry, not this process: a program that was started before the installation has the old value
            let system = user_path::system().unwrap_or_default();
            let user = user_path::read().ok().flatten().unwrap_or_default().0;
            if system.is_empty() && user.is_empty() {
                return SearchPath {
                    system: vec![],
                    user: split(&env),
                };
            }
            SearchPath {
                system: split(&system),
                user: split(&user),
            }
        }
        #[cfg(not(windows))]
        {
            let mut system = vec![];
            if cfg!(target_os = "macos") {
                // an app started from the Finder has a short PATH; terminals add /etc/paths
                let files = fs::read_dir("/etc/paths.d")
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|e| e.path());
                for f in std::iter::once(PathBuf::from("/etc/paths")).chain(files) {
                    system.extend(
                        fs::read_to_string(f)
                            .unwrap_or_default()
                            .lines()
                            .map(PathBuf::from),
                    );
                }
            }
            SearchPath {
                system,
                user: split(&env),
            }
        }
    }

    fn has(&self, dir: &Path) -> bool {
        self.system_has(dir) || self.user.iter().any(|p| same_path(p, dir))
    }

    fn system_has(&self, dir: &Path) -> bool {
        self.system.iter().any(|p| same_path(p, dir))
    }

    fn first(&self, name: &str) -> Option<PathBuf> {
        self.system
            .iter()
            .chain(&self.user)
            .map(|d| d.join(name))
            .find(|p| p.is_file())
    }
}

/// `%NAME%` replaced on Windows, for comparing entries.
fn expand(raw: &str) -> String {
    if !cfg!(windows) {
        return raw.to_string();
    }
    let mut out = String::new();
    let mut rest = raw;
    while let Some(a) = rest.find('%') {
        out.push_str(&rest[..a]);
        let tail = &rest[a + 1..];
        match tail.find('%').map(|b| (&tail[..b], &tail[b + 1..])) {
            Some((name, after)) if !name.is_empty() && std::env::var(name).is_ok() => {
                out.push_str(&std::env::var(name).unwrap_or_default());
                rest = after;
            }
            _ => {
                out.push('%');
                rest = tail;
            }
        }
    }
    out + rest
}

fn is_entry(part: &str, dir: &Path) -> bool {
    let part = expand(part.trim().trim_matches('"'));
    !part.is_empty() && same_path(Path::new(&part), dir)
}

/// PATH with `dir` at the end; None when it is there already. Everything else stays byte for byte.
fn path_add(raw: &str, dir: &Path) -> Option<String> {
    if raw.split(';').any(|p| is_entry(p, dir)) {
        return None;
    }
    let sep = if raw.is_empty() || raw.ends_with(';') {
        ""
    } else {
        ";"
    };
    Some(format!("{raw}{sep}{}", dir.display()))
}

/// The longest PATH cmd.exe can use. With a longer one it does not find the programs in it.
const CMD_MAX: usize = 8191;

/// Whether adding `dir` is what pushes the PATH of a new terminal over the limit of cmd.exe.
fn breaks_cmd(system: &str, user: &str, dir: &Path) -> bool {
    let len = |user: &str| expand(&format!("{system};{user}")).encode_utf16().count();
    path_add(user, dir).is_some_and(|new| len(user) <= CMD_MAX && len(&new) > CMD_MAX)
}

/// PATH without `dir`; None when it is not there.
fn path_remove(raw: &str, dir: &Path) -> Option<String> {
    let kept: Vec<&str> = raw.split(';').filter(|p| !is_entry(p, dir)).collect();
    (kept.len() != raw.split(';').count()).then(|| kept.join(";"))
}

#[cfg(windows)]
mod user_path {
    //! The PATH of the user and of the computer in the registry. Values are read and written whole at their real
    //! length (NSIS, for one, cuts at 1024 or 8192 characters), and keep their type, so `%NAME%` entries survive.

    use super::*;
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    /// The longest value an environment variable can have.
    const MAX: usize = 32767;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain([0]).collect()
    }

    fn os(code: u32) -> io::Error {
        io::Error::from_raw_os_error(code as i32)
    }

    /// The text and type of a value; None when it does not exist.
    fn value(root: HKEY, key: &str) -> io::Result<Option<(String, u32)>> {
        let (key, name) = (wide(key), wide("Path"));
        let mut size = 0u32;
        let mut kind = 0u32;
        let mut buf: Vec<u16> = Vec::new();
        for _ in 0..5 {
            // SAFETY: `size` is the byte length of `buf`; all pointers outlive the call.
            let r = unsafe {
                RegGetValueW(
                    root,
                    key.as_ptr(),
                    name.as_ptr(),
                    RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND,
                    &mut kind,
                    if buf.is_empty() {
                        std::ptr::null_mut()
                    } else {
                        buf.as_mut_ptr().cast()
                    },
                    &mut size,
                )
            };
            match r {
                ERROR_FILE_NOT_FOUND => return Ok(None),
                ERROR_SUCCESS if !buf.is_empty() => {
                    let n = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
                    let s = String::from_utf16(&buf[..n])
                        .map_err(|_| io::Error::from(io::ErrorKind::InvalidData))?;
                    return Ok(Some((s, kind)));
                }
                // it may grow between the two calls
                ERROR_SUCCESS | ERROR_MORE_DATA => buf = vec![0; size as usize / 2 + 2],
                e => return Err(os(e)),
            }
            size = (buf.len() * 2) as u32;
        }
        Err(io::ErrorKind::Interrupted.into())
    }

    pub fn read() -> io::Result<Option<(String, u32)>> {
        value(HKEY_CURRENT_USER, "Environment")
    }

    pub fn system() -> Option<String> {
        let key = r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment";
        value(HKEY_LOCAL_MACHINE, key).ok().flatten().map(|v| v.0)
    }

    /// Changes the user's PATH, or leaves it alone when `f` returns None or it cannot be read.
    pub fn change(f: impl Fn(&str) -> Option<String>) -> io::Result<()> {
        let (old, kind) = read()?.unwrap_or((String::new(), REG_EXPAND_SZ));
        let Some(new) = f(&old) else {
            return Ok(());
        };
        let data = wide(&new);
        if data.len() > MAX {
            return Err(io::Error::other("the PATH of this user is full"));
        }
        let (key, name) = (wide("Environment"), wide("Path"));
        // SAFETY: `data` is NUL-terminated and its byte length is passed.
        let r = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                key.as_ptr(),
                name.as_ptr(),
                kind,
                data.as_ptr().cast(),
                (data.len() * 2) as u32,
            )
        };
        if r != ERROR_SUCCESS {
            return Err(os(r));
        }
        // tells the Explorer, so terminals it starts from now on have the new value
        let what = wide("Environment");
        // SAFETY: `what` outlives the call, which waits at most a second per window.
        unsafe {
            SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SETTINGCHANGE,
                0,
                what.as_ptr() as isize,
                SMTO_ABORTIFHUNG,
                1000,
                std::ptr::null_mut(),
            )
        };
        Ok(())
    }
}

#[cfg(not(windows))]
mod user_path {
    pub fn read() -> std::io::Result<Option<(String, u32)>> {
        Ok(None)
    }

    pub fn system() -> Option<String> {
        None
    }

    pub fn change(_: impl Fn(&str) -> Option<String>) -> std::io::Result<()> {
        Err(std::io::ErrorKind::Unsupported.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Temp {
            let dir =
                std::env::temp_dir().join(format!("ofini setup ü {name} {}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Temp(real(&dir).unwrap())
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// Carries out file steps only: tests never touch the PATH of the computer they run on.
    fn files_only(steps: Vec<Step>) {
        for s in steps {
            if !matches!(s, Step::AddToPath(_) | Step::RemoveFromPath(_)) {
                apply_step(&s).unwrap();
            }
        }
    }

    #[test]
    fn path_entries_are_added_once_and_removed_exactly() {
        let dir = Path::new(r"C:\Users\Jörg K\AppData\Local\OpenFini\bin");
        let raw = r"%USERPROFILE%\bin;C:\Tools;;D:\x\";
        let added = path_add(raw, dir).unwrap();
        assert_eq!(added, format!("{raw};{}", dir.display()));
        assert_eq!(path_add(&added, dir), None);
        assert_eq!(path_remove(&added, dir).unwrap(), raw);
        assert_eq!(path_remove(raw, dir), None);
        assert_eq!(path_add("", dir).unwrap(), dir.display().to_string());
        assert_eq!(path_add("a;", dir).unwrap(), format!("a;{}", dir.display()));
        // the app's folder itself is another entry
        assert_eq!(
            path_remove(r"C:\Users\Jörg K\AppData\Local\OpenFini", dir),
            None
        );
    }

    #[test]
    fn long_paths_are_not_cut() {
        let dir = Path::new(r"C:\OpenFini\bin");
        let raw = (0..900)
            .map(|i| format!(r"C:\Program Files\Tool {i}\bin"))
            .collect::<Vec<_>>()
            .join(";");
        assert!(raw.len() > 20_000);
        let added = path_add(&raw, dir).unwrap();
        assert!(added.starts_with(&raw));
        assert_eq!(path_remove(&added, dir).unwrap(), raw);
    }

    #[cfg(windows)]
    #[test]
    fn windows_compares_entries_like_windows() {
        let dir = Path::new(r"C:\OpenFini\bin");
        for same in [
            r"c:\openfini\BIN\",
            "\"C:\\OpenFini\\bin\"",
            "C:/OpenFini/bin",
            r"%SystemDrive%\OpenFini\bin",
        ] {
            assert_eq!(path_add(same, dir), None, "{same}");
        }
        assert_eq!(expand("100%;%NO_SUCH_NAME_X%"), "100%;%NO_SUCH_NAME_X%");
    }

    #[cfg(windows)]
    #[test]
    fn windows_install_upgrade_and_remove() {
        let t = Temp::new("win");
        let root = t.0.join("OpenFini");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("openfini.exe"), "app").unwrap();
        fs::write(root.join("ofini.exe"), "cli 1").unwrap();
        let place = |exe: PathBuf| Place::new(exe, t.0.clone(), t.0.clone(), None);
        let p = place(root.join("ofini.exe"));
        assert_eq!(p.kind, Kind::Windows { root: root.clone() });
        assert_eq!(p.app(), Some(root.join("openfini.exe")));
        let none = SearchPath {
            system: vec![],
            user: vec![],
        };
        let with = SearchPath {
            system: vec![],
            user: vec![root.join("bin")],
        };
        assert_eq!(p.state(&none), "missing");
        let steps = p.install().unwrap();
        assert_eq!(steps.last(), Some(&Step::AddToPath(root.join("bin"))));
        files_only(steps);
        assert_eq!(p.state(&with), "installed");
        assert_eq!(p.state(&none), "broken");
        // seen from the command itself
        assert_eq!(place(root.join(r"bin\openfini.exe")).kind, p.kind);
        // an upgrade replaces ofini.exe; installing again catches up and is otherwise idle
        fs::remove_file(root.join("ofini.exe")).unwrap();
        fs::write(root.join("ofini.exe"), "cli 2").unwrap();
        assert_eq!(p.state(&with), "broken");
        files_only(p.install().unwrap());
        assert_eq!(
            fs::read_to_string(root.join(r"bin\openfini.exe")).unwrap(),
            "cli 2"
        );
        assert_eq!(p.install().unwrap().len(), 2);
        let steps = p.remove().unwrap();
        assert_eq!(steps[0], Step::RemoveFromPath(root.join("bin")));
        files_only(steps);
        assert!(!root.join("bin").exists());
        assert!(root.join("ofini.exe").exists());
    }

    #[cfg(unix)]
    #[test]
    fn an_appimage_copies_itself_and_leaves_other_files_alone() {
        let t = Temp::new("appimage");
        let exe = t.0.join("mount/usr/bin/ofini");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, "cli").unwrap();
        let image = t.0.join("OpenFini.AppImage");
        fs::write(&image, "image").unwrap();
        let place = |exe: &Path, image: Option<PathBuf>| {
            Place::new(exe.into(), t.0.clone(), t.0.join("data"), image)
        };
        let p = place(&exe, Some(image.clone()));
        let path = SearchPath {
            system: vec![],
            user: vec![],
        };
        assert_eq!(p.state(&path), "missing");
        files_only(p.install().unwrap());
        assert_eq!(p.state(&path), "installed");
        let bin = t.0.join(".local/bin");
        assert_eq!(fs::read_to_string(bin.join("openfini")).unwrap(), "cli");
        // the copy knows its app without the image being mounted
        let copy = place(&real(&bin.join("openfini")).unwrap(), None);
        assert_eq!(copy.app(), Some(image));
        // another version left it behind
        let old = fs::read_to_string(&p.record)
            .unwrap()
            .replace(VERSION, "0.0.1");
        fs::write(&p.record, old).unwrap();
        assert_eq!(p.state(&path), "outdated");
        files_only(p.remove().unwrap());
        assert!(
            !exists(&bin.join("ofini")) && !exists(&bin.join("openfini")) && !exists(&p.record)
        );
        // someone else's ofini
        fs::write(bin.join("ofini"), "other").unwrap();
        assert_eq!(p.state(&path), "conflict");
        assert_eq!(p.install().unwrap_err().code, "conflict");
        assert!(p.remove().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn mac_links_need_an_app_that_stays() {
        let place =
            |exe: &str| Place::new(exe.into(), "/Users/x".into(), "/Users/x/data".into(), None);
        let p = place("/Volumes/OpenFini/OpenFini.app/Contents/MacOS/ofini");
        assert_eq!(
            p.kind,
            Kind::Mac {
                bundle: "/Volumes/OpenFini/OpenFini.app".into()
            }
        );
        assert!(p.temporary());
        assert!(place(
            "/private/var/folders/a/AppTranslocation/B/d/OpenFini.app/Contents/MacOS/ofini"
        )
        .temporary());
        assert!(!place("/Applications/OpenFini.app/Contents/MacOS/ofini").temporary());
    }

    #[test]
    fn the_administrator_script_quotes_paths() {
        let steps = [
            Step::MakeDir("/usr/local/bin".into()),
            Step::Symlink {
                target: "/Users/o'k \"x\"/OpenFini.app/Contents/MacOS/ofini".into(),
                link: "/usr/local/bin/ofini".into(),
            },
        ];
        let sh = shell_script(&steps);
        assert_eq!(
            sh,
            r#"/bin/mkdir -p '/usr/local/bin' && /bin/ln -sfn '/Users/o'\''k "x"/OpenFini.app/Contents/MacOS/ofini' '/usr/local/bin/ofini'"#
        );
        assert!(apple_script(&sh).contains(r#"'/Users/o'\\''k \"x\"/OpenFini"#));
    }

    #[test]
    fn an_entry_that_breaks_cmd_is_refused() {
        let dir = Path::new(r"C:\Apps\OpenFini\bin");
        let user = |n: usize| "x".repeat(n);
        assert!(!breaks_cmd("sys", &user(7000), dir));
        assert!(breaks_cmd("sys", &user(8180), dir));
        assert!(
            !breaks_cmd("sys", &user(9000), dir),
            "it was too long before"
        );
        let there = format!("{};{}", user(8160), dir.display());
        assert!(!breaks_cmd("sys", &there, dir), "nothing to add");
    }
}
