//! Compressor, limiter and gate. Both sides share one gain, so the picture between the speakers stands still.
//!
//! Ported from FilmCraft `crates/audio-dsp/src/effects/dynamics.rs` (commit 323d3456, © 2026 ArtCraft Team and the FilmCraft
//! contributors, MIT). Changed: one main control and styles for the compressor, a key input, a fixed look-ahead of the
//! limiter without allocation, faster logarithms that are equal on every system.

use super::{Effect, Moment, samples};
use crate::gain::Smoothed;
use crate::math::{self, from_db, to_db};
use crate::params::{Values, choice, log, params, range};
use crate::{BLOCK, Block};

fn keep_ms(ms: f32, rate: f32) -> f32 {
    math::keep(ms as f64 * 0.001, rate as f64)
}

pub mod compressor {
    use super::*;

    params! {
        AMOUNT: range("amount", 0.0, 1.0, 0.35, ""),
        STYLE: choice("style", &["clean", "punch", "glue", "pump"], 0),
        THRESHOLD: range("threshold", -60.0, 0.0, -20.0, "dB"),
        RATIO: log("ratio", 1.0, 20.0, 3.0, ":1"),
        KNEE: range("knee", 0.0, 24.0, 6.0, "dB"),
        ATTACK: log("attack", 0.1, 200.0, 10.0, "ms"),
        RELEASE: log("release", 5.0, 2000.0, 120.0, "ms"),
        MAKEUP: range("makeup", -12.0, 24.0, 0.0, "dB"),
        MIX: range("mix", 0.0, 1.0, 1.0, ""),
    }
    pub const MAIN: usize = AMOUNT;

    /// (ratio, knee, attack, release) of the styles.
    const STYLES: [(f32, f32, f32, f32); 4] =
        [(3.0, 6.0, 10.0, 120.0), (4.0, 3.0, 30.0, 80.0), (2.0, 12.0, 30.0, 300.0), (8.0, 6.0, 2.0, 220.0)];

    /// Output level in dB for the level `x`, with a soft knee.
    pub fn curve(x: f32, threshold: f32, ratio: f32, knee: f32) -> f32 {
        let d = x - threshold;
        if knee > 0.0 && 2.0 * d.abs() <= knee {
            let k = d + knee / 2.0;
            x + (1.0 / ratio - 1.0) * k * k / (2.0 * knee)
        } else if d > 0.0 {
            threshold + d / ratio
        } else {
            x
        }
    }

    pub struct Compressor {
        rate: f32,
        threshold: f32,
        ratio: f32,
        knee: f32,
        attack: f32,
        release: f32,
        makeup: Smoothed,
        mix: Smoothed,
        env: f32,
    }

    impl Compressor {
        pub fn new(rate: f32) -> Self {
            let ramp = samples(20.0, rate);
            Compressor {
                rate,
                threshold: 0.0,
                ratio: 1.0,
                knee: 0.0,
                attack: 0.0,
                release: 0.0,
                makeup: Smoothed::new(1.0, ramp),
                mix: Smoothed::new(1.0, ramp),
                env: 0.0,
            }
        }
    }

    impl Effect for Compressor {
        fn set(&mut self, v: &Values, _bpm: f64) {
            let (ratio, knee, attack, release) = STYLES[v.pick(STYLE).min(3)];
            let amount = v.get(AMOUNT);
            self.threshold = v.or(THRESHOLD, -6.0 - 34.0 * amount);
            self.ratio = v.or(RATIO, 1.0 + (ratio - 1.0) * (0.5 + 0.5 * amount));
            self.knee = v.or(KNEE, knee);
            self.attack = keep_ms(v.or(ATTACK, attack), self.rate);
            self.release = keep_ms(v.or(RELEASE, release), self.rate);
            // gives back about half of what a loud passage loses; "pump" is meant to go down
            let auto = if v.pick(STYLE) == 3 { 0.0 } else { -self.threshold * (1.0 - 1.0 / self.ratio) * 0.4 };
            self.makeup.set(math::db_to_gain(v.or(MAKEUP, auto) as f64));
            self.mix.set(v.get(MIX));
        }

        fn reset(&mut self, _at: Moment) {
            self.makeup.snap();
            self.mix.snap();
            self.env = 0.0;
        }

