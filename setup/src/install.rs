//! What the setup does: it unpacks the installer it carries, runs it silently and tells the window how far it is. Copying,
//! registry, shortcuts and removal stay in the tested NSIS script (src-tauri/windows/installer.nsi).

use crate::payload::{self, Fault, Payload};
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::SystemTime;
use windows::core::{w, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WPARAM};
use windows::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, FILE_SHARE_READ};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Registry::{RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, RRF_RT_REG_SZ};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_APP};

/// From the installer: the number of the step it starts (OPENFINI_STEP in installer.nsi).
pub const WM_STEP: u32 = WM_APP + 2;
/// From the worker: how much is unpacked, in thousandths.
pub const WM_UNPACK: u32 = WM_APP + 3;
/// From the worker: it is over; lparam is a boxed `Outcome`.
pub const WM_OVER: u32 = WM_APP + 4;

const KEY: PCWSTR = w!("Software\\OpenFini contributors\\OpenFini");
const UNINSTALL: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OpenFini");
pub const APP: &str = "openfini.exe";
const REMOVER: &str = "uninstall.exe";
/// The copy of this program that stays with the app and removes it.
pub const OWN: &str = "openfini-setup.exe";
/// Everything the installer puts into the folder (a test compares it with tauri.conf.json).
const OURS: [&str; 5] = [APP, "ofini.exe", "ofini-doc.ico", OWN, REMOVER];

/// The steps the installer reports.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Step {
    Unpack,
    CheckWebView,
    LoadWebView,
    InstallWebView,
    CloseApp,
    Copy,
    FileTypes,
    StartMenu,
    Terminal,
}

