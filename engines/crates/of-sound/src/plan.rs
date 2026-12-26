//! Reads the sound plan, "OFSP" version 1. The layout is specified in `app/src/engine/sound/plan-bin.js`.
//!
//! A plan can come from a damaged or hostile file, so nothing in it is believed: every offset is checked, every index
//! must exist, every number must be finite, and what a plan asks for is bounded before memory is taken.

use of_sound_dsp::gain::Shape;

/// Why a plan was refused. `code` is stable, `message` is for people.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Error {
    pub code: Code,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum Code {
    /// Not a plan, or a damaged one.
    Damaged = 1,
    /// Written by a newer program.
    Version = 2,
    /// More than the engine accepts.
    Limit = 3,
    /// A patch for another plan.
    Base = 4,
}

pub fn fail<T>(code: Code, message: impl Into<String>) -> Result<T, Error> {
    Err(Error { code, message: message.into() })
}
fn bad<T>(message: impl Into<String>) -> Result<T, Error> {
    fail(Code::Damaged, message)
}

/// Larger than any plan the model allows: 256 tracks with 32 effects, and what belongs to them.
pub const MAX_NODES: usize = 20_000;
pub const MAX_CONNECTIONS: usize = 40_000;
/// 24 hours at 192 kHz.
pub const MAX_FRAMES: i64 = 24 * 3600 * 192_000;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Number(f64),
    Text(String),
    Flag(bool),
}