        fn process(&mut self, io: &mut Block, key: Option<&Block>) {
            let [l, r] = io;
            for i in 0..BLOCK {
                let level = match key {
                    Some([kl, kr]) => kl[i].abs().max(kr[i].abs()),
                    None => l[i].abs().max(r[i].abs()),
                };
                let level = to_db(level);
                let target = curve(level, self.threshold, self.ratio, self.knee) - level;
                let k = if target < self.env { self.attack } else { self.release };
                self.env = k * self.env + (1.0 - k) * target;
                if self.env.abs() < 1e-6 {
                    self.env = 0.0;
                }
                let g = from_db(self.env) * self.makeup.tick();
                let g = 1.0 + (g - 1.0) * self.mix.tick();
                l[i] *= g;
                r[i] *= g;
            }
        }

        fn tail(&self) -> usize {
            self.rate as usize
        }
        fn reduction(&self) -> f32 {
            self.env
        }
    }
}

pub mod gate {
    use super::*;

    params! {
        THRESHOLD: range("threshold", -80.0, 0.0, -45.0, "dB"),
        RANGE: range("range", 0.0, 90.0, 60.0, "dB"),
        ATTACK: log("attack", 0.1, 100.0, 1.0, "ms"),
        HOLD: range("hold", 0.0, 1000.0, 50.0, "ms"),
        RELEASE: log("release", 5.0, 2000.0, 150.0, "ms"),
    }
    pub const MAIN: usize = THRESHOLD;
    const RATIO: f32 = 10.0;

    pub struct Gate {
        rate: f32,
        threshold: f32,
        range: f32,
        attack: f32,
        release: f32,
        hold: u32,
        left: u32,
        env: f32,
    }

    impl Gate {
        pub fn new(rate: f32) -> Self {
            Gate { rate, threshold: -45.0, range: 60.0, attack: 0.0, release: 0.0, hold: 0, left: 0, env: 0.0 }
        }
    }

    impl Effect for Gate {
        fn set(&mut self, v: &Values, _bpm: f64) {
            self.threshold = v.get(THRESHOLD);
            self.range = v.get(RANGE);
            self.attack = keep_ms(v.get(ATTACK), self.rate);
            self.release = keep_ms(v.get(RELEASE), self.rate);
            self.hold = samples(v.get(HOLD), self.rate);
        }

        fn reset(&mut self, _at: Moment) {
            (self.env, self.left) = (0.0, 0);
        }

        fn process(&mut self, io: &mut Block, key: Option<&Block>) {
            let [l, r] = io;
            for i in 0..BLOCK {
                let level = to_db(match key {
                    Some([kl, kr]) => kl[i].abs().max(kr[i].abs()),
                    None => l[i].abs().max(r[i].abs()),
                });
                let below = (level - self.threshold).min(0.0);
                let target = (below * (RATIO - 1.0)).max(-self.range);
                if target >= self.env {
                    self.env = self.attack * self.env + (1.0 - self.attack) * target;
                    if target >= 0.0 {
                        self.left = self.hold;
                    }
                } else if self.left > 0 {
                    self.left -= 1;
                } else {
                    self.env = self.release * self.env + (1.0 - self.release) * target;
                }
                if self.env > -1e-6 {
                    self.env = 0.0;
                }
                let g = from_db(self.env);
                l[i] *= g;
                r[i] *= g;
            }
        }
        fn reduction(&self) -> f32 {
            self.env
        }
    }
}

pub mod limiter {
    use super::*;
    use crate::oversample::{Bank, Interpolator};
    use std::collections::VecDeque;

    params! {
        GAIN: range("gain", 0.0, 24.0, 0.0, "dB"),
        CEILING: range("ceiling", -24.0, 0.0, -1.0, "dB"),
        RELEASE: log("release", 5.0, 1000.0, 80.0, "ms"),
    }
    pub const MAIN: usize = GAIN;
    /// How long before a peak the level starts to go down.
    const LOOK_MS: f32 = 4.0;

