//! Writes plans for the tests, in the layout of app/src/engine/sound/plan-bin.js.
#![allow(dead_code)]

use of_sound::plan::fnv;
use of_sound::{BLOCK, Engine};

pub const PLAYER: u32 = 0;
pub const DRUMS: (u32, &str) = (1, "drums");
pub const SYNTH: (u32, &str) = (1, "synth");
pub const SUM: (u32, &str) = (2, "");
pub const AUDIO: (u32, &str) = (0, "");
pub const STRIP: (u32, &str) = (4, "");
pub fn fx(kind: &str) -> (u32, &str) {
    (3, kind)
}

#[derive(Clone, Copy)]
pub enum V<'a> {
    N(f64),
    T(&'a str),
    B(bool),
}

#[derive(Clone)]
pub struct ClipSpec {
    pub node: u32,
    pub id: &'static str,
    pub source: u32,
    pub at: i64,
    pub len: i64,
    pub offset: i64,
    pub frames: i64,
    pub gain: f64,
    pub fade: [i64; 2],
    pub shape: [u32; 2],
    pub speed: f64,
    pub stretch: f64,
    pub semitones: f64,
    pub reverse: bool,
}
pub fn clip(node: u32, id: &'static str, source: u32, at: i64, len: i64) -> ClipSpec {
    ClipSpec {
        node,
        id,
        source,
        at,
        len,
        offset: 0,
        frames: len,
        gain: 0.0,
        fade: [0, 0],
        shape: [0, 0],
        speed: 1.0,
        stretch: 1.0,
        semitones: 0.0,
        reverse: false,
    }
}

#[derive(Clone)]
pub struct Song {
    pub rate: u32,
    texts: Vec<String>,
    pub tempo: Vec<(i64, i64, f64)>,
    pub sources: Vec<[u32; 4]>,
    params: Vec<Vec<u8>>,
    pads: Vec<[u32; 4]>,
    pub nodes: Vec<[u32; 10]>,
    pub conns: Vec<(u32, u32, u32, f64)>,
    /// (node, at, len, note, velocity)
    pub notes: Vec<(u32, i64, u32, u16, u16)>,
    pub clips: Vec<ClipSpec>,
    curves: Vec<[u32; 6]>,
    points: Vec<(i64, f64, u32)>,
    pub patch: bool,
}

impl Default for Song {
    fn default() -> Self {
        Song::new()
    }
}

impl Song {
    pub fn new() -> Self {
        Song {
            rate: 48000,
            texts: vec![String::new()],
            tempo: vec![(0, 0, 120.0)],
            sources: vec![],
            params: vec![],
            pads: vec![],
            nodes: vec![],
            conns: vec![],
            notes: vec![],
            clips: vec![],
            curves: vec![],
            points: vec![],
            patch: false,
        }
    }
    pub fn text(&mut self, s: &str) -> u32 {
        let i = self.texts.iter().position(|t| t == s).unwrap_or_else(|| {
            self.texts.push(s.into());
            self.texts.len() - 1
        });
        i as u32
    }
    pub fn source(&mut self, id: &str, rate: u32, channels: u32, frames: u32) -> u32 {
        let id = self.text(id);
        self.sources.push([id, rate, channels, frames]);
        self.sources.len() as u32 - 1
    }
    fn params(&mut self, list: &[(&str, V)]) -> [u32; 2] {
        let first = self.params.len() as u32;
        for (name, v) in list {
            let name = self.text(name);
            let mut row = name.to_le_bytes().to_vec();
            match v {
                V::N(x) => {
                    row.extend(0u32.to_le_bytes());
                    row.extend(x.to_le_bytes());
                }
                V::T(x) => {
                    let t = self.text(x);
                    [1, t, 0].iter().for_each(|x: &u32| row.extend(x.to_le_bytes()));
                }
                V::B(x) => [2, *x as u32, 0].iter().for_each(|x: &u32| row.extend(x.to_le_bytes())),
            }
            self.params.push(row);
        }
        [first, list.len() as u32]
    }
    pub fn node(&mut self, id: &str, kind: (u32, &str), params: &[(&str, V)]) -> u32 {
        self.with_pads(id, kind, params, &[])
    }
    /// Pads: note, source or −1, controls.
    #[allow(clippy::type_complexity)]
    pub fn with_pads(
        &mut self,
        id: &str,
        kind: (u32, &str),
        params: &[(&str, V)],
        pads: &[(u32, i32, &[(&str, V)])],
    ) -> u32 {
        let [a, b] = self.params(params);
        let first = self.pads.len() as u32;
        for (note, source, p) in pads {
            let [a, b] = self.params(p);
            self.pads.push([*note, *source as u32, a, b]);
        }
        let (id, sort) = (self.text(id), self.text(kind.1));
        self.nodes.push([id, kind.0, id, sort, 0, 1, a, b, first, pads.len() as u32]);
        self.nodes.len() as u32 - 1
    }
    pub fn off(&mut self, node: u32) {
        self.nodes[node as usize][5] &= !1;
    }
    pub fn keep(&mut self, node: u32) {
        self.nodes[node as usize][5] |= 2;
    }
    pub fn connect(&mut self, from: u32, to: u32) -> u32 {
        self.conns.push((from, to, 0, 0.0));
        self.conns.len() as u32 - 1
    }
    pub fn curve(&mut self, on_connection: bool, index: u32, param: &str, points: &[(i64, f64, u32)]) {
        let param = self.text(param);
        self.curves.push([on_connection as u32, index, param, self.points.len() as u32, points.len() as u32, 0]);
        self.points.extend(points);
    }

