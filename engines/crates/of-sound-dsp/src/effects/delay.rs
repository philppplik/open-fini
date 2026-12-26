//! Echo in milliseconds or in note lengths, with damping in the loop and a mode that jumps between the sides.
//!
//! The idea of a time that glides like a tape comes from FilmCraft `crates/audio-dsp/src/effects/time.rs`; the code is our own.

use super::{DIVISIONS, Effect, Line, Moment, quarters, samples};
use crate::gain::Smoothed;
use crate::math::{self, flush32};
use crate::params::{Values, choice, log, params, range, toggle};
use crate::{BLOCK, Block};

params! {
    MIX: range("mix", 0.0, 1.0, 0.25, ""),
    SYNC: choice("sync", DIVISIONS, 6),
    TIME: log("time", 1.0, 2000.0, 300.0, "ms"),
    FEEDBACK: range("feedback", 0.0, 0.95, 0.35, ""),
    TONE: log("tone", 500.0, 18000.0, 6000.0, "Hz"),
    PING_PONG: toggle("pingPong", false),
}
pub const MAIN: usize = MIX;
const LONGEST: f64 = 2.0;

pub fn memory(rate: f32) -> usize {
    (rate as f64 * LONGEST) as usize * 8
}

pub struct Delay {
    rate: f32,
    lines: [Line; 2],
    time: Smoothed,
    feedback: Smoothed,
    mix: Smoothed,
    cross: Smoothed,
    tone: f32,
    low: [f32; 2],
}

impl Delay {
    pub fn new(rate: f32) -> Self {
        let longest = (rate as f64 * LONGEST) as usize;
        let slow = |v, ms| Smoothed::new(v, samples(ms, rate));
        Delay {
            rate,
            lines: [Line::new(longest), Line::new(longest)],
            time: slow(1.0, 100.0),
            feedback: slow(0.0, 20.0),
            mix: slow(0.0, 20.0),
            cross: slow(0.0, 20.0),
            tone: 1.0,
            low: [0.0; 2],
        }
    }
}

impl Effect for Delay {
    fn set(&mut self, v: &Values, bpm: f64) {
        let beats = quarters(v.pick(SYNC));
        // a time the song does not follow counts only when "sync" is off or was not named
        let free = v.pick(SYNC) == 0 || v.or(SYNC, -1.0) < 0.0 && v.or(TIME, -1.0) > 0.0;
        let mut seconds = if free { v.get(TIME) as f64 * 0.001 } else { beats * 60.0 / bpm.max(1.0) };
        while seconds > LONGEST {
            seconds /= 2.0;
        }
        self.time.set((seconds * self.rate as f64) as f32);
        self.feedback.set(v.get(FEEDBACK));
        self.mix.set(v.get(MIX));
        self.cross.set(v.get(PING_PONG));
        self.tone = 1.0 - math::exp(-std::f64::consts::TAU * v.get(TONE) as f64 / self.rate as f64) as f32;
    }

    fn reset(&mut self, _at: Moment) {
        self.lines.iter_mut().for_each(Line::clear);
        for s in [&mut self.time, &mut self.feedback, &mut self.mix, &mut self.cross] {
            s.snap();
        }
        self.low = [0.0; 2];
    }

    fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
        let [left, right] = io;
        for i in 0..BLOCK {
            let (time, feedback) = (self.time.tick(), self.feedback.tick());
            let (mix, cross) = (self.mix.tick(), self.cross.tick());
            let wet = [self.lines[0].read(time), self.lines[1].read(time)];
            for (low, wet) in self.low.iter_mut().zip(wet) {
                *low = flush32(*low + self.tone * (wet - *low));
            }
            let (x, y) = (left[i], right[i]);
            // jumping: everything enters on the left and changes sides on every turn
            let enter = [x + cross * 0.5 * (y - x), y * (1.0 - cross)];
            let back =
                [self.low[0] + cross * (self.low[1] - self.low[0]), self.low[1] + cross * (self.low[0] - self.low[1])];
            self.lines[0].push(enter[0] + feedback * back[0]);
            self.lines[1].push(enter[1] + feedback * back[1]);
            left[i] = x + mix * (wet[0] - x);
            right[i] = y + mix * (wet[1] - y);
        }
    }

    fn tail(&self) -> usize {
        (self.rate as f64 * LONGEST) as usize
    }
}
