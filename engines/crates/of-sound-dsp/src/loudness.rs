//! Loudness after ITU-R BS.1770 and EBU R 128: momentary (400 ms), short-term (3 s), integrated with both gates, and
//! the true peak.
//!
//! Ported from FilmCraft `crates/audio-dsp/src/loudness.rs` (commit 323d3456, © 2026 ArtCraft Team and the FilmCraft
//! contributors, MIT). Changed: stereo only, functions from `libm`, a coarser histogram that still sums exact energies.

use crate::Block;
use crate::filter::{Biquad, Coeffs};
use crate::math;
use crate::oversample::{Bank, Interpolator};
use std::f64::consts::PI;

const LOWEST: f64 = -70.0;
const STEP: f64 = 0.1;
const BINS: usize = 900;
/// Pieces of 100 ms in the short-term window, and in the momentary one.
const SHORT: usize = 30;
const MOMENT: usize = 4;

pub fn energy_to_lufs(e: f64) -> f64 {
    if e <= 0.0 { f64::NEG_INFINITY } else { -0.691 + 10.0 * math::log10(e) }
}

/// The two filters of the K-weighting for any rate, from their analog prototypes.
fn k_weighting(rate: f64) -> [Coeffs; 2] {
    let section = |f0: f64, q: f64| {
        let k = math::tan(PI * f0 / rate);
        (k, q, 1.0 + k / q + k * k)
    };
    let (k, q, a0) = section(1_681.974_450_955_533, 0.707_175_236_955_419_6);
    let vh = math::pow(10.0, 3.999_843_853_973_347 / 20.0);
    let vb = math::pow(vh, 0.499_666_774_154_541_6);
    let shelf = Coeffs {
        b0: (vh + vb * k / q + k * k) / a0,
        b1: 2.0 * (k * k - vh) / a0,
        b2: (vh - vb * k / q + k * k) / a0,
        a1: 2.0 * (k * k - 1.0) / a0,
        a2: (1.0 - k / q + k * k) / a0,
    };
    let (k, q, a0) = section(38.135_470_876_024_44, 0.500_327_037_323_877_3);
    let low_cut = Coeffs { b0: 1.0, b1: -2.0, b2: 1.0, a1: 2.0 * (k * k - 1.0) / a0, a2: (1.0 - k / q + k * k) / a0 };
    [shelf, low_cut]
}

#[derive(Clone, Debug)]
pub struct Meter {
    filters: [Coeffs; 2],
    state: [[Biquad; 2]; 2],
    piece: usize,
    filled: usize,
    energy: f64,
    ring: [f64; SHORT],
    pos: usize,
    seen: u64,
    count: Vec<u64>,
    sums: Vec<f64>,
    bank: Bank,
    between: [Interpolator; 2],
    peak: f32,
    /// Sums for the likeness of left and right.
    cross: [f64; 3],
}

impl Meter {
    pub fn new(rate: f64) -> Self {
        Meter {
            filters: k_weighting(rate),
            state: Default::default(),
            piece: (rate * 0.1).round().max(1.0) as usize,
            filled: 0,
            energy: 0.0,
            ring: [0.0; SHORT],
            pos: 0,
            seen: 0,
            count: vec![0; BINS],
            sums: vec![0.0; BINS],
            bank: Bank::for_rate(rate),
            between: Default::default(),
            peak: 0.0,
            cross: [0.0; 3],
        }
    }

    pub fn reset(&mut self) {
        self.state = Default::default();
        (self.filled, self.energy, self.pos, self.seen, self.peak) = (0, 0.0, 0, 0, 0.0);
        self.ring = [0.0; SHORT];
        self.count.fill(0);
        self.sums.fill(0.0);
        self.between = Default::default();
        self.cross = [0.0; 3];
    }

    /// Measures the first `frames` of a block.
    pub fn process(&mut self, block: &Block, frames: usize) {
        for i in 0..frames.min(crate::BLOCK) {
            for (ch, x) in block.iter().enumerate() {
                let x = x[i];
                let [a, b] = &mut self.state[ch];
                let y = b.tick(&self.filters[1], a.tick(&self.filters[0], x as f64));
                self.energy += y * y;
                self.peak = self.peak.max(x.abs()).max(self.between[ch].push_peak(&self.bank, x));
            }
            let (l, r) = (block[0][i] as f64, block[1][i] as f64);
            self.cross = [self.cross[0] + l * r, self.cross[1] + l * l, self.cross[2] + r * r];
            self.filled += 1;
            if self.filled == self.piece {
                self.finish_piece();
            }
        }
    }

