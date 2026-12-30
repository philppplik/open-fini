//! The window of the OpenFini setup for Windows (docs/installer.md). It carries the NSIS installer, runs it silently and draws
//! how far it is: one line through the studios that ends in the mark.
//!
//! OpenFini_<version>_<processor>-setup.exe            asks, installs, offers to open the app
//!   /S ...                                            no window: the NSIS installer with the same arguments
//!   /P ... or /UPDATE ... (the updater of the app)    starts at once and closes itself
//! openfini-setup.exe /uninstall                       the copy beside the app: asks and removes it
//! --preview <page> [--lang de] [--theme dark] [--scale 1.5] [--line 0.6]     shows a page for the tests, does nothing
#![windows_subsystem = "windows"]

mod access;
mod draw;
mod drawing;
mod install;
mod page;
mod payload;

use draw::{Font, Painter, Palette};
use install::{Found, Left, Order, Outcome, Problem, Step, Watch, CANCEL, LAST_STEP, WM_OVER, WM_STEP, WM_UNPACK};
use page::{Id, Item, Model, Screen, CHECKS, H, W};
use payload::Payload;
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Instant;
use windows::core::{w, Result, BOOL, HSTRING, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, EndPaint, GetMonitorInfoW, GetSysColor, InvalidateRect, MonitorFromWindow, ScreenToClient, COLOR_HIGHLIGHT,
    COLOR_HIGHLIGHTTEXT, COLOR_WINDOW, COLOR_WINDOWTEXT, MONITORINFO, MONITOR_DEFAULTTOPRIMARY, PAINTSTRUCT, SYS_COLOR_INDEX,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
use windows::Win32::System::Diagnostics::Debug::{SetErrorMode, SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX};
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, SetDefaultDllDirectories, LOAD_LIBRARY_SEARCH_SYSTEM32};
use windows::Win32::System::SystemInformation::GetWindowsDirectoryW;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::UI::Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW};
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_ESCAPE, VK_RETURN, VK_SHIFT, VK_SPACE, VK_TAB};
use windows::Win32::UI::Shell::{FileOpenDialog, IFileOpenDialog, ShellExecuteW, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH};
use windows::Win32::UI::WindowsAndMessaging::*;

/// A screen reader pressed (lparam 1) or focused (0) the control whose number is in wparam.
pub const WM_PRESS: u32 = WM_APP + 1;
const TICK: usize = 1;
const LICENSE: &str = include_str!("../../LICENSE");
const HOME: &str = "https://github.com/philppplik/open-fini";

struct App {
    model: Model,
    page: Vec<Item>,
    painter: Painter,
    access: Option<accesskit_windows::SubclassingAdapter>,
    payload: Option<Payload>,
    /// started by the app or with /P: nobody is asked, and the window closes itself
    alone: Option<String>,
    preview: bool,
    /// Windows shows no animations
    calm: bool,
    forced_scale: Option<f32>,
    unpacked: f32,
    watch: Option<Watch>,
    step_since: Instant,
    last_tick: Instant,
    outcome: Option<Outcome>,
    /// pictures in a row that could not be drawn
    unseen: u32,
    exit: i32,
}

thread_local!(static APP: RefCell<Option<App>> = const { RefCell::new(None) });

/// Runs `f` on the state. Windows can call the window procedure again from inside a call: then the state is busy and the
/// message is left to the default handling.
fn with<R>(f: impl FnOnce(&mut App) -> R) -> Option<R> {
    APP.with(|a| a.try_borrow_mut().ok().and_then(|mut a| a.as_mut().map(f)))
}

/// The state for a screen reader that asks for the first time.
pub fn first_tree() -> Option<accesskit::TreeUpdate> {
    APP.with(|a| a.try_borrow().ok().and_then(|a| a.as_ref().map(|a| access::tree(&a.model, &a.page))))
}

