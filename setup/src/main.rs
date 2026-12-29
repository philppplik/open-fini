//! Proof of the window of the Windows setup: drawn with Direct2D and DirectWrite, sharp at every scale, light, dark and
//! high contrast, usable with the keyboard and a screen reader. It installs nothing; "Install" plays the drawing.
//!
//! openfini-setup [--lang de|en] [--theme light|dark] [--progress 0..1] [--scale 1.5] [--seconds 20]
#![windows_subsystem = "windows"]

mod access;
mod draw;
mod mark;

use draw::Painter;
use std::cell::RefCell;
use std::time::Instant;
use windows::core::{w, Result, BOOL};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Globalization::GetUserDefaultUILanguage;
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, EndPaint, GetMonitorInfoW, GetSysColor, InvalidateRect, MonitorFromWindow, ScreenToClient, COLOR_HIGHLIGHT,
    COLOR_HIGHLIGHTTEXT, COLOR_WINDOW, COLOR_WINDOWTEXT, MONITORINFO, MONITOR_DEFAULTTOPRIMARY, PAINTSTRUCT, SYS_COLOR_INDEX,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::UI::Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW};
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_ESCAPE, VK_RETURN, VK_SHIFT, VK_SPACE, VK_TAB};
use windows::Win32::UI::WindowsAndMessaging::*;

/// Size of the window at 100 %.
pub const W: f32 = 760.0;
pub const H: f32 = 480.0;
/// A screen reader pressed the control whose number is in wparam.
pub const WM_PRESS: u32 = WM_APP + 1;
const TICK: usize = 1;
const QUIT: usize = 2;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Control {
    Main = 10,
    Minimize = 11,
    Close = 12,
}

/// Everything the window shows; drawing and the screen reader both read it.
#[derive(Clone)]
pub struct Model {
    pub german: bool,
    pub palette: draw::Palette,
    /// None: the welcome page; Some: how far the installation is
    pub progress: Option<f32>,
    pub focus: Control,
    /// show the focus ring only after a key was used
    pub keyboard: bool,
    pub scale: f32,
}

impl Model {
    pub fn text(&self, en: &'static str, de: &'static str) -> &'static str {
        if self.german { de } else { en }
    }
    pub fn done(&self) -> bool {
        self.progress.is_some_and(|p| p >= 1.0)
    }
    pub fn title(&self) -> &'static str {
        match self.progress {
            None => self.text("Install OpenFini", "OpenFini installieren"),
            Some(_) if self.done() => self.text("OpenFini is ready", "OpenFini ist bereit"),
            Some(_) => self.text("Installing OpenFini", "OpenFini wird installiert"),
        }
    }
    pub fn lead(&self) -> &'static str {
        match self.progress {
            None => self.text(
                "Drawing, photos, layout, office, sound, film and code in one app.",
                "Zeichnen, Fotos, Layout, Office, Ton, Film und Code in einer App.",
            ),
            Some(_) => self.text("This is a test window. It installs nothing.", "Das ist ein Testfenster. Es installiert nichts."),
        }
    }
    pub fn button(&self) -> &'static str {
        match self.progress {
            None => self.text("Install", "Installieren"),
            Some(_) if self.done() => self.text("Close", "Schließen"),
            Some(_) => self.text("Cancel", "Abbrechen"),
        }
    }
    pub fn label(&self, c: Control) -> &'static str {
        match c {
            Control::Main => self.button(),
            Control::Minimize => self.text("Minimize", "Minimieren"),
            Control::Close => self.text("Close window", "Fenster schließen"),
        }
    }
}

/// Where a control is, in units of 100 %.
pub fn bounds(c: Control) -> [f32; 4] {
    match c {
        Control::Main => [423.0, 372.0, 717.0, 420.0],
        Control::Minimize => [672.0, 0.0, 716.0, 32.0],
        Control::Close => [716.0, 0.0, 760.0, 32.0],
    }
}

struct App {
    model: Model,
    painter: Option<Painter>,
    access: Option<accesskit_windows::SubclassingAdapter>,
    started: Option<Instant>,
    calm: bool,
    forced_scale: Option<f32>,
}

thread_local!(static APP: RefCell<Option<App>> = const { RefCell::new(None) });

