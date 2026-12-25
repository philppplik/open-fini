//! Recorded sound: it arrives in chunks, a few seconds before it is needed, and is read at any speed.

use of_sound_dsp::math;

/// Frames of one chunk.
pub const CHUNK: usize = 1 << 16;
/// Values around a position that are used to compute the sound between two samples.
pub const TAPS: usize = 32;

pub struct Sound {
    pub id: String,
    pub hash: u32,
    pub rate: u32,
    pub frames: i64,
    /// 1 or 2; files with more channels are mixed down before they come here.
    pub channels: usize,
    /// The channels one after the other. `None`: not here yet.
    chunks: Vec<Option<Box<[f32]>>>,
}

impl Sound {
    pub fn new(id: &str, rate: u32, channels: u32, frames: i64) -> Self {
        let count = Self::chunk_count(frames);
        Sound {
            id: id.into(),
            hash: crate::plan::fnv(id.as_bytes()),
            rate,
            frames,
            channels: channels.clamp(1, 2) as usize,
            chunks: (0..count).map(|_| None).collect(),
        }
    }

    pub fn chunk_count(frames: i64) -> usize {
        (frames.max(0) as usize).div_ceil(CHUNK)
    }

    /// Takes a chunk. Its length must be that of the chunk times the channels; anything else is refused.
    pub fn put(&mut self, index: usize, data: Box<[f32]>) -> bool {
        let frames = (self.frames as usize).saturating_sub(index * CHUNK).min(CHUNK);
        match self.chunks.get_mut(index) {
            Some(place) if frames > 0 && data.len() == frames * self.channels => {
                *place = Some(data);
                true
            }
            _ => false,
        }
    }

    /// Gives a chunk back, so its memory can be used again.
    pub fn take(&mut self, index: usize) -> Option<Box<[f32]>> {
        self.chunks.get_mut(index)?.take()
    }

    /// Copies `N` frames that begin at `start`; frames outside the file are silent. False when some are not here yet.
    #[inline]
    pub fn window<const N: usize>(&self, start: i64, reverse: bool, out: &mut [[f32; N]; 2]) -> bool {
        *out = [[0.0; N]; 2];
        let (first, last) = (start.max(0), (start + N as i64).min(self.frames));
        let mut whole = true;
        let mut at = first;
        while at < last {
            let (chunk, from) = (at as usize / CHUNK, at as usize % CHUNK);
            let n = (CHUNK - from).min((last - at) as usize);
            let to = (at - start) as usize;
            match self.chunks.get(chunk) {
                Some(Some(data)) => {
                    let len = data.len() / self.channels;
                    for (ch, out) in out.iter_mut().enumerate() {
                        let base = if ch < self.channels { ch * len } else { 0 };
                        out[to..to + n].copy_from_slice(&data[base + from..base + from + n]);
                    }
                }
                _ => whole = false,
            }
            at += n as i64;
        }
        if reverse {
            out.iter_mut().for_each(|x| x.reverse());
        }
        whole
    }
}

/// Speeds for which there is a set of filters: faster reading needs a lower limit against mirror tones.
const SPEEDS: [f64; 8] = [1.0, 1.26, 1.6, 2.0, 2.8, 4.0, 5.7, 8.0];
const PHASES: usize = 256;

type Table = Vec<[f32; TAPS]>;

/// Windowed sincs for reading between samples.
#[derive(Default)]
pub struct Sincs {
    tables: [Option<Table>; SPEEDS.len()],
}

impl Sincs {
    /// Which table a speed needs. Call [`Sincs::prepare`] with it before playing.
    pub fn pick(speed: f64) -> usize {
        SPEEDS.iter().position(|s| speed <= s * 1.0001).unwrap_or(SPEEDS.len() - 1)
    }

    pub fn prepare(&mut self, table: usize) {
        if self.tables[table].is_some() {
            return;
        }
        let cut = 0.97 / SPEEDS[table];
        let half = TAPS as f64 / 2.0;
        let row = |phase: usize| {
            let part = phase as f64 / PHASES as f64;
            let c: [f64; TAPS] = std::array::from_fn(|i| {
                let t = i as f64 - (half - 1.0) - part;
                let x = std::f64::consts::PI * t * cut;
                let sinc = if x.abs() < 1e-9 { 1.0 } else { math::sin(x) / x };
                let w = (0.5 + 0.5 * math::cos(std::f64::consts::PI * (t / half).clamp(-1.0, 1.0))).max(0.0);
                sinc * w
            });
            let sum: f64 = c.iter().sum();
            c.map(|x| (x / sum) as f32)
        };
        self.tables[table] = Some((0..=PHASES).map(row).collect());
    }