    pub fn bytes(&self) -> Vec<u8> {
        let words = |w: &[u32]| w.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
        let mut strs = Vec::new();
        let mut at = self.texts.len() as u32 * 8;
        for t in &self.texts {
            strs.extend(words(&[at, t.len() as u32]));
            at += t.len() as u32;
        }
        self.texts.iter().for_each(|t| strs.extend(t.as_bytes()));
        let join = |rows: Vec<Vec<u8>>| rows.concat();
        let mut notes = self.notes.clone();
        notes.sort_by_key(|n| n.1);
        let mut clips = self.clips.clone();
        clips.sort_by_key(|c| c.at);
        let mut texts = self.clone();
        let clip_row = |c: &ClipSpec| {
            let mut r = Vec::new();
            for x in [c.at, c.len, c.offset, c.frames, c.fade[0], c.fade[1]] {
                r.extend(x.to_le_bytes());
            }
            for x in [c.gain, c.speed, c.stretch, c.semitones] {
                r.extend(x.to_le_bytes());
            }
            let id = texts.text(c.id);
            assert!((id as usize) < self.texts.len(), "name the clip with song.text() first");
            r.extend(words(&[c.node, c.source, id, c.reverse as u32, c.shape[0], c.shape[1]]));
            r
        };
        let clips: Vec<Vec<u8>> = clips.iter().map(clip_row).collect();
        let sections: Vec<(&[u8; 4], usize, usize, Vec<u8>)> = vec![
            (b"STRS", self.texts.len(), 8, strs),
            (
                b"TEMP",
                self.tempo.len(),
                24,
                join(
                    self.tempo
                        .iter()
                        .map(|t| [t.0.to_le_bytes(), t.1.to_le_bytes(), t.2.to_le_bytes()].concat())
                        .collect(),
                ),
            ),
            (
                b"SRCS",
                self.sources.len(),
                32,
                join(self.sources.iter().map(|s| words(&[s[0], 0, 0, s[1], s[2], 0, s[3], 0])).collect()),
            ),
            (b"PARM", self.params.len(), 16, join(self.params.clone())),
            (b"PADS", self.pads.len(), 16, join(self.pads.iter().map(|p| words(p)).collect())),
            (b"NODE", self.nodes.len(), 40, join(self.nodes.iter().map(|n| words(n)).collect())),
            (
                b"CONN",
                self.conns.len(),
                24,
                join(
                    self.conns
                        .iter()
                        .map(|c| [words(&[c.0, c.1, c.2, 0]), c.3.to_le_bytes().to_vec()].concat())
                        .collect(),
                ),
            ),
            (
                b"NOTE",
                notes.len(),
                32,
                join(
                    notes
                        .iter()
                        .map(|n| {
                            let mut r = n.1.to_le_bytes().to_vec();
                            r.extend(0f64.to_le_bytes());
                            r.extend(words(&[n.2, n.0, n.3 as u32 | (n.4 as u32) << 16, 0]));
                            r
                        })
                        .collect(),
                ),
            ),
            (b"CLIP", clips.len(), 104, join(clips)),
            (b"CURV", self.curves.len(), 24, join(self.curves.iter().map(|c| words(c)).collect())),
            (
                b"PNTS",
                self.points.len(),
                24,
                join(
                    self.points
                        .iter()
                        .map(|p| [p.0.to_le_bytes().to_vec(), p.1.to_le_bytes().to_vec(), words(&[p.2, 0])].concat())
                        .collect(),
                ),
            ),
        ];
        let mut out = b"OFSP".to_vec();
        out.extend(1u16.to_le_bytes());
        out.extend((self.patch as u16).to_le_bytes());
        out.extend(words(&[0, 0, self.rate, 0]));
        out.extend([0u8; 24]);
        out.extend(words(&[sections.len() as u32, 0, 0, 0]));
        let mut at = 64 + sections.len() * 16;
        for (name, count, stride, data) in &sections {
            out.extend(*name);
            out.extend(words(&[at as u32, *count as u32, *stride as u32]));
            at += data.len().next_multiple_of(8);
        }
        for (_, _, _, data) in &sections {
            out.extend(data);
            out.resize(out.len().next_multiple_of(8), 0);
        }
        seal(&mut out);
        out
    }

