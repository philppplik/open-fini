//! Plays the audio clips of one track.

use crate::bank::{Grains, Place, Reading, Sincs, Sound};
use crate::plan;
use of_sound_dsp::gain::{Glide, Shape, ease};
use of_sound_dsp::{BLOCK, Block, math};

/// Clips of one track that can sound at the same moment.
const VOICES: usize = 16;

/// A clip with everything worked out.
pub struct Clip {
    pub id: String,
    pub at: i64,
    body: Body,
}

/// What a voice needs of its clip. It has a copy, so it can fade out when the clip is gone.
#[derive(Clone, Copy)]
struct Body {
    len: i64,
    fade_in: (i64, Shape),
    fade_out: (i64, Shape),
    gain: f32,
    reading: Reading,
    sound: usize,
}

impl Clip {
    pub fn new(c: &plan::Clip, sound: usize, sounds: &[Sound], rate: u32) -> Self {
        let file = &sounds[sound];
        let ratio = file.rate as f64 / rate as f64;
        let pitch = ratio * c.speed * math::pow(2.0, c.semitones / 12.0);
        let step = ratio * c.speed / c.stretch;
        let origin = if c.reverse { c.offset + c.frames - 1 } else { c.offset };
        let own_pitch = c.stretch != 1.0 || c.semitones != 0.0;
        Clip {
            id: c.id.clone(),
            at: c.at,
            body: Body {
                len: c.len,
                fade_in: (c.fade_in, c.shape_in),
                fade_out: (c.fade_out, c.shape_out),
                gain: math::db_to_gain(c.gain),
                reading: Reading::new(Place { origin, reverse: c.reverse }, step, own_pitch.then_some(pitch)),
                sound,
            },
        }
    }

    pub fn table(&self) -> usize {
        self.body.reading.table
    }
    pub fn sound(&self) -> usize {
        self.body.sound
    }

    /// Whether a playing voice can go on with `other` in the place of this clip.
    fn continues(&self, other: &Clip) -> bool {
        let (a, b) = (&self.body.reading, &other.body.reading);
        self.id == other.id
            && self.at == other.at
            && self.body.sound == other.body.sound
            && (a.place.origin, a.place.reverse, a.step, a.pitch) == (b.place.origin, b.place.reverse, b.step, b.pitch)
    }
}

impl Body {
    /// Level of the fades at frame `k` of the clip.
    #[inline]
    fn fade(&self, k: i64) -> f32 {
        let mut g = 1.0;
        if k < self.fade_in.0 {
            g *= self.fade_in.1.at(k as f32 / self.fade_in.0 as f32);
        }
        let left = self.len - k;
        if left < self.fade_out.0 {
            g *= self.fade_out.1.at(left as f32 / self.fade_out.0 as f32);
        }
        g
    }
}

#[derive(Clone, Copy)]
struct Voice {
    body: Option<Body>,
    /// Its place in the list of clips; nothing once the clip is gone.
    clip: Option<usize>,
    k: i64,
    /// Safety fades for a start or an end in the middle: samples done, or left.
    rise: u32,
    fall: Option<u32>,
    gain: Glide<1>,
    grains: Grains,
}

pub struct Player {
    pub clips: Vec<Clip>,
    voices: [Voice; VOICES],
    /// First clip that has not started.
    next: usize,
    short: u32,
}

impl Player {
    /// `short`: samples of a fade that hides a cut.
    pub fn new(short: u32) -> Self {
        let voice = Voice {
            body: None,
            clip: None,
            k: 0,
            rise: 0,
            fall: None,
            gain: Glide::new(short),
            grains: Grains::default(),
        };
        Player { clips: Vec::new(), voices: [voice; VOICES], next: 0, short }
    }

    pub fn is_idle(&self) -> bool {
        self.voices.iter().all(|v| v.body.is_none())
    }

    pub fn reset(&mut self) {
        self.voices.iter_mut().for_each(|v| (v.body, v.clip) = (None, None));
    }

    /// Takes the clips of a new plan. Clips that did not move go on, the others fade out and start again.
    pub fn replace(&mut self, clips: Vec<Clip>, position: i64, playing: bool) {
        let old = std::mem::replace(&mut self.clips, clips);
        for v in &mut self.voices {
            let Some(i) = v.clip.take().filter(|_| v.body.is_some()) else { continue };
            v.clip = self.clips.iter().position(|c| old[i].continues(c) && v.k < c.body.len);
            match v.clip {
                Some(i) => v.body = Some(self.clips[i].body),
                None => _ = v.fall.get_or_insert(self.short),
            }
        }
        self.next = self.clips.partition_point(|c| c.at < position);
        if playing {
            self.enter(position, true);
        }
    }

