//! Changes of level without clicks, fade shapes and curves.

use crate::math::{exp2, sin_turn};

/// How a value moves to the next point, or a fade from silence to full level (numbers of the plan).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    Linear,
    Hold,
    Smooth,
    /// A quarter of a sine: two crossed fades of unlike sounds keep their power.
    Power,
    /// Quiet for long, then quickly up.
    Sharp,
}

impl Shape {
    pub fn from_index(i: u32) -> Option<Shape> {
        [Shape::Linear, Shape::Hold, Shape::Smooth, Shape::Power, Shape::Sharp].get(i as usize).copied()
    }

    /// Progress at `t` (0 to 1): 0 at the start, 1 at the end.
    #[inline]
    pub fn at(self, t: f32) -> f32 {
        let t = t.clamp(0.0, 1.0);
        match self {
            Shape::Linear => t,
            Shape::Hold => {
                if t < 1.0 {
                    0.0
                } else {
                    1.0
                }
            }
            Shape::Smooth => t * t * (3.0 - 2.0 * t),
            Shape::Power => sin_turn(t * 0.25),
            Shape::Sharp => t * t * t,
        }
    }
}

/// From 0 to 1 without a corner at either end.
#[inline]
pub fn ease(t: f32) -> f32 {
    t * t * (3.0 - 2.0 * t)
}

/// Follows a gain that may jump. A jump against the value before it is spread over a few milliseconds: the difference
/// is added and fades to nothing. A gain that never jumps passes untouched, so unity stays exactly 1.
#[derive(Clone, Copy, Debug)]
pub struct Glide<const N: usize> {
    last: Option<[f32; N]>,
    offset: [f32; N],
    left: u32,
    length: u32,
}

impl<const N: usize> Glide<N> {
    pub fn new(length: u32) -> Self {
        Glide { last: None, offset: [0.0; N], left: 0, length: length.max(1) }
    }

    /// Forgets the past: the next value is taken at once.
    pub fn reset(&mut self) {
        *self = Glide::new(self.length);
    }

    /// Announces the first value of a stretch without jumps.
    pub fn begin(&mut self, first: [f32; N]) {
        if let Some(last) = self.last
            && last != first
        {
            self.offset = std::array::from_fn(|i| last[i] - first[i]);
            self.left = self.length;
        }
        self.last = Some(first);
    }

    pub fn moving(&self) -> bool {
        self.left > 0
    }

    /// The value to use now for `target`.
    #[inline]
    pub fn next(&mut self, target: [f32; N]) -> [f32; N] {
        let mut out = target;
        if self.left > 0 {
            let part = ease(self.left as f32 / self.length as f32);
            for i in 0..N {
                out[i] += self.offset[i] * part;
            }
            self.left -= 1;
        }
        self.last = Some(out);
        out
    }

    /// Notes that `value` was used for a stretch that needed no work per sample.
    pub fn held(&mut self, value: [f32; N]) {
        self.last = Some(value);
    }
}

/// A smoothed control value, ported from FilmCraft `crates/audio-dsp/src/smooth.rs` (commit 323d3456, © 2026 ArtCraft Team
/// and the FilmCraft contributors, MIT): a straight ramp to the target over a fixed number of samples.
#[derive(Clone, Copy, Debug)]
pub struct Smoothed {
    current: f64,
    target: f64,
    step: f64,
    remaining: u32,
    ramp: u32,
}

impl Smoothed {
    pub fn new(value: f32, ramp: u32) -> Self {
        Smoothed { current: value as f64, target: value as f64, step: 0.0, remaining: 0, ramp }
    }

    pub fn set(&mut self, target: f32) {
        let t = target as f64;
        if t != self.target {
            self.target = t;
            self.remaining = self.ramp;
            self.step = (t - self.current) / self.ramp.max(1) as f64;
            if self.ramp == 0 {
                self.current = t;
            }
        }
    }

    pub fn snap(&mut self) {
        self.current = self.target;
        self.remaining = 0;
    }

    #[inline]
    pub fn tick(&mut self) -> f32 {
        if self.remaining > 0 {
            self.remaining -= 1;
            self.current = if self.remaining == 0 { self.target } else { self.current + self.step };
        }
        self.current as f32
    }

    pub fn value(&self) -> f32 {
        self.current as f32
    }

    pub fn is_moving(&self) -> bool {
        self.remaining > 0
    }
}

/// Balance: the middle leaves both sides as they are, the far side fades along a quarter of a sine.
pub fn pan_gains(pan: f32) -> [f32; 2] {
    let p = pan.clamp(-1.0, 1.0);
    let side = |x: f32| if x <= 0.0 { 1.0 } else { sin_turn(0.25 * (1.0 - x)) };
    [side(p), side(-p)]
}

/// Level of a note of `velocity` (1 to 127).
pub fn velocity_gain(velocity: u8) -> f32 {
    exp2(1.6 * crate::math::log2(velocity.clamp(1, 127) as f32 / 127.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_begin_at_nothing_and_end_at_full() {
        for i in [0, 2, 3, 4] {
            let s = Shape::from_index(i).unwrap();
            assert_eq!(s.at(0.0), 0.0);
            assert!((s.at(1.0) - 1.0).abs() < 1e-6, "{s:?}");
        }
        assert_eq!(Shape::Hold.at(0.99), 0.0);
        let (a, b) = (Shape::Power.at(0.3), Shape::Power.at(0.7));
        assert!((a * a + b * b - 1.0).abs() < 1e-5);
        assert_eq!(Shape::from_index(5), None);
    }

    #[test]
    fn a_jump_becomes_a_ramp_and_unity_stays_unity() {
        let mut g = Glide::<1>::new(100);
        g.begin([1.0]);
        assert_eq!(g.next([1.0]), [1.0]);
        g.begin([0.0]);
        let mut before = 1.0;
        for _ in 0..100 {
            let [v] = g.next([0.0]);
            assert!(before - v < 0.0151 && v <= before);
            before = v;
        }
        assert_eq!(g.next([0.0]), [0.0]);
        assert_eq!(pan_gains(0.0), [1.0, 1.0]);
        assert_eq!(pan_gains(1.0)[0], 0.0);
        assert_eq!(velocity_gain(127), 1.0);
    }
}
