//! Draws the window: the line and the mark on a dotted sheet, and the card with the page beside them.

use crate::drawing::{way, Step, Stroke};
use crate::page::{Item, Kind, Model, CARD, H, W};
use windows::core::{w, Interface, Result};
use windows::Win32::Foundation::{COLORREF, HWND, RECT};
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
use windows_numerics::{Matrix3x2, Vector2};

#[derive(Clone, Copy)]
pub struct Palette {
    pub sheet: D2D1_COLOR_F,
    pub dot: D2D1_COLOR_F,
    pub text: D2D1_COLOR_F,
    pub dim: D2D1_COLOR_F,
    pub line: D2D1_COLOR_F,
    pub card: D2D1_COLOR_F,
    pub accent: D2D1_COLOR_F,
    pub on_accent: D2D1_COLOR_F,
    pub bad: D2D1_COLOR_F,
}

const fn rgb(v: u32) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r: ((v >> 16) & 255) as f32 / 255.0, g: ((v >> 8) & 255) as f32 / 255.0, b: (v & 255) as f32 / 255.0, a: 1.0 }
}

impl Palette {
    pub fn light() -> Self {
        Self { sheet: rgb(0xeceef3), dot: rgb(0xc3c6d1), text: rgb(0x1c1d22), dim: rgb(0x50525c), line: rgb(0xd2d3da), card: rgb(0xffffff), accent: rgb(0x5a46de), on_accent: rgb(0xffffff), bad: rgb(0xc62832) }
    }
    pub fn dark() -> Self {
        Self { sheet: rgb(0x17181c), dot: rgb(0x34363f), text: rgb(0xe8e9ee), dim: rgb(0xa9abb5), line: rgb(0x3a3b43), card: rgb(0x25262b), accent: rgb(0x8b7cf6), on_accent: rgb(0x111218), bad: rgb(0xff7a82) }
    }
    /// Only the colors the person chose in Windows.
    pub fn contrast(window: COLORREF, text: COLORREF, highlight: COLORREF, on: COLORREF) -> Self {
        // COLORREF is blue, green, red
        let c = |v: COLORREF| rgb(v.0.swap_bytes() >> 8);
        Self { sheet: c(window), dot: c(window), text: c(text), dim: c(text), line: c(text), card: c(window), accent: c(highlight), on_accent: c(on), bad: c(text) }
    }
}

/// How the drawing looks.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Look {
    /// finished and quiet
    Rest,
    /// as far as the line has come
    Run,
    /// it stopped here
    Error,
    Done,
    /// not begun
    Empty,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Font {
    Title,
    Title2,
    Strong,
    Lead,
    Body,
    Bold,
    Button,
    Small,
    Tag,
}
/// In the order of `Font`: size and weight.
const FONTS: [(f32, DWRITE_FONT_WEIGHT); 9] = [
    (28.0, DWRITE_FONT_WEIGHT_BOLD),
    (22.0, DWRITE_FONT_WEIGHT_BOLD),
    (15.0, DWRITE_FONT_WEIGHT_SEMI_BOLD),
    (14.0, DWRITE_FONT_WEIGHT_NORMAL),
    (13.0, DWRITE_FONT_WEIGHT_NORMAL),
    (13.0, DWRITE_FONT_WEIGHT_SEMI_BOLD),
    (16.0, DWRITE_FONT_WEIGHT_SEMI_BOLD),
    (12.0, DWRITE_FONT_WEIGHT_NORMAL),
    (11.5, DWRITE_FONT_WEIGHT_SEMI_BOLD),
];

struct Shape {
    stroke: Stroke,
    path: ID2D1PathGeometry,
}

pub struct Painter {
    d2d: ID2D1Factory,
    dwrite: IDWriteFactory5,
    formats: Vec<IDWriteTextFormat>,
    way: Vec<Shape>,
    total: f32,
    /// outline and hole together, to fill the mark
    mark: ID2D1PathGeometry,
    round: ID2D1StrokeStyle,
    target: Option<ID2D1HwndRenderTarget>,
}