    pub fn engine(&self) -> Engine {
        Engine::load(&self.bytes()).unwrap()
    }
}

/// Writes size and checksum, so a damaged plan passes the first door.
pub fn seal(bytes: &mut [u8]) {
    let size = bytes.len() as u32;
    bytes[8..12].copy_from_slice(&size.to_le_bytes());
    let sum = fnv(&bytes[16..]);
    bytes[12..16].copy_from_slice(&sum.to_le_bytes());
}

/// Fills a mono or stereo source with `f(frame)` on all channels.
pub fn fill(e: &mut Engine, id: &str, channels: usize, frames: usize, f: impl Fn(usize) -> f32) {
    let chunk = of_sound::bank::CHUNK;
    for (i, first) in (0..frames).step_by(chunk).enumerate() {
        let n = chunk.min(frames - first);
        let data: Vec<f32> = (0..channels).flat_map(|_| (first..first + n).map(&f)).collect();
        assert!(e.put_chunk(fnv(id.as_bytes()), i, data.into()));
    }
}

/// Takes `blocks` blocks as they come out, left side.
pub fn run(e: &mut Engine, blocks: usize) -> Vec<f32> {
    let mut out = Vec::with_capacity(blocks * BLOCK);
    for _ in 0..blocks {
        out.extend(e.process()[0]);
    }
    out
}

/// An export of `frames` from `from`, both sides one after the other.
pub fn export(e: &mut Engine, from: i64, frames: i64) -> [Vec<f32>; 2] {
    let mut out = [Vec::new(), Vec::new()];
    of_sound::render(e, from, from + frames, |l, r| {
        out[0].extend(l);
        out[1].extend(r);
    });
    out
}

pub fn top(x: &[f32]) -> f32 {
    x.iter().fold(0.0, |m, v| m.max(v.abs()))
}

/// The sharpest bend of a line: a click is far sharper than a deep tone.
pub fn bend(x: &[f32]) -> f32 {
    x.windows(3).map(|w| (w[0] - 2.0 * w[1] + w[2]).abs()).fold(0.0, f32::max)
}

pub fn tone(hz: f32) -> impl Fn(usize) -> f32 {
    move |i| of_sound_dsp::math::sin_turn((i as f64 * hz as f64 / 48000.0).fract() as f32) * 0.5
}
