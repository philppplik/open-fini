//! Drums without samples. Every drum is a recipe of the same three parts: a body of two sines whose pitch falls, filtered
//! noise, and a cluster of high square waves that rings like metal.
//!
//! OpenFini's own code and settings. The way of splitting a drum into such parts was read in LoopCraft
//! `crates/audio/src/voice.rs` (commit e456d569, MIT); no settings of it or of any drum machine are used.

use crate::filter::{Svf, warp};
use crate::math::{self, exp2, sin_turn, tanh};
use crate::osc::Noise;
use crate::params::{Values, log, params, range};

params! {
    DECAY: log("decay", 0.1, 8.0, 1.0, "×"),
    TONE: range("tone", 0.0, 1.0, 0.5, ""),
    SNAP: range("snap", 0.0, 1.0, 0.5, ""),
    SWEEP: range("sweep", 0.0, 1.0, 0.5, ""),
    BODY: range("body", 0.0, 1.0, 0.5, ""),
    DRIVE: range("drive", 0.0, 1.0, 0.0, ""),
    CUTOFF: log("cutoff", 60.0, 20000.0, 20000.0, "Hz"),
    RESONANCE: range("resonance", 0.0, 1.0, 0.0, ""),
}
pub const MAIN: usize = DECAY;

/// The low-pass of one hit; drums and recorded pads share it.
#[derive(Clone, Copy, Debug)]
pub struct Tone {
    k: f32,
    c: [f32; 3],
    state: [Svf; 2],
}

impl Tone {
    /// Nothing when the filter is open.
    pub fn new(v: &Values, rate: f32) -> Option<Tone> {
        let r = 1.0 - v.get(RESONANCE);
        let k = 1.414 * r * r + 0.05;
        let open = v.get(CUTOFF) >= 20000.0;
        (!open).then(|| Tone { k, c: Svf::coefs(warp(v.get(CUTOFF), rate), k), state: Default::default() })
    }
    #[inline]
    pub fn next(&mut self, x: [f32; 2]) -> [f32; 2] {
        std::array::from_fn(|i| self.state[i].step(x[i], self.k, self.c).0)
    }
}

/// Overtones for one hit; `drive` over 0.
#[inline]
pub fn push(x: f32, drive: f32) -> f32 {
    let g = 1.0 + drive * 9.0;
    tanh(x * g) / tanh(g * 0.7) * 0.75
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Pass {
    Band,
    High,
}

/// Times are in milliseconds until a part has fallen to about a third.
struct Recipe {
    id: &'static str,
    /// Pitch of the body in Hz, second sine as a multiple of it, share of the second sine.
    body: (f32, f32, f32),
    /// The pitch begins this many octaves higher and falls with this time.
    sweep: (f32, f32),
    body_level: f32,
    body_time: f32,
    noise_level: f32,
    noise_time: f32,
    noise_hz: f32,
    noise_pass: Pass,
    metal_level: f32,
    metal_time: f32,
    metal_hz: f32,
    /// A click of a few milliseconds at the start.
    click: f32,
    /// Noise that begins several times, this many milliseconds apart.
    bursts: (u32, f32),
}

const NONE: Recipe = Recipe {
    id: "",
    body: (100.0, 1.0, 0.0),
    sweep: (0.0, 10.0),
    body_level: 0.0,
    body_time: 100.0,
    noise_level: 0.0,
    noise_time: 50.0,
    noise_hz: 4000.0,
    noise_pass: Pass::High,
    metal_level: 0.0,
    metal_time: 50.0,
    metal_hz: 380.0,
    click: 0.0,
    bursts: (1, 0.0),
};

const RECIPES: &[Recipe] = &[
    Recipe {
        id: "kick",
        body: (47.0, 1.0, 0.0),
        sweep: (2.3, 22.0),
        body_level: 0.95,
        body_time: 165.0,
        noise_level: 0.05,
        noise_time: 12.0,
        noise_hz: 1500.0,
        click: 0.35,
        ..NONE
    },
    Recipe {
        id: "snare",
        body: (182.0, 1.79, 0.4),
        sweep: (0.6, 14.0),
        body_level: 0.55,
        body_time: 48.0,
        noise_level: 0.55,
        noise_time: 68.0,
        noise_hz: 2100.0,
        click: 0.15,
        ..NONE
    },
    Recipe {
        id: "hat-closed",
        noise_level: 0.3,
        noise_time: 14.0,
        noise_hz: 8200.0,
        metal_level: 0.6,
        metal_time: 17.0,
        metal_hz: 412.0,
        ..NONE
    },
    Recipe {
        id: "hat-open",
        noise_level: 0.25,
        noise_time: 115.0,
        noise_hz: 7800.0,
        metal_level: 0.6,
        metal_time: 135.0,
        metal_hz: 412.0,
        ..NONE
    },
    Recipe {
        id: "clap",
        noise_level: 1.7,
        noise_time: 58.0,
        noise_hz: 1250.0,
        noise_pass: Pass::Band,
        bursts: (4, 10.5),
        ..NONE
    },
    Recipe {
        id: "rim",
        body: (790.0, 2.11, 0.45),
        sweep: (0.15, 4.0),
        body_level: 0.6,
        body_time: 12.0,
        noise_level: 0.3,
        noise_time: 4.0,
        noise_hz: 3200.0,
        click: 0.3,
        ..NONE
    },
    Recipe {
        id: "tom",
        body: (108.0, 1.52, 0.18),
        sweep: (0.7, 38.0),
        body_level: 0.85,
        body_time: 130.0,
        noise_level: 0.06,
        noise_time: 25.0,
        noise_hz: 900.0,
        noise_pass: Pass::Band,
        click: 0.12,
        ..NONE
    },
    Recipe {
        id: "cowbell",
        body: (548.0, 1.476, 0.5),
        body_level: 0.35,
        body_time: 85.0,
        metal_level: 0.22,
        metal_time: 40.0,
        metal_hz: 548.0,
        click: 0.1,
        ..NONE
    },
    Recipe {
        id: "crash",
        noise_level: 0.3,
        noise_time: 420.0,
        noise_hz: 5200.0,
        metal_level: 0.42,
        metal_time: 520.0,
        metal_hz: 327.0,
        ..NONE
    },
    Recipe {
        id: "ride",
        body: (3150.0, 1.38, 0.5),
        body_level: 0.09,
        body_time: 260.0,
        noise_level: 0.06,
        noise_time: 180.0,
        noise_hz: 8000.0,
        metal_level: 0.3,
        metal_time: 360.0,
        metal_hz: 455.0,
        click: 0.12,
        ..NONE
    },
    Recipe { id: "shaker", noise_level: 0.5, noise_time: 26.0, noise_hz: 6400.0, bursts: (2, 17.0), ..NONE },
    Recipe {
        id: "perc",
        body: (415.0, 1.5, 0.25),
        sweep: (0.35, 9.0),
        body_level: 0.7,
        body_time: 42.0,
        noise_level: 0.08,
        noise_time: 6.0,
        noise_hz: 2600.0,
        noise_pass: Pass::Band,
        click: 0.15,
        ..NONE
    },
    Recipe {
        id: "snap",
        body: (1650.0, 1.33, 0.3),
        body_level: 0.12,
        body_time: 8.0,
        noise_level: 1.5,
        noise_time: 20.0,
        noise_hz: 2350.0,
        noise_pass: Pass::Band,
        bursts: (2, 6.0),
        ..NONE
    },
    Recipe { id: "zap", body: (120.0, 2.0, 0.2), sweep: (4.2, 45.0), body_level: 0.6, body_time: 95.0, ..NONE },
];

/// Names of the drums, in the order of their numbers.
pub fn names() -> impl Iterator<Item = &'static str> {
    RECIPES.iter().map(|r| r.id)
}
pub fn find(id: &str) -> Option<usize> {
    RECIPES.iter().position(|r| r.id == id)
}

