//! The drawing: one line that draws the studios and runs on into the OpenFini mark. How far it has come is the progress.

/// The studios in the order of the line; the ground is y = 0.
pub const STUDIOS: [&str; 9] = [
  "M-22 0H28C46 0 40 -60 62 -60S78 0 96 0H108V-18H122V-36H136V-54H150V-36H164V-18H178V0H194V-62H222L238 -46V0H254V-24H266V0H272V-42H284V0H290V-58H302V0H318",
  "M222 -62V-46H238",
  "M340 -50L322 -32L340 -14",
  "M348 -8L360 -56",
  "M368 -50L386 -32L368 -14",
  "M318 0H396C402 0 402 -28 408 -28S414 12 420 12S426 -54 432 -54S438 10 444 10S450 -18 456 -18S460 0 466 0H478V-56H530V0H478",
  "M496 -40L516 -28L496 -16Z",
  "M530 0H548L572 12L596 0V-40L572 -52L548 -40V0",
  "M548 -40L572 -28L596 -40M572 -28V12",];
/// The mark in 150 x 150 units (app/icons/mark-black.svg). The outline starts at its lowest point, where the line arrives.
pub const MARK: &str = "M89.1415 148.654C72.6311 151.824 55.5344 149.356 40.5956 141.644C25.6566 133.931 13.7421 121.423 6.76453 106.127C-0.212936 90.8312 -1.84911 73.6349 2.11902 57.2979C6.08724 40.9607 15.4296 26.4298 28.6464 16.0391C41.732 5.75148 57.8643 0.112781 74.4999 0.00195312V0H144C147.314 0 150 2.68629 150 6V15C150 18.3137 147.314 21 144 21H86.9999V67H110C113.314 67 116 69.6863 116 73V82C116 85.3137 113.314 88 110 88H86.9999V127.713C98.1852 125.167 108.29 119.127 115.83 110.439C123.774 101.287 128.412 89.7309 129.001 77.626C129.492 67.527 127.141 57.5343 122.272 48.7627C120.664 45.8654 121.265 42.133 123.967 40.2139L131.251 35.0391C133.952 33.1202 137.721 33.7438 139.418 36.5898C146.955 49.2307 150.63 63.8543 149.911 78.6426C149.094 95.4348 142.66 111.466 131.64 124.162C120.619 136.859 105.652 145.484 89.1415 148.654Z";
pub const HOLE: &str = "M65.9999 21.6895C57.1329 23.1865 48.7289 26.8805 41.5848 32.4971C32.0573 39.9874 25.3233 50.4623 22.4628 62.2393C19.6023 74.0161 20.7815 86.4123 25.8114 97.4385C30.8413 108.465 39.4301 117.482 50.1991 123.041C55.1968 125.621 60.5298 127.385 65.9999 128.309V21.6895Z";
/// The way from the last studio to the lowest point of the mark; the end is added by `way`.
const JOIN: &str = "M596 0H640C800 0 790 -200 ";
const ARRIVE: (f32, f32) = (89.1415, 148.654);
/// Where the studios and the mark stand in the window: x, y, scale.
const STUDIOS_AT: (f32, f32, f32) = (22.0, 512.0, 1.0);
const MARK_AT: (f32, f32, f32) = (500.0, 62.0, 1.8);

type Point = (f32, f32);

#[derive(Clone, Copy, Debug)]
pub enum Step {
    Line(Point),
    /// two handles and the end
    Curve(Point, Point, Point),
}

/// One stroke of the pen.
pub struct Stroke {
    pub from: Point,
    /// every step with the length of the stroke up to its end
    pub steps: Vec<(Step, f32)>,
    pub length: f32,
    /// how far the whole line has come where this stroke starts
    pub start: f32,
    pub mark: bool,
}

