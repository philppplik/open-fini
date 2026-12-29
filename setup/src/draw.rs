//! Draws the window: the mark on a dotted sheet, as the pen tool of the app would draw it, and the panel beside it.

use crate::mark::{Contour, Step, HOLE, OUTER};
use crate::{bounds, Control, Model, H, W};
use windows::core::{w, Interface, Result, HSTRING};
use windows::Win32::Foundation::{COLORREF, HWND, RECT};
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
use windows_numerics::{Matrix3x2, Vector2};

/// Where the mark stands and how much it is enlarged.
const MARK_X: f32 = 44.0;
const MARK_Y: f32 = 88.0;
const MARK_SCALE: f32 = 310.0 / 150.0;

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
}

const fn rgb(v: u32) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r: ((v >> 16) & 255) as f32 / 255.0, g: ((v >> 8) & 255) as f32 / 255.0, b: (v & 255) as f32 / 255.0, a: 1.0 }
}

impl Palette {
    pub fn light() -> Self {
        Self { sheet: rgb(0xeceef3), dot: rgb(0xc3c6d1), text: rgb(0x1c1d22), dim: rgb(0x50525c), line: rgb(0xd2d3da), card: rgb(0xffffff), accent: rgb(0x5a46de), on_accent: rgb(0xffffff) }
    }
    pub fn dark() -> Self {
        Self { sheet: rgb(0x17181c), dot: rgb(0x34363f), text: rgb(0xe8e9ee), dim: rgb(0xa9abb5), line: rgb(0x3a3b43), card: rgb(0x25262b), accent: rgb(0x8b7cf6), on_accent: rgb(0x111218) }
    }
    /// Only the colors the person chose in Windows.
    pub fn contrast(window: COLORREF, text: COLORREF, highlight: COLORREF, on: COLORREF) -> Self {
        // COLORREF is blue, green, red
        let c = |v: COLORREF| rgb(v.0.swap_bytes() >> 8);
        Self { sheet: c(window), dot: c(window), text: c(text), dim: c(text), line: c(text), card: c(window), accent: c(highlight), on_accent: c(on) }
    }
}

pub struct Painter {
    d2d: ID2D1Factory,
    outer: ID2D1PathGeometry,
    hole: ID2D1PathGeometry,
    both: ID2D1PathGeometry,
    length: (f32, f32),
    title: IDWriteTextFormat,
    lead: IDWriteTextFormat,
    button: IDWriteTextFormat,
    tag: IDWriteTextFormat,
    target: Option<ID2D1HwndRenderTarget>,
}

fn at(x: f32, y: f32) -> Vector2 {
    Vector2 { X: x, Y: y }
}
fn rect(b: [f32; 4]) -> D2D_RECT_F {
    D2D_RECT_F { left: b[0], top: b[1], right: b[2], bottom: b[3] }
}