/// The drum for a note without a pad, after the usual order of drum notes: (drum, semitones).
pub fn for_note(note: u8) -> (usize, f32) {
    let (id, tune) = match note {
        35 | 36 => ("kick", 0.0),
        37 => ("rim", 0.0),
        38 | 40 => ("snare", 0.0),
        39 => ("clap", 0.0),
        42 | 44 => ("hat-closed", 0.0),
        46 => ("hat-open", 0.0),
        41 | 43 | 45 | 47 | 48 | 50 => ("tom", (note as f32 - 45.0) * 1.2),
        49 | 52 | 55 | 57 => ("crash", 0.0),
        51 | 53 | 59 => ("ride", 0.0),
        56 => ("cowbell", 0.0),
        54 | 69 | 70 | 82 => ("shaker", 0.0),
        _ => ("perc", ((note as f32 - 60.0) * 0.5).clamp(-24.0, 24.0)),
    };
    (find(id).unwrap_or(0), tune)
}

/// Multiples of the square waves; not whole, so no note stands out.
const METAL: [f32; 6] = [1.0, 1.347, 1.563, 1.871, 2.093, 2.617];

/// One hit.
#[derive(Clone, Debug)]
pub struct Drum {
    recipe: usize,
    rate: f32,
    age: u32,
    /// Samples between two updates of the pitch are 8; the body's pitch in octaves above its end.
    bend: f32,
    bend_keep: f32,
    incs: [f32; 2],
    inc_now: f32,
    phases: [f32; 2],
    metal: [f32; 6],
    metal_inc: f32,
    /// Present levels of body, noise, metal and click, and what they keep per sample.
    level: [f32; 4],
    keep: [f32; 4],
    second: f32,
    burst: u32,
    burst_level: f32,
    noise: Noise,
    filters: [Svf; 3],
    noise_c: [f32; 3],
    metal_c: [[f32; 3]; 2],
    drive: f32,
}

const DAMP: f32 = 1.2;