    /// Keeps the true peak under the ceiling. The gain each sample needs is held by a sliding minimum while the sample
    /// waits, and then smoothed by an average as long as the wait, so it is down in time and never jumps.
    pub struct Limiter {
        gain: Smoothed,
        ceiling: Smoothed,
        release: f32,
        rate: f32,
        look: usize,
        bank: Bank,
        between: [Interpolator; 2],
        wait: Vec<[f32; 2]>,
        at: usize,
        /// Sliding minimum: (sample number, gain), growing gains.
        least: VecDeque<(u64, f32)>,
        average: Vec<f32>,
        turn: usize,
        sum: f64,
        slow: f32,
        t: u64,
        now: f32,
    }

    impl Limiter {
        pub fn new(rate: f32) -> Self {
            let look = samples(LOOK_MS, rate).max(1) as usize;
            Limiter {
                gain: Smoothed::new(1.0, samples(20.0, rate)),
                ceiling: Smoothed::new(1.0, samples(20.0, rate)),
                release: 0.0,
                rate,
                look,
                bank: Bank::for_rate(rate as f64),
                between: Default::default(),
                wait: vec![[0.0; 2]; look + Bank::DELAY],
                at: 0,
                least: VecDeque::with_capacity(look + 4),
                average: vec![1.0; look + 1],
                turn: 0,
                sum: (look + 1) as f64,
                slow: 1.0,
                t: 0,
                now: 1.0,
            }
        }
    }

    impl Effect for Limiter {
        fn set(&mut self, v: &Values, _bpm: f64) {
            self.gain.set(math::db_to_gain(v.get(GAIN) as f64));
            self.ceiling.set(math::db_to_gain(v.get(CEILING) as f64));
            self.release = keep_ms(v.get(RELEASE), self.rate);
        }

        fn reset(&mut self, _at: Moment) {
            self.gain.snap();
            self.ceiling.snap();
            self.between = Default::default();
            self.wait.fill([0.0; 2]);
            self.average.fill(1.0);
            self.least.clear();
            (self.at, self.turn, self.t, self.slow, self.now) = (0, 0, 0, 1.0, 1.0);
            self.sum = self.average.len() as f64;
        }

        fn process(&mut self, io: &mut Block, _key: Option<&Block>) {
            let [l, r] = io;
            let n = self.wait.len();
            for i in 0..BLOCK {
                let g = self.gain.tick();
                let ceiling = self.ceiling.tick();
                let x = [l[i] * g, r[i] * g];
                // the value the meter speaks about came in a few samples ago
                let there = self.wait[(self.at + n - Bank::DELAY) % n];
                let mut top = there[0].abs().max(there[1].abs());
                for (between, x) in self.between.iter_mut().zip(x) {
                    top = top.max(between.push_peak(&self.bank, x));
                }
                let need = if top > ceiling { ceiling / top } else { 1.0 };
                while self.least.back().is_some_and(|&(_, v)| v >= need) {
                    self.least.pop_back();
                }
                self.least.push_back((self.t, need));
                while self.least.front().is_some_and(|&(t, _)| t + self.look as u64 + 1 < self.t) {
                    self.least.pop_front();
                }
                let least = self.least.front().map_or(1.0, |&(_, v)| v);
                self.slow =
                    if least < self.slow { least } else { self.slow + (least - self.slow) * (1.0 - self.release) };
                self.sum += self.slow as f64 - self.average[self.turn] as f64;
                self.average[self.turn] = self.slow;
                self.turn = if self.turn + 1 == self.average.len() { 0 } else { self.turn + 1 };
                self.t += 1;
                if self.t & 0xffff == 0 {
                    self.sum = self.average.iter().map(|&v| v as f64).sum(); // no rounding errors that add up
                }
                self.now = ((self.sum / self.average.len() as f64) as f32).min(1.0);
                let out = std::mem::replace(&mut self.wait[self.at], x);
                self.at = if self.at + 1 == n { 0 } else { self.at + 1 };
                l[i] = (out[0] * self.now).clamp(-ceiling, ceiling);
                r[i] = (out[1] * self.now).clamp(-ceiling, ceiling);
            }
        }

        fn latency(&self) -> usize {
            self.wait.len()
        }
        fn tail(&self) -> usize {
            self.wait.len() + self.rate as usize / 2
        }
        fn reduction(&self) -> f32 {
            to_db(self.now)
        }
    }
}