fn at(p: (f32, f32)) -> Vector2 {
    Vector2 { X: p.0, Y: p.1 }
}
fn rect(b: [f32; 4]) -> D2D_RECT_F {
    D2D_RECT_F { left: b[0], top: b[1], right: b[2], bottom: b[3] }
}
fn rounded(b: [f32; 4], r: f32) -> D2D1_ROUNDED_RECT {
    D2D1_ROUNDED_RECT { rect: rect(b), radiusX: r, radiusY: r }
}
/// A line of one unit is sharp when it lies in the middle of the pixels.
fn inside(b: [f32; 4]) -> [f32; 4] {
    [b[0] + 0.5, b[1] + 0.5, b[2] - 0.5, b[3] - 0.5]
}

unsafe fn geometry<'a>(d2d: &ID2D1Factory, strokes: impl Iterator<Item = &'a Stroke>) -> Result<ID2D1PathGeometry> {
    let path = d2d.CreatePathGeometry()?;
    let sink = path.Open()?;
    sink.SetFillMode(D2D1_FILL_MODE_ALTERNATE);
    for s in strokes {
        sink.BeginFigure(at(s.from), D2D1_FIGURE_BEGIN_FILLED);
        for (step, _) in &s.steps {
            match *step {
                Step::Line(p) => sink.AddLine(at(p)),
                Step::Curve(a, b, p) => sink.AddBezier(&D2D1_BEZIER_SEGMENT { point1: at(a), point2: at(b), point3: at(p) }),
            }
        }
        sink.EndFigure(D2D1_FIGURE_END_OPEN);
    }
    sink.Close()?;
    Ok(path)
}

/// The fonts are inside the program: nothing is installed, and the text looks the same on Windows 10 and 11.
unsafe fn fonts(dwrite: &IDWriteFactory5) -> Result<IDWriteFontCollection1> {
    let loader = dwrite.CreateInMemoryFontFileLoader()?;
    dwrite.RegisterFontFileLoader(&loader)?;
    let set: IDWriteFontSetBuilder1 = dwrite.CreateFontSetBuilder()?;
    for data in [&include_bytes!("../fonts/Regular.ttf")[..], include_bytes!("../fonts/SemiBold.ttf"), include_bytes!("../fonts/Bold.ttf")] {
        let file = loader.CreateInMemoryFontFileReference(dwrite, data.as_ptr() as _, data.len() as u32, None)?;
        set.AddFontFile(&file)?;
    }
    dwrite.CreateFontCollectionFromFontSet(&set.CreateFontSet()?)
}

impl Painter {
    pub fn new() -> Result<Self> {
        unsafe {
            let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
            let dwrite: IDWriteFactory5 = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
            let own = fonts(&dwrite)?.cast::<IDWriteFontCollection>()?;
            let formats: Result<Vec<_>> = FONTS
                .iter()
                .map(|(size, weight)| dwrite.CreateTextFormat(w!("OpenFini Setup"), &own, *weight, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, *size, w!("en-US")))
                .collect();
            let (strokes, total) = way();
            let mark = geometry(&d2d, strokes.iter().filter(|s| s.mark))?;
            let way: Result<Vec<_>> = strokes.into_iter().map(|stroke| Ok(Shape { path: geometry(&d2d, [&stroke].into_iter())?, stroke })).collect();
            let caps = D2D1_CAP_STYLE_ROUND;
            let style = D2D1_STROKE_STYLE_PROPERTIES { startCap: caps, endCap: caps, dashCap: caps, lineJoin: D2D1_LINE_JOIN_ROUND, miterLimit: 10.0, ..Default::default() };
            let round = d2d.CreateStrokeStyle(&style, None)?;
            Ok(Self { formats: formats?, way: way?, total, mark, round, dwrite, d2d, target: None })
        }
    }

    pub fn reset(&mut self) {
        self.target = None;
    }

    fn layout(&self, text: &str, font: Font, room: f32) -> Result<IDWriteTextLayout> {
        let s: Vec<u16> = text.encode_utf16().collect();
        unsafe { self.dwrite.CreateTextLayout(&s, &self.formats[font as usize], room, 1000.0) }
    }
    fn size(&self, text: &str, font: Font, room: f32) -> (f32, f32) {
        let mut m = DWRITE_TEXT_METRICS::default();
        let _ = self.layout(text, font, room).and_then(|l| unsafe { l.GetMetrics(&mut m) });
        (m.width, m.height)
    }
    pub fn height(&self, text: &str, font: Font, room: f32) -> f32 {
        self.size(text, font, room).1.ceil()
    }
    pub fn width(&self, text: &str, font: Font) -> f32 {
        self.size(text, font, 10_000.0).0.ceil()
    }

