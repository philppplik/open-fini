//! Subtractive synthesizer: two oscillators, a deep one and noise, a filter, two envelopes and a slow oscillator.

use crate::filter::{Svf, warp};
use crate::math::{exp2, log2, tanh};
use crate::osc::{Adsr, Env, Noise, Osc, Wave};
use crate::params::{Values, choice, log, params, range, toggle};

params! {
    CUTOFF: log("cutoff", 30.0, 18000.0, 1400.0, "Hz"),
    RESONANCE: range("resonance", 0.0, 1.0, 0.15, ""),
    WAVE_1: choice("wave1", Wave::NAMES, 2),
    WAVE_2: choice("wave2", Wave::NAMES, 2),
    MIX: range("mix", 0.0, 1.0, 0.5, ""),
    TUNE_2: range("tune2", -24.0, 24.0, 0.0, "semitones"),
    DETUNE: range("detune", 0.0, 50.0, 7.0, "cents"),
    WIDTH: range("width", 0.0, 1.0, 0.4, ""),
    SUB: range("sub", 0.0, 1.0, 0.0, ""),
    NOISE: range("noise", 0.0, 1.0, 0.0, ""),
    FILTER: choice("filter", &["lowpass", "highpass", "bandpass"], 0),
    SLOPE: choice("slope", &["12", "24"], 0),
    ENV_AMOUNT: range("envAmount", -6.0, 6.0, 1.6, "octaves"),
    KEY_TRACK: range("keyTrack", 0.0, 1.0, 0.4, ""),
    DRIVE: range("drive", 0.0, 1.0, 0.0, ""),
    ATTACK: log("attack", 0.0005, 10.0, 0.004, "s"),
    DECAY: log("decay", 0.001, 10.0, 0.5, "s"),
    SUSTAIN: range("sustain", 0.0, 1.0, 0.65, ""),
    RELEASE: log("release", 0.001, 10.0, 0.18, "s"),
    FILTER_ATTACK: log("filterAttack", 0.0005, 10.0, 0.002, "s"),
    FILTER_DECAY: log("filterDecay", 0.001, 10.0, 0.45, "s"),
    FILTER_SUSTAIN: range("filterSustain", 0.0, 1.0, 0.25, ""),
    FILTER_RELEASE: log("filterRelease", 0.001, 10.0, 0.25, "s"),
    LFO_RATE: log("lfoRate", 0.02, 20.0, 5.0, "Hz"),
    LFO_PITCH: range("lfoPitch", 0.0, 100.0, 0.0, "cents"),
    LFO_CUTOFF: range("lfoCutoff", 0.0, 4.0, 0.0, "octaves"),
    GLIDE: range("glide", 0.0, 2.0, 0.0, "s"),
    MONO: toggle("mono", false),
    VELOCITY: range("velocity", 0.0, 1.0, 0.5, ""),
    LEVEL: range("level", -36.0, 12.0, 0.0, "dB"),
}
pub const MAIN: usize = CUTOFF;

/// Samples between two updates of pitch and filter.
const STEP: u32 = 16;

/// What all voices of one instrument share, worked out when a control changes.
#[derive(Clone, Copy, Debug)]
pub struct Settings {
    rate: f32,
    waves: [Wave; 2],
    levels: [f32; 4],
    /// Pitch of the oscillators as factors.
    tune: [f32; 2],
    width: f32,
    pass: usize,
    steep: bool,
    cutoff: f32,
    env_amount: f32,
    key_track: f32,
    k: f32,
    drive: f32,
    amp: Adsr,
    filter: Adsr,
    lfo_turn: f32,
    lfo_pitch: f32,
    lfo_cutoff: f32,
    glide_keep: f32,
    pub mono: bool,
    velocity: f32,
    level: f32,
}

