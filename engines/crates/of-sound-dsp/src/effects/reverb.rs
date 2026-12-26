//! Reverb: eight delay lines that feed each other, with damping in every loop.
//!
//! The network is ported from FilmCraft `crates/audio-dsp/src/effects/time.rs` (commit 323d3456, © 2026 ArtCraft Team and the
//! FilmCraft contributors, MIT). Added: diffusion of the input, so single hits do not rattle, a stereo input, a low cut
//! and a width.

use super::{Effect, Line, Moment, samples};
use crate::gain::Smoothed;
use crate::math::{self, flush32};
use crate::params::{Values, log, params, range};
use crate::{BLOCK, Block};

params! {
    MIX: range("mix", 0.0, 1.0, 0.25, ""),
    SIZE: range("size", 0.0, 1.0, 0.5, ""),
    DECAY: log("decay", 0.1, 20.0, 1.8, "s"),
    DAMP: range("damp", 0.0, 1.0, 0.4, ""),
    PREDELAY: range("predelay", 0.0, 200.0, 12.0, "ms"),
    LOW_CUT: log("lowCut", 20.0, 1000.0, 120.0, "Hz"),
    WIDTH: range("width", 0.0, 1.0, 1.0, ""),
}
pub const MAIN: usize = MIX;

const N: usize = 8;
const BASE_MS: [f32; N] = [29.7, 37.1, 41.1, 43.7, 53.9, 59.3, 67.1, 73.3];
const SCALE_MAX: f32 = 2.0;
const DIFFUSE_MS: [[f32; 4]; 2] = [[4.77, 3.59, 12.73, 9.31], [4.91, 3.43, 12.31, 9.67]];
const LEFT: [f32; N] = [1.0, -1.0, 1.0, -1.0, 1.0, 1.0, -1.0, -1.0];
const RIGHT: [f32; N] = [1.0, 1.0, -1.0, -1.0, 1.0, -1.0, 1.0, -1.0];

pub fn memory(rate: f32) -> usize {
    ((BASE_MS[N - 1] * SCALE_MAX * N as f32 + 400.0 + 60.0) * 0.001 * rate) as usize * 4
}

pub struct Reverb {
    rate: f32,
    lines: Vec<[f32; N]>,
    at: usize,
    len: [Smoothed; N],
    low: [f32; N],
    gains: [f32; N],
    decay: Smoothed,
    damp: Smoothed,
    mix: Smoothed,
    width: Smoothed,
    pre: [Line; 2],
    pre_len: Smoothed,
    diffuse: [[Line; 4]; 2],
    cut: f32,
    cut_state: [f32; 2],
}

impl Reverb {
    pub fn new(rate: f32) -> Self {
        let longest = (BASE_MS[N - 1] * SCALE_MAX * 0.001 * rate) as usize + 4;
        let slow = |v| Smoothed::new(v, samples(60.0, rate));
        let line = |ms: f32| Line::new(samples(ms, rate) as usize + 2);
        Reverb {
            rate,
            lines: vec![[0.0; N]; longest],
            at: 0,
            len: [slow(1.0); N],
            low: [0.0; N],
            gains: [0.0; N],
            decay: slow(1.0),
            damp: slow(0.0),
            mix: slow(0.0),
            width: slow(1.0),
            pre: [line(200.0), line(200.0)],
            pre_len: slow(1.0),
            diffuse: DIFFUSE_MS.map(|side| side.map(line)),
            cut: 0.0,
            cut_state: [0.0; 2],
        }
    }

    /// Loss per turn, so that every line falls by 60 dB in the decay time.
    fn update_gains(&mut self) {
        let decay = self.decay.value().max(0.01);
        for (g, len) in self.gains.iter_mut().zip(&self.len) {
            *g = math::exp2(-9.965_784 * len.value() / (decay * self.rate));
        }
    }

    fn moving(&self) -> bool {
        self.decay.is_moving() || self.len.iter().any(Smoothed::is_moving)
    }
}

