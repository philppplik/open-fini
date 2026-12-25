//! Plays the notes of one track: drums, pads with recorded sounds, or the synthesizer.

use crate::bank::{Place, Reading, Sincs, Sound};
use crate::plan::{self, Note, Params, Value};
use of_sound_dsp::gain::{ease, pan_gains, velocity_gain};
use of_sound_dsp::math::{self, db_to_gain};
use of_sound_dsp::params::Values;
use of_sound_dsp::voices::{drums, synth};
use of_sound_dsp::{BLOCK, Block};

/// Notes of one instrument that can sound at the same moment.
const VOICES: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sort {
    Drums,
    /// Recorded sounds that follow the pitch and the length of a note.
    Sampler,
    Synth,
}

impl Sort {
    pub fn of(name: &str) -> Sort {
        match name {
            "drums" => Sort::Drums,
            "sampler" => Sort::Sampler,
            _ => Sort::Synth,
        }
    }
}

/// Sets every value whose name an effect or a voice knows.
pub fn apply(values: &mut Values, params: &Params) {
    for (name, value) in params {
        if let Some(i) = values.index(name) {
            match value {
                Value::Number(x) => values.set(i, *x),
                Value::Flag(x) => values.set(i, *x as u8 as f64),
                Value::Text(x) => values.set_text(i, x),
            }
        }
    }
}

struct Pad {
    note: u8,
    drum: usize,
    values: Values,
    tune: f32,
    gain: [f32; 2],
    choke: u32,
    mute: bool,
    sound: Option<(usize, Reading)>,
}

fn number(params: &Params, name: &str) -> Option<f64> {
    params.iter().find_map(|(k, v)| match v {
        Value::Number(x) if k == name => Some(*x),
        _ => None,
    })
}

/// A recorded sound that plays from its start.
struct Sample {
    sound: usize,
    reading: Reading,
    k: i64,
    drive: f32,
    /// The level falls by `keep` per frame: always for a pad with a decay, after its end for a sampler note.
    level: f32,
    keep: f32,
    after: f32,
}

#[allow(clippy::large_enum_variant)] // boxes would take memory while playing
enum Voice {
    Idle,
    Drum(drums::Drum),
    Synth(synth::Voice),
    Sample(Sample),
}

struct Slot {
    voice: Voice,
    note: u8,
    gain: [f32; 2],
    tone: Option<drums::Tone>,
    choke: u32,
    /// Position where the note began, to find it again in a changed plan. `None`: played by hand.
    began: Option<i64>,
    /// Frames until the note is let go.
    left: Option<i64>,
    live: u32,
    rise: u32,
    fall: Option<u32>,
    age: u64,
}

/// A note that begins.
#[derive(Clone, Copy)]
struct Hit {
    note: u8,
    velocity: u8,
    gain: f32,
    began: Option<i64>,
    /// Frames since its beginning, when playing starts in the middle of it.
    age: i64,
    left: Option<i64>,
    live: u32,
}

impl Hit {
    fn of(n: &Note, age: i64) -> Hit {
        let gain = velocity_gain(n.velocity) * n.gain;
        Hit { note: n.note, velocity: n.velocity, gain, began: Some(n.at), age, left: Some(n.len - age), live: 0 }
    }
}

pub struct Instrument {
    sort: Sort,
    rate: f32,
    pub values: Values,
    settings: synth::Settings,
    pads: Vec<Pad>,
    notes: Vec<Note>,
    longest: i64,
    slots: Vec<Slot>,
    next: usize,
    short: u32,
    clock: u64,
}

impl Instrument {
    pub fn new(sort: Sort, rate: f32, short: u32) -> Self {
        let idle = |_| Slot {
            voice: Voice::Idle,
            note: 0,
            gain: [0.0; 2],
            tone: None,
            choke: 0,
            began: None,
            left: None,
            live: 0,
            rise: 0,
            fall: None,
            age: 0,
        };
        Instrument {
            sort,
            rate,
            values: Values::new(if sort == Sort::Synth { synth::PARAMS } else { drums::PARAMS }),
            settings: synth::Settings::new(&Values::new(synth::PARAMS), rate),
            pads: Vec::new(),
            notes: Vec::new(),
            longest: 0,
            slots: (0..VOICES).map(idle).collect(),
            next: 0,
            short,
            clock: 0,
        }
    }