    fn finish_piece(&mut self) {
        self.ring[self.pos] = self.energy / self.piece as f64;
        self.pos = (self.pos + 1) % SHORT;
        self.seen += 1;
        (self.filled, self.energy) = (0, 0.0);
        self.cross = self.cross.map(|x| x * 0.75);
        if self.seen >= MOMENT as u64 {
            let e = self.window(MOMENT);
            let l = energy_to_lufs(e);
            if l >= LOWEST {
                let bin = (((l - LOWEST) / STEP) as usize).min(BINS - 1);
                self.count[bin] += 1;
                self.sums[bin] += e;
            }
        }
    }

    /// Mean energy of the last `n` pieces, or of as many as there are.
    fn window(&self, n: usize) -> f64 {
        let n = n.min(self.seen as usize);
        let sum: f64 = (1..=n).map(|i| self.ring[(self.pos + SHORT - i) % SHORT]).sum();
        if n == 0 { 0.0 } else { sum / n as f64 }
    }

    pub fn momentary(&self) -> f64 {
        energy_to_lufs(self.window(MOMENT))
    }
    pub fn short_term(&self) -> f64 {
        energy_to_lufs(self.window(SHORT))
    }

    fn gated(&self, from: usize) -> f64 {
        let n: u64 = self.count[from..].iter().sum();
        if n == 0 { 0.0 } else { self.sums[from..].iter().sum::<f64>() / n as f64 }
    }

    /// Integrated loudness since the last reset; −∞ before anything was loud enough.
    pub fn integrated(&self) -> f64 {
        let threshold = energy_to_lufs(self.gated(0)) - 10.0;
        let from = ((threshold - LOWEST) / STEP).ceil().clamp(0.0, BINS as f64 - 1.0);
        energy_to_lufs(self.gated(if threshold.is_finite() { from as usize } else { 0 }))
    }

    /// Highest true peak since the last reset, as an amplitude.
    pub fn true_peak(&self) -> f32 {
        self.peak
    }

    /// 1 for equal sides, 0 for unrelated ones, −1 when they cancel in mono.
    pub fn correlation(&self) -> f32 {
        let power = (self.cross[1] * self.cross[2]).sqrt();
        if power < 1e-12 { 1.0 } else { (self.cross[0] / power).clamp(-1.0, 1.0) as f32 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::BLOCK;

    /// (seconds, level in dBFS) of a stereo 1 kHz tone, as in the test signals of EBU Tech 3341.
    fn measure(rate: f64, parts: &[(f64, f64)]) -> Meter {
        let mut m = Meter::new(rate);
        let mut i = 0usize;
        let mut block = crate::SILENCE;
        let mut n = 0;
        for &(seconds, db) in parts {
            let a = math::pow(10.0, db / 20.0);
            for _ in 0..(seconds * rate) as usize {
                let x = (a * math::sin(2.0 * PI * 1000.0 * i as f64 / rate)) as f32;
                block[0][n] = x;
                block[1][n] = x;
                (i, n) = (i + 1, n + 1);
                if n == BLOCK {
                    m.process(&block, BLOCK);
                    n = 0;
                }
            }
        }
        m.process(&block, n);
        m
    }

    #[test]
    fn loudness_meets_the_test_signals_of_the_ebu() {
        for rate in [44100.0, 48000.0, 96000.0] {
            let near = |parts: &[(f64, f64)], lufs: f64| {
                let got = measure(rate, parts).integrated();
                assert!((got - lufs).abs() <= 0.1, "{rate} {parts:?}: {got}");
            };
            near(&[(20.0, -23.0)], -23.0);
            near(&[(20.0, -33.0)], -33.0);
            near(&[(10.0, -36.0), (60.0, -23.0), (10.0, -36.0)], -23.0);
            near(&[(10.0, -72.0), (10.0, -36.0), (60.0, -23.0), (10.0, -36.0), (10.0, -72.0)], -23.0);
            near(&[(20.0, -26.0), (20.1, -20.0), (20.0, -26.0)], -23.0);
        }
        let m = measure(48000.0, &[(5.0, -23.0)]);
        assert!((m.short_term() + 23.0).abs() < 0.1 && (m.momentary() + 23.0).abs() < 0.1);
        assert!((20.0 * math::log10(m.true_peak() as f64) + 23.0).abs() < 0.2);
        assert!((m.correlation() - 1.0).abs() < 1e-6);
        assert_eq!(Meter::new(48000.0).integrated(), f64::NEG_INFINITY);
    }
}