fn main() {
    // before anything else: libraries that are loaded later come only from System32 (build.rs does it for the linked ones)
    if unsafe { SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32) }.is_err() {
        std::process::exit(2);
    }
    let line = install::command_line();
    let arguments = install::tail(&line);
    let own_folder = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default();
    let payload = payload::find();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let preview = args.iter().any(|a| a == "--preview");
    let from = args.iter().position(|a| a == "/uninstall-from").and_then(|i| args.get(i + 1)).map(PathBuf::from);

    let guarded = install::guarded();
    let code = if preview {
        window(payload, from, None, &args)
    } else if let Some(folder) = from {
        if guarded {
            window(None, Some(folder), None, &args)
        } else {
            let gone = || !folder.join(install::APP).exists();
            install::guard(arguments, gone, || install::plain_uninstall(&folder, ""))
        }
    } else if let Some(p) = payload {
        let alone = install::has(arguments, "/P") || install::has(arguments, "/UPDATE");
        if install::has(arguments, "/S") {
            install::plainly(&p, arguments)
        } else if guarded {
            window(Some(p), None, alone.then(|| install::without(arguments, "/P")), &args)
        } else {
            let folder = || install::found().folder.unwrap_or_else(install::default_folder);
            install::guard(arguments, || install::complete(&p, &folder()), || install::plainly(&p, arguments))
        }
    } else {
        // the copy beside the app, which only removes it
        let plain = install::without(arguments, "/uninstall");
        if plain.contains("_?=") || install::has(arguments, "/S") {
            install::plain_uninstall(&own_folder, &plain)
        } else {
            install::hand_over(&own_folder).map_or(2, |_| 0)
        }
    };
    std::process::exit(code);
}

fn window(payload: Option<Payload>, remove_from: Option<PathBuf>, alone: Option<String>, args: &[String]) -> i32 {
    // no message of Windows about a broken program: the guard goes on
    unsafe { SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX) };
    unsafe { run(payload, remove_from, alone, args) }.unwrap_or_else(|e| {
        // as at the end of `run`: not when the thread ends
        drop(APP.with(|a| a.borrow_mut().take()));
        install::log(&format!("no window: {e}"));
        install::NO_WINDOW
    })
}

/// For setup/install-test.ps1: the window breaks down at this point.
fn fault(at: &str) -> bool {
    std::env::var("OPENFINI_SETUP_FAULT").is_ok_and(|v| v == at)
}

