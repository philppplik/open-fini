//! Oscillators, noise and envelopes.
//!
//! Ported from LoopCraft `crates/dsp/src/lib.rs` (commit e456d569, © 2026 ArtCraft Team and the LoopCraft contributors, MIT).
//! Changed: phases that stay exact for hours, functions from `math`, an envelope that can start in the middle.

use crate::math;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Wave {
    Sine,
    Triangle,
    Saw,
    Square,
}

impl Wave {
    pub const NAMES: &'static [&'static str] = &["sine", "triangle", "saw", "square"];
    pub fn from_index(i: usize) -> Self {
        [Wave::Sine, Wave::Triangle, Wave::Saw, Wave::Square].get(i).copied().unwrap_or(Wave::Saw)
    }
}

/// White noise from −1 to 1 (xorshift32).
#[derive(Clone, Copy, Debug)]
pub struct Noise(u32);

impl Noise {
    pub fn new(seed: u32) -> Self {
        Noise((seed ^ 0x9E37_79B9).wrapping_mul(0x85EB_CA6B) | 1)
    }

    #[inline]
    #[allow(clippy::should_implement_trait)]
    pub fn next(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        (x >> 8) as f32 * (2.0 / 16_777_216.0) - 1.0
    }
}

#[inline(always)]
fn poly_blep(t: f32, dt: f32) -> f32 {
    if t < dt {
        let x = t / dt;
        x + x - x * x - 1.0
    } else if t > 1.0 - dt {
        let x = (t - 1.0) / dt;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}

/// Oscillator without hard edges, so high notes do not whistle. `inc` is frequency / rate.
#[derive(Clone, Copy, Debug, Default)]
pub struct Osc {
    phase: f64,
}

impl Osc {
    pub fn with_phase(phase: f64) -> Self {
        Osc { phase: phase - phase.floor() }
    }

    #[inline(always)]
    pub fn next(&mut self, wave: Wave, inc: f64) -> f32 {
        let inc = inc.clamp(0.0, 0.5);
        let (t, dt) = (self.phase as f32, inc as f32);
        self.phase += inc;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
        }
        match wave {
            Wave::Sine => math::sin_turn(t),
            Wave::Triangle => 4.0 * (t - 0.5).abs() - 1.0,
            Wave::Saw => 2.0 * t - 1.0 - poly_blep(t, dt),
            Wave::Square => {
                let half = if t < 0.5 { t + 0.5 } else { t - 0.5 };
                (if t < 0.5 { 1.0 } else { -1.0 }) + poly_blep(t, dt) - poly_blep(half, dt)
            }
        }
    }
}

/// Times in seconds, sustain from 0 to 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Adsr {
    pub attack: f32,
    pub decay: f32,
    pub sustain: f32,
    pub release: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Stage {
    Attack,
    Decay,
    Release,
    Done,
}

/// Envelope: straight attack, decay and release that slow down towards their end.
#[derive(Clone, Copy, Debug)]
pub struct Env {
    stage: Stage,
    level: f32,
    attack_inc: f32,
    decay_keep: f32,
    release_keep: f32,
    sustain: f32,
}

impl Env {
    pub fn new(p: Adsr, rate: f32) -> Self {
        let mut e =
            Env { stage: Stage::Attack, level: 0.0, attack_inc: 0.0, decay_keep: 0.0, release_keep: 0.0, sustain: 0.0 };
        e.set(p, rate);
        e
    }

    pub fn done() -> Self {
        let p = Adsr { attack: 0.01, decay: 0.01, sustain: 0.0, release: 0.01 };
        Env { stage: Stage::Done, ..Env::new(p, 48000.0) }
    }

    /// New times for a note that already sounds.
    pub fn set(&mut self, p: Adsr, rate: f32) {
        let k = |s: f32| math::keep(s.max(0.001) as f64 / 5.0, rate as f64);
        self.attack_inc = 1.0 / (p.attack.max(0.0005) * rate);
        self.decay_keep = k(p.decay);
        self.release_keep = k(p.release);
        self.sustain = p.sustain.clamp(0.0, 1.0);
    }

    /// Moves a fresh envelope to where it is after `frames`.
    pub fn skip(&mut self, frames: i64) {
        let attack = (1.0 / self.attack_inc).ceil() as i64;
        if frames < attack {
            self.level = self.attack_inc * frames as f32;
        } else {
            let kept = math::pow(self.decay_keep as f64, (frames - attack) as f64) as f32;
            self.stage = Stage::Decay;
            self.level = self.sustain + (1.0 - self.sustain) * kept;
        }
    }

    /// Starts again from the present level, for a note that takes over a sounding one.
    pub fn retrigger(&mut self) {
        self.stage = Stage::Attack;
    }

    pub fn release(&mut self) {
        if self.stage != Stage::Done {
            self.stage = Stage::Release;
        }
    }

    #[inline]
    pub fn is_done(&self) -> bool {
        self.stage == Stage::Done
    }

    #[inline]
    #[allow(clippy::should_implement_trait)]
    pub fn next(&mut self) -> f32 {
        match self.stage {
            Stage::Attack => {
                self.level += self.attack_inc;
                if self.level >= 1.0 {
                    self.level = 1.0;
                    self.stage = Stage::Decay;
                }
            }
            Stage::Decay => {
                self.level = self.sustain + (self.level - self.sustain) * self.decay_keep;
                if self.sustain == 0.0 && self.level < 1e-5 {
                    self.stage = Stage::Done;
                    self.level = 0.0;
                }
            }
            Stage::Release => {
                self.level *= self.release_keep;
                if self.level < 1e-5 {
                    self.stage = Stage::Done;
                    self.level = 0.0;
                }
            }
            Stage::Done => {}
        }
        self.level
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saw_has_its_pitch_and_no_loud_mirror_tones() {
        let mut o = Osc::default();
        let x: Vec<f32> = (0..48000).map(|_| o.next(Wave::Saw, 4186.0 / 48000.0)).collect();
        let ups = x.windows(2).filter(|w| w[0] > 0.0 && w[1] <= 0.0).count();
        assert!((4185..=4187).contains(&ups), "{ups}");
        assert!(x.iter().all(|v| v.abs() <= 1.01));
    }

    #[test]
    fn an_envelope_that_skips_is_where_a_played_one_is() {
        let p = Adsr { attack: 0.02, decay: 0.3, sustain: 0.4, release: 0.1 };
        for frames in [100, 959, 5000, 40000] {
            let (mut a, mut b) = (Env::new(p, 48000.0), Env::new(p, 48000.0));
            let mut level = 0.0;
            for _ in 0..frames {
                level = a.next();
            }
            b.skip(frames);
            assert!((b.level - level).abs() < 2e-3, "{frames}: {} {level}", b.level);
        }
    }
}