pub type Params = Vec<(String, Value)>;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tempo {
    pub frame: i64,
    pub tick: i64,
    pub bpm: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub id: String,
    pub rate: u32,
    pub channels: u32,
    pub frames: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Pad {
    pub note: u8,
    pub source: Option<usize>,
    pub params: Params,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NodeKind {
    Player,
    Instrument,
    Sum,
    Effect,
    Strip,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub id: String,
    pub kind: NodeKind,
    pub track: String,
    pub sort: String,
    pub on: bool,
    pub keep: bool,
    pub params: Params,
    pub pads: Vec<Pad>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Connection {
    pub from: usize,
    pub to: usize,
    pub port: u32,
    pub gain: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Note {
    pub at: i64,
    pub len: i64,
    pub note: u8,
    pub velocity: u8,
    pub gain: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Clip {
    pub id: String,
    pub at: i64,
    pub len: i64,
    pub offset: i64,
    pub frames: i64,
    pub fade_in: i64,
    pub fade_out: i64,
    pub shape_in: Shape,
    pub shape_out: Shape,
    pub gain: f64,
    pub speed: f64,
    pub stretch: f64,
    pub semitones: f64,
    pub source: usize,
    pub reverse: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub frame: i64,
    pub value: f64,
    pub shape: Shape,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Curve {
    /// A connection when true, otherwise a node.
    pub on_connection: bool,
    pub index: usize,
    pub param: String,
    pub points: Vec<Point>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Plan {
    pub checksum: u32,
    pub patch: bool,
    pub base: u32,
    pub rate: u32,
    pub from: i64,
    pub to: i64,
    pub length: i64,
    pub tempo: Vec<Tempo>,
    pub sources: Vec<Source>,
    pub nodes: Vec<Node>,
    pub connections: Vec<Connection>,
    /// (node, note), sorted by position.
    pub notes: Vec<(usize, Note)>,
    pub clips: Vec<(usize, Clip)>,
    pub curves: Vec<Curve>,
}

struct Reader<'a> {
    bytes: &'a [u8],
}

impl<'a> Reader<'a> {
    fn get<const N: usize>(&self, at: usize) -> Result<[u8; N], Error> {
        match at.checked_add(N).and_then(|end| self.bytes.get(at..end)).and_then(|s| s.try_into().ok()) {
            Some(x) => Ok(x),
            None => bad("it ends too early"),
        }
    }
    fn u16(&self, at: usize) -> Result<u16, Error> {
        Ok(u16::from_le_bytes(self.get(at)?))
    }
    fn u32(&self, at: usize) -> Result<u32, Error> {
        Ok(u32::from_le_bytes(self.get(at)?))
    }
    fn index(&self, at: usize) -> Result<usize, Error> {
        Ok(self.u32(at)? as usize)
    }
    fn f64(&self, at: usize) -> Result<f64, Error> {
        let x = f64::from_le_bytes(self.get(at)?);
        if x.is_finite() { Ok(x) } else { bad("a number is not finite") }
    }
    fn within(&self, at: usize, lo: f64, hi: f64) -> Result<f64, Error> {
        let x = self.f64(at)?;
        if (lo..=hi).contains(&x) { Ok(x) } else { bad(format!("{x} is outside {lo} to {hi}")) }
    }
    /// A position or length in frames.
    fn frames(&self, at: usize) -> Result<i64, Error> {
        let x = i64::from_le_bytes(self.get(at)?);
        if (0..=MAX_FRAMES).contains(&x) { Ok(x) } else { bad("a position is out of range") }
    }
    fn shape(&self, at: usize) -> Result<Shape, Error> {
        Shape::from_index(self.u32(at)?).map_or_else(|| bad("a shape is unknown"), Ok)
    }
}

/// FNV-1a over 32 bits, as the plan and the names of tracks use it.
pub fn fnv(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0x811c_9dc5, |h, b| (h ^ *b as u32).wrapping_mul(0x0100_0193))
}

struct Section {
    offset: usize,
    count: usize,
    stride: usize,
}
impl Section {
    fn rows(&self) -> impl Iterator<Item = usize> + use<> {
        let (offset, stride) = (self.offset, self.stride);
        (0..self.count).map(move |i| offset + i * stride)
    }
}

/// Takes ranges that must lie in a list and must not be used twice, so a small file cannot unfold into a large plan.
struct Shared {
    what: &'static str,
    size: usize,
    used: usize,
}
impl Shared {
    fn take(&mut self, first: usize, count: usize) -> Result<std::ops::Range<usize>, Error> {
        let end = first.checked_add(count).filter(|end| *end <= self.size);
        self.used = self.used.saturating_add(count);
        match end {
            Some(end) if self.used <= self.size => Ok(first..end),
            _ => bad(format!("{} reach past the end", self.what)),
        }
    }
}

impl Plan {
    pub fn read(bytes: &[u8]) -> Result<Plan, Error> {
        let r = Reader { bytes };
        if bytes.len() < 64 || &bytes[..4] != b"OFSP" {
            return bad("the mark is missing");
        }
        if r.u16(4)? != 1 {
            return fail(Code::Version, format!("its version is {}, this engine reads 1", r.u16(4)?));
        }
        if r.index(8)? != bytes.len() {
            return bad("it is incomplete");
        }
        let checksum = r.u32(12)?;
        if checksum != fnv(&bytes[16..]) {
            return bad("the checksum does not match");
        }
        let rate = r.u32(16)?;
        if !(8000..=192_000).contains(&rate) {
            return bad(format!("{rate} is no sample rate the engine can use"));
        }
        let count = r.index(48)?;
        if count > 1000 {
            return bad("the section table is damaged");
        }
        let section = |name: &[u8; 4], least: usize| -> Result<Section, Error> {
            for i in 0..count {
                let at = 64 + i * 16;
                if &r.get::<4>(at)? == name {
                    let s = Section { offset: r.index(at + 4)?, count: r.index(at + 8)?, stride: r.index(at + 12)? };
                    let end = s.count.checked_mul(s.stride).and_then(|n| n.checked_add(s.offset));
                    if s.stride < least || end.is_none_or(|end| end > bytes.len()) {
                        return bad(format!("the section {} is damaged", String::from_utf8_lossy(name)));
                    }
                    return Ok(s);
                }
            }
            bad(format!("the section {} is missing", String::from_utf8_lossy(name)))
        };

        let texts = section(b"STRS", 8)?;
        let mut strings = Vec::with_capacity(texts.count);
        for o in texts.rows() {
            let from = texts.offset.checked_add(r.index(o)?);
            let end = from.and_then(|f| f.checked_add(r.index(o + 4).ok()?));
            let slice = from.zip(end).and_then(|(a, b)| bytes.get(a..b)).filter(|s| s.len() <= 4096);
            match slice.and_then(|s| std::str::from_utf8(s).ok()) {
                Some(s) => strings.push(s),
                None => return bad("a text is damaged"),
            }
        }
        // one long text named a million times would fill the memory
        let copied = std::cell::Cell::new(0usize);
        let text = |at: usize| -> Result<&str, Error> {
            let Some(s) = strings.get(r.index(at)?).copied() else { return bad("a text does not exist") };
            copied.set(copied.get() + s.len());
            if copied.get() > 1 << 26 { fail(Code::Limit, "its texts are too long") } else { Ok(s) }
        };

        let mut tempo = Vec::new();
        for o in section(b"TEMP", 24)?.rows() {
            tempo.push(Tempo { frame: r.frames(o)?, tick: r.frames(o + 8)?, bpm: r.within(o + 16, 1.0, 2000.0)? });
        }
        if tempo.first().is_none_or(|t| t.frame != 0) || tempo.windows(2).any(|w| w[1].frame < w[0].frame) {
            return bad("the tempo does not start at 0 or is not in order");
        }

        let mut sources = Vec::new();
        for o in section(b"SRCS", 32)?.rows() {
            let (rate, channels) = (r.u32(o + 12)?, r.u32(o + 16)?);
            if !(1000..=768_000).contains(&rate) || !(1..=64).contains(&channels) {
                return bad("a source has an impossible format");
            }
            sources.push(Source { id: text(o)?.into(), rate, channels, frames: r.frames(o + 24)? });
        }

        let mut all_params = Vec::new();
        for o in section(b"PARM", 16)?.rows() {
            let value = match r.u32(o + 4)? {
                0 => Value::Number(r.f64(o + 8)?),
                1 => Value::Text(text(o + 8)?.into()),
                2 => Value::Flag(r.u32(o + 8)? == 1),
                _ => return bad("a control has an unknown type"),
            };
            all_params.push((text(o)?, value));
        }
        let mut shared = Shared { what: "controls", size: all_params.len(), used: 0 };
        let mut params = |at: usize| -> Result<Params, Error> {
            let range = shared.take(r.index(at)?, r.index(at + 4)?)?;
            Ok(all_params[range].iter().map(|(k, v)| (k.to_string(), v.clone())).collect())
        };

        let mut all_pads = Vec::new();
        for o in section(b"PADS", 16)?.rows() {
            let source = match r.u32(o + 4)? {
                u32::MAX => None,
                i if (i as usize) < sources.len() => Some(i as usize),
                _ => return bad("a pad names a source that does not exist"),
            };
            all_pads.push(Pad { note: r.u32(o)?.min(127) as u8, source, params: params(o + 8)? });
        }
        let mut pads = Shared { what: "pads", size: all_pads.len(), used: 0 };

        let rows = section(b"NODE", 40)?;
        if rows.count > MAX_NODES {
            return fail(Code::Limit, format!("it has more than {MAX_NODES} parts"));
        }
        let mut nodes = Vec::with_capacity(rows.count);
        for o in rows.rows() {
            let kind = match r.u32(o + 4)? {
                0 => NodeKind::Player,
                1 => NodeKind::Instrument,
                2 => NodeKind::Sum,
                3 => NodeKind::Effect,
                4 => NodeKind::Strip,
                _ => return bad("a part has an unknown kind"),
            };
            let flags = r.u32(o + 20)?;
            let own = pads.take(r.index(o + 32)?, r.index(o + 36)?)?;
            nodes.push(Node {
                id: text(o)?.into(),
                kind,
                track: text(o + 8)?.into(),
                sort: text(o + 12)?.into(),
                on: flags & 1 != 0,
                keep: flags & 2 != 0,
                params: params(o + 24)?,
                pads: all_pads[own].to_vec(),
            });
        }
        if nodes.is_empty() {
            return bad("it has no parts");
        }

        let rows = section(b"CONN", 24)?;
        if rows.count > MAX_CONNECTIONS {
            return fail(Code::Limit, format!("it has more than {MAX_CONNECTIONS} connections"));
        }
        let mut connections = Vec::with_capacity(rows.count);
        for o in rows.rows() {
            let c = Connection {
                from: r.index(o)?,
                to: r.index(o + 4)?,
                port: r.u32(o + 8)?,
                gain: r.within(o + 16, -1000.0, 100.0)?,
            };
            if c.from >= c.to || c.to >= nodes.len() || c.port > 1 {
                return bad("a connection does not lead to a later part");
            }
            connections.push(c);
        }

        let node_at = |at: usize, kind: NodeKind| -> Result<usize, Error> {
            let i = r.index(at)?;
            if nodes.get(i).is_some_and(|n| n.kind == kind) { Ok(i) } else { bad("content belongs to no part") }
        };
        let rows = section(b"NOTE", 32)?;
        let mut notes = Vec::with_capacity(rows.count);
        for o in rows.rows() {
            let note = Note {
                at: r.frames(o)?,
                len: r.u32(o + 16)?.max(1) as i64,
                note: r.u16(o + 24)?.min(127) as u8,
                velocity: r.u16(o + 26)?.clamp(1, 127) as u8,
                gain: of_sound_dsp::math::db_to_gain(r.within(o + 8, -1000.0, 100.0)?),
            };
            notes.push((node_at(o + 20, NodeKind::Instrument)?, note));
        }
        let rows = section(b"CLIP", 104)?;
        let mut clips = Vec::with_capacity(rows.count);
        for o in rows.rows() {
            let clip = Clip {
                at: r.frames(o)?,
                len: r.frames(o + 8)?,
                offset: r.frames(o + 16)?,
                frames: r.frames(o + 24)?,
                fade_in: r.frames(o + 32)?,
                fade_out: r.frames(o + 40)?,
                gain: r.within(o + 48, -1000.0, 100.0)?,
                speed: r.within(o + 56, 0.001, 1000.0)?,
                stretch: r.within(o + 64, 0.001, 1000.0)?,
                semitones: r.within(o + 72, -120.0, 120.0)?,
                source: r.index(o + 84)?,
                id: text(o + 88)?.into(),
                reverse: r.u32(o + 92)? & 1 != 0,
                shape_in: r.shape(o + 96)?,
                shape_out: r.shape(o + 100)?,
            };
            if clip.source >= sources.len() {
                return bad("a clip names a source that does not exist");
            }
            clips.push((node_at(o + 80, NodeKind::Player)?, clip));
        }
        if notes.windows(2).any(|w| w[1].1.at < w[0].1.at) || clips.windows(2).any(|w| w[1].1.at < w[0].1.at) {
            return bad("notes or clips are not in order");
        }

        let mut all_points = Vec::new();
        for o in section(b"PNTS", 24)?.rows() {
            all_points.push(Point { frame: r.frames(o)?, value: r.f64(o + 8)?, shape: r.shape(o + 16)? });
        }
        let mut points = Shared { what: "points", size: all_points.len(), used: 0 };
        let mut curves = Vec::new();
        for o in section(b"CURV", 24)?.rows() {
            let on_connection = r.u32(o)? == 1;
            let index = r.index(o + 4)?;
            if index >= if on_connection { connections.len() } else { nodes.len() } {
                return bad("a curve belongs to nothing");
            }
            let own = all_points[points.take(r.index(o + 12)?, r.index(o + 16)?)?].to_vec();
            if own.windows(2).any(|w| w[1].frame < w[0].frame) {
                return bad("the points of a curve are not in order");
            }
            curves.push(Curve { on_connection, index, param: text(o + 8)?.into(), points: own });
        }

        Ok(Plan {
            checksum,
            patch: r.u16(6)? & 1 != 0,
            base: r.u32(20)?,
            rate,
            from: r.frames(24)?,
            to: r.frames(32)?,
            length: r.frames(40)?,
            tempo,
            sources,
            nodes,
            connections,
            notes,
            clips,
            curves,
        })
    }
}