unsafe fn run(payload: Option<Payload>, remove_from: Option<PathBuf>, alone: Option<String>, args: &[String]) -> Result<i32> {
    let arg = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let number = |name: &str| arg(name).and_then(|v| v.parse::<f32>().ok());
    let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok();

    // the primary language 7 is German, in every country
    let german = arg("--lang").map_or((GetUserDefaultUILanguage() & 0x3ff) == 7, |l| l == "de");
    let palette = match arg("--theme").as_deref() {
        Some("light") => Palette::light(),
        Some("dark") => Palette::dark(),
        _ => system_palette(),
    };
    let found = install::found();
    let asked = install::asked_folder(install::tail(&install::command_line()));
    let folder = remove_from.clone().or(asked).or_else(|| found.folder.clone()).unwrap_or_else(install::default_folder);
    let mut model = Model {
        german,
        palette,
        scale: 1.0,
        screen: if remove_from.is_some() { Screen::AskRemove } else { Screen::Welcome },
        version: payload.as_ref().map_or_else(|| "1.4.0".into(), |p| p.version.clone()),
        size: payload.as_ref().map_or(23 << 20, |p| p.installed),
        app_open: install::app_runs(&folder),
        folder,
        found,
        choices: install::remembered(),
        options_open: false,
        remover: remove_from.is_some(),
        delete_data: false,
        step: Step::Unpack,
        copied: 0,
        may_cancel: true,
        canceling: false,
        line: 0.0,
        focus: Id::Main,
        keyboard: false,
    };
    let preview = arg("--preview");
    if let Some(name) = &preview {
        show_page(&mut model, name, number("--line").unwrap_or(0.62));
    }

    let mut moving = BOOL(1);
    let _ = SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some(&mut moving as *mut _ as _), Default::default());
    let now = Instant::now();
    let app = App {
        model,
        page: Vec::new(),
        painter: Painter::new()?,
        access: None,
        payload,
        alone,
        preview: preview.is_some(),
        calm: !moving.as_bool(),
        forced_scale: number("--scale"),
        unpacked: 0.0,
        watch: None,
        step_since: now,
        last_tick: now,
        outcome: None,
        unseen: 0,
        exit: 1,
    };
    APP.with(|a| *a.borrow_mut() = Some(app));

    let module = GetModuleHandleW(None)?;
    let class = w!("OpenFiniSetup");
    RegisterClassW(&WNDCLASSW {
        lpfnWndProc: Some(window_proc),
        hInstance: module.into(),
        hCursor: LoadCursorW(None, IDC_ARROW)?,
        // number 1 is the icon of the program (build.rs)
        hIcon: LoadIconW(Some(module.into()), PCWSTR(1 as _)).unwrap_or_default(),
        lpszClassName: class,
        ..Default::default()
    });
    let style = WS_POPUP | WS_SYSMENU | WS_MINIMIZEBOX;
    let hwnd = CreateWindowExW(WS_EX_APPWINDOW, class, w!("OpenFini"), style, 0, 0, 0, 0, None, None, Some(module.into()), None)?;
    let _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &DWMWCP_ROUND as *const _ as _, 4);
    place(hwnd);
    changed(hwnd);
    // the first picture before anything is shown: without graphics there is no window, and the guard takes over
    let first = with(|a| a.painter.paint(hwnd, &a.model, &a.page));
    if fault("open") {
        return Err(windows::core::Error::from_hresult(windows::Win32::Foundation::E_FAIL));
    }
    first.unwrap_or(Ok(()))?;
    let access = access::attach(hwnd);
    with(|a| a.access = Some(access));
    if with(|a| a.alone.is_some()) == Some(true) {
        start(hwnd);
    }
    let _ = ShowWindow(hwnd, SW_SHOW);
    let _ = SetForegroundWindow(hwnd);
    let mut msg = MSG::default();
    while GetMessageW(&mut msg, None, 0, 0).as_bool() {
        let _ = TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    // give the graphics and screen reader objects back now: when the thread ends, their libraries may be gone already
    let app = APP.with(|a| a.borrow_mut().take());
    Ok(app.map_or(2, |a| a.exit))
}

/// The pages by name, for the tests and pictures.
fn show_page(m: &mut Model, name: &str, line: f32) {
    m.found = Found::default();
    m.app_open = false;
    m.folder = PathBuf::from(r"C:\Users\Kim\AppData\Local\OpenFini");
    m.step = Step::Copy;
    m.line = line;
    m.copied = (m.size as f32 * ((line - 0.3) / 0.55).clamp(0.0, 1.0)) as u64;
    m.remover = name.starts_with("remov");
    m.screen = match name {
        "options" => {
            m.options_open = true;
            Screen::Welcome
        }
        "update" => {
            m.found.version = Some("1.4.0-beta.4".into());
            m.version = "1.4.0-beta.5".into();
            m.app_open = true;
            Screen::Welcome
        }
        "working" => Screen::Working,
        "done" => Screen::Done,
        "space" => Screen::Failed(Problem::NoSpace(m.folder.clone(), 25 << 20, 9 << 20)),
        "failed" => Screen::Failed(Problem::Files(m.folder.clone(), Left::Undone)),
        "canceled" => Screen::Failed(Problem::Canceled(Left::Undone)),
        "remove" => Screen::AskRemove,
        "removing" => Screen::Removing,
        "removed" => Screen::Removed,
        _ => Screen::Welcome,
    };
}

/// High contrast first, then the light or dark mode of apps.
unsafe fn system_palette() -> Palette {
    let mut hc = HIGHCONTRASTW { cbSize: size_of::<HIGHCONTRASTW>() as u32, ..Default::default() };
    let on = SystemParametersInfoW(SPI_GETHIGHCONTRAST, hc.cbSize, Some(&mut hc as *mut _ as _), Default::default()).is_ok();
    if on && hc.dwFlags.contains(HCF_HIGHCONTRASTON) {
        let c = |i: SYS_COLOR_INDEX| COLORREF(GetSysColor(i));
        return Palette::contrast(c(COLOR_WINDOW), c(COLOR_WINDOWTEXT), c(COLOR_HIGHLIGHT), c(COLOR_HIGHLIGHTTEXT));
    }
    let (mut light, mut size) = (1u32, 4u32);
    let key = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
    let _ = RegGetValueW(HKEY_CURRENT_USER, key, w!("AppsUseLightTheme"), RRF_RT_REG_DWORD, None, Some(&mut light as *mut _ as _), Some(&mut size));
    if light == 0 { Palette::dark() } else { Palette::light() }
}