    /// A long folder keeps its beginning and its end.
    fn shorten(&self, text: &str, font: Font, room: f32) -> String {
        if self.width(text, font) <= room {
            return text.into();
        }
        let all: Vec<char> = text.chars().collect();
        for keep in (4..all.len()).rev() {
            let front = keep / 3;
            let short: String = all[..front].iter().chain(&['\u{2026}']).chain(&all[all.len() - (keep - front)..]).collect();
            if self.width(&short, font) <= room {
                return short;
            }
        }
        String::new()
    }

    unsafe fn target(&mut self, hwnd: HWND) -> Result<ID2D1HwndRenderTarget> {
        let mut r = RECT::default();
        GetClientRect(hwnd, &mut r)?;
        let size = D2D_SIZE_U { width: r.right as u32, height: r.bottom as u32 };
        if let Some(t) = &self.target {
            if t.GetPixelSize() != size {
                t.Resize(&size)?;
            }
            return Ok(t.clone());
        }
        // 96 dpi: the scale is part of the transform, so one unit is one pixel at 100 %
        let props = D2D1_RENDER_TARGET_PROPERTIES { dpiX: 96.0, dpiY: 96.0, ..Default::default() };
        let t = self.d2d.CreateHwndRenderTarget(&props, &D2D1_HWND_RENDER_TARGET_PROPERTIES { hwnd, pixelSize: size, ..Default::default() })?;
        self.target = Some(t.clone());
        Ok(t)
    }

    pub fn paint(&mut self, hwnd: HWND, m: &Model, page: &[Item]) -> Result<()> {
        unsafe {
            let t = self.target(hwnd)?;
            let c = m.palette;
            t.BeginDraw();
            t.SetTransform(&Matrix3x2 { M11: m.scale, M12: 0.0, M21: 0.0, M22: m.scale, M31: 0.0, M32: 0.0 });
            t.Clear(Some(&c.sheet));
            let dot = t.CreateSolidColorBrush(&c.dot, None)?;
            for y in 0..=(H as i32 / 20) {
                for x in 0..=(W as i32 / 20) {
                    let e = D2D1_ELLIPSE { point: at((x as f32 * 20.0 + 10.0, y as f32 * 20.0 + 10.0)), radiusX: 1.0, radiusY: 1.0 };
                    t.FillEllipse(&e, &dot);
                }
            }
            self.drawing(&t, m)?;
            t.FillRoundedRectangle(&rounded(CARD, 14.0), &t.CreateSolidColorBrush(&c.card, None)?);
            t.DrawRoundedRectangle(&rounded(inside(CARD), 14.0), &t.CreateSolidColorBrush(&c.line, None)?, 1.0, None);
            for i in page {
                self.item(&t, m, i)?;
            }
            t.EndDraw(None, None)
        }
    }