/// Runs `f` on the state. Windows can call the window procedure again from inside a call: then the state is busy and the
/// message is left to the default handling.
fn with<R>(f: impl FnOnce(&mut App) -> R) -> Option<R> {
    APP.with(|a| a.try_borrow_mut().ok().and_then(|mut a| a.as_mut().map(f)))
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let arg = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let number = |name: &str| arg(name).and_then(|v| v.parse::<f32>().ok());
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        // 0x07: German in every country
        let german = arg("--lang").map_or((GetUserDefaultUILanguage() & 0x3ff) == 0x07, |l| l == "de");
        let palette = match arg("--theme").as_deref() {
            Some("light") => draw::Palette::light(),
            Some("dark") => draw::Palette::dark(),
            _ => system_palette(),
        };
        let forced_scale = number("--scale");
        let model = Model { german, palette, progress: number("--progress"), focus: Control::Main, keyboard: false, scale: 1.0 };

        let module = GetModuleHandleW(None)?;
        let class = w!("OpenFiniSetup");
        RegisterClassW(&WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: module.into(),
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            lpszClassName: class,
            ..Default::default()
        });
        let style = WS_POPUP | WS_SYSMENU | WS_MINIMIZEBOX;
        let hwnd = CreateWindowExW(WS_EX_APPWINDOW, class, w!("OpenFini"), style, 0, 0, 0, 0, None, None, Some(module.into()), None)?;
        let _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &DWMWCP_ROUND as *const _ as _, 4);

        let mut moving = BOOL(1);
        let _ = SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some(&mut moving as *mut _ as _), Default::default());
        let app = App { model, painter: Some(Painter::new()?), access: None, started: None, calm: !moving.as_bool(), forced_scale };
        APP.with(|a| *a.borrow_mut() = Some(app));
        let access = access::attach(hwnd);
        with(|a| a.access = Some(access));

        place(hwnd);
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = SetForegroundWindow(hwnd);
        if let Some(s) = number("--seconds") {
            SetTimer(Some(hwnd), QUIT, (s * 1000.0) as u32, None);
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        // give the graphics and screen reader objects back now: when the thread ends, their libraries may be gone already
        let app = APP.with(|a| a.borrow_mut().take());
        drop(app);
    }
    Ok(())
}

/// The state for a screen reader that asks for the first time.
pub fn current_model() -> Option<Model> {
    APP.with(|a| a.try_borrow().ok().and_then(|a| a.as_ref().map(|a| a.model.clone())))
}

/// High contrast first, then the light or dark mode of apps.
unsafe fn system_palette() -> draw::Palette {
    let mut hc = HIGHCONTRASTW { cbSize: size_of::<HIGHCONTRASTW>() as u32, ..Default::default() };
    let on = SystemParametersInfoW(SPI_GETHIGHCONTRAST, hc.cbSize, Some(&mut hc as *mut _ as _), Default::default()).is_ok();
    if on && hc.dwFlags.contains(HCF_HIGHCONTRASTON) {
        let c = |i: SYS_COLOR_INDEX| COLORREF(GetSysColor(i));
        return draw::Palette::contrast(c(COLOR_WINDOW), c(COLOR_WINDOWTEXT), c(COLOR_HIGHLIGHT), c(COLOR_HIGHLIGHTTEXT));
    }
    let (mut light, mut size) = (1u32, 4u32);
    let key = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
    let _ = RegGetValueW(HKEY_CURRENT_USER, key, w!("AppsUseLightTheme"), RRF_RT_REG_DWORD, None, Some(&mut light as *mut _ as _), Some(&mut size));
    if light == 0 { draw::Palette::dark() } else { draw::Palette::light() }
}

/// Sizes the window for its screen and puts it in the middle.
unsafe fn place(hwnd: HWND) {
    let scale = with(|a| a.forced_scale).flatten().unwrap_or(GetDpiForWindow(hwnd) as f32 / 96.0);
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let _ = GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY), &mut info);
    let r = info.rcWork;
    // a small screen with a large scale: the whole window stays visible
    let room = ((r.right - r.left) as f32 / W).min((r.bottom - r.top) as f32 / H);
    let scale = if with(|a| a.forced_scale.is_some()) == Some(true) { scale } else { scale.min(room) };
    with(|a| a.model.scale = scale);
    let (w, h) = ((W * scale).round() as i32, (H * scale).round() as i32);
    let _ = SetWindowPos(hwnd, None, r.left + (r.right - r.left - w) / 2, r.top + (r.bottom - r.top - h) / 2, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
}

