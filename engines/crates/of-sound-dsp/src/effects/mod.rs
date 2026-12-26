//! The effects. Each one works in place on a block of stereo sound and keeps its state between blocks.
//!
//! The first control marked `main` in [`KINDS`] is the one big knob of the effect. Phases of slow oscillators follow from
//! the song position at which playing began, so a render gives the same sound every time.

mod chorus;
mod delay;
mod dynamics;
mod eq;
mod filter;
mod reverb;
mod saturation;
mod width;

use crate::Block;
use crate::params::{Param, Values};

/// Where the song is at the start of a block.
#[derive(Clone, Copy, Debug)]
pub struct Moment {
    /// Seconds since the start of the song.
    pub time: f64,
    /// Quarter notes since the start of the song.
    pub beat: f64,
    pub bpm: f64,
}

impl Moment {
    pub const START: Moment = Moment { time: 0.0, beat: 0.0, bpm: 120.0 };
}

pub trait Effect: Send {
    /// New control values. They are reached within a few milliseconds.
    fn set(&mut self, values: &Values, bpm: f64);
    /// Silence in all memories, controls at their values.
    fn reset(&mut self, at: Moment);
    /// `key`: the sound that controls the effect instead of its own input.
    fn process(&mut self, io: &mut Block, key: Option<&Block>);
    /// Samples the sound comes out later.
    fn latency(&self) -> usize {
        0
    }
    /// Samples of silent input and output after which nothing can follow any more.
    fn tail(&self) -> usize {
        0
    }
    /// Lets slow oscillators go on while the effect sleeps.
    fn advance(&mut self, _frames: usize) {}
    /// Present change of level in dB, for effects that work on it (0 or less).
    fn reduction(&self) -> f32 {
        0.0
    }
}

pub struct EffectKind {
    pub id: &'static str,
    /// The control on the big knob.
    pub main: usize,
    pub params: &'static [Param],
    make: fn(f32) -> Box<dyn Effect>,
    /// Bytes an instance holds at a rate, roughly; checked before a plan is accepted.
    pub memory: fn(f32) -> usize,
}

impl EffectKind {
    pub fn make(&self, rate: f32) -> Box<dyn Effect> {
        (self.make)(rate)
    }
}

const SMALL: fn(f32) -> usize = |_| 2048;

macro_rules! kind {
    ($id:literal, $module:ident, $type:ident, $memory:expr) => {
        EffectKind {
            id: $id,
            main: $module::MAIN,
            params: $module::PARAMS,
            make: |rate| Box::new($module::$type::new(rate)),
            memory: $memory,
        }
    };
}

pub static KINDS: &[EffectKind] = &[
    kind!("eq", eq, Eq, SMALL),
    EffectKind {
        id: "compressor",
        main: dynamics::compressor::MAIN,
        params: dynamics::compressor::PARAMS,
        make: |rate| Box::new(dynamics::compressor::Compressor::new(rate)),
        memory: SMALL,
    },
    EffectKind {
        id: "limiter",
        main: dynamics::limiter::MAIN,
        params: dynamics::limiter::PARAMS,
        make: |rate| Box::new(dynamics::limiter::Limiter::new(rate)),
        memory: |rate| (rate * 0.2) as usize + 2048,
    },
    EffectKind {
        id: "gate",
        main: dynamics::gate::MAIN,
        params: dynamics::gate::PARAMS,
        make: |rate| Box::new(dynamics::gate::Gate::new(rate)),
        memory: SMALL,
    },
    kind!("reverb", reverb, Reverb, reverb::memory),
    kind!("delay", delay, Delay, delay::memory),
    kind!("saturation", saturation, Saturation, SMALL),
    kind!("chorus", chorus, Chorus, |rate| (rate * 0.4) as usize),
    kind!("filter", filter, Filter, SMALL),
    kind!("width", width, Width, SMALL),
];

pub fn find(id: &str) -> Option<&'static EffectKind> {
    KINDS.iter().find(|k| k.id == id)
}

/// Milliseconds as whole samples.
pub(crate) fn samples(ms: f32, rate: f32) -> u32 {
    (ms * 0.001 * rate).round() as u32
}

/// A ring of samples that can be read between two of them.
#[derive(Clone, Debug)]
pub(crate) struct Line {
    buf: Vec<f32>,
    at: usize,
}

impl Line {
    pub fn new(longest: usize) -> Self {
        Line { buf: vec![0.0; longest + 3], at: 0 }
    }
    pub fn clear(&mut self) {
        self.buf.fill(0.0);
    }
    #[inline]
    pub fn push(&mut self, x: f32) {
        self.buf[self.at] = crate::math::flush32(x);
        self.at = if self.at + 1 == self.buf.len() { 0 } else { self.at + 1 };
    }
    /// The sample `delay` samples before the next one to be pushed (1 is the last one).
    #[inline]
    pub fn read(&self, delay: f32) -> f32 {
        let n = self.buf.len();
        let d = delay.clamp(1.0, (n - 2) as f32);
        let whole = d as usize;
        let part = d - whole as f32;
        let i = if self.at >= whole { self.at - whole } else { self.at + n - whole };
        let j = if i == 0 { n - 1 } else { i - 1 };
        self.buf[i] + (self.buf[j] - self.buf[i]) * part
    }
}

/// Note lengths a delay or a filter can follow, and their length in quarter notes.
pub(crate) const DIVISIONS: &[&str] =
    &["off", "1/32", "1/16t", "1/16", "1/16d", "1/8t", "1/8", "1/8d", "1/4t", "1/4", "1/4d", "1/2", "1/1"];
const QUARTERS: [f64; 13] = [0.0, 0.125, 1.0 / 6.0, 0.25, 0.375, 1.0 / 3.0, 0.5, 0.75, 2.0 / 3.0, 1.0, 1.5, 2.0, 4.0];
pub(crate) fn quarters(division: usize) -> f64 {
    QUARTERS[division.min(12)]
}

/// Slow oscillator, phase in turns.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Lfo {
    phase: f64,
}

impl Lfo {
    /// The phase after `turns` whole and part turns.
    pub fn place(&mut self, turns: f64) {
        self.phase = turns - turns.floor();
    }
    #[inline]
    pub fn advance(&mut self, turns: f64) {
        self.phase += turns;
        self.phase -= self.phase.floor();
    }
    /// Sine from −1 to 1, `shift` turns ahead (0 to 1).
    #[inline]
    pub fn sine(&self, shift: f32) -> f32 {
        crate::math::sin_turn(self.phase as f32 + shift)
    }
}

#[cfg(test)]
mod tests;