unsafe fn geometry(d2d: &ID2D1Factory, contours: &[&Contour]) -> Result<ID2D1PathGeometry> {
    let path = d2d.CreatePathGeometry()?;
    let sink = path.Open()?;
    sink.SetFillMode(D2D1_FILL_MODE_ALTERNATE);
    for c in contours {
        sink.BeginFigure(at(c.start.0, c.start.1), D2D1_FIGURE_BEGIN_FILLED);
        for s in c.steps {
            match *s {
                Step::Line(x, y) => sink.AddLine(at(x, y)),
                Step::Curve(a, b, c, d, x, y) => sink.AddBezier(&D2D1_BEZIER_SEGMENT { point1: at(a, b), point2: at(c, d), point3: at(x, y) }),
            }
        }
        sink.EndFigure(D2D1_FIGURE_END_CLOSED);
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
            let format = |weight, size, center: bool| -> Result<IDWriteTextFormat> {
                let f = dwrite.CreateTextFormat(w!("OpenFini Setup"), &own, weight, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, size, w!("en-US"))?;
                if center {
                    f.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER)?;
                    f.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER)?;
                    f.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
                }
                Ok(f)
            };
            let (outer, hole) = (geometry(&d2d, &[&OUTER])?, geometry(&d2d, &[&HOLE])?);
            let length = (outer.ComputeLength(None, 0.05)?, hole.ComputeLength(None, 0.05)?);
            Ok(Self {
                both: geometry(&d2d, &[&OUTER, &HOLE])?,
                outer,
                hole,
                length,
                title: format(DWRITE_FONT_WEIGHT_BOLD, 27.0, false)?,
                lead: format(DWRITE_FONT_WEIGHT_NORMAL, 14.0, false)?,
                button: format(DWRITE_FONT_WEIGHT_SEMI_BOLD, 16.0, true)?,
                tag: format(DWRITE_FONT_WEIGHT_SEMI_BOLD, 11.5, true)?,
                d2d,
                target: None,
            })
        }
    }

    pub fn reset(&mut self) {
        self.target = None;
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

    pub fn paint(&mut self, hwnd: HWND, m: &Model) -> Result<()> {
        unsafe {
            let t = self.target(hwnd)?;
            let c = m.palette;
            let brush = |color: &D2D1_COLOR_F, alpha: f32| t.CreateSolidColorBrush(&D2D1_COLOR_F { a: alpha, ..*color }, None);
            let zoom = |s: f32, x: f32, y: f32| Matrix3x2 { M11: s, M12: 0.0, M21: 0.0, M22: s, M31: x, M32: y };
            let base = zoom(m.scale, 0.0, 0.0);
            let text = |s: &str, f: &IDWriteTextFormat, r: [f32; 4], b: &ID2D1SolidColorBrush| {
                let s = HSTRING::from(s);
                t.DrawText(&s, f, &rect(r), b, D2D1_DRAW_TEXT_OPTIONS_NONE, DWRITE_MEASURING_MODE_NATURAL);
            };
            t.BeginDraw();
            t.Clear(Some(&c.sheet));
            t.SetTransform(&base);

            let dot = brush(&c.dot, 1.0)?;
            for y in 0..(H as i32 / 20) {
                for x in 0..(W as i32 / 20) {
                    let e = D2D1_ELLIPSE { point: at(x as f32 * 20.0 + 10.0, y as f32 * 20.0 + 10.0), radiusX: 1.0, radiusY: 1.0 };
                    t.FillEllipse(&e, &dot);
                }
            }
            t.SetTransform(&zoom(m.scale * MARK_SCALE, MARK_X * m.scale, MARK_Y * m.scale));
            self.mark(&t, m)?;

            t.SetTransform(&base);
            let panel = D2D1_ROUNDED_RECT { rect: rect([396.5, 44.5, 743.5, 463.5]), radiusX: 14.0, radiusY: 14.0 };
            t.FillRoundedRectangle(&panel, &brush(&c.card, 1.0)?);
            t.DrawRoundedRectangle(&panel, &brush(&c.line, 1.0)?, 1.0, None);
            let ink = brush(&c.text, 1.0)?;
            text(m.title(), &self.title, [423.0, 70.0, 717.0, 140.0], &ink);
            // the German title of the progress page needs two lines
            let top = if m.german && m.progress.is_some() && !m.done() { 148.0 } else { 116.0 };
            text(m.lead(), &self.lead, [423.0, top, 717.0, top + 60.0], &brush(&c.dim, 1.0)?);

            let b = bounds(Control::Main);
            let shape = D2D1_ROUNDED_RECT { rect: rect(b), radiusX: 8.0, radiusY: 8.0 };
            let quiet = m.progress.is_some() && !m.done();
            if quiet {
                let inner = D2D1_ROUNDED_RECT { rect: rect([b[0] + 0.5, b[1] + 0.5, b[2] - 0.5, b[3] - 0.5]), radiusX: 8.0, radiusY: 8.0 };
                t.DrawRoundedRectangle(&inner, &brush(&c.line, 1.0)?, 1.0, None);
            } else {
                t.FillRoundedRectangle(&shape, &brush(&c.accent, 1.0)?);
            }
            text(m.button(), &self.button, b, &brush(if quiet { &c.text } else { &c.on_accent }, 1.0)?);

            t.DrawLine(at(689.0, 16.5), at(699.0, 16.5), &ink, 1.0, None);
            t.DrawLine(at(733.0, 11.0), at(743.0, 21.0), &ink, 1.0, None);
            t.DrawLine(at(743.0, 11.0), at(733.0, 21.0), &ink, 1.0, None);
            if m.keyboard {
                let f = bounds(m.focus);
                let o = if m.focus == Control::Main { 3.0 } else { -3.0 };
                let ring = D2D1_ROUNDED_RECT { rect: rect([f[0] - o, f[1] - o, f[2] + o, f[3] + o]), radiusX: 10.0, radiusY: 10.0 };
                t.DrawRoundedRectangle(&ring, &ink, 2.0, None);
            }
            t.EndDraw(None, None)
        }
    }

    /// In units of the mark: whole, or as far as the pen has come.
    unsafe fn mark(&self, t: &ID2D1HwndRenderTarget, m: &Model) -> Result<()> {
        let c = m.palette;
        let brush = |color: &D2D1_COLOR_F, alpha: f32| t.CreateSolidColorBrush(&D2D1_COLOR_F { a: alpha, ..*color }, None);
        let dashes = |on: f32, off: f32| {
            let p = D2D1_STROKE_STYLE_PROPERTIES { dashStyle: D2D1_DASH_STYLE_CUSTOM, miterLimit: 10.0, ..Default::default() };
            self.d2d.CreateStrokeStyle(&p, Some(&[on, off]))
        };
        let (accent, sheet) = (brush(&c.accent, 1.0)?, brush(&c.sheet, 1.0)?);
        let square = |x: f32, y: f32, r: f32| {
            let s = rect([x - r, y - r, x + r, y + r]);
            t.FillRectangle(&s, &sheet);
            t.DrawRectangle(&s, &accent, 0.7, None);
        };
        let Some(p) = m.progress.filter(|_| !m.done()) else {
            t.FillGeometry(&self.both, &brush(&c.text, 1.0)?, None);
            if m.progress.is_none() {
                t.DrawRectangle(&rect([-7.0, -7.0, 157.0, 157.0]), &accent, 0.7, None);
                for (x, y) in [(-7.0, -7.0), (75.0, -7.0), (157.0, -7.0), (-7.0, 75.0), (157.0, 75.0), (-7.0, 157.0), (75.0, 157.0), (157.0, 157.0)] {
                    square(x, y, 1.7);
                }
            }
            return Ok(());
        };
        let guide = brush(&c.accent, 0.45)?;
        for v in [0.0, 150.0] {
            t.DrawLine(at(-14.0, v), at(164.0, v), &guide, 0.35, None);
            t.DrawLine(at(v, -14.0), at(v, 164.0), &guide, 0.35, None);
        }
        t.DrawGeometry(&self.both, &brush(&c.dim, 0.7)?, 0.5, &dashes(3.2, 4.0)?);
        t.FillGeometry(&self.both, &brush(&c.accent, 0.05 + 0.1 * p)?, None);

        let (first, second) = self.length;
        let far = p * (first + second);
        let pen = 1.05;
        let mut head = at(OUTER.start.0, OUTER.start.1);
        for (shape, contour, before, long) in [(&self.outer, &OUTER, 0.0, first), (&self.hole, &HOLE, first, second)] {
            let here = (far - before).min(long);
            if here <= 0.0 {
                continue;
            }
            t.DrawGeometry(shape, &accent, pen, &dashes(here / pen, 1e5)?);
            shape.ComputePointAtLength(here, None, 0.05, Some(&mut head), None)?;
            // the points the pen has passed: the end of every step, found by the length up to it
            let mut upto = 0.0;
            let mut from = contour.start;
            square(from.0, from.1, 1.25);
            for s in contour.steps {
                let (len, end) = step_length(from, s);
                upto += len;
                from = end;
                if upto <= here {
                    square(end.0, end.1, 1.25);
                }
            }
        }
        t.FillEllipse(&D2D1_ELLIPSE { point: head, radiusX: 2.6, radiusY: 2.6 }, &accent);
        let (x, y) = ((head.X + 6.0).min(128.0), if head.Y > 120.0 { head.Y - 15.0 } else { head.Y + 6.0 });
        t.FillRoundedRectangle(&D2D1_ROUNDED_RECT { rect: rect([x, y, x + 20.0, y + 9.6]), radiusX: 2.4, radiusY: 2.4 }, &accent);
        // text in units of the window, so that it is set at its real size
        let s = m.scale;
        t.SetTransform(&Matrix3x2 { M11: s, M12: 0.0, M21: 0.0, M22: s, M31: 0.0, M32: 0.0 });
        let r = [MARK_X + x * MARK_SCALE, MARK_Y + y * MARK_SCALE, MARK_X + (x + 20.0) * MARK_SCALE, MARK_Y + (y + 9.6) * MARK_SCALE];
        let label = HSTRING::from(format!("{} %", (p * 100.0).round()));
        t.DrawText(&label, &self.tag, &rect(r), &brush(&c.on_accent, 1.0)?, D2D1_DRAW_TEXT_OPTIONS_NONE, DWRITE_MEASURING_MODE_NATURAL);
        Ok(())
    }
}

/// Length of one step of the outline and where it ends.
fn step_length(from: (f32, f32), s: &Step) -> (f32, (f32, f32)) {
    match *s {
        Step::Line(x, y) => ((x - from.0).hypot(y - from.1), (x, y)),
        Step::Curve(a, b, c, d, x, y) => {
            let (mut last, mut sum) = (from, 0.0);
            for i in 1..=24 {
                let t = i as f32 / 24.0;
                let u = 1.0 - t;
                let (k0, k1, k2, k3) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                let q = (k0 * from.0 + k1 * a + k2 * c + k3 * x, k0 * from.1 + k1 * b + k2 * d + k3 * y);
                sum += (q.0 - last.0).hypot(q.1 - last.1);
                last = q;
            }
            (sum, (x, y))
        }
    }
}