    /// The sound at `position` (frames from `origin`, counted backwards when `reverse`). False: not all of it is here.
    #[inline]
    pub fn read(&self, sound: &Sound, table: usize, at: Place, position: f64, out: &mut [f32; 2]) -> bool {
        let whole = position.floor();
        let part = position - whole;
        let index = at.origin + if at.reverse { -(whole as i64) } else { whole as i64 };
        let mut w = [[0.0f32; TAPS]; 2];
        let before = TAPS as i64 / 2 - 1;
        let start = if at.reverse { index + before - (TAPS as i64 - 1) } else { index - before };
        let here = sound.window(start, at.reverse, &mut w);
        let Some(Some(rows)) = self.tables.get(table) else { return here };
        let phase = part * PHASES as f64;
        let row = phase as usize;
        let mix = (phase - row as f64) as f32;
        let (a, b) = (&rows[row], &rows[(row + 1).min(PHASES)]);
        for (ch, w) in w.iter().enumerate().take(sound.channels) {
            let mut acc = [0.0f32; 4];
            for n in (0..TAPS).step_by(4) {
                for i in 0..4 {
                    acc[i] += w[n + i] * (a[n + i] + (b[n + i] - a[n + i]) * mix);
                }
            }
            out[ch] = (acc[0] + acc[2]) + (acc[1] + acc[3]);
        }
        if sound.channels == 1 {
            out[1] = out[0];
        }
        here
    }
}

/// Where position 0 lies in a file, and in which direction it is read.
#[derive(Clone, Copy, Debug)]
pub struct Place {
    pub origin: i64,
    pub reverse: bool,
}

/// How a stretch of sound is read: `step` file frames per frame of the song.
#[derive(Clone, Copy, Debug)]
pub struct Reading {
    pub place: Place,
    pub step: f64,
    /// When set, pitch and length are independent: `step` moves through the file, `pitch` is the speed inside a grain.
    pub pitch: Option<f64>,
    pub table: usize,
}

impl Reading {
    pub fn new(place: Place, step: f64, pitch: Option<f64>) -> Self {
        Reading { place, step, pitch, table: Sincs::pick(pitch.unwrap_or(step)) }
    }
    /// Reads whole samples as they are.
    pub fn plain(&self) -> bool {
        self.step == 1.0 && self.pitch.is_none()
    }
}

/// Changes length and pitch independently: overlapping grains, each moved a little to where it continues the one
/// before best (WSOLA).
#[derive(Clone, Copy, Debug, Default)]
pub struct Grains {
    /// Number of the newest grain, and where the last two begin in the file.
    number: i64,
    begins: [f64; 2],
    running: bool,
}

const SEARCH: usize = 384;
const COMPARE: usize = 256;

impl Grains {
    /// Frames of the song between two grains.
    fn hop(rate: f32) -> i64 {
        (rate * 0.03) as i64
    }

    fn find(sound: &Sound, place: Place, natural: f64, wanted: f64) -> f64 {
        let mono = |at: f64, out: &mut [f32]| {
            let mut w = [[0.0f32; 64]; 2];
            for (i, part) in out.as_chunks_mut::<64>().0.iter_mut().enumerate() {
                let v = at as i64 + (i * 64) as i64;
                let start = if place.reverse { place.origin - v - 63 } else { place.origin + v };
                sound.window(start, place.reverse, &mut w);
                for ((o, l), r) in part.iter_mut().zip(&w[0]).zip(&w[1]) {
                    *o = l + r;
                }
            }
        };
        let mut goal = [0.0f32; COMPARE];
        let mut area = [0.0f32; 2 * SEARCH + COMPARE];
        mono(natural.floor(), &mut goal);
        let low = wanted.floor() - SEARCH as f64;
        mono(low, &mut area);
        let score = |shift: usize, by: usize| {
            let (mut dot, mut power) = (0.0f32, 1e-9f32);
            for i in (0..COMPARE).step_by(by) {
                let x = area[shift + i];
                dot += x * goal[i];
                power += x * x;
            }
            dot * dot.abs() / power
        };
        let best = |range: std::ops::Range<usize>, by: usize| {
            let mut top = (f32::MIN, range.start);
            for s in range.step_by(by) {
                let v = score(s, 4 / by.min(4));
                if v > top.0 {
                    top = (v, s);
                }
            }
            top.1
        };
        let rough = best(0..2 * SEARCH, 4);
        let fine = best(rough.saturating_sub(3)..(rough + 4).min(2 * SEARCH), 1);
        low + fine as f64
    }

    pub fn read(&mut self, sincs: &Sincs, sound: &Sound, r: &Reading, k: i64, rate: f32, out: &mut [f32; 2]) -> bool {
        let pitch = r.pitch.unwrap_or(1.0);
        let hop = Self::hop(rate).max(1);
        let number = k / hop;
        if !self.running || number != self.number {
            let wanted = (number * hop) as f64 * r.step;
            let next = if self.running && number == self.number + 1 {
                Self::find(sound, r.place, self.begins[1] + hop as f64 * pitch, wanted)
            } else {
                wanted
            };
            let old = if self.running { self.begins[1] } else { next - hop as f64 * pitch };
            *self = Grains { number, begins: [old, next], running: true };
        }
        let inside = (k - number * hop) as f64;
        let t = inside as f32 / hop as f32;
        let up = t * t * (3.0 - 2.0 * t);
        let (mut a, mut b) = ([0.0; 2], [0.0; 2]);
        let here = sincs.read(sound, r.table, r.place, self.begins[0] + (inside + hop as f64) * pitch, &mut a)
            & sincs.read(sound, r.table, r.place, self.begins[1] + inside * pitch, &mut b);
        for ch in 0..2 {
            out[ch] = a[ch] + (b[ch] - a[ch]) * up;
        }
        here
    }
}