    unsafe fn item(&self, t: &ID2D1HwndRenderTarget, m: &Model, i: &Item) -> Result<()> {
        let c = m.palette;
        let brush = |color: &D2D1_COLOR_F| t.CreateSolidColorBrush(color, None);
        let ink = brush(&c.text)?;
        let line = brush(&c.line)?;
        let b = i.at;
        let middle = (b[1] + b[3]) / 2.0;
        // writes at x; without y: in the middle of the item
        let write = |text: &str, x: f32, y: Option<f32>, room: f32, color: &ID2D1SolidColorBrush| -> Result<()> {
            let l = self.layout(text, i.font, room.max(1.0))?;
            let mut size = DWRITE_TEXT_METRICS::default();
            l.GetMetrics(&mut size)?;
            t.DrawTextLayout(at((x, y.unwrap_or(middle - size.height / 2.0))), &l, color, D2D1_DRAW_TEXT_OPTIONS_NONE);
            Ok(())
        };
        let center = |text: &str, color: &ID2D1SolidColorBrush| write(text, (b[0] + b[2] - self.width(text, i.font)) / 2.0, None, b[2] - b[0], color);
        match i.kind {
            Kind::Title => write(&i.text, b[0], Some(b[1]), b[2] - b[0], &ink)?,
            Kind::Text { dim } => write(&i.text, b[0], None, b[2] - b[0], &brush(if dim { &c.dim } else { &c.text })?)?,
            Kind::Main => {
                t.FillRoundedRectangle(&rounded(b, 8.0), &brush(&c.accent)?);
                center(&i.text, &brush(&c.on_accent)?)?;
            }
            Kind::Second => {
                t.DrawRoundedRectangle(&rounded(inside(b), 7.0), &line, 1.0, None);
                center(&i.text, &ink)?;
            }
            Kind::Link => {
                write(&i.text, b[0], None, b[2] - b[0] + 4.0, &ink)?;
                t.DrawLine(at((b[0], middle + 8.5)), at((b[2], middle + 8.5)), &brush(&D2D1_COLOR_F { a: 0.45, ..c.text })?, 1.0, None);
            }
            Kind::Fold(open) => {
                write(&i.text, b[0], None, b[2] - b[0], &ink)?;
                let (x, up) = (b[2] - 8.0, if open { -1.5 } else { 1.5 });
                for side in [-3.0, 3.0] {
                    t.DrawLine(at((x + side, middle - up + 1.0)), at((x, middle + up + 1.0)), &ink, 1.6, &self.round);
                }
            }
            Kind::Folder => {
                t.DrawRoundedRectangle(&rounded(inside(b), 6.0), &line, 1.0, None);
                let room = b[2] - b[0] - 20.0;
                write(&self.shorten(&i.text, i.font, room), b[0] + 10.0, None, room + 4.0, &ink)?;
            }
            Kind::Check(on) => {
                let y = b[1] + 5.0;
                let square = [b[0], y, b[0] + 16.0, y + 16.0];
                if on {
                    t.FillRoundedRectangle(&rounded(square, 4.0), &brush(&c.accent)?);
                    let tick = brush(&c.on_accent)?;
                    t.DrawLine(at((b[0] + 4.4, y + 8.3)), at((b[0] + 6.9, y + 10.8)), &tick, 1.9, &self.round);
                    t.DrawLine(at((b[0] + 6.9, y + 10.8)), at((b[0] + 11.6, y + 5.4)), &tick, 1.9, &self.round);
                } else {
                    t.DrawRoundedRectangle(&rounded(inside(square), 4.0), &brush(&c.dim)?, 1.5, None);
                }
                let line_height = self.height("X", i.font, 100.0);
                write(&i.text, b[0] + 26.0, Some(y + 8.0 - line_height / 2.0), b[2] - b[0] - 26.0, &ink)?;
            }
            Kind::Minimize => {
                let x = (b[0] + b[2]) / 2.0;
                t.DrawLine(at((x - 5.0, 16.5)), at((x + 5.0, 16.5)), &ink, 1.0, None);
            }
            Kind::Close => {
                let x = (b[0] + b[2]) / 2.0;
                t.DrawLine(at((x - 5.0, 11.0)), at((x + 5.0, 21.0)), &ink, 1.0, None);
                t.DrawLine(at((x + 5.0, 11.0)), at((x - 5.0, 21.0)), &ink, 1.0, None);
            }
        }
        if m.keyboard && m.focus == i.id && i.kind.active() {
            let o = if matches!(i.kind, Kind::Minimize | Kind::Close) { -3.0 } else { 3.0 };
            t.DrawRoundedRectangle(&rounded([b[0] - o, b[1] - o, b[2] + o, b[3] + o], 9.0), &ink, 2.0, None);
        }
        Ok(())
    }

