//! Values between the samples: the interpolator of the true-peak meter and a doubling of the rate for distortion.
//!
//! `Bank` and `Interpolator` are ported from FilmCraft `crates/audio-dsp/src/oversample.rs` (commit 323d3456, © 2026 ArtCraft
//! Team and the FilmCraft contributors, MIT). `Doubler` is OpenFini's own.

use crate::math::{self, flush32};
use std::f64::consts::PI;

pub const TAPS: usize = 16;

fn bessel_i0(x: f64) -> f64 {
    let (mut sum, mut term, q) = (1.0, 1.0, x * x / 4.0);
    for k in 1..50 {
        term *= q / (k * k) as f64;
        sum += term;
    }
    sum
}

/// A windowed sinc (Kaiser): `t` in samples of the lower rate, `r` from −1 to 1 across the window.
pub(crate) fn windowed_sinc(t: f64, r: f64, beta: f64) -> f64 {
    let sinc = if t.abs() < 1e-12 { 1.0 } else { math::sin(PI * t) / (PI * t) };
    sinc * bessel_i0(beta * (1.0 - r * r).max(0.0).sqrt()) / bessel_i0(beta)
}

/// Coefficients that compute `factor` values per sample.
#[derive(Clone, Debug)]
pub struct Bank {
    coeffs: Vec<[f32; TAPS]>,
}

impl Bank {
    /// Enough values for true peaks after BS.1770: at least 176.4 kHz.
    pub fn for_rate(rate: f64) -> Self {
        let factor = if rate < 88_200.0 {
            4
        } else if rate < 176_400.0 {
            2
        } else {
            1
        };
        let centre = (factor * TAPS - 1) as f64 / 2.0;
        let coeffs = (0..factor).map(|p| {
            let c: [f64; TAPS] = std::array::from_fn(|j| {
                let m = (p + factor * j) as f64 - centre;
                windowed_sinc(m / factor as f64, m / (centre + 1.0), 8.0)
            });
            let sum: f64 = c.iter().sum();
            c.map(|x| (x / sum) as f32)
        });
        Bank { coeffs: coeffs.collect() }
    }

    /// Delay of the values against the sound, in samples.
    pub const DELAY: usize = TAPS / 2;
}

#[derive(Clone, Debug, Default)]
pub struct Interpolator {
    /// Written twice, so the last samples always lie next to each other.
    past: [[f32; TAPS]; 2],
    pos: usize,
}

impl Interpolator {
    /// Takes one sample and returns the highest value near it.
    #[inline]
    pub fn push_peak(&mut self, bank: &Bank, x: f32) -> f32 {
        if bank.coeffs.len() == 1 {
            return x.abs();
        }
        self.pos = if self.pos == 0 { TAPS - 1 } else { self.pos - 1 };
        let past = self.past.as_flattened_mut();
        past[self.pos] = x;
        past[self.pos + TAPS] = x;
        let window = &past[self.pos..self.pos + TAPS];
        let mut peak = 0.0f32;
        for c in &bank.coeffs {
            let mut acc = [0.0f32; 4];
            for (c, w) in c.as_chunks::<4>().0.iter().zip(window.as_chunks::<4>().0) {
                for i in 0..4 {
                    acc[i] += c[i] * w[i];
                }
            }
            peak = peak.max(((acc[0] + acc[2]) + (acc[1] + acc[3])).abs());
        }
        peak
    }
}

const HALF: usize = 12;

/// Runs a function at twice the rate, so the overtones it makes do not fold back into the audible range. Half-band
/// filters of 47 taps; every other coefficient is zero.
#[derive(Clone, Debug)]
pub struct Doubler {
    /// The filter without its zeros and its middle.
    c: [f32; SPAN],
    /// Written twice, so the last samples always lie next to each other, the newest first.
    up: [f32; 2 * SPAN],
    down: [f32; 2 * SPAN],
    middle: [f32; 2 * SPAN],
    at: usize,
}

const SPAN: usize = 2 * HALF;

impl Default for Doubler {
    fn default() -> Self {
        Self::new()
    }
}

impl Doubler {
    /// Delay of the whole trip in samples of the outer rate.
    pub const DELAY: usize = SPAN - 1;

    pub fn new() -> Self {
        let half: [f64; HALF] = std::array::from_fn(|i| {
            let m = (2 * i + 1) as f64;
            windowed_sinc(m / 2.0, m / SPAN as f64, 8.0)
        });
        let sum: f64 = half.iter().sum::<f64>() * 2.0;
        let c = std::array::from_fn(|i| (half[if i < HALF { HALF - 1 - i } else { i - HALF }] / sum) as f32);
        Doubler { c, up: [0.0; 2 * SPAN], down: [0.0; 2 * SPAN], middle: [0.0; 2 * SPAN], at: 0 }
    }

    pub fn reset(&mut self) {
        *self = Doubler { c: self.c, up: [0.0; 2 * SPAN], down: [0.0; 2 * SPAN], middle: [0.0; 2 * SPAN], at: 0 };
    }

    #[inline(always)]
    fn put(ring: &mut [f32; 2 * SPAN], at: usize, x: f32) {
        let x = flush32(x);
        ring[at] = x;
        ring[at + SPAN] = x;
    }

    #[inline(always)]
    fn fir(c: &[f32; SPAN], ring: &[f32; 2 * SPAN], at: usize) -> f32 {
        let mut acc = [0.0f32; 4];
        let past = &ring[at..at + SPAN];
        for (c, x) in c.as_chunks::<4>().0.iter().zip(past.as_chunks::<4>().0) {
            for i in 0..4 {
                acc[i] += c[i] * x[i];
            }
        }
        (acc[0] + acc[2]) + (acc[1] + acc[3])
    }

    #[inline(always)]
    pub fn process(&mut self, x: f32, mut f: impl FnMut(f32) -> f32) -> f32 {
        self.at = if self.at == 0 { SPAN - 1 } else { self.at - 1 };
        let at = self.at;
        Self::put(&mut self.up, at, x);
        // the sample itself, then the value between it and the next
        Self::put(&mut self.middle, at, f(self.up[at + HALF]));
        Self::put(&mut self.down, at, f(Self::fir(&self.c, &self.up, at)));
        0.5 * (self.middle[at + HALF - 1] + Self::fir(&self.c, &self.down, at))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn true_peaks_lie_between_the_samples() {
        // a tone at a quarter of the rate whose samples all miss its top
        let bank = Bank::for_rate(48000.0);
        let mut it = Interpolator::default();
        let mut top = 0.0f32;
        for i in 0..4000 {
            let p = it.push_peak(&bank, math::sin(PI * (0.5 * i as f64 + 0.25)) as f32);
            if i > 100 {
                top = top.max(p);
            }
        }
        assert!((top - 1.0).abs() < 0.02, "{top}");
    }

    #[test]
    fn the_doubler_returns_the_sound_after_its_delay() {
        let mut d = Doubler::new();
        let tone = |i: i64| math::sin(2.0 * PI * 3000.0 * i as f64 / 48000.0) as f32;
        for i in 0..2000i64 {
            let y = d.process(tone(i), |x| x);
            if i > 100 {
                assert!((y - tone(i - Doubler::DELAY as i64)).abs() < 1e-3, "{i}: {y}");
            }
        }
    }
}
