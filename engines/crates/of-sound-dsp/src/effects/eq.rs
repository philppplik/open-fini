//! Equalizer with a low cut, two shelves, two bells, a high cut and one knob from dark to bright.

use super::{Effect, Moment, samples};
use crate::filter::{Biquad, Coeffs, Shape};
use crate::params::{Values, log, params, range};
use crate::{BLOCK, Block};

params! {
    TILT: range("tilt", -1.0, 1.0, 0.0, ""),
    LOW_CUT: log("lowCut", 20.0, 1000.0, 20.0, "Hz"),
    LOW: range("low", -18.0, 18.0, 0.0, "dB"),
    LOW_FREQ: log("lowFreq", 30.0, 500.0, 110.0, "Hz"),
    LOW_MID: range("lowMid", -18.0, 18.0, 0.0, "dB"),
    LOW_MID_FREQ: log("lowMidFreq", 100.0, 2000.0, 400.0, "Hz"),
    LOW_MID_Q: log("lowMidQ", 0.2, 10.0, 1.0, ""),
    HIGH_MID: range("highMid", -18.0, 18.0, 0.0, "dB"),
    HIGH_MID_FREQ: log("highMidFreq", 500.0, 10000.0, 2500.0, "Hz"),
    HIGH_MID_Q: log("highMidQ", 0.2, 10.0, 1.0, ""),
    HIGH: range("high", -18.0, 18.0, 0.0, "dB"),
    HIGH_FREQ: log("highFreq", 1500.0, 16000.0, 7000.0, "Hz"),
    HIGH_CUT: log("highCut", 1000.0, 20000.0, 20000.0, "Hz"),
}
pub const MAIN: usize = TILT;

const BANDS: usize = 8;
const Q: f64 = std::f64::consts::FRAC_1_SQRT_2;

pub struct Eq {
    rate: f32,
    now: [Coeffs; BANDS],
    from: [Coeffs; BANDS],
    to: [Coeffs; BANDS],
    state: [[Biquad; 2]; BANDS],
    left: u32,
    ramp: u32,
}

impl Eq {
    pub fn new(rate: f32) -> Self {
        let flat = [Coeffs::IDENTITY; BANDS];
        Eq { rate, now: flat, from: flat, to: flat, state: Default::default(), left: 0, ramp: samples(10.0, rate) }
    }
}

impl Effect for Eq {
    fn set(&mut self, v: &Values, _bpm: f64) {
        let rate = self.rate as f64;
        let band = |shape, freq: f32, q: f64, gain: f32| {
            if gain == 0.0 { Coeffs::IDENTITY } else { Coeffs::design(shape, rate, freq as f64, q, gain as f64) }
        };
        let cut = |shape, freq: f32, open: f32| {
            if freq == open { Coeffs::IDENTITY } else { Coeffs::design(shape, rate, freq as f64, Q, 0.0) }
        };
        let tilt = v.get(TILT) * 6.0;
        let to = [
            cut(Shape::HighPass, v.get(LOW_CUT), 20.0),
            band(Shape::LowShelf, v.get(LOW_FREQ), Q, v.get(LOW)),
            band(Shape::Peak, v.get(LOW_MID_FREQ), v.get(LOW_MID_Q) as f64, v.get(LOW_MID)),
            band(Shape::Peak, v.get(HIGH_MID_FREQ), v.get(HIGH_MID_Q) as f64, v.get(HIGH_MID)),
            band(Shape::HighShelf, v.get(HIGH_FREQ), Q, v.get(HIGH)),
            cut(Shape::LowPass, v.get(HIGH_CUT), 20000.0),
            band(Shape::LowShelf, 350.0, 0.5, -tilt),
            band(Shape::HighShelf, 2000.0, 0.5, tilt),
        ];
        if to != self.to {
            (self.from, self.to, self.left) = (self.now, to, self.ramp);
        }
    }

    fn reset(&mut self, _at: Moment) {
        (self.now, self.from, self.left) = (self.to, self.to, 0);
        self.state = Default::default();
    }

    fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
        let start = self.left;
        for band in 0..BANDS {
            let (from, to) = (self.from[band], self.to[band]);
            let moving = start > 0 && from != to;
            if !moving && to == Coeffs::IDENTITY {
                self.state[band] = Default::default();
                continue;
            }
            for (x, state) in io.iter_mut().zip(&mut self.state[band]) {
                if moving {
                    for i in 0..BLOCK {
                        let left = start.saturating_sub(i as u32 + 1);
                        let c = from.mix(&to, 1.0 - left as f64 / self.ramp as f64);
                        x[i] = state.tick(&c, x[i] as f64) as f32;
                    }
                } else {
                    for x in x.iter_mut() {
                        *x = state.tick(&to, *x as f64) as f32;
                    }
                }
            }
        }
        self.left = start.saturating_sub(BLOCK as u32);
        for band in 0..BANDS {
            let t = 1.0 - self.left as f64 / self.ramp as f64;
            self.now[band] = if self.left == 0 { self.to[band] } else { self.from[band].mix(&self.to[band], t) };
        }
    }

    fn tail(&self) -> usize {
        (self.rate * 0.05) as usize
    }
}