    /// Lets everything fade away quickly.
    pub fn stop(&mut self) {
        for v in &mut self.voices {
            v.fall.get_or_insert(self.short);
        }
    }

    /// Playing goes on at another place.
    pub fn jump(&mut self, position: i64) {
        self.stop();
        self.next = self.clips.partition_point(|c| c.at < position);
        self.enter(position, false);
    }

    /// Starts the clips that lie across `position`.
    fn enter(&mut self, position: i64, only_new: bool) {
        for i in 0..self.next {
            let c = &self.clips[i];
            let sounding =
                only_new && self.voices.iter().any(|v| v.body.is_some() && v.clip == Some(i) && v.fall.is_none());
            if c.at + c.body.len > position && !sounding {
                self.start(i, position - c.at, 0);
            }
        }
    }

    fn start(&mut self, clip: usize, k: i64, rise: u32) {
        let free = self.voices.iter().position(|v| v.body.is_none());
        // more at once than anyone can hear: the one that is nearest to its end gives way
        let place = free.unwrap_or_else(|| {
            let left = |v: &Voice| v.body.map_or(0, |b| b.len - v.k);
            (0..VOICES).min_by_key(|i| left(&self.voices[*i])).unwrap_or(0)
        });
        let gain = Glide::new(self.short);
        let body = Some(self.clips[clip].body);
        self.voices[place] = Voice { body, clip: Some(clip), k, rise, fall: None, gain, grains: Grains::default() };
    }

    /// Adds `len` frames of the song from `position` to `out[offset..]`. False when sound was missing.
    #[allow(clippy::too_many_arguments)]
    pub fn render(
        &mut self,
        out: &mut Block,
        offset: usize,
        len: usize,
        position: Option<i64>,
        sounds: &[Sound],
        sincs: &Sincs,
        rate: f32,
    ) -> bool {
        let mut here = true;
        let mut from = offset;
        let end = (offset + len).min(BLOCK);
        if let Some(position) = position {
            while let Some(c) = self.clips.get(self.next).filter(|c| c.at < position + len as i64) {
                let at = offset + (c.at - position).max(0) as usize;
                here &= self.voices(out, from, at, sounds, sincs, rate);
                from = at;
                self.start(self.next, 0, self.short);
                self.next += 1;
            }
        }
        here & self.voices(out, from, end, sounds, sincs, rate)
    }

    fn voices(&mut self, out: &mut Block, from: usize, to: usize, sounds: &[Sound], sincs: &Sincs, rate: f32) -> bool {
        let mut here = true;
        if from >= to {
            return true;
        }
        for v in &mut self.voices {
            let Some(clip) = v.body else { continue };
            let sound = &sounds[clip.sound];
            let r = &clip.reading;
            let n = (to - from).min((clip.len - v.k).max(0) as usize);
            let mut raw = [[0.0f32; BLOCK]; 2];
            if r.plain() {
                let start = r.place.origin + if r.place.reverse { -(v.k + BLOCK as i64 - 1) } else { v.k };
                // only what is used must be here
                let whole = sound.window(start, r.place.reverse, &mut raw);
                here &= whole || n < BLOCK;
            } else {
                for i in 0..n {
                    let k = v.k + i as i64;
                    let mut x = [0.0f32; 2];
                    here &= match r.pitch {
                        Some(_) => v.grains.read(sincs, sound, r, k, rate, &mut x),
                        None => sincs.read(sound, r.table, r.place, k as f64 * r.step, &mut x),
                    };
                    (raw[0][i], raw[1][i]) = (x[0], x[1]);
                }
            }
            v.gain.begin([clip.gain]);
            for i in 0..n {
                let [mut g] = v.gain.next([clip.gain]);
                g *= clip.fade(v.k);
                v.k += 1;
                if v.rise < self.short {
                    v.rise += 1;
                    g *= ease(v.rise as f32 / self.short as f32);
                }
                if let Some(left) = &mut v.fall {
                    *left = left.saturating_sub(1);
                    g *= ease(*left as f32 / self.short as f32);
                }
                out[0][from + i] += raw[0][i] * g;
                out[1][from + i] += raw[1][i] * g;
            }
            if v.k >= clip.len || v.fall == Some(0) {
                (v.body, v.clip) = (None, None);
            }
        }
        here
    }
}