impl Effect for Reverb {
    fn set(&mut self, v: &Values, _bpm: f64) {
        let scale = 0.35 + (SCALE_MAX - 0.35) * v.get(SIZE);
        for (len, ms) in self.len.iter_mut().zip(BASE_MS) {
            len.set(ms * scale * 0.001 * self.rate);
        }
        self.pre_len.set((v.get(PREDELAY) * 0.001 * self.rate).max(1.0));
        self.decay.set(v.get(DECAY));
        self.damp.set(v.get(DAMP) * 0.85);
        self.mix.set(v.get(MIX));
        self.width.set(v.get(WIDTH));
        self.cut = 1.0 - math::exp(-std::f64::consts::TAU * v.get(LOW_CUT) as f64 / self.rate as f64) as f32;
    }

    fn reset(&mut self, _at: Moment) {
        self.lines.fill([0.0; N]);
        self.len.iter_mut().for_each(Smoothed::snap);
        for s in [&mut self.decay, &mut self.damp, &mut self.mix, &mut self.width, &mut self.pre_len] {
            s.snap();
        }
        self.pre.iter_mut().for_each(Line::clear);
        self.diffuse.iter_mut().flatten().for_each(Line::clear);
        (self.low, self.cut_state) = ([0.0; N], [0.0; 2]);
        self.update_gains();
    }

    fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
        let n = self.lines.len();
        let [left, right] = io;
        for i in 0..BLOCK {
            if self.moving() {
                self.len.iter_mut().for_each(|l| {
                    l.tick();
                });
                self.decay.tick();
                if i & 15 == 0 || !self.moving() {
                    self.update_gains();
                }
            }
            let (damp, mix, pre) = (self.damp.tick(), self.mix.tick(), self.pre_len.tick());
            let width = self.width.tick();

            let dry = [left[i], right[i]];
            let mut input = [0.0f32; 2];
            for ch in 0..2 {
                self.cut_state[ch] = flush32(self.cut_state[ch] + self.cut * (dry[ch] - self.cut_state[ch]));
                self.pre[ch].push(dry[ch] - self.cut_state[ch]);
                let mut x = self.pre[ch].read(pre);
                for (stage, ms) in self.diffuse[ch].iter_mut().zip(DIFFUSE_MS[ch]) {
                    let held = stage.read(ms * 0.001 * self.rate);
                    let v = x + 0.62 * held;
                    stage.push(v);
                    x = held - 0.62 * v;
                }
                input[ch] = x;
            }

            let mut v = [0.0f32; N];
            let mut sum = 0.0;
            for k in 0..N {
                let d = self.len[k].value().clamp(1.0, (n - 2) as f32);
                let whole = d as usize;
                let part = d - whole as f32;
                let a = if self.at >= whole { self.at - whole } else { self.at + n - whole };
                let b = if a == 0 { n - 1 } else { a - 1 };
                let x = self.lines[a][k] + (self.lines[b][k] - self.lines[a][k]) * part;
                self.low[k] = flush32(x + (self.low[k] - x) * damp);
                v[k] = self.low[k] * self.gains[k];
                sum += v[k];
            }
            let (mut wl, mut wr) = (0.0f32, 0.0f32);
            let back = sum * (2.0 / N as f32);
            let row = &mut self.lines[self.at];
            for k in 0..N {
                row[k] = flush32(v[k] - back + 0.5 * input[k & 1]);
                wl += LEFT[k] * v[k];
                wr += RIGHT[k] * v[k];
            }
            self.at = if self.at + 1 == n { 0 } else { self.at + 1 };
            let (mid, side) = ((wl + wr) * 0.35, (wl - wr) * 0.35 * width);
            left[i] = dry[0] + mix * (mid + side - dry[0]);
            right[i] = dry[1] + mix * (mid - side - dry[1]);
        }
    }

    fn tail(&self) -> usize {
        (self.rate * 0.4) as usize
    }
}