/// Sizes the window for its screen and puts it in the middle.
unsafe fn place(hwnd: HWND) {
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY), &mut info);
    let r = info.rcWork;
    // a small screen with a large scale: the whole window stays visible
    let room = ((r.right - r.left) as f32 / W).min((r.bottom - r.top) as f32 / H);
    let scale = with(|a| a.forced_scale).flatten().unwrap_or((GetDpiForWindow(hwnd) as f32 / 96.0).min(room));
    with(|a| a.model.scale = scale);
    let (w, h) = ((W * scale).round() as i32, (H * scale).round() as i32);
    let _ = SetWindowPos(hwnd, None, r.left + (r.right - r.left - w) / 2, r.top + (r.bottom - r.top - h) / 2, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
}

/// Something changed: lay the page out, draw it and tell the screen reader.
unsafe fn changed(hwnd: HWND) {
    let events = with(|a| {
        a.page = a.model.page(&|t, f: Font, w| a.painter.height(t, f, w), &|t, f| a.painter.width(t, f));
        if !a.page.iter().any(|i| i.id == a.model.focus) {
            let first = [Id::Main, Id::Second, Id::Close].into_iter().find(|id| a.page.iter().any(|i| i.id == *id));
            a.model.focus = first.unwrap_or(Id::Close);
        }
        let (model, page) = (&a.model, &a.page);
        a.access.as_mut().and_then(|x| x.update_if_active(|| access::tree(model, page)))
    });
    if let Some(events) = events.flatten() {
        events.raise();
    }
    let _ = InvalidateRect(Some(hwnd), None, false);
}

unsafe fn show(hwnd: HWND, screen: Screen) {
    with(|a| {
        a.model.screen = screen;
        a.model.focus = Id::Main;
    });
    changed(hwnd);
}

unsafe fn begin(hwnd: HWND, screen: Screen) {
    with(|a| {
        let removing = screen == Screen::Removing;
        a.model.line = if removing { 1.0 } else { 0.0 };
        a.model.step = Step::Unpack;
        a.model.copied = 0;
        a.model.may_cancel = !removing;
        a.model.canceling = false;
        a.unpacked = 0.0;
        a.watch = None;
        a.outcome = None;
        a.step_since = Instant::now();
        a.last_tick = Instant::now();
    });
    show(hwnd, screen);
    SetTimer(Some(hwnd), TICK, 15, None);
}

/// Installs or updates.
unsafe fn start(hwnd: HWND) {
    let work = with(|a| {
        let p = a.payload.clone()?;
        let order = Order {
            folder: a.model.folder.clone(),
            choices: a.alone.is_none().then_some(a.model.choices),
            arguments: a.alone.clone().unwrap_or_default(),
        };
        Some((p, order))
    });
    if fault("start") {
        std::process::abort();
    }
    match work.flatten() {
        Some((p, order)) => {
            begin(hwnd, Screen::Working);
            install::start(p, order, hwnd.0 as isize);
        }
        None => show(hwnd, Screen::Failed(Problem::Damaged)),
    }
}

unsafe fn remove(hwnd: HWND) {
    if let Some((folder, data)) = with(|a| (a.model.folder.clone(), a.model.delete_data)) {
        begin(hwnd, Screen::Removing);
        install::remove(folder, data, hwnd.0 as isize);
    }
}

unsafe fn again(hwnd: HWND) {
    if with(|a| a.model.remover) == Some(true) { remove(hwnd) } else { start(hwnd) }
}

unsafe fn cancel(hwnd: HWND) {
    if with(|a| a.model.screen == Screen::Working && a.model.may_cancel) == Some(true) {
        CANCEL.store(true, Ordering::SeqCst);
        with(|a| a.model.canceling = true);
        changed(hwnd);
    }
}