    pub fn sort(&self) -> Sort {
        self.sort
    }

    /// Takes the controls and pads of a plan. `place(source)` finds a source of the plan among the sounds.
    pub fn configure(&mut self, node: &plan::Node, sounds: &[Sound], place: impl Fn(usize) -> usize) {
        self.values = Values::new(if self.sort == Sort::Synth { synth::PARAMS } else { drums::PARAMS });
        apply(&mut self.values, &node.params);
        self.update();
        let common = number(&node.params, "tune").unwrap_or(0.0);
        let make = |p: &plan::Pad| {
            let mut values = self.values;
            apply(&mut values, &p.params);
            let voice = p.params.iter().find_map(|(k, v)| match v {
                Value::Text(x) if k == "voice" => drums::find(x),
                _ => None,
            });
            let (drum, usual) = voice.map_or_else(|| drums::for_note(p.note), |d| (d, 0.0));
            let gain = db_to_gain(number(&p.params, "gain").unwrap_or(0.0));
            let tune = (common + number(&p.params, "tune").unwrap_or(0.0)).clamp(-96.0, 96.0);
            let reading = |source: usize| {
                let i = place(source);
                let step = sounds[i].rate as f64 / self.rate as f64 * math::pow(2.0, tune / 12.0);
                (i, Reading::new(Place { origin: 0, reverse: false }, step, None))
            };
            Pad {
                note: p.note,
                drum,
                values,
                tune: tune as f32 + usual,
                gain: pan_gains(number(&p.params, "pan").unwrap_or(0.0) as f32).map(|x| x * gain),
                choke: number(&p.params, "choke").unwrap_or(0.0).clamp(0.0, 1e6) as u32,
                mute: p.params.iter().any(|(k, v)| k == "mute" && *v == Value::Flag(true)),
                sound: p.source.map(reading),
            }
        };
        let pads = node.pads.iter().map(make).collect();
        self.pads = pads;
    }

    /// Works out again what follows from `values`.
    pub fn update(&mut self) {
        if self.sort == Sort::Synth {
            self.settings = synth::Settings::new(&self.values, self.rate);
        }
    }