/// Something changed: draw again and tell the screen reader.
unsafe fn changed(hwnd: HWND) {
    let _ = InvalidateRect(Some(hwnd), None, false);
    let events = with(|a| {
        let model = a.model.clone();
        a.access.as_mut().and_then(|x| x.update_if_active(|| access::tree(&model)))
    });
    if let Some(events) = events.flatten() {
        events.raise();
    }
}

unsafe fn press(hwnd: HWND, c: Control) {
    match c {
        Control::Minimize => {
            let _ = ShowWindow(hwnd, SW_MINIMIZE);
        }
        Control::Close => {
            let _ = DestroyWindow(hwnd);
        }
        Control::Main if with(|a| a.model.progress.is_none()).unwrap_or(false) => {
            with(|a| {
                a.model.progress = Some(0.0);
                a.started = Some(Instant::now());
            });
            SetTimer(Some(hwnd), TICK, 15, None);
            changed(hwnd);
        }
        Control::Main => {
            let _ = DestroyWindow(hwnd);
        }
    }
}

fn hit(x: f32, y: f32) -> Option<Control> {
    [Control::Main, Control::Minimize, Control::Close].into_iter().find(|c| {
        let b = bounds(*c);
        x >= b[0] && x < b[2] && y >= b[1] && y < b[3]
    })
}

fn point(lp: LPARAM) -> POINT {
    POINT { x: (lp.0 & 0xffff) as i16 as i32, y: ((lp.0 >> 16) & 0xffff) as i16 as i32 }
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let scale = || with(|a| a.model.scale).unwrap_or(1.0);
    match msg {
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            BeginPaint(hwnd, &mut ps);
            with(|a| {
                if let Some(p) = &mut a.painter {
                    // a lost graphics device: the painter starts again with the next picture
                    if p.paint(hwnd, &a.model).is_err() {
                        p.reset();
                        let _ = InvalidateRect(Some(hwnd), None, false);
                    }
                }
            });
            let _ = EndPaint(hwnd, &ps);
        }
        WM_ERASEBKGND => return LRESULT(1),
        WM_NCHITTEST => {
            // everything that is not a control moves the window
            let mut p = point(lp);
            let _ = ScreenToClient(hwnd, &mut p);
            let s = scale();
            return LRESULT(if hit(p.x as f32 / s, p.y as f32 / s).is_some() { HTCLIENT } else { HTCAPTION } as isize);
        }
        WM_LBUTTONUP => {
            let (p, s) = (point(lp), scale());
            if let Some(c) = hit(p.x as f32 / s, p.y as f32 / s) {
                press(hwnd, c);
            }
        }
        WM_PRESS => {
            if let Some(c) = access::control(wp.0 as u64) {
                press(hwnd, c);
            }
        }
        WM_KEYDOWN => {
            let key = wp.0 as u16;
            if key == VK_TAB.0 {
                let back = GetKeyState(VK_SHIFT.0 as i32) < 0;
                with(|a| {
                    a.model.keyboard = true;
                    a.model.focus = match (a.model.focus, back) {
                        (Control::Main, false) | (Control::Close, true) => Control::Minimize,
                        (Control::Minimize, false) | (Control::Main, true) => Control::Close,
                        _ => Control::Main,
                    };
                });
                changed(hwnd);
            } else if key == VK_RETURN.0 || key == VK_SPACE.0 {
                if let Some(c) = with(|a| a.model.focus) {
                    press(hwnd, c);
                }
            } else if key == VK_ESCAPE.0 {
                press(hwnd, Control::Close);
            }
        }
        WM_TIMER if wp.0 == TICK => {
            let done = with(|a| {
                let t = a.started.map_or(1.0, |s| s.elapsed().as_secs_f32() / 2.5).min(1.0);
                // reduced motion: the drawing appears in four still steps
                a.model.progress = Some(if a.calm { (t * 4.0).floor() / 4.0 } else { t });
                t >= 1.0
            });
            if done == Some(true) {
                let _ = KillTimer(Some(hwnd), TICK);
            }
            changed(hwnd);
        }
        WM_TIMER => {
            let _ = DestroyWindow(hwnd);
        }
        WM_DPICHANGED => {
            let r = *(lp.0 as *const RECT);
            with(|a| a.model.scale = a.forced_scale.unwrap_or((wp.0 & 0xffff) as f32 / 96.0));
            let _ = SetWindowPos(hwnd, None, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            changed(hwnd);
        }
        WM_DESTROY => PostQuitMessage(0),
        _ => return DefWindowProcW(hwnd, msg, wp, lp),
    }
    LRESULT(0)
}
