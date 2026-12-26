//! Filters: second-order sections and a state-variable filter.
//!
//! `Shape`, `Coeffs` and `Biquad` are ported from FilmCraft `crates/audio-dsp/src/biquad.rs` (commit 323d3456), `Svf` from
//! LoopCraft `crates/dsp/src/lib.rs` (commit e456d569), both © 2026 ArtCraft Team and contributors, MIT.
//! Changed: functions from `libm`, only the shapes in use, coefficients that can move, a safe state after bad numbers.

use crate::math::{self, flush};
use std::f64::consts::PI;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    Peak,
    LowShelf,
    HighShelf,
    LowPass,
    HighPass,
}

/// Coefficients of a second-order section after the "Audio EQ Cookbook" (a0 = 1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Coeffs {
    pub b0: f64,
    pub b1: f64,
    pub b2: f64,
    pub a1: f64,
    pub a2: f64,
}

impl Coeffs {
    /// Passes the sound through unchanged.
    pub const IDENTITY: Coeffs = Coeffs { b0: 1.0, b1: 0.0, b2: 0.0, a1: 0.0, a2: 0.0 };

    fn norm(b0: f64, b1: f64, b2: f64, a0: f64, a1: f64, a2: f64) -> Coeffs {
        Coeffs { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 }
    }

    pub fn design(shape: Shape, rate: f64, freq: f64, q: f64, gain_db: f64) -> Coeffs {
        let w = 2.0 * PI * freq.clamp(1.0, rate * 0.49) / rate;
        let (sn, cs) = (math::sin(w), math::cos(w));
        let alpha = sn / (2.0 * q.max(1e-3));
        let a = math::pow(10.0, gain_db / 40.0);
        match shape {
            Shape::LowPass => {
                Self::norm((1.0 - cs) / 2.0, 1.0 - cs, (1.0 - cs) / 2.0, 1.0 + alpha, -2.0 * cs, 1.0 - alpha)
            }
            Shape::HighPass => {
                Self::norm((1.0 + cs) / 2.0, -(1.0 + cs), (1.0 + cs) / 2.0, 1.0 + alpha, -2.0 * cs, 1.0 - alpha)
            }
            Shape::Peak => {
                Self::norm(1.0 + alpha * a, -2.0 * cs, 1.0 - alpha * a, 1.0 + alpha / a, -2.0 * cs, 1.0 - alpha / a)
            }
            Shape::LowShelf | Shape::HighShelf => {
                let k = 2.0 * a.sqrt() * alpha;
                let s = if shape == Shape::LowShelf { 1.0 } else { -1.0 };
                let (up, down) = (a + 1.0, (a - 1.0) * s);
                Self::norm(
                    a * (up - down * cs + k),
                    2.0 * a * (down - up * cs),
                    a * (up - down * cs - k),
                    up + down * cs + k,
                    -2.0 * (down + up * cs),
                    up + down * cs - k,
                )
            }
        }
    }

    /// Between two settings. Stable for stable settings: the stable region of (a1, a2) has no dents.
    #[inline]
    pub fn mix(&self, to: &Coeffs, t: f64) -> Coeffs {
        let m = |a: f64, b: f64| a + (b - a) * t;
        Coeffs {
            b0: m(self.b0, to.b0),
            b1: m(self.b1, to.b1),
            b2: m(self.b2, to.b2),
            a1: m(self.a1, to.a1),
            a2: m(self.a2, to.a2),
        }
    }

    /// Level change at `freq` in dB.
    pub fn response_db(&self, freq: f64, rate: f64) -> f64 {
        let w = 2.0 * PI * freq / rate;
        let (s1, c1, s2, c2) = (math::sin(w), math::cos(w), math::sin(2.0 * w), math::cos(2.0 * w));
        let power = |a: f64, b: f64, c: f64| {
            let (re, im) = (a + b * c1 + c * c2, b * s1 + c * s2);
            re * re + im * im
        };
        10.0 * math::log10(power(self.b0, self.b1, self.b2) / power(1.0, self.a1, self.a2))
    }
}

/// State of a second-order section (transposed direct form II, double precision).
#[derive(Clone, Copy, Debug, Default)]
pub struct Biquad {
    s1: f64,
    s2: f64,
}

impl Biquad {
    #[inline(always)]
    pub fn tick(&mut self, c: &Coeffs, x: f64) -> f64 {
        let y = c.b0 * x + self.s1;
        self.s1 = flush(c.b1 * x - c.a1 * y + self.s2);
        self.s2 = flush(c.b2 * x - c.a2 * y);
        y
    }
}

/// `tan(π f / rate)`, the frequency setting of [`Svf`].
#[inline]
pub fn warp(freq: f32, rate: f32) -> f32 {
    math::tan(PI * freq.clamp(10.0, rate * 0.49) as f64 / rate as f64) as f32
}

/// State-variable filter that can move quickly without noise. `k` is 1/Q: 2 without resonance, near 0 it rings.
#[derive(Clone, Copy, Debug, Default)]
pub struct Svf {
    ic1: f32,
    ic2: f32,
}

impl Svf {
    #[inline]
    pub fn coefs(g: f32, k: f32) -> [f32; 3] {
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        [a1, a2, g * a2]
    }

    /// Returns (low, band, high).
    #[inline]
    pub fn step(&mut self, x: f32, k: f32, [a1, a2, a3]: [f32; 3]) -> (f32, f32, f32) {
        let v3 = x - self.ic2;
        let v1 = a1 * self.ic1 + a2 * v3;
        let v2 = self.ic2 + a2 * self.ic1 + a3 * v3;
        self.ic1 = math::flush32(2.0 * v1 - self.ic1);
        self.ic2 = math::flush32(2.0 * v2 - self.ic2);
        (v2, v1, x - k * v1 - v2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn designs_have_the_gain_they_name() {
        let at = |s, f, q, g, x| Coeffs::design(s, 48000.0, f, q, g).response_db(x, 48000.0);
        assert!((at(Shape::Peak, 1000.0, 1.0, 6.0, 1000.0) - 6.0).abs() < 1e-9);
        assert!((at(Shape::LowShelf, 200.0, 0.707, -9.0, 5.0) + 9.0).abs() < 0.01);
        assert!((at(Shape::HighShelf, 5000.0, 0.707, 4.0, 23000.0) - 4.0).abs() < 0.05);
        assert!((at(Shape::HighShelf, 5000.0, 0.707, 4.0, 20.0)).abs() < 0.01);
        assert!((at(Shape::LowPass, 1000.0, std::f64::consts::FRAC_1_SQRT_2, 0.0, 1000.0) + 3.0103).abs() < 0.001);
        assert!(at(Shape::HighPass, 1000.0, 0.707, 0.0, 100.0) < -39.0);
    }

    #[test]
    fn the_state_variable_filter_passes_low_and_stops_high() {
        let run = |freq: f64| {
            let (mut f, c) = (Svf::default(), Svf::coefs(warp(1000.0, 48000.0), std::f32::consts::SQRT_2));
            let mut top = 0.0f32;
            for i in 0..9600 {
                let x = math::sin(2.0 * PI * freq * i as f64 / 48000.0) as f32;
                let y = f.step(x, std::f32::consts::SQRT_2, c).0;
                if i > 4800 {
                    top = top.max(y.abs());
                }
            }
            top
        };
        assert!((run(50.0) - 1.0).abs() < 0.01);
        assert!((run(1000.0) - std::f32::consts::FRAC_1_SQRT_2).abs() < 0.01);
        assert!(run(10000.0) < 0.01);
    }
}