    /// The sounds the pads use, with the filter table each needs.
    pub fn readings(&self) -> impl Iterator<Item = (usize, usize)> + '_ {
        self.pads.iter().filter_map(|p| p.sound.map(|(i, r)| (i, r.table)))
    }

    pub fn is_idle(&self) -> bool {
        self.slots.iter().all(|s| matches!(s.voice, Voice::Idle))
    }

    /// Whether a voice still reads this sound.
    pub fn uses(&self, sound: usize) -> bool {
        self.slots.iter().any(|s| matches!(&s.voice, Voice::Sample(x) if x.sound == sound))
    }

    pub fn reset(&mut self) {
        self.slots.iter_mut().for_each(|s| s.voice = Voice::Idle);
        self.clock = 0;
    }

    /// Takes the notes of a new plan. A note that still exists sounds on, others are let go.
    pub fn replace(&mut self, notes: Vec<Note>, position: i64) {
        self.notes = notes;
        self.longest = self.notes.iter().map(|n| n.len).max().unwrap_or(0);
        self.next = self.notes.partition_point(|n| n.at < position);
        for s in &mut self.slots {
            let (Some(began), Some(left)) = (s.began, &mut s.left) else { continue };
            let same = self.notes.partition_point(|n| n.at < began);
            let note = self.notes[same..].iter().take_while(|n| n.at == began).find(|n| n.note == s.note);
            *left = note.map_or(0, |n| (n.at + n.len - position).max(0));
        }
    }

    /// The song stops: its notes fade away quickly, those played by hand go on.
    pub fn stop(&mut self) {
        for s in &mut self.slots {
            if s.began.take().is_some() {
                s.left = None;
                s.fall.get_or_insert(self.short);
            }
        }
    }

    /// Playing goes on at another place. `wrap`: at the start of a loop, where the sound before it may ring out.
    pub fn jump(&mut self, position: i64, wrap: bool) {
        if wrap {
            for s in &mut self.slots {
                if s.began.take().is_some() && s.left.is_some() {
                    s.left = Some(0);
                }
            }
        } else {
            self.stop();
        }
        self.next = self.notes.partition_point(|n| n.at < position);
        if self.sort == Sort::Drums {
            return; // a hit that is over is not repeated in the middle
        }
        let first = self.notes.partition_point(|n| n.at < position - self.longest);
        for i in first..self.next {
            let n = self.notes[i];
            if n.at + n.len > position {
                self.start(Hit::of(&n, position - n.at));
            }
        }
    }

    /// Plays a note by hand.
    pub fn trigger(&mut self, note: u8, velocity: u8, live: u32) {
        let gain = velocity_gain(velocity);
        self.start(Hit { note, velocity, gain, began: None, age: 0, left: None, live });
    }

    pub fn let_go(&mut self, live: u32) {
        for s in self.slots.iter_mut().filter(|s| s.live == live && live != 0) {
            s.left = Some(0);
        }
    }

    fn start(&mut self, hit: Hit) {
        self.clock += 1;
        let Hit { note, velocity, gain, began, age, left, live } = hit;
        let time = began.map_or(live.wrapping_mul(0x9E37_79B9), |b| b as u32 ^ ((b >> 32) as u32).rotate_left(16));
        let seed = time ^ ((note as u32) << 24);
        let empty = Slot {
            voice: Voice::Idle,
            note,
            gain: [gain; 2],
            tone: None,
            choke: 0,
            began,
            left: None,
            live,
            rise: if age > 0 { 0 } else { self.short },
            fall: None,
            age: self.clock,
        };

        if self.sort == Sort::Synth {
            let strength = velocity as f32 / 127.0;
            let level = gain / velocity_gain(velocity);
            if self.settings.mono {
                let sounding = |s: &&mut Slot| matches!(s.voice, Voice::Synth(_)) && s.fall.is_none();
                if let Some(s) = self.slots.iter_mut().find(sounding) {
                    if let Voice::Synth(v) = &mut s.voice {
                        v.move_to(&self.settings, note as f32, strength);
                    }
                    (s.note, s.began, s.left, s.live) = (note, began, left, live);
                    return;
                }
            }
            let mut v = synth::Voice::idle();
            v.start(&self.settings, note as f32, strength, seed);
            if age > 0 {
                v.skip(age);
            }
            return self.place(Slot { voice: Voice::Synth(v), gain: [level; 2], left, ..empty });
        }

        // the pad of the note; a sampler plays the nearest one at another pitch
        let pad = match self.sort {
            Sort::Sampler => self.pads.iter().min_by_key(|p| (p.note as i32 - note as i32).abs()),
            _ => self.pads.iter().find(|p| p.note == note),
        };
        let new = match pad {
            Some(p) if p.mute => return,
            Some(p) => {
                let empty = Slot {
                    gain: p.gain.map(|x| x * gain),
                    choke: p.choke,
                    tone: drums::Tone::new(&p.values, self.rate),
                    ..empty
                };
                match p.sound {
                    Some((sound, mut reading)) => {
                        // a pad plays its sound to the end, however short the hit is written
                        let sampler = self.sort == Sort::Sampler;
                        if sampler {
                            let step = reading.step * math::pow(2.0, (note as f64 - p.note as f64) / 12.0);
                            reading = Reading::new(reading.place, step, None);
                        }
                        let decay = p.values.or(drums::DECAY, 0.0);
                        let keep = if decay > 0.0 { math::keep(decay as f64 * 0.25, self.rate as f64) } else { 1.0 };
                        let after = if sampler { math::keep(0.05, self.rate as f64) } else { keep };
                        let drive = p.values.get(drums::DRIVE);
                        let s = Sample { sound, reading, k: age, drive, level: 1.0, keep, after };
                        Slot { voice: Voice::Sample(s), left: left.filter(|_| sampler), ..empty }
                    }
                    None => {
                        let d = drums::Drum::new(p.drum, &p.values, p.tune, self.rate, seed);
                        Slot { voice: Voice::Drum(d), ..empty }
                    }
                }
            }
            None if self.sort == Sort::Drums => {
                let (drum, tune) = drums::for_note(note);
                let d = drums::Drum::new(drum, &self.values, tune, self.rate, seed);
                Slot { voice: Voice::Drum(d), tone: drums::Tone::new(&self.values, self.rate), ..empty }
            }
            None => return,
        };
        if new.choke > 0 {
            for s in self.slots.iter_mut().filter(|s| s.choke == new.choke) {
                s.fall.get_or_insert(self.short);
            }
        }
        self.place(new);
    }

    fn place(&mut self, new: Slot) {
        let free = self.slots.iter().position(|s| matches!(s.voice, Voice::Idle));
        // too many at once: one that fades already or the oldest gives way
        let at = free.or_else(|| (0..VOICES).min_by_key(|i| (self.slots[*i].fall.is_none(), self.slots[*i].age)));
        self.slots[at.unwrap_or(0)] = new;
    }

    /// Adds `len` frames of the song from `position` to `out[offset..]`; without a position only what already sounds.
    /// False when recorded sound was missing.
    pub fn render(
        &mut self,
        out: &mut Block,
        offset: usize,
        len: usize,
        position: Option<i64>,
        sounds: &[Sound],
        sincs: &Sincs,
    ) -> bool {
        let mut here = true;
        let mut from = offset;
        let end = (offset + len).min(BLOCK);
        if let Some(position) = position {
            while let Some(n) = self.notes.get(self.next).copied().filter(|n| n.at < position + len as i64) {
                let at = offset + (n.at - position).max(0) as usize;
                here &= self.voices(out, from, at, sounds, sincs);
                from = at;
                self.start(Hit::of(&n, 0));
                self.next += 1;
            }
        }
        here & self.voices(out, from, end, sounds, sincs)
    }

    fn voices(&mut self, out: &mut Block, from: usize, to: usize, sounds: &[Sound], sincs: &Sincs) -> bool {
        let mut here = true;
        if from >= to {
            return true;
        }
        for s in &mut self.slots {
            for i in from..to {
                if let Some(left) = &mut s.left {
                    if *left <= 0 {
                        s.left = None;
                        match &mut s.voice {
                            Voice::Synth(v) => v.release(),
                            Voice::Sample(x) => x.keep = x.after,
                            _ => {}
                        }
                    } else {
                        *left -= 1;
                    }
                }
                let mut x = match &mut s.voice {
                    Voice::Idle => break,
                    Voice::Drum(d) => {
                        if i & 15 == 0 && d.is_done() {
                            s.voice = Voice::Idle;
                            break;
                        }
                        [d.next(); 2]
                    }
                    Voice::Synth(v) => {
                        if v.is_done() {
                            s.voice = Voice::Idle;
                            break;
                        }
                        v.next(&self.settings)
                    }
                    Voice::Sample(v) => {
                        let file = &sounds[v.sound];
                        let at = v.k as f64 * v.reading.step;
                        if at >= file.frames as f64 || v.level < 1e-5 {
                            s.voice = Voice::Idle;
                            break;
                        }
                        let mut x = [0.0; 2];
                        if v.reading.step == 1.0 {
                            let mut one = [[0.0f32; 1]; 2];
                            here &= file.window(v.k, false, &mut one);
                            x = [one[0][0], one[1][0]];
                        } else {
                            here &= sincs.read(file, v.reading.table, v.reading.place, at, &mut x);
                        }
                        v.k += 1;
                        if v.drive > 0.0 {
                            x = x.map(|x| drums::push(x, v.drive));
                        }
                        let level = v.level;
                        v.level *= v.keep;
                        x.map(|x| x * level)
                    }
                };
                if let Some(tone) = &mut s.tone {
                    x = tone.next(x);
                }
                let mut g = 1.0;
                if s.rise < self.short {
                    s.rise += 1;
                    g = ease(s.rise as f32 / self.short as f32);
                }
                if let Some(left) = &mut s.fall {
                    if *left == 0 {
                        s.voice = Voice::Idle;
                        break;
                    }
                    *left -= 1;
                    g *= ease(*left as f32 / self.short as f32);
                }
                out[0][i] += x[0] * s.gain[0] * g;
                out[1][i] += x[1] * s.gain[1] * g;
            }
        }
        here
    }
}