/// Reads an absolute SVG path (M L H V C S Z), moved and scaled.
fn strokes(d: &str, at: (f32, f32, f32), mark: bool) -> Vec<Stroke> {
    let mut out: Vec<Stroke> = Vec::new();
    let (mut pen, mut handle, mut first) = ((0.0, 0.0), (0.0, 0.0), (0.0, 0.0));
    let place = |p: Point| (at.0 + p.0 * at.2, at.1 + p.1 * at.2);
    let mut rest = d;
    while let Some(command) = rest.chars().next() {
        let body = &rest[1..];
        let end = body.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(body.len());
        let spaced = body[..end].replace('-', " -").replace(',', " ");
        let n: Vec<f32> = spaced.split_whitespace().filter_map(|v| v.parse().ok()).collect();
        rest = &body[end..];
        let add = |out: &mut Vec<Stroke>, to: Point, curve: Option<(Point, Point)>| {
            let Some(s) = out.last_mut() else { return };
            let last = s.steps.last().map_or(s.from, |(step, _)| step.end());
            let step = match curve {
                Some((a, b)) => Step::Curve(place(a), place(b), place(to)),
                None => Step::Line(place(to)),
            };
            let long = step.length(last);
            if long > 1e-3 {
                s.length += long;
                s.steps.push((step, s.length));
            }
        };
        match command {
            'M' => {
                pen = (n[0], n[1]);
                first = pen;
                out.push(Stroke { from: place(pen), steps: Vec::new(), length: 0.0, start: 0.0, mark });
            }
            'C' | 'S' => {
                for v in n.chunks_exact(if command == 'C' { 6 } else { 4 }) {
                    let a = if command == 'C' { (v[0], v[1]) } else { (2.0 * pen.0 - handle.0, 2.0 * pen.1 - handle.1) };
                    let k = v.len() - 4;
                    handle = (v[k], v[k + 1]);
                    pen = (v[k + 2], v[k + 3]);
                    add(&mut out, pen, Some((a, handle)));
                }
                continue;
            }
            'H' => pen.0 = n[0],
            'V' => pen.1 = n[0],
            'L' => pen = (n[0], n[1]),
            _ => pen = first,
        }
        if command != 'M' {
            add(&mut out, pen, None);
        }
        handle = pen;
    }
    out
}

impl Step {
    pub fn end(&self) -> Point {
        match *self {
            Step::Line(p) | Step::Curve(_, _, p) => p,
        }
    }
    /// The point at `t` of the step, 0 to 1.
    pub fn at(&self, from: Point, t: f32) -> Point {
        let u = 1.0 - t;
        match *self {
            Step::Line(p) => (from.0 * u + p.0 * t, from.1 * u + p.1 * t),
            Step::Curve(a, b, p) => {
                let k = [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t];
                (k[0] * from.0 + k[1] * a.0 + k[2] * b.0 + k[3] * p.0, k[0] * from.1 + k[1] * a.1 + k[2] * b.1 + k[3] * p.1)
            }
        }
    }
    fn length(&self, from: Point) -> f32 {
        let (mut last, mut sum) = (from, 0.0);
        for i in 1..=24 {
            let p = self.at(from, i as f32 / 24.0);
            sum += (p.0 - last.0).hypot(p.1 - last.1);
            last = p;
        }
        sum
    }
}

impl Stroke {
    /// Where the pen is after `here` units of this stroke.
    pub fn point(&self, here: f32) -> Point {
        let (mut from, mut before) = (self.from, 0.0);
        for (step, upto) in &self.steps {
            if here <= *upto {
                return step.at(from, (here - before) / (upto - before));
            }
            (from, before) = (step.end(), *upto);
        }
        from
    }
}

/// The whole way, in the order in which it is drawn, and its length.
pub fn way() -> (Vec<Stroke>, f32) {
    let end = ((MARK_AT.0 + ARRIVE.0 * MARK_AT.2 - STUDIOS_AT.0) / STUDIOS_AT.2, (MARK_AT.1 + ARRIVE.1 * MARK_AT.2 - STUDIOS_AT.1) / STUDIOS_AT.2);
    let join = format!("{JOIN}{} {}", end.0, end.1);
    let mut all: Vec<Stroke> = STUDIOS.iter().copied().chain([join.as_str()]).flat_map(|d| strokes(d, STUDIOS_AT, false)).collect();
    all.extend([MARK, HOLE].into_iter().flat_map(|d| strokes(d, MARK_AT, true)));
    let mut total = 0.0;
    for s in &mut all {
        s.start = total;
        total += s.length;
    }
    (all, total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_line_runs_into_the_mark_and_closes_it() {
        let (all, total) = way();
        let first_of_mark = all.iter().position(|s| s.mark).unwrap();
        let (arrives, leaves) = (all[first_of_mark - 1].point(1e9), all[first_of_mark].from);
        assert!((arrives.0 - leaves.0).hypot(arrives.1 - leaves.1) < 0.01, "{arrives:?} {leaves:?}");
        for s in all.iter().filter(|s| s.mark) {
            let end = s.point(s.length);
            assert!((end.0 - s.from.0).hypot(end.1 - s.from.1) < 0.01);
        }
        assert!((total - all.iter().map(|s| s.length).sum::<f32>()).abs() < 0.1);
        assert!(all[0].from.0 <= 0.0, "it starts at the left edge");
    }

    #[test]
    fn reads_every_command() {
        let s = strokes("M0 0H10V10L0 10Z", (5.0, 5.0, 2.0), false);
        assert_eq!((s.len(), s[0].steps.len(), s[0].length), (1, 4, 80.0));
        assert_eq!(s[0].point(30.0), (25.0, 15.0));
        // S mirrors the handle before it
        let s = strokes("M0 0C0 -10 10 -10 10 0S20 10 20 0", (0.0, 0.0, 1.0), false);
        assert!(matches!(s[0].steps[1].0, Step::Curve((10.0, 10.0), _, _)));
    }
}