impl Settings {
    pub fn new(v: &Values, rate: f32) -> Self {
        let mix = v.get(MIX);
        let cents = v.get(DETUNE) / 1200.0 * 0.5;
        let r = 1.0 - v.get(RESONANCE);
        let adsr = |a, d, s, r| Adsr { attack: v.get(a), decay: v.get(d), sustain: v.get(s), release: v.get(r) };
        Settings {
            rate,
            waves: [Wave::from_index(v.pick(WAVE_1)), Wave::from_index(v.pick(WAVE_2))],
            levels: [1.0 - mix, mix, v.get(SUB), v.get(NOISE) * 0.6],
            tune: [exp2(-cents), exp2(v.get(TUNE_2) / 12.0 + cents)],
            width: v.get(WIDTH),
            pass: v.pick(FILTER),
            steep: v.pick(SLOPE) == 1,
            cutoff: log2(v.get(CUTOFF)),
            env_amount: v.get(ENV_AMOUNT),
            key_track: v.get(KEY_TRACK),
            k: 1.414 * r * r + 0.05,
            drive: v.get(DRIVE),
            amp: adsr(ATTACK, DECAY, SUSTAIN, RELEASE),
            filter: adsr(FILTER_ATTACK, FILTER_DECAY, FILTER_SUSTAIN, FILTER_RELEASE),
            lfo_turn: v.get(LFO_RATE) / rate * STEP as f32,
            lfo_pitch: v.get(LFO_PITCH) / 1200.0,
            lfo_cutoff: v.get(LFO_CUTOFF),
            glide_keep: if v.get(GLIDE) > 0.0 {
                crate::math::keep(v.get(GLIDE) as f64 / 4.0, (rate / STEP as f32) as f64)
            } else {
                0.0
            },
            mono: v.on(MONO),
            velocity: v.get(VELOCITY),
            level: crate::math::db_to_gain(v.get(LEVEL) as f64) * 0.34,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Voice {
    osc: [Osc; 3],
    noise: Noise,
    /// Present pitch and the one it glides to, in octaves above 440 Hz.
    pitch: f32,
    goal: f32,
    amp: Env,
    filter: Env,
    state: [[Svf; 2]; 2],
    c: [f32; 3],
    incs: [f64; 3],
    lfo: f32,
    tick: u32,
    gain: f32,
    accent: f32,
}

fn octave(note: f32) -> f32 {
    (note - 69.0) / 12.0
}

impl Voice {
    /// A voice that makes no sound, as a place for later notes.
    pub fn idle() -> Self {
        Voice {
            osc: Default::default(),
            noise: Noise::new(1),
            pitch: 0.0,
            goal: 0.0,
            amp: Env::done(),
            filter: Env::done(),
            state: Default::default(),
            c: [0.0; 3],
            incs: [0.0; 3],
            lfo: 0.0,
            tick: 0,
            gain: 0.0,
            accent: 0.0,
        }
    }

    pub fn start(&mut self, s: &Settings, note: f32, velocity: f32, seed: u32) {
        let pitch = octave(note);
        *self = Voice {
            // the second oscillator starts elsewhere, so the first moment of a chord is not one tall peak
            osc: [Osc::default(), Osc::with_phase(0.37), Osc::default()],
            noise: Noise::new(seed),
            pitch,
            goal: pitch,
            amp: Env::new(s.amp, s.rate),
            filter: Env::new(s.filter, s.rate),
            gain: self.loudness(s, velocity),
            accent: velocity,
            ..Voice::idle()
        };
    }

    fn loudness(&self, s: &Settings, velocity: f32) -> f32 {
        s.level * (1.0 + (velocity - 1.0) * (0.4 + 0.6 * s.velocity))
    }

    /// Takes over another note without a new start of the oscillators.
    pub fn move_to(&mut self, s: &Settings, note: f32, velocity: f32) {
        self.goal = octave(note);
        self.gain = self.loudness(s, velocity);
        self.accent = velocity;
        self.amp.set(s.amp, s.rate);
        self.filter.set(s.filter, s.rate);
        self.amp.retrigger();
        self.filter.retrigger();
    }

    /// Continues as if the note had begun `frames` ago.
    pub fn skip(&mut self, frames: i64) {
        self.amp.skip(frames);
        self.filter.skip(frames);
    }

    pub fn release(&mut self) {
        self.amp.release();
        self.filter.release();
    }

    pub fn is_done(&self) -> bool {
        self.amp.is_done()
    }

    fn update(&mut self, s: &Settings, env: f32) {
        self.pitch = self.goal + (self.pitch - self.goal) * s.glide_keep;
        let wave = crate::math::sin_turn(self.lfo);
        self.lfo += s.lfo_turn;
        self.lfo -= self.lfo.floor();
        let hz = 440.0 * exp2(self.pitch + s.lfo_pitch * wave);
        for (inc, tune) in self.incs.iter_mut().zip([s.tune[0], s.tune[1], 0.5]) {
            *inc = (hz * tune) as f64 / s.rate as f64;
        }
        let open = s.cutoff
            + s.env_amount * env * (1.0 + s.velocity * (self.accent - 1.0))
            + s.key_track * (self.pitch + 0.75)
            + s.lfo_cutoff * wave;
        self.c = Svf::coefs(warp(exp2(open.clamp(3.4, 14.5)), s.rate), s.k);
    }

    #[inline]
    pub fn next(&mut self, s: &Settings) -> [f32; 2] {
        let env = self.filter.next();
        if self.tick.is_multiple_of(STEP) {
            self.update(s, env);
        }
        self.tick = self.tick.wrapping_add(1);
        let a = self.osc[0].next(s.waves[0], self.incs[0]) * s.levels[0];
        let b = self.osc[1].next(s.waves[1], self.incs[1]) * s.levels[1];
        let mut mid = a + b;
        if s.levels[2] > 0.0 {
            mid += self.osc[2].next(Wave::Sine, self.incs[2]) * s.levels[2];
        }
        if s.levels[3] > 0.0 {
            mid += self.noise.next() * s.levels[3];
        }
        let side = (a - b) * s.width;
        let gain = self.amp.next() * self.gain;
        let stereo = s.width > 0.0;
        let mut out = [mid + side, mid - side];
        for ch in 0..1 + stereo as usize {
            let mut x = out[ch];
            if s.drive > 0.0 {
                x = tanh(x * (1.0 + s.drive * 7.0)) / (1.0 + s.drive);
            }
            for f in &mut self.state[ch][..1 + s.steep as usize] {
                let (low, band, high) = f.step(x, s.k, self.c);
                x = match s.pass {
                    0 => low,
                    1 => high,
                    _ => band * s.k,
                };
            }
            out[ch] = x * gain;
        }
        if !stereo {
            out[1] = out[0];
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(params: &[(usize, f64)], note: f32) -> Vec<f32> {
        let mut v = Values::new(PARAMS);
        params.iter().for_each(|(i, x)| v.set(*i, *x));
        let s = Settings::new(&v, 48000.0);
        let mut voice = Voice::idle();
        voice.start(&s, note, 1.0, 1);
        let mut out: Vec<f32> = (0..24000).map(|_| voice.next(&s)[0]).collect();
        voice.release();
        while !voice.is_done() {
            out.push(voice.next(&s)[0]);
            assert!(out.len() < 48000 * 60);
        }
        out
    }

    #[test]
    fn a_note_has_its_pitch_and_ends_after_its_release() {
        // one sine, everything else open
        let x = play(&[(WAVE_1, 0.0), (MIX, 0.0), (DETUNE, 0.0), (CUTOFF, 18000.0), (WIDTH, 0.0)], 69.0);
        let ups = x[..24000].windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count();
        assert!((219..=221).contains(&ups), "{ups}");
        assert!(x.len() < 24000 + 48000);
        assert!(x.last().unwrap().abs() < 1e-4);
    }

    #[test]
    fn the_first_sound_of_an_empty_instrument_is_of_a_useful_level() {
        for note in [33.0, 57.0, 76.0] {
            let top = play(&[], note).iter().fold(0.0f32, |m, v| m.max(v.abs()));
            assert!((0.1..0.7).contains(&top), "{note}: {top}");
        }
    }
}