/// The cross, Escape and "Close": cancels what can be taken back, and waits for the few seconds that cannot.
unsafe fn leave(hwnd: HWND) {
    if with(|a| !a.preview && matches!(a.model.screen, Screen::Working | Screen::Removing)) == Some(true) {
        cancel(hwnd);
    } else {
        let _ = DestroyWindow(hwnd);
    }
}

unsafe fn open(what: &str) {
    ShellExecuteW(None, w!("open"), &HSTRING::from(what), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
}

/// Starts a program of Windows with a file. With its whole path: a bare name would also be looked for in the current folder.
unsafe fn open_with(program: &str, file: &Path) {
    let mut folder = [0u16; 260];
    let long = GetWindowsDirectoryW(Some(&mut folder)) as usize;
    if long == 0 || long >= folder.len() {
        return;
    }
    let program = HSTRING::from(format!("{}\\{program}", String::from_utf16_lossy(&folder[..long])));
    ShellExecuteW(None, w!("open"), &program, &HSTRING::from(format!("\"{}\"", file.display())), PCWSTR::null(), SW_SHOWNORMAL);
}

/// Shows a text in the editor of Windows; nothing goes over the network.
unsafe fn open_text(name: &str, text: &str) {
    let path = std::env::temp_dir().join(name);
    if std::fs::write(&path, text.replace("\r\n", "\n").replace('\n', "\r\n")).is_ok() {
        open_with("notepad.exe", &path);
    }
}

unsafe fn pick_folder(hwnd: HWND) -> Option<PathBuf> {
    let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
    let options = dialog.GetOptions().ok()?;
    dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM).ok()?;
    dialog.Show(Some(hwnd)).ok()?;
    let name = dialog.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
    let folder = name.to_string().ok().map(PathBuf::from);
    CoTaskMemFree(Some(name.0 as _));
    // a folder of its own, so that removing the app later touches nothing else
    let folder = folder?;
    Some(if folder.file_name().is_some_and(|n| n.eq_ignore_ascii_case("OpenFini")) { folder } else { folder.join("OpenFini") })
}

unsafe fn press(hwnd: HWND, id: Id) {
    let Some((screen, preview)) = with(|a| (a.model.screen.clone(), a.preview)) else { return };
    match id {
        Id::Minimize => {
            let _ = ShowWindow(hwnd, SW_MINIMIZE);
        }
        Id::Close | Id::Quit => leave(hwnd),
        Id::Options => {
            with(|a| a.model.options_open = !a.model.options_open);
            changed(hwnd);
        }
        Id::DeleteData => {
            with(|a| a.model.delete_data = !a.model.delete_data);
            changed(hwnd);
        }
        _ if CHECKS.contains(&id) => {
            with(|a| {
                let i = id as usize - Id::Assoc as usize;
                a.model.choices.on[i] = !a.model.choices.on[i];
            });
            changed(hwnd);
        }
        // the tests look at a page; it does nothing
        _ if preview => {}
        Id::Change => {
            if let Some(folder) = pick_folder(hwnd) {
                with(|a| a.model.folder = folder);
                changed(hwnd);
            }
        }
        Id::License => open_text("OpenFini-LICENSE.txt", LICENSE),
        Id::Link if screen == Screen::Done => open(&format!("{HOME}#readme")),
        Id::Link => open_with("notepad.exe", &install::log_file()),
        Id::Main => match screen {
            Screen::Welcome => start(hwnd),
            Screen::Done => {
                if let Some(exe) = with(|a| a.model.folder.join(install::APP)) {
                    // through Explorer the app starts as the person, also when the setup had more rights
                    open_with("explorer.exe", &exe);
                }
                leave(hwnd);
            }
            Screen::Failed(Problem::NoSpace(..) | Problem::NotWritable(_)) if with(|a| a.model.updating()) == Some(false) => {
                if let Some(folder) = pick_folder(hwnd) {
                    with(|a| a.model.folder = folder);
                    start(hwnd);
                }
            }
            Screen::Failed(Problem::Damaged) => open(&format!("{HOME}/releases")),
            Screen::Failed(Problem::Msi) => open("ms-settings:appsfeatures"),
            Screen::Failed(_) => again(hwnd),
            _ => leave(hwnd),
        },
        Id::Second => match screen {
            Screen::Working => cancel(hwnd),
            Screen::AskRemove => remove(hwnd),
            Screen::Failed(_) => again(hwnd),
            _ => leave(hwnd),
        },
        _ => {}
    }
}