impl Step {
    pub fn from_number(n: usize) -> Option<Self> {
        use Step::*;
        Some(match n {
            1 => CheckWebView,
            2 => LoadWebView,
            3 => InstallWebView,
            4 => CloseApp,
            5 => Copy,
            6 => FileTypes,
            7 => StartMenu,
            8 => Terminal,
            _ => return None,
        })
    }
    /// Which part of the whole line belongs to the step.
    pub fn part(self) -> (f32, f32) {
        use Step::*;
        match self {
            Unpack => (0.0, 0.18),
            CheckWebView => (0.18, 0.19),
            LoadWebView => (0.19, 0.24),
            InstallWebView => (0.24, 0.29),
            CloseApp => (0.29, 0.3),
            Copy => (0.3, 0.85),
            FileTypes => (0.85, 0.9),
            StartMenu => (0.9, 0.94),
            Terminal => (0.94, 1.0),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Problem {
    Canceled(Left),
    /// the file is not complete
    Damaged,
    /// folder, needed and free bytes
    NoSpace(PathBuf, u64, u64),
    NotWritable(PathBuf),
    /// an installation of the MSI package, which only Windows removes
    Msi,
    WebViewLoad,
    WebViewInstall,
    AppRuns,
    /// a file could not be written or deleted
    Files(PathBuf, Left),
    Other(Left),
}

/// What a fault in the middle left behind.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Left {
    /// it stopped before a file was changed
    Nothing,
    /// a new installation: its files are deleted again
    Undone,
    /// an update that has replaced some files, or a removal that has deleted some
    Unfinished,
}
impl Problem {
    /// Found before anything started, so the line has not begun either.
    pub fn before_the_start(&self) -> bool {
        matches!(self, Problem::NoSpace(..) | Problem::NotWritable(_) | Problem::Msi)
    }
}

/// What the worker found out; the technical side is in the log.
pub struct Outcome {
    pub problem: Option<Problem>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Choices {
    /// open .ofini files, "Open with", folder menu, start menu, desktop, terminal
    pub on: [bool; 6],
}
const NAMES: [&str; 6] = ["ASSOC", "OPENWITH", "FOLDERMENU", "STARTMENU", "DESKTOP", "CLI"];
const VALUES: [PCWSTR; 6] = [w!("AssocOfini"), w!("OpenWith"), w!("FolderMenu"), w!("StartMenu"), w!("DesktopShortcut"), w!("Cli")];

/// What is installed already.
#[derive(Clone, Default, Debug)]
pub struct Found {
    pub version: Option<String>,
    pub folder: Option<PathBuf>,
}

fn text_value(root: HKEY, key: PCWSTR, name: PCWSTR) -> Option<String> {
    let mut buffer = [0u16; 1024];
    let mut size = size_of_val(&buffer) as u32;
    unsafe { RegGetValueW(root, key, name, RRF_RT_REG_SZ, None, Some(buffer.as_mut_ptr() as _), Some(&mut size)) }.ok().ok()?;
    let long = buffer.iter().position(|c| *c == 0).unwrap_or(0);
    (long > 0).then(|| String::from_utf16_lossy(&buffer[..long]))
}

pub fn found() -> Found {
    let folder = text_value(HKEY_CURRENT_USER, KEY, PCWSTR::null()).map(PathBuf::from);
    let version = text_value(HKEY_CURRENT_USER, UNINSTALL, w!("DisplayVersion"));
    let there = folder.as_ref().is_some_and(|f| f.join(APP).is_file());
    Found { version: version.filter(|_| there), folder }
}

/// The choices of the last installation, or the defaults.
pub fn remembered() -> Choices {
    let mut on = [true, true, true, true, false, true];
    for (value, name) in on.iter_mut().zip(VALUES) {
        if let Some(v) = text_value(HKEY_CURRENT_USER, KEY, name) {
            *value = v == "1";
        }
    }
    Choices { on }
}

pub fn default_folder() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map_or_else(|| PathBuf::from("C:\\"), PathBuf::from).join("OpenFini")
}

/// The MSI package registers itself for the whole computer under a number.
fn msi_installed() -> bool {
    unsafe {
        let mut root = HKEY::default();
        if RegOpenKeyExW(HKEY_LOCAL_MACHINE, w!("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall"), None, KEY_READ, &mut root).is_err() {
            return false;
        }
        let mut there = false;
        for i in 0.. {
            let (mut name, mut long) = ([0u16; 256], 256u32);
            if RegEnumKeyExW(root, i, Some(PWSTR(name.as_mut_ptr())), &mut long, None, None, None, None).is_err() {
                break;
            }
            let key = PCWSTR(name.as_ptr());
            let is = |v: PCWSTR, want: &str| text_value(root, key, v).as_deref() == Some(want);
            if is(w!("DisplayName"), "OpenFini") && is(w!("Publisher"), "OpenFini contributors") {
                there = true;
                break;
            }
        }
        let _ = RegCloseKey(root);
        there
    }
}

/// Is the app of this folder open?
pub fn app_runs(folder: &Path) -> bool {
    let want = folder.join(APP);
    unsafe {
        let Ok(all) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return false };
        let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(all, &mut entry).is_ok();
        let mut runs = false;
        while more && !runs {
            let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(0);
            if String::from_utf16_lossy(&entry.szExeFile[..end]).eq_ignore_ascii_case(APP) {
                if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, entry.th32ProcessID) {
                    let (mut path, mut long) = ([0u16; 1024], 1024u32);
                    if QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(path.as_mut_ptr()), &mut long).is_ok() {
                        let path = PathBuf::from(OsString::from_wide(&path[..long as usize]));
                        runs = path.as_os_str().eq_ignore_ascii_case(want.as_os_str());
                    }
                    let _ = CloseHandle(process);
                }
            }
            more = Process32NextW(all, &mut entry).is_ok();
        }
        let _ = CloseHandle(all);
        runs
    }
}

