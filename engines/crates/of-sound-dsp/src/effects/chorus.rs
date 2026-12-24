//! Chorus: three copies whose delay moves slowly make one voice sound like several. With feedback it becomes a flanger.

use super::{Effect, Lfo, Line, Moment, samples};
use crate::gain::Smoothed;
use crate::params::{Values, log, params, range};
use crate::{BLOCK, Block};

params! {
    MIX: range("mix", 0.0, 1.0, 0.4, ""),
    RATE: log("rate", 0.05, 8.0, 0.6, "Hz"),
    DEPTH: range("depth", 0.0, 1.0, 0.4, ""),
    DELAY: range("delay", 1.0, 30.0, 11.0, "ms"),
    FEEDBACK: range("feedback", 0.0, 0.9, 0.0, ""),
    WIDTH: range("width", 0.0, 1.0, 1.0, ""),
}
pub const MAIN: usize = MIX;
const VOICES: usize = 3;

pub struct Chorus {
    rate: f32,
    hz: f32,
    lfo: Lfo,
    lines: [Line; 2],
    mix: Smoothed,
    depth: Smoothed,
    delay: Smoothed,
    feedback: Smoothed,
    width: Smoothed,
}

impl Chorus {
    pub fn new(rate: f32) -> Self {
        let s = |v| Smoothed::new(v, samples(40.0, rate));
        let line = || Line::new(samples(45.0, rate) as usize);
        Chorus {
            rate,
            hz: 0.6,
            lfo: Lfo::default(),
            lines: [line(), line()],
            mix: s(0.0),
            depth: s(0.0),
            delay: s(1.0),
            feedback: s(0.0),
            width: s(1.0),
        }
    }
}

impl Effect for Chorus {
    fn set(&mut self, v: &Values, _bpm: f64) {
        let ms = self.rate * 0.001;
        self.hz = v.get(RATE);
        self.mix.set(v.get(MIX));
        self.delay.set(v.get(DELAY) * ms);
        // never deeper than the delay is long
        self.depth.set((v.get(DEPTH) * 7.0).min(v.get(DELAY) * 0.9) * ms);
        self.feedback.set(v.get(FEEDBACK));
        self.width.set(v.get(WIDTH));
    }

    fn reset(&mut self, at: Moment) {
        self.lfo.place(at.time * self.hz as f64);
        self.lines.iter_mut().for_each(Line::clear);
        for s in [&mut self.mix, &mut self.depth, &mut self.delay, &mut self.feedback, &mut self.width] {
            s.snap();
        }
    }

    fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
        let turn = self.hz as f64 / self.rate as f64;
        let [left, right] = io;
        for i in 0..BLOCK {
            let (mix, depth, delay) = (self.mix.tick(), self.depth.tick(), self.delay.tick());
            let (feedback, width) = (self.feedback.tick(), self.width.tick());
            self.lfo.advance(turn);
            let mut wet = [0.0f32; 2];
            for (ch, wet) in wet.iter_mut().enumerate() {
                for v in 0..VOICES {
                    let shift = v as f32 / VOICES as f32 + if ch == 1 { 0.25 * width } else { 0.0 };
                    let shift = if shift >= 1.0 { shift - 1.0 } else { shift };
                    let spread = 1.0 + 0.17 * v as f32;
                    *wet += self.lines[ch].read(delay * spread + depth * self.lfo.sine(shift));
                }
                *wet *= 0.577;
            }
            self.lines[0].push(left[i] + feedback * 0.577 * wet[0]);
            self.lines[1].push(right[i] + feedback * 0.577 * wet[1]);
            left[i] += mix * (wet[0] - left[i]);
            right[i] += mix * (wet[1] - right[i]);
        }
    }

    fn tail(&self) -> usize {
        samples(60.0, self.rate) as usize
    }
    fn advance(&mut self, frames: usize) {
        self.lfo.advance(self.hz as f64 / self.rate as f64 * frames as f64);
    }
}