/// The installer starts a step. The answer 1 stops it.
unsafe fn step(hwnd: HWND, n: usize) -> isize {
    LAST_STEP.store(n, Ordering::SeqCst);
    install::log(&format!("step {n}"));
    if n == 5 && fault("copy") {
        std::process::abort();
    }
    let Some(step) = Step::from_number(n) else { return 0 };
    let stop = with(|a| {
        a.model.step = step;
        a.step_since = Instant::now();
        // a new installation can be taken back until its files are copied, an update only before the first file changes
        let (last_answer, last_button) = if a.model.updating() { (4, 3) } else { (6, 5) };
        a.model.may_cancel = !a.model.remover && n <= last_button;
        if step == Step::Copy {
            a.watch = Some(Watch::new(&a.model.folder));
        }
        CANCEL.load(Ordering::SeqCst) && n <= last_answer
    });
    changed(hwnd);
    (stop == Some(true)) as isize
}

/// Moves the line towards what is really done.
unsafe fn tick(hwnd: HWND) {
    let next = with(|a| {
        let dt = a.last_tick.elapsed().as_secs_f32().min(0.1);
        a.last_tick = Instant::now();
        let m = &mut a.model;
        let removing = m.screen == Screen::Removing;
        let failed = a.outcome.as_ref().is_some_and(|o| o.problem.is_some());
        let over = a.outcome.is_some() && !failed;
        let (from, to) = if removing {
            match m.step {
                Step::Copy => (0.15, 0.6),
                Step::StartMenu => (0.6, 0.95),
                _ => (0.0, 0.15),
            }
        } else {
            m.step.part()
        };
        // bytes where there are bytes; else the line goes slowly up to the border of the step and waits there
        let share = match m.step {
            Step::Unpack if !removing => a.unpacked,
            Step::Copy if !removing => {
                m.copied = a.watch.as_ref().map_or(0, Watch::bytes).max(m.copied);
                m.copied as f32 / m.size.max(1) as f32
            }
            _ if a.calm => 0.0,
            _ => 1.0 - (-a.step_since.elapsed().as_secs_f32() / 3.0).exp(),
        };
        let target = if over { 1.0 } else { from + (to - from) * share.min(1.0) };
        let done = if removing { 1.0 - m.line } else { m.line };
        let next = if a.calm {
            target.max(done)
        } else {
            // never faster than the eye can follow, never backwards
            done + ((target - done).max(0.0) * (1.0 - (-dt * 7.0).exp())).min(dt * 1.1).max(if over { dt * 0.5 } else { 0.0 })
        };
        let next = if over && next > 0.997 { 1.0 } else { next.min(if over { 1.0 } else { 0.995 }) };
        m.line = if removing { 1.0 - next } else { next };
        if failed || next >= 1.0 { a.outcome.take() } else { None }
    });
    let Some(Some(outcome)) = next else {
        changed(hwnd);
        return;
    };
    let _ = KillTimer(Some(hwnd), TICK);
    let removing = with(|a| {
        a.exit = match outcome.problem {
            None => 0,
            Some(Problem::Canceled(_)) => 1,
            Some(_) => 2,
        };
        a.model.remover
    });
    match outcome.problem {
        Some(p) => show(hwnd, Screen::Failed(p)),
        // the installer has started the app again (/R)
        None if with(|a| a.alone.is_some()) == Some(true) => {
            let _ = DestroyWindow(hwnd);
        }
        None => show(hwnd, if removing == Some(true) { Screen::Removed } else { Screen::Done }),
    }
}

fn hit(p: POINT) -> Option<Id> {
    with(|a| {
        let (x, y) = (p.x as f32 / a.model.scale, p.y as f32 / a.model.scale);
        let on = |i: &&Item| i.kind.active() && x >= i.at[0] && x < i.at[2] && y >= i.at[1] && y < i.at[3];
        a.page.iter().find(on).map(|i| i.id)
    })
    .flatten()
}

