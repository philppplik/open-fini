//! Values that change along the song.

use crate::plan::Point;

/// A jump of a `hold` point is spread over this many seconds, so it does not click.
const STEP_SECONDS: f64 = 0.004;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Curve {
    points: Vec<Point>,
}

impl Curve {
    pub fn new(points: Vec<Point>) -> Self {
        Curve { points }
    }

    /// The value at a position; before the first and after the last point it stays.
    pub fn at(&self, frame: i64, rate: f64) -> f64 {
        let i = self.points.partition_point(|p| p.frame <= frame);
        let Some(b) = self.points.get(i.saturating_sub(1)) else { return 0.0 };
        if i == 0 {
            return b.value;
        }
        let since = (frame - b.frame) as f64;
        // where a point was reached by holding the one before it, or several stand at one place, the value jumps
        if since < STEP_SECONDS * rate && i >= 2 {
            let a = &self.points[i - 2];
            if a.value != b.value && (a.shape == of_sound_dsp::gain::Shape::Hold || a.frame == b.frame) {
                let to = self.between(i, b, frame);
                return a.value + (to - a.value) * (since / (STEP_SECONDS * rate));
            }
        }
        self.between(i, b, frame)
    }

    fn between(&self, next: usize, b: &Point, frame: i64) -> f64 {
        match self.points.get(next) {
            Some(c) if c.frame > b.frame => {
                let t = (frame - b.frame) as f64 / (c.frame - b.frame) as f64;
                b.value + (c.value - b.value) * b.shape.at(t as f32) as f64
            }
            _ => b.value,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use of_sound_dsp::gain::Shape::{Hold, Linear};

    #[test]
    fn a_curve_goes_through_its_points() {
        let p = |frame, value, shape| Point { frame, value, shape };
        let c = Curve::new(vec![p(100, 0.0, Linear), p(200, 10.0, Hold), p(1000, 4.0, Linear)]);
        let at = |f| c.at(f, 48000.0);
        assert_eq!([at(0), at(100), at(150), at(200), at(999)], [0.0, 0.0, 5.0, 10.0, 10.0]);
        assert!((at(1096) - 7.0).abs() < 1e-9); // half way through the softened jump
        assert_eq!([at(1192), at(1 << 40)], [4.0, 4.0]);
        assert_eq!(Curve::default().at(5, 48000.0), 0.0);
    }
}
