//! Width of the stereo picture, a middle for the low notes, balance and level.

use super::{Effect, Moment, samples};
use crate::gain::{Smoothed, pan_gains};
use crate::math::{self, flush32};
use crate::params::{Values, log, params, range, toggle};
use crate::{BLOCK, Block};

params! {
    WIDTH: range("width", 0.0, 2.0, 1.0, ""),
    BASS_MONO: log("bassMono", 20.0, 500.0, 20.0, "Hz"),
    BALANCE: range("balance", -1.0, 1.0, 0.0, ""),
    GAIN: range("gain", -24.0, 24.0, 0.0, "dB"),
    SWAP: toggle("swap", false),
}
pub const MAIN: usize = WIDTH;

pub struct Width {
    rate: f32,
    side: Smoothed,
    gains: [Smoothed; 2],
    swap: Smoothed,
    /// 0: the low part of the side signal stays.
    cut: f32,
    low: [f32; 2],
}

impl Width {
    pub fn new(rate: f32) -> Self {
        let s = |v| Smoothed::new(v, samples(15.0, rate));
        Width { rate, side: s(1.0), gains: [s(1.0); 2], swap: s(0.0), cut: 0.0, low: [0.0; 2] }
    }
}

impl Effect for Width {
    fn set(&mut self, v: &Values, _bpm: f64) {
        self.side.set(v.get(WIDTH));
        let g = math::db_to_gain(v.get(GAIN) as f64);
        for (s, pan) in self.gains.iter_mut().zip(pan_gains(v.get(BALANCE))) {
            s.set(g * pan);
        }
        self.swap.set(v.get(SWAP));
        let hz = v.get(BASS_MONO);
        self.cut = if hz <= 20.0 {
            0.0
        } else {
            1.0 - math::exp(-std::f64::consts::TAU * hz as f64 / self.rate as f64) as f32
        };
    }

    fn reset(&mut self, _at: Moment) {
        self.side.snap();
        self.gains.iter_mut().for_each(Smoothed::snap);
        self.swap.snap();
        self.low = [0.0; 2];
    }

    fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
        let [left, right] = io;
        for i in 0..BLOCK {
            let (width, swap) = (self.side.tick(), self.swap.tick());
            let g = [self.gains[0].tick(), self.gains[1].tick()];
            let (mut l, mut r) = (left[i], right[i]);
            if width != 1.0 || self.cut > 0.0 || swap > 0.0 {
                let (mid, mut side) = ((l + r) * 0.5, (l - r) * 0.5);
                if self.cut > 0.0 {
                    self.low[0] = flush32(self.low[0] + self.cut * (side - self.low[0]));
                    side -= self.low[0];
                    self.low[1] = flush32(self.low[1] + self.cut * (side - self.low[1]));
                    side -= self.low[1];
                }
                side *= width * (1.0 - 2.0 * swap);
                (l, r) = (mid + side, mid - side);
            }
            left[i] = l * g[0];
            right[i] = r * g[1];
        }
    }
}
