//! Saturation: overtones from soft to broken. Computed at twice the rate, so they do not fold back.

use super::{Effect, Moment, samples};
use crate::gain::Smoothed;
use crate::math::{self, flush32, sin_turn, tanh};
use crate::oversample::Doubler;
use crate::params::{Values, choice, log, params, range};
use crate::{BLOCK, Block};

params! {
    DRIVE: range("drive", 0.0, 1.0, 0.3, ""),
    TYPE: choice("type", &["tape", "tube", "clip", "fold"], 0),
    TONE: log("tone", 1000.0, 20000.0, 20000.0, "Hz"),
    MIX: range("mix", 0.0, 1.0, 1.0, ""),
    OUTPUT: range("output", -24.0, 12.0, 0.0, "dB"),
}
pub const MAIN: usize = DRIVE;

#[inline(always)]
fn shape(kind: usize, x: f32) -> f32 {
    match kind {
        0 => tanh(x),
        // more on one side than on the other: even overtones; the offset is taken off again
        1 => (tanh(x + 0.35) - 0.336_375_5) * 1.127_6,
        2 => x.clamp(-1.0, 1.0),
        _ => {
            let turns = (x * 0.25).clamp(-8.0, 8.0);
            sin_turn(turns - turns.floor())
        }
    }
}

pub struct Saturation {
    rate: f32,
    kind: usize,
    drive: Smoothed,
    level: Smoothed,
    mix: Smoothed,
    tone: Smoothed,
    doubler: [Doubler; 2],
    dry: [[f32; Doubler::DELAY]; 2],
    at: usize,
    low: [f32; 2],
    dc: [[f32; 2]; 2],
}

impl Saturation {
    pub fn new(rate: f32) -> Self {
        let s = |v| Smoothed::new(v, samples(15.0, rate));
        Saturation {
            rate,
            kind: 0,
            drive: s(1.0),
            level: s(1.0),
            mix: s(1.0),
            tone: s(1.0),
            doubler: Default::default(),
            dry: [[0.0; Doubler::DELAY]; 2],
            at: 0,
            low: [0.0; 2],
            dc: [[0.0; 2]; 2],
        }
    }
}

impl Effect for Saturation {
    fn set(&mut self, v: &Values, _bpm: f64) {
        self.kind = v.pick(TYPE);
        let g = math::db_to_gain(v.get(DRIVE) as f64 * 36.0);
        self.drive.set(g);
        // a signal at −12 dBFS keeps its level, whatever the drive
        let keep = 0.25 / shape(self.kind, 0.25 * g).abs().max(0.15);
        self.level.set(keep * math::db_to_gain(v.get(OUTPUT) as f64));
        self.mix.set(v.get(MIX));
        let tone = v.get(TONE);
        let open = tone >= 20000.0;
        let a = 1.0 - math::exp(-std::f64::consts::TAU * tone as f64 / self.rate as f64) as f32;
        self.tone.set(if open { 1.0 } else { a });
    }

    fn reset(&mut self, _at: Moment) {
        for s in [&mut self.drive, &mut self.level, &mut self.mix, &mut self.tone] {
            s.snap();
        }
        self.doubler.iter_mut().for_each(Doubler::reset);
        (self.dry, self.at) = ([[0.0; Doubler::DELAY]; 2], 0);
        (self.low, self.dc) = ([0.0; 2], [[0.0; 2]; 2]);
    }

    fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
        let kind = self.kind;
        let hold = 1.0 - 2.0 * std::f32::consts::PI * 8.0 / self.rate;
        for i in 0..BLOCK {
            let (g, level) = (self.drive.tick(), self.level.tick());
            let (mix, tone) = (self.mix.tick(), self.tone.tick());
            for (ch, x) in io.iter_mut().enumerate() {
                let dry = std::mem::replace(&mut self.dry[ch][self.at], x[i]);
                let y = self.doubler[ch].process(x[i], |x| shape(kind, x * g));
                self.low[ch] = flush32(self.low[ch] + tone * (y - self.low[ch]));
                // the uneven curve leaves a constant offset
                let [x1, y1] = self.dc[ch];
                let y = flush32(self.low[ch] - x1 + hold * y1);
                self.dc[ch] = [self.low[ch], y];
                x[i] = dry + mix * (y * level - dry);
            }
            self.at = if self.at + 1 == Doubler::DELAY { 0 } else { self.at + 1 };
        }
    }

    fn latency(&self) -> usize {
        Doubler::DELAY
    }
    fn tail(&self) -> usize {
        (self.rate * 0.2) as usize
    }
}