    /// The line and the mark.
    unsafe fn drawing(&self, t: &ID2D1HwndRenderTarget, m: &Model) -> Result<()> {
        let c = m.palette;
        let look = m.look();
        let brush = |color: &D2D1_COLOR_F, a: f32| t.CreateSolidColorBrush(&D2D1_COLOR_F { a, ..*color }, None);
        let dashes = |cap, dash: &[f32]| {
            let p = D2D1_STROKE_STYLE_PROPERTIES { startCap: cap, endCap: cap, dashCap: D2D1_CAP_STYLE_FLAT, lineJoin: D2D1_LINE_JOIN_ROUND, miterLimit: 10.0, dashStyle: D2D1_DASH_STYLE_CUSTOM, dashOffset: 0.0 };
            self.d2d.CreateStrokeStyle(&p, Some(dash))
        };
        let studios = |b: &ID2D1SolidColorBrush, width: f32| {
            for s in self.way.iter().filter(|s| !s.stroke.mark) {
                t.DrawGeometry(&s.path, b, width, &self.round);
            }
        };
        if matches!(look, Look::Rest | Look::Done) {
            if look == Look::Rest { studios(&brush(&c.dim, 0.55)?, 1.6) } else { studios(&brush(&c.accent, 1.0)?, 2.6) }
            t.FillGeometry(&self.mark, &brush(&c.text, 1.0)?, None);
            return Ok(());
        }
        studios(&brush(&c.dim, 0.45)?, 1.2);
        t.DrawGeometry(&self.mark, &brush(&c.dim, 0.7)?, 1.0, &dashes(D2D1_CAP_STYLE_FLAT, &[3.2, 4.0])?);
        if look == Look::Empty {
            return Ok(());
        }
        let far = m.line.clamp(0.0, 1.0) * self.total;
        let accent = brush(&c.accent, 1.0)?;
        let mark_from = self.way.iter().find(|s| s.stroke.mark).map_or(0.0, |s| s.stroke.start);
        let filled = ((far - mark_from) / (self.total - mark_from)).max(0.0);
        t.FillGeometry(&self.mark, &brush(&c.accent, 0.16 * filled)?, None);
        let width = 2.6;
        let mut head = self.way[0].stroke.from;
        for s in &self.way {
            let here = (far - s.stroke.start).min(s.stroke.length);
            if here <= 0.0 {
                break;
            }
            if here < s.stroke.length {
                t.DrawGeometry(&s.path, &accent, width, &dashes(D2D1_CAP_STYLE_ROUND, &[here / width, 1e5])?);
            } else {
                t.DrawGeometry(&s.path, &accent, width, &self.round);
            }
            head = s.stroke.point(here);
        }
        // the points the pen has set in the mark, as in the app
        let sheet = brush(&c.sheet, 1.0)?;
        for s in self.way.iter().filter(|s| s.stroke.mark && s.stroke.start < far) {
            let points = s.stroke.steps.iter().filter(|(_, upto)| s.stroke.start + upto <= far).map(|(step, _)| step.end());
            for (x, y) in [s.stroke.from].into_iter().chain(points) {
                let square = rect([x - 2.4, y - 2.4, x + 2.4, y + 2.4]);
                t.FillRectangle(&square, &sheet);
                t.DrawRectangle(&square, &accent, 1.4, None);
            }
        }
        let bad = brush(&c.bad, 1.0)?;
        let color = if look == Look::Error { &bad } else { &accent };
        t.FillEllipse(&D2D1_ELLIPSE { point: at(head), radiusX: 5.0, radiusY: 5.0 }, color);
        let (x, y) = head;
        if look == Look::Error {
            let (x, y) = (x + 10.0, y - 22.0);
            t.DrawLine(at((x, y)), at((x + 11.0, y + 11.0)), &bad, 2.6, &self.round);
            t.DrawLine(at((x + 11.0, y)), at((x, y + 11.0)), &bad, 2.6, &self.round);
            return Ok(());
        }
        let (x, y) = ((x + 10.0).clamp(4.0, W - 46.0), (y - 28.0).max(2.0));
        // the studios lie close under the card: there the number stays between them
        let y = if x < CARD[2] { y.max(CARD[3] + 4.0) } else { y };
        t.FillRoundedRectangle(&rounded([x, y, x + 42.0, y + 20.0], 5.0), &accent);
        let label = m.percent();
        let l = self.layout(&label, Font::Tag, 100.0)?;
        let (w, h) = (self.width(&label, Font::Tag), self.height(&label, Font::Tag, 100.0));
        t.DrawTextLayout(at((x + 21.0 - w / 2.0, y + 10.0 - h / 2.0)), &l, &brush(&c.on_accent, 1.0)?, D2D1_DRAW_TEXT_OPTIONS_NONE);
        Ok(())
    }
}