fn point(lp: LPARAM) -> POINT {
    POINT { x: (lp.0 & 0xffff) as i16 as i32, y: ((lp.0 >> 16) & 0xffff) as i16 as i32 }
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            BeginPaint(hwnd, &mut ps);
            with(|a| {
                // a lost graphics device: the painter starts again with the next picture
                if a.painter.paint(hwnd, &a.model, &a.page).is_ok() {
                    a.unseen = 0;
                } else {
                    a.painter.reset();
                    a.unseen += 1;
                    // the graphics do not come back: the guard goes on without us, and a running installer finishes
                    if a.unseen > 50 {
                        std::process::exit(install::NO_WINDOW);
                    }
                    let _ = InvalidateRect(Some(hwnd), None, false);
                }
            });
            let _ = EndPaint(hwnd, &ps);
        }
        WM_ERASEBKGND => return LRESULT(1),
        WM_NCHITTEST => {
            // everything that is not a control moves the window
            let mut p = point(lp);
            let _ = ScreenToClient(hwnd, &mut p);
            return LRESULT(if hit(p).is_some() { HTCLIENT } else { HTCAPTION } as isize);
        }
        WM_SETCURSOR if (lp.0 & 0xffff) as u32 == HTCLIENT => {
            if let Ok(hand) = LoadCursorW(None, IDC_HAND) {
                SetCursor(Some(hand));
            }
            return LRESULT(1);
        }
        WM_LBUTTONUP => {
            if let Some(id) = hit(point(lp)) {
                with(|a| {
                    a.model.keyboard = false;
                    a.model.focus = id;
                });
                press(hwnd, id);
            }
        }
        WM_PRESS => {
            let id = with(|a| a.page.iter().find(|i| i.kind.active() && i.id as usize == wp.0).map(|i| i.id)).flatten();
            if let Some(id) = id {
                with(|a| a.model.focus = id);
                changed(hwnd);
                if lp.0 == 1 {
                    press(hwnd, id);
                }
            }
        }
        WM_KEYDOWN => {
            let key = wp.0 as u16;
            if key == VK_TAB.0 {
                let back = GetKeyState(VK_SHIFT.0 as i32) < 0;
                with(|a| {
                    let all: Vec<Id> = a.page.iter().filter(|i| i.kind.active()).map(|i| i.id).collect();
                    let now = all.iter().position(|id| *id == a.model.focus).unwrap_or(0);
                    a.model.keyboard = true;
                    a.model.focus = all[(now + if back { all.len() - 1 } else { 1 }) % all.len()];
                });
                changed(hwnd);
            } else if key == VK_RETURN.0 || key == VK_SPACE.0 {
                // held down: only once, so that it does not run through the next pages
                if lp.0 & (1 << 30) == 0 {
                    if let Some(id) = with(|a| a.model.focus) {
                        press(hwnd, id);
                    }
                }
            } else if key == VK_ESCAPE.0 {
                leave(hwnd);
            }
        }
        WM_CLOSE => leave(hwnd),
        WM_STEP => return LRESULT(step(hwnd, wp.0)),
        WM_UNPACK => {
            with(|a| a.unpacked = wp.0 as f32 / 1000.0);
        }
        WM_OVER => {
            let outcome = *Box::from_raw(lp.0 as *mut Outcome);
            with(|a| a.outcome = Some(outcome));
        }
        WM_TIMER => tick(hwnd),
        WM_SETTINGCHANGE | WM_THEMECHANGED | WM_SYSCOLORCHANGE => {
            let palette = system_palette();
            with(|a| {
                if !a.preview {
                    a.model.palette = palette;
                }
            });
            changed(hwnd);
        }
        WM_DPICHANGED => {
            let r = *(lp.0 as *const RECT);
            with(|a| a.model.scale = a.forced_scale.unwrap_or((r.right - r.left) as f32 / W));
            let _ = SetWindowPos(hwnd, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            changed(hwnd);
        }
        WM_DESTROY => PostQuitMessage(0),
        _ => return DefWindowProcW(hwnd, msg, wp, lp),
    }
    LRESULT(0)
}
