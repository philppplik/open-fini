//! Filter with resonance that can move by itself, in hertz or with the beat.

use super::{DIVISIONS, Effect, Lfo, Moment, quarters, samples};
use crate::filter::{Svf, warp};
use crate::gain::Smoothed;
use crate::math::{exp2, log2, tanh};
use crate::params::{Values, choice, log, params, range};
use crate::{BLOCK, Block};

params! {
    CUTOFF: log("cutoff", 20.0, 20000.0, 20000.0, "Hz"),
    TYPE: choice("type", &["lowpass", "highpass", "bandpass", "notch"], 0),
    RESONANCE: range("resonance", 0.0, 1.0, 0.1, ""),
    SLOPE: choice("slope", &["12", "24"], 0),
    DRIVE: range("drive", 0.0, 1.0, 0.0, ""),
    LFO_AMOUNT: range("lfoAmount", 0.0, 4.0, 0.0, "octaves"),
    LFO_RATE: log("lfoRate", 0.02, 20.0, 0.5, "Hz"),
    LFO_SYNC: choice("lfoSync", DIVISIONS, 0),
}
pub const MAIN: usize = CUTOFF;
/// Samples between two positions of the cutoff.
const STEP: usize = 16;

pub struct Filter {
    rate: f32,
    kind: usize,
    steep: bool,
    /// Octaves over 1 Hz.
    cutoff: Smoothed,
    k: Smoothed,
    drive: Smoothed,
    amount: Smoothed,
    /// Turns of the oscillator per sample, and per quarter note when it follows the beat.
    turn: f64,
    per_beat: f64,
    hz: f64,
    lfo: Lfo,
    state: [[Svf; 2]; 2],
}

impl Filter {
    pub fn new(rate: f32) -> Self {
        let s = |v, ms| Smoothed::new(v, (samples(ms, rate) / STEP as u32).max(1));
        Filter {
            rate,
            kind: 0,
            steep: false,
            cutoff: s(14.0, 15.0),
            k: s(1.4, 15.0),
            drive: s(0.0, 15.0),
            amount: s(0.0, 15.0),
            turn: 0.0,
            per_beat: 0.0,
            hz: 0.5,
            lfo: Lfo::default(),
            state: Default::default(),
        }
    }
}

impl Effect for Filter {
    fn set(&mut self, v: &Values, bpm: f64) {
        self.kind = v.pick(TYPE);
        self.steep = v.pick(SLOPE) == 1;
        self.cutoff.set(log2(v.get(CUTOFF)));
        let r = v.get(RESONANCE);
        self.k.set(1.414 * (1.0 - r) * (1.0 - r) + 0.04);
        self.drive.set(v.get(DRIVE));
        self.amount.set(v.get(LFO_AMOUNT));
        let beats = quarters(v.pick(LFO_SYNC));
        self.per_beat = if beats > 0.0 { 1.0 / beats } else { 0.0 };
        self.hz = if beats > 0.0 { bpm / 60.0 / beats } else { v.get(LFO_RATE) as f64 };
        self.turn = self.hz / self.rate as f64;
    }

    fn reset(&mut self, at: Moment) {
        self.lfo.place(if self.per_beat > 0.0 { at.beat * self.per_beat } else { at.time * self.hz });
        self.state = Default::default();
        for s in [&mut self.cutoff, &mut self.k, &mut self.drive, &mut self.amount] {
            s.snap();
        }
    }

    fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
        for from in (0..BLOCK).step_by(STEP) {
            let octave = self.cutoff.tick() + self.amount.tick() * self.lfo.sine(0.0);
            let (k, drive) = (self.k.tick(), self.drive.tick());
            self.lfo.advance(self.turn * STEP as f64);
            let c = Svf::coefs(warp(exp2(octave), self.rate), k);
            let g = 1.0 + drive * 7.0;
            for (x, state) in io.iter_mut().zip(&mut self.state) {
                for x in &mut x[from..from + STEP] {
                    let mut y = if drive > 0.0 { tanh(*x * g) / (1.0 + drive * 2.0) } else { *x };
                    for f in &mut state[..1 + self.steep as usize] {
                        let (low, band, high) = f.step(y, k, c);
                        y = match self.kind {
                            0 => low,
                            1 => high,
                            2 => band * k,
                            _ => y - band * k,
                        };
                    }
                    *x = y;
                }
            }
        }
    }

    fn tail(&self) -> usize {
        (self.rate * 0.3) as usize
    }
    fn advance(&mut self, frames: usize) {
        self.lfo.advance(self.turn * frames as f64);
    }
}