impl Drum {
    pub fn new(recipe: usize, v: &Values, semitones: f32, rate: f32, seed: u32) -> Self {
        let r = &RECIPES[recipe.min(RECIPES.len() - 1)];
        let pitch = exp2(semitones / 12.0);
        let decay = v.get(DECAY);
        let bright = exp2((v.get(TONE) - 0.5) * 2.0);
        let (snap, body) = (v.get(SNAP) * 2.0, v.get(BODY) * 2.0);
        let keep = |ms: f32, scale: f32| math::keep((ms * scale) as f64 * 0.001, rate as f64);
        let hz = r.body.0 * pitch;
        let limit = 0.45;
        Drum {
            recipe: recipe.min(RECIPES.len() - 1),
            rate,
            age: 0,
            bend: r.sweep.0 * v.get(SWEEP) * 2.0,
            bend_keep: math::keep(r.sweep.1 as f64 * 0.001, rate as f64 / 8.0),
            incs: [(hz / rate).min(limit), (hz * r.body.1 / rate).min(limit)],
            inc_now: 1.0,
            phases: [0.0, 0.0],
            metal: [0.0, 0.31, 0.62, 0.17, 0.83, 0.47],
            metal_inc: (r.metal_hz * pitch / rate).min(limit / 3.0),
            level: [r.body_level * body.max(0.02), r.noise_level * snap, r.metal_level, r.click * snap],
            keep: [keep(r.body_time, decay), keep(r.noise_time, decay), keep(r.metal_time, decay), keep(1.1, 1.0)],
            second: r.body.2 * (0.4 + 1.2 * v.get(TONE)).min(1.0 / r.body.2.max(0.01)),
            burst: 1,
            burst_level: r.noise_level * snap,
            noise: Noise::new(seed),
            filters: Default::default(),
            noise_c: Svf::coefs(warp(r.noise_hz * bright * pitch, rate), DAMP),
            metal_c: [Svf::coefs(warp(6800.0 * bright, rate), DAMP), Svf::coefs(warp(9500.0 * bright, rate), DAMP)],
            drive: v.get(DRIVE),
        }
    }

    pub fn is_done(&self) -> bool {
        let r = &RECIPES[self.recipe];
        self.burst >= r.bursts.0 && self.level.iter().all(|l| *l < 1e-5)
    }

    #[inline]
    #[allow(clippy::should_implement_trait)]
    pub fn next(&mut self) -> f32 {
        let r = &RECIPES[self.recipe];
        if self.age & 7 == 0 {
            self.inc_now = exp2(self.bend);
            self.bend *= self.bend_keep;
        }
        // several short bursts, then the long one
        if self.burst < r.bursts.0 {
            let gap = (r.bursts.1 * 0.001 * self.rate) as u32;
            if self.age == gap * self.burst {
                self.level[1] = self.burst_level;
                self.burst += 1;
            } else {
                self.level[1] *= 0.9975;
            }
        }
        self.age = self.age.wrapping_add(1);

        let mut out = 0.0;
        if self.level[0] > 1e-5 {
            let a = sin_turn(self.phases[0]);
            let b = if self.second > 0.0 { sin_turn(self.phases[1]) } else { 0.0 };
            out += (a + (b - a) * self.second) * self.level[0];
            for (p, inc) in self.phases.iter_mut().zip(self.incs) {
                *p += (inc * self.inc_now).min(0.45);
                if *p >= 1.0 {
                    *p -= 1.0;
                }
            }
        }
        let noise = self.noise.next();
        if self.level[1] > 1e-5 || self.burst < r.bursts.0 {
            let (_, band, high) = self.filters[0].step(noise, DAMP, self.noise_c);
            out += if r.noise_pass == Pass::Band { band } else { high * 0.7 } * self.level[1];
        }
        if self.level[2] > 1e-5 {
            let mut sum = 0.0;
            for (p, m) in self.metal.iter_mut().zip(METAL) {
                sum += if *p < 0.5 { 1.0 } else { -1.0 };
                *p += self.metal_inc * m;
                if *p >= 1.0 {
                    *p -= 1.0;
                }
            }
            let high = self.filters[1].step(sum * (1.0 / 6.0), DAMP, self.metal_c[0]).2;
            let ring = self.filters[2].step(high, DAMP, self.metal_c[1]).1;
            out += (high * 0.5 + ring) * self.level[2];
        }
        out += noise * self.level[3];
        for (l, k) in self.level.iter_mut().zip(self.keep) {
            *l *= k;
        }
        if self.drive > 0.0 {
            out = push(out, self.drive);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_drum_sounds_and_ends() {
        for (i, id) in names().enumerate() {
            for decay in [0.1, 1.0, 8.0] {
                let mut v = Values::new(PARAMS);
                v.set(DECAY, decay);
                let mut d = Drum::new(i, &v, 0.0, 48000.0, 7);
                let (mut top, mut n) = (0.0f32, 0u32);
                while !d.is_done() {
                    top = top.max(d.next().abs());
                    n += 1;
                    assert!(n < 48000 * 60, "{id} never ends");
                }
                assert!((0.15..1.3).contains(&top), "{id} {decay}: peak {top}");
            }
        }
        assert_eq!(names().nth(for_note(36).0), Some("kick"));
        assert_eq!(names().nth(for_note(46).0), Some("hat-open"));
    }
}