fn free_space(folder: &Path) -> Option<u64> {
    let there = folder.ancestors().find(|p| p.is_dir())?;
    let mut free = 0;
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(there.as_os_str()), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

/// Looks before anything changes: is there room, and may this person write there?
fn look(folder: &Path, need: u64) -> Result<(), Problem> {
    if !folder.is_absolute() {
        return Err(Problem::NotWritable(folder.into()));
    }
    if let Some(free) = free_space(folder) {
        if free < need {
            return Err(Problem::NoSpace(folder.into(), need, free));
        }
    }
    let new: Vec<&Path> = folder.ancestors().take_while(|p| !p.exists()).collect();
    let probe = folder.join(format!("openfini-{}.tmp", std::process::id()));
    let ok = fs::create_dir_all(folder).is_ok() && OpenOptions::new().write(true).create_new(true).open(&probe).is_ok();
    let _ = fs::remove_file(&probe);
    // leave nothing behind when the installation does not come to it
    for p in new {
        let _ = fs::remove_dir(p);
    }
    if ok { Ok(()) } else { Err(Problem::NotWritable(folder.into())) }
}

/// A folder of our own for the unpacked installer; it goes away with everything in it.
pub struct Workplace(pub PathBuf);
impl Workplace {
    pub fn new() -> io::Result<Self> {
        let dir = std::env::temp_dir().join(format!("openfini-setup-{}", payload::random_name()?));
        fs::create_dir(&dir)?;
        Ok(Self(dir))
    }
    /// Deletes the folder. That works only when the installer in it has ended, so this waits for its end too.
    fn clear(&self, tries: u32) {
        for _ in 0..tries {
            if fs::remove_dir_all(&self.0).is_ok() || !self.0.exists() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
}
impl Drop for Workplace {
    fn drop(&mut self) {
        self.clear(20);
    }
}

/// What happened, for people who look for the reason: "Show details" opens it, and it stays after a crash.
pub fn log_file() -> PathBuf {
    std::env::temp_dir().join("OpenFini-setup.log")
}
pub fn log(text: &str) {
    if let Ok(mut f) = OpenOptions::new().append(true).create(true).open(log_file()) {
        let t = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
        let _ = write!(f, "{:04}-{:02}-{:02} {:02}:{:02}:{:02}  {text}\r\n", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
    }
}

/// Tells the window program that a guard watches it, and where to leave a sign that the installer was started.
const GUARDED: &str = "OPENFINI_SETUP_GUARD";
const STARTED: &str = "started";
/// The window could not open.
pub const NO_WINDOW: i32 = 3;
static SIGN: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Am I the window program? Called once, before anything else is started: programs we start must not get the variable.
pub fn guarded() -> bool {
    let dir = std::env::var_os(GUARDED).map(PathBuf::from);
    std::env::remove_var(GUARDED);
    match dir.filter(|d| d.is_dir()) {
        Some(d) => SIGN.set(d.join(STARTED)).is_ok(),
        None => false,
    }
}
/// From here on files may change.
fn sign() {
    if let Some(f) = SIGN.get() {
        let _ = fs::write(f, "");
    }
}

/// Runs the window as a program of its own and stays behind it. When it cannot open or breaks down, the installation goes on
/// without it: before the installer was started with its ordinary pages; after that it ends by itself, and only when the
/// result is not complete the ordinary pages come. `plain` shows them; `complete` looks at the result.
pub fn guard(arguments: &str, complete: impl Fn() -> bool, plain: impl Fn() -> i32) -> i32 {
    let _ = fs::remove_file(log_file());
    log(&format!("start: {arguments}"));
    let run = || -> io::Result<(i32, Workplace)> {
        let place = Workplace::new()?;
        let mut child = Command::new(std::env::current_exe()?).raw_arg(arguments).env(GUARDED, &place.0).spawn()?;
        // the window may come to the front, as this program could
        let _ = unsafe { windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(child.id()) };
        Ok((child.wait()?.code().unwrap_or(NO_WINDOW), place))
    };
    let (code, place) = match run() {
        Ok(r) => r,
        Err(e) => {
            log(&format!("the window program did not start: {e}"));
            return plain();
        }
    };
    if (0..NO_WINDOW).contains(&code) {
        log(&format!("end: {code}"));
        return code;
    }
    let started = place.0.join(STARTED).exists();
    log(&format!("the window broke down with {code:#x}; the installer was {}", if started { "running and ends without it" } else { "not started" }));
    if started {
        wait_for_installer();
        // removing leaves no folder of ours to wait for
        for _ in 0..100 {
            if complete() {
                log("everything is complete");
                return 0;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
    log("going on with the ordinary pages");
    plain()
}

/// The folders of a broken window program can be deleted as soon as the installer in them has ended.
fn wait_for_installer() {
    let Ok(all) = fs::read_dir(std::env::temp_dir()) else { return };
    for e in all.flatten() {
        if e.file_name().to_string_lossy().starts_with("openfini-setup-") && e.path().join(INNER).is_file() {
            Workplace(e.path()).clear(6000);
        }
    }
}
/// Does the folder hold the version that was to be installed?
pub fn complete(p: &Payload, folder: &Path) -> bool {
    [APP, REMOVER].iter().all(|n| folder.join(n).is_file()) && text_value(HKEY_CURRENT_USER, UNINSTALL, w!("DisplayVersion")).as_deref() == Some(&p.version)
}
const INNER: &str = "OpenFini-setup.exe";

/// The installer, unpacked, checked, and kept open so that nobody can put another file in its place before it runs.
struct Installer {
    path: PathBuf,
    _hold: File,
    _place: Workplace,
}

fn unpack(p: &Payload, told: impl FnMut(f32) -> bool) -> Result<Installer, Fault> {
    let place = Workplace::new()?;
    let path = place.0.join(INNER);
    payload::unpack(p, &std::env::current_exe()?, &path, told)?;
    let mut hold = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ.0).open(&path)?;
    // between writing and holding it could have been changed: check what is held now
    if !payload::same(p, &mut hold)? {
        return Err(Fault::Damaged);
    }
    Ok(Installer { path, _hold: hold, _place: place })
}

/// Exactly what the installer did without this window, with the same arguments and the same exit code: `/S`, and the
/// ordinary pages when our window cannot open.
pub fn plainly(p: &Payload, arguments: &str) -> i32 {
    let done = unpack(p, |_| true).map(|i| Command::new(&i.path).raw_arg(arguments).status());
    match done {
        Ok(Ok(status)) => status.code().unwrap_or(2),
        _ => 2,
    }
}

pub struct Order {
    pub folder: PathBuf,
    /// None: an update of the app itself, which keeps what was chosen before
    pub choices: Option<Choices>,
    /// the arguments of the updater, without /P
    pub arguments: String,
}

/// The arguments for the installer. /ARGS takes the rest of the line and /D= must be the last, so ours come first.
fn installer_arguments(o: &Order, window: isize) -> String {
    let mut line = format!("/S /OFWINDOW={window}");
    if let Some(c) = &o.choices {
        for (name, on) in NAMES.iter().zip(c.on) {
            line += &format!(" /{name}={}", on as u8);
        }
    }
    if !o.arguments.is_empty() {
        line += " ";
        line += &o.arguments;
    }
    if o.choices.is_some() {
        // without quotation marks, also with spaces: this is how NSIS wants it
        line += &format!(" /D={}", o.folder.display());
    }
    line
}

fn tell(window: isize, message: u32, w: usize, l: isize) {
    let _ = unsafe { PostMessageW(Some(HWND(window as _)), message, WPARAM(w), LPARAM(l)) };
}

/// What went wrong, from the last message of the installer.
pub static LAST_STEP: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
pub static CANCEL: AtomicBool = AtomicBool::new(false);

fn work(p: &Payload, o: &Order, window: isize) -> Result<(), (Problem, String)> {
    let plain = |x: Problem| (x.clone(), format!("{x:?}"));
    if o.choices.is_some() && msi_installed() {
        return Err(plain(Problem::Msi));
    }
    let temp = std::env::temp_dir();
    // room for a new copy beside the old one, and for the unpacked installer
    look(&o.folder, p.installed + p.installed / 10).map_err(plain)?;
    if free_space(&temp).is_some_and(|free| free < p.length + (1 << 20)) {
        return Err(plain(Problem::NoSpace(temp.clone(), p.length + (1 << 20), free_space(&temp).unwrap_or(0))));
    }
    let installer = unpack(p, |done| {
        tell(window, WM_UNPACK, (done * 1000.0) as usize, 0);
        !CANCEL.load(Ordering::Relaxed)
    })
    .map_err(|f| match f {
        Fault::Canceled => plain(Problem::Canceled(Left::Nothing)),
        Fault::Damaged => plain(Problem::Damaged),
        Fault::Disk(e) => (Problem::NotWritable(temp.clone()), format!("unpacking into {}: {e}", temp.display())),
    })?;
    let line = installer_arguments(o, window);
    // only what this installation brings is ever taken away again
    let new = OURS.iter().all(|n| !o.folder.join(n).exists());
    sign();
    let status = Command::new(&installer.path).raw_arg(&line).status();
    let step = LAST_STEP.load(Ordering::SeqCst);
    let details = format!("installer {line}\r\nended with {status:?}\r\nlast step {step}");
    if status.as_ref().is_ok_and(|s| s.success()) && o.folder.join(APP).is_file() {
        return Ok(());
    }
    let left = match step {
        0..=4 | 101 | 102 => Left::Nothing,
        _ if new && undo(&o.folder) => Left::Undone,
        _ => Left::Unfinished,
    };
    let problem = match step {
        0..=6 if CANCEL.load(Ordering::Relaxed) => Problem::Canceled(left),
        101 => Problem::WebViewLoad,
        102 => Problem::WebViewInstall,
        103 => Problem::Files(o.folder.clone(), left),
        4 => Problem::AppRuns,
        _ => Problem::Other(left),
    };
    Err((problem, details))
}

/// Takes a new installation that stopped in the middle away again. True when nothing of it is left.
fn undo(folder: &Path) -> bool {
    if folder.join(REMOVER).is_file() {
        let line = format!("/S _?={}", folder.display());
        let _ = Command::new(folder.join(REMOVER)).raw_arg(line).current_dir(std::env::temp_dir()).status();
    }
    delete(folder, &OURS)
}

/// Deletes files and then the folder if it is empty. A program that has just ended can stay locked for a moment, by
/// Windows or a virus scanner, so this tries for up to five seconds. True when the files are gone.
fn delete(folder: &Path, names: &[&str]) -> bool {
    let mut left: Vec<PathBuf> = names.iter().map(|n| folder.join(n)).collect();
    for i in 0..50 {
        if i > 0 {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        left.retain(|f| fs::remove_file(f).is_err() && f.exists());
        if left.is_empty() {
            break;
        }
    }
    for f in &left {
        log(&format!("still there: {}", f.display()));
    }
    let _ = fs::remove_dir(folder);
    left.is_empty()
}

fn finish(window: isize, r: Result<(), (Problem, String)>) {
    let outcome = match r {
        Ok(()) => Outcome { problem: None },
        Err((p, details)) => {
            log(&format!("{p:?}\r\n{details}"));
            Outcome { problem: Some(p) }
        }
    };
    tell(window, WM_OVER, 0, Box::into_raw(Box::new(outcome)) as isize);
}

pub fn start(p: Payload, o: Order, window: isize) {
    LAST_STEP.store(0, Ordering::SeqCst);
    CANCEL.store(false, Ordering::SeqCst);
    std::thread::spawn(move || finish(window, work(&p, &o, window)));
}

/// Windows cannot delete a running program, so the copy beside the app starts one in the temporary folder.
pub fn hand_over(folder: &Path) -> io::Result<()> {
    let dir = std::env::temp_dir().join("openfini-remove");
    fs::create_dir_all(&dir)?;
    let copy = dir.join(format!("openfini-setup-{}.exe", std::process::id()));
    // copies of earlier removals
    for old in fs::read_dir(&dir)?.flatten() {
        let _ = fs::remove_file(old.path());
    }
    fs::copy(std::env::current_exe()?, &copy)?;
    Command::new(&copy).arg("/uninstall-from").arg(folder).current_dir(std::env::temp_dir()).spawn()?;
    Ok(())
}

/// Older setups start the registered uninstaller themselves, with `_?=` and the folder: they get the plain one.
pub fn plain_uninstall(folder: &Path, arguments: &str) -> i32 {
    Command::new(folder.join(REMOVER)).raw_arg(arguments).status().ok().and_then(|s| s.code()).unwrap_or(2)
}

pub fn remove(folder: PathBuf, delete_data: bool, window: isize) {
    LAST_STEP.store(0, Ordering::SeqCst);
    CANCEL.store(false, Ordering::SeqCst);
    std::thread::spawn(move || {
        let line = format!("/S /OFWINDOW={window} /DELETEAPPDATA={} _?={}", delete_data as u8, folder.display());
        sign();
        let status = Command::new(folder.join(REMOVER)).raw_arg(&line).current_dir(std::env::temp_dir()).status();
        let ok = status.as_ref().is_ok_and(|s| s.success()) && !folder.join(APP).exists();
        if ok {
            // with _?= the uninstaller waits for its end, and cannot delete itself
            delete(&folder, &[REMOVER, OWN]);
        }
        let step = LAST_STEP.load(Ordering::SeqCst);
        let details = format!("uninstaller {line}\r\nended with {status:?}\r\nlast step {step}");
        finish(window, if ok { Ok(()) } else { Err((if step == 4 { Problem::AppRuns } else { Problem::Files(folder, Left::Unfinished) }, details)) });
    });
}

/// How many bytes of the program are in the folder, not counting files that were there before the copying began.
pub struct Watch {
    folder: PathBuf,
    before: Vec<(OsString, SystemTime)>,
}
impl Watch {
    pub fn new(folder: &Path) -> Self {
        let before = files(folder).into_iter().map(|(n, _, t)| (n, t)).collect();
        Self { folder: folder.into(), before }
    }
    pub fn bytes(&self) -> u64 {
        files(&self.folder).into_iter().filter(|(n, _, t)| !self.before.iter().any(|(b, old)| b == n && old == t)).map(|f| f.1).sum()
    }
}
fn files(folder: &Path) -> Vec<(OsString, u64, SystemTime)> {
    let Ok(all) = fs::read_dir(folder) else { return Vec::new() };
    // metadata by path: the listing of a folder shows the size of an open file late
    all.flatten()
        .filter_map(|e| {
            let m = fs::metadata(e.path()).ok().filter(|m| m.is_file())?;
            Some((e.file_name(), m.len(), m.modified().ok()?))
        })
        .collect()
}

/// The part of the command line after the program, as it was typed.
pub fn tail(line: &str) -> &str {
    let rest = match line.strip_prefix('"') {
        Some(r) => r.split_once('"').map_or("", |x| x.1),
        None => line.find([' ', '\t']).map_or("", |i| &line[i..]),
    };
    rest.trim()
}

/// Takes one option out, but not from /ARGS and /D=, whose text belongs to somebody else.
pub fn without(arguments: &str, option: &str) -> String {
    let end = ["/ARGS", "/D="].iter().filter_map(|o| arguments.find(o)).min().unwrap_or(arguments.len());
    let own: Vec<&str> = arguments[..end].split_whitespace().filter(|a| *a != option).collect();
    [own.join(" "), arguments[end..].to_string()].join(" ").trim().to_string()
}

/// The folder of `/D=`, which NSIS wants last and without quotation marks.
pub fn asked_folder(arguments: &str) -> Option<PathBuf> {
    let end = arguments.find("/ARGS").unwrap_or(arguments.len());
    arguments[..end].split_once("/D=").map(|x| PathBuf::from(x.1.trim())).filter(|p| p.is_absolute())
}

pub fn has(arguments: &str, option: &str) -> bool {
    let end = ["/ARGS", "/D="].iter().filter_map(|o| arguments.find(o)).min().unwrap_or(arguments.len());
    arguments[..end].split_whitespace().any(|a| a == option)
}

/// Compares versions like 1.4.0 and 1.4.0-beta.5; None when one is not a version.
pub fn compare(a: &str, b: &str) -> Option<std::cmp::Ordering> {
    use std::cmp::Ordering::*;
    let read = |v: &str| -> Option<(Vec<u64>, Vec<String>)> {
        let v = v.split('+').next()?;
        let (core, pre) = v.split_once('-').unwrap_or((v, ""));
        let core: Option<Vec<u64>> = core.split('.').map(|n| n.parse().ok()).collect();
        Some((core?, pre.split('.').filter(|s| !s.is_empty()).map(str::to_string).collect()))
    };
    let ((ca, pa), (cb, pb)) = (read(a)?, read(b)?);
    let core = ca.cmp(&cb);
    if core != Equal || pa.is_empty() || pb.is_empty() {
        return Some(core.then(pa.is_empty().cmp(&pb.is_empty())));
    }
    for (x, y) in pa.iter().zip(&pb) {
        let o = match (x.parse::<u64>(), y.parse::<u64>()) {
            (Ok(x), Ok(y)) => x.cmp(&y),
            (Ok(_), Err(_)) => Less,
            (Err(_), Ok(_)) => Greater,
            _ => x.cmp(y),
        };
        if o != Equal {
            return Some(o);
        }
    }
    Some(pa.len().cmp(&pb.len()))
}

/// The command line as Windows has it.
pub fn command_line() -> String {
    unsafe { windows::Win32::System::Environment::GetCommandLineW().to_string() }.unwrap_or_default()
}

/// The path for a message or an argument, with the drive as people know it.
pub fn drive(p: &Path) -> String {
    let s: Vec<u16> = p.as_os_str().encode_wide().take(2).collect();
    String::from_utf16_lossy(&s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cmp::Ordering::*;

    #[test]
    fn versions_in_the_right_order() {
        for (a, b, want) in [
            ("1.4.0-beta.4", "1.4.0-beta.5", Less),
            ("1.4.0-beta.10", "1.4.0-beta.9", Greater),
            ("1.4.0", "1.4.0-beta.9", Greater),
            ("1.3.9", "1.4.0-beta.1", Less),
            ("1.4.0", "1.4.0", Equal),
            ("1.4.0-beta", "1.4.0-beta.1", Less),
        ] {
            assert_eq!(compare(a, b), Some(want), "{a} {b}");
        }
        assert_eq!(compare("new", "1.0.0"), None);
    }

    #[test]
    fn takes_the_arguments_apart() {
        assert_eq!(tail(r#""C:\a b\x.exe" /S /D=C:\My Apps"#), r"/S /D=C:\My Apps");
        assert_eq!(tail(r"C:\x.exe /P"), "/P");
        assert_eq!(tail(r#""C:\x.exe""#), "");
        // the line of the updater: what follows /ARGS is for the app
        let line = r#"/P /R /UPDATE /ARGS "/P" file.ofini"#;
        assert_eq!(without(line, "/P"), r#"/R /UPDATE /ARGS "/P" file.ofini"#);
        assert_eq!(asked_folder(r"/P /D=C:\My Apps\OpenFini"), Some(PathBuf::from(r"C:\My Apps\OpenFini")));
        assert_eq!((asked_folder(line), asked_folder("/D=x")), (None, None));
        assert!(has(line, "/UPDATE") && !has("/ARGS /S", "/S") && !has(r"/D=C:\a /S b", "/S"));
    }

    #[test]
    fn the_folder_comes_last_and_update_keeps_the_choices() {
        let mut o = Order { folder: r"C:\My Apps\OpenFini".into(), choices: Some(Choices { on: [true, false, true, true, false, true] }), arguments: String::new() };
        assert_eq!(installer_arguments(&o, 7), r"/S /OFWINDOW=7 /ASSOC=1 /OPENWITH=0 /FOLDERMENU=1 /STARTMENU=1 /DESKTOP=0 /CLI=1 /D=C:\My Apps\OpenFini");
        o.choices = None;
        o.arguments = "/R /UPDATE /ARGS x".into();
        assert_eq!(installer_arguments(&o, 7), "/S /OFWINDOW=7 /R /UPDATE /ARGS x");
    }

    #[test]
    fn looks_before_it_writes_and_leaves_nothing() {
        let base = std::env::temp_dir().join(format!("openfini-look-{}", std::process::id()));
        assert_eq!(look(&base.join("a").join("b"), 1), Ok(()));
        assert!(!base.exists());
        assert!(matches!(look(&base, u64::MAX), Err(Problem::NoSpace(..))));
        fs::write(&base, "a file").unwrap();
        assert!(matches!(look(&base.join("x"), 1), Err(Problem::NotWritable(_))));
        fs::remove_file(&base).unwrap();
        assert!(matches!(look(Path::new("OpenFini"), 1), Err(Problem::NotWritable(_))));
    }

    #[test]
    fn a_folder_of_our_own_has_a_random_name_and_goes_away() {
        let (a, b) = (Workplace::new().unwrap(), Workplace::new().unwrap());
        assert_ne!(a.0, b.0);
        let path = a.0.clone();
        drop(a);
        assert!(!path.exists());
    }

    #[test]
    fn deletes_a_file_that_is_locked_for_a_moment() {
        let dir = std::env::temp_dir().join(format!("openfini-delete-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.exe"), "x").unwrap();
        let hold = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ.0).open(dir.join("a.exe")).unwrap();
        let later = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(400));
            drop(hold);
        });
        assert!(delete(&dir, &["a.exe", "never-there.exe"]));
        assert!(!dir.exists());
        later.join().unwrap();
    }

    #[test]
    fn counts_only_new_bytes() {
        let dir = std::env::temp_dir().join(format!("openfini-watch-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("old"), [0; 100]).unwrap();
        let w = Watch::new(&dir);
        assert_eq!(w.bytes(), 0);
        fs::write(dir.join("new"), [0; 7]).unwrap();
        assert_eq!(w.bytes(), 7);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_steps_follow_each_other() {
        let mut end = Step::Unpack.part().1;
        for n in 1..=8 {
            let (a, b) = Step::from_number(n).unwrap().part();
            assert!((a - end).abs() < 1e-6 && b > a);
            end = b;
        }
        assert_eq!(end, 1.0);
    }
}
