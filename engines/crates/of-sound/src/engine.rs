//! The graph: takes a plan, computes it block by block, and changes it while it plays.
//!
//! [`Engine::process`] is what runs on the audio thread. It takes no memory, waits for nothing and cannot fail; a part
//! that produces invalid numbers is switched off and named. [`Engine::load`] and [`Engine::patch`] take memory and are
//! called between two blocks.
//!
//! Time: `position` counts frames of the song. What comes out at the end is `latency()` frames older, because effects
//! that look ahead delay the sound; every shorter way through the graph is delayed to match, so all tracks stay together.

use crate::bank::{Sincs, Sound};
use crate::curve::Curve;
use crate::instrument::{Instrument, Sort, apply};
use crate::plan::{self, Code, Error, NodeKind, Params, Plan, Tempo, Value, fail, fnv};
use crate::player::{Clip, Player};
use of_sound_dsp::effects::{self, Effect, EffectKind, Moment};
use of_sound_dsp::gain::{Glide, pan_gains};
use of_sound_dsp::loudness;
use of_sound_dsp::math::{db_to_gain, from_db};
use of_sound_dsp::params::Values;
use of_sound_dsp::{BLOCK, Block, SILENCE, peak};

/// Memory a song may take, without recorded sound.
const MAX_MEMORY: usize = 512 << 20;
/// Chunks of recorded sound that can be named at once.
const MAX_CHUNKS: usize = 4_000_000;
/// Shortest loop. A shorter one would turn round several times in a block.
pub const MIN_LOOP: i64 = 256;
const PPQ: f64 = 960.0;

/// Something that went wrong while playing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Problem {
    /// An effect produced invalid numbers and is switched off.
    EffectFailed = 1,
    /// Recorded sound had not arrived in time or does not exist.
    SoundMissing = 2,
    /// An effect of a kind this engine does not know lets the sound pass.
    EffectUnknown = 3,
}

struct Fx {
    kind: &'static EffectKind,
    unit: Box<dyn Effect>,
    values: Values,
    on: bool,
    /// Share of the effect against the sound that passes by.
    wet: Glide<1>,
    /// The passing sound, as late as the effect.
    by: Vec<[f32; 2]>,
    at: usize,
    asleep: bool,
    quiet: usize,
}

struct Strip {
    gain: f64,
    pan: f64,
    mute: bool,
    level: Glide<2>,
    peak: [f32; 2],
}

// one per part of the song, so the difference in size does not matter
#[allow(clippy::large_enum_variant)]
enum Body {
    Player(Player),
    Instrument(Instrument),
    Sum,
    Effect(Option<Fx>),
    Strip(Strip),
}

struct Node {
    id: String,
    track: u32,
    body: Body,
    curves: Vec<(String, Curve)>,
    out: Block,
    silent: bool,
    failed: bool,
    /// Latency of the sound where it enters.
    late: usize,
    inputs: std::ops::Range<usize>,
    /// Hides the step in the input when the connections to this node change.
    join: Glide<2>,
    joined: bool,
    last: [f32; 2],
}

struct Edge {
    from: usize,
    port: u32,
    gain: f32,
    curve: Option<Curve>,
    level: Glide<1>,
    wait: Vec<[f32; 2]>,
    at: usize,
    quiet: usize,
}

/// A stretch of the block without a jump in the song.
#[derive(Clone, Copy)]
struct Part {
    offset: usize,
    len: usize,
    position: i64,
    /// It begins with a jump: the start of a loop.
    wraps: bool,
}

#[derive(Default)]
struct Parts {
    list: [Option<Part>; 3],
}
impl Parts {
    fn iter(&self) -> impl Iterator<Item = &Part> {
        self.list.iter().flatten()
    }
}

pub struct Levels {
    /// Highest sample since the last look, for left and right.
    pub peak: [f32; 2],
}

pub struct Engine {
    rate: u32,
    nodes: Vec<Node>,
    edges: Vec<Edge>,
    sounds: Vec<Sound>,
    sincs: Sincs,
    tempo: Vec<Tempo>,
    bpm: f64,
    checksum: u32,
    length: i64,
    latency: usize,
    position: i64,
    playing: bool,
    turn: Option<(i64, i64)>,
    /// A start waits until what still sounds has faded, so every start gives the same sound.
    waiting: Option<(i64, Option<(i64, i64)>)>,
    /// The loop came to its end with the last block.
    turn_pending: bool,
    fade: u32,
    dirty: bool,
    out: Block,
    meter: loudness::Meter,
    problems: Vec<(Problem, u32)>,
    live: u32,
}

const PROBLEMS: usize = 32;
/// Frames in which old sound fades before a start.
const FADE: u32 = 2 * BLOCK as u32;

fn number(params: &Params, name: &str, usual: f64, lo: f64, hi: f64) -> f64 {
    let found = params.iter().find_map(|(k, v)| match v {
        Value::Number(x) if k == name => Some(*x),
        _ => None,
    });
    found.unwrap_or(usual).clamp(lo, hi)
}

fn short(rate: u32) -> u32 {
    rate / 200
}

impl Engine {
    /// Prepares a song.
    pub fn load(bytes: &[u8]) -> Result<Engine, Error> {
        let plan = Plan::read(bytes)?;
        if plan.patch {
            return fail(Code::Base, "a song cannot begin with a patch");
        }
        let mut e = Engine {
            rate: plan.rate,
            nodes: Vec::new(),
            edges: Vec::new(),
            sounds: Vec::new(),
            sincs: Sincs::default(),
            tempo: plan.tempo.clone(),
            bpm: plan.tempo[0].bpm,
            checksum: 0,
            length: 0,
            latency: 0,
            position: 0,
            playing: false,
            turn: None,
            waiting: None,
            turn_pending: false,
            fade: 0,
            dirty: false,
            out: SILENCE,
            meter: loudness::Meter::new(plan.rate as f64),
            problems: Vec::with_capacity(PROBLEMS),
            live: 0,
        };
        e.build(plan)?;
        e.reset();
        Ok(e)
    }

    /// Changes the song while it plays. Parts with the same id keep their state; after an error nothing has changed.
    pub fn patch(&mut self, bytes: &[u8]) -> Result<(), Error> {
        let plan = Plan::read(bytes)?;
        if plan.rate != self.rate {
            return fail(Code::Base, "the sample rate changed, the song must be loaded again");
        }
        if plan.patch && plan.base != 0 && self.checksum != 0 && plan.base != self.checksum {
            return fail(Code::Base, "the patch belongs to another plan");
        }
        self.build(plan)
    }

    fn build(&mut self, plan: Plan) -> Result<(), Error> {
        let rate = plan.rate as f32;
        // everything that can fail comes first
        let mut late = vec![0usize; plan.nodes.len()];
        let mut leaves = vec![0usize; plan.nodes.len()];
        let mut order: Vec<usize> = (0..plan.connections.len()).collect();
        order.sort_by_key(|i| plan.connections[*i].to);
        let mut memory = plan.nodes.len() * 4096;
        let mut kinds = Vec::with_capacity(plan.nodes.len());
        let mut edge = 0;
        for (i, n) in plan.nodes.iter().enumerate() {
            while let Some(c) = order.get(edge).map(|e| plan.connections[*e]).filter(|c| c.to == i) {
                late[i] = late[i].max(leaves[c.from]);
                edge += 1;
            }
            let kind = if n.kind == NodeKind::Effect { effects::find(&n.sort) } else { None };
            leaves[i] = late[i] + kind.map_or(0, |k| latency_of(k, rate));
            memory += kind.map_or(0, |k| (k.memory)(rate));
            memory += if n.kind == NodeKind::Instrument { 16384 } else { 0 };
            kinds.push(kind);
            if n.keep && !self.nodes.iter().any(|o| o.id == n.id) {
                return fail(Code::Base, "the patch keeps a part that does not exist");
            }
        }
        for c in &plan.connections {
            memory += 128 + (late[c.to] - leaves[c.from]) * 8;
        }
        if memory > MAX_MEMORY {
            return fail(Code::Limit, "its effects need too much memory");
        }
        let chunks: usize = plan.sources.iter().map(|s| Sound::chunk_count(s.frames)).sum();
        if chunks + self.sounds.iter().map(|s| Sound::chunk_count(s.frames)).sum::<usize>() > MAX_CHUNKS {
            return fail(Code::Limit, "its recordings are too long");
        }

        // a changed tempo moves the position along with the music
        let position = if self.tempo == plan.tempo {
            self.position
        } else {
            frame_of(&plan.tempo, tick_of(&self.tempo, self.position, self.rate), plan.rate)
        };

        // sounds keep their places, because voices that fade out still read them
        let mut place = Vec::with_capacity(plan.sources.len());
        for s in &plan.sources {
            let channels = s.channels.clamp(1, 2) as usize;
            let same = |o: &Sound| (&o.id, o.rate, o.frames, o.channels) == (&s.id, s.rate, s.frames, channels);
            place.push(self.sounds.iter().position(same).unwrap_or_else(|| {
                self.sounds.push(Sound::new(&s.id, s.rate, s.channels, s.frames));
                self.sounds.len() - 1
            }));
        }

        let mut old: Vec<Option<Node>> = std::mem::take(&mut self.nodes).into_iter().map(Some).collect();
        let old_edges = std::mem::take(&mut self.edges);
        let mut old_edges: Vec<Option<Edge>> = old_edges.into_iter().map(Some).collect();
        let names: std::collections::HashMap<String, usize> =
            old.iter().enumerate().filter_map(|(i, n)| Some((n.as_ref()?.id.clone(), i))).collect();
        // (from, port, to) of the old connections, by the old places
        let old_ends: std::collections::HashMap<(usize, u32, usize), usize> = old
            .iter()
            .enumerate()
            .filter_map(|(to, n)| Some((to, n.as_ref()?.inputs.clone())))
            .flat_map(|(to, range)| range.map(move |e| (to, e)))
            .filter_map(|(to, e)| old_edges[e].as_ref().map(|x| ((x.from, x.port, to), e)))
            .collect();

        let mut notes: Vec<Vec<plan::Note>> = plan.nodes.iter().map(|_| Vec::new()).collect();
        for (i, n) in &plan.notes {
            notes[*i].push(*n);
        }
        let mut clips: Vec<Vec<Clip>> = plan.nodes.iter().map(|_| Vec::new()).collect();
        for (i, c) in &plan.clips {
            clips[*i].push(Clip::new(c, place[c.source], &self.sounds, plan.rate));
        }
        let mut node_curves: Vec<Vec<(String, Curve)>> = plan.nodes.iter().map(|_| Vec::new()).collect();
        let mut edge_curves: Vec<Option<Curve>> = plan.connections.iter().map(|_| None).collect();
        for c in plan.curves {
            if c.on_connection {
                edge_curves[c.index] = Some(Curve::new(c.points));
            } else {
                node_curves[c.index].push((c.param, Curve::new(c.points)));
            }
        }

        let fresh = names.is_empty();
        let moment = self.moment(position);
        let hide = short(plan.rate);
        let mut came_from = Vec::with_capacity(plan.nodes.len());
        let mut edge = 0;
        for (i, n) in plan.nodes.iter().enumerate() {
            let before = names.get(&n.id).copied();
            let mut node = before.and_then(|j| old[j].take()).unwrap_or_else(|| Node {
                id: n.id.clone(),
                track: 0,
                body: Body::Sum,
                curves: Vec::new(),
                out: SILENCE,
                silent: true,
                failed: false,
                late: 0,
                inputs: 0..0,
                join: Glide::new(hide),
                joined: false,
                last: [0.0; 2],
            });
            came_from.push(before);
            node.track = fnv(n.track.as_bytes());
            node.late = late[i];
            node.curves = std::mem::take(&mut node_curves[i]);
            match n.kind {
                NodeKind::Player => {
                    if !matches!(node.body, Body::Player(_)) {
                        node.body = Body::Player(Player::new(hide));
                    }
                    if let Body::Player(p) = &mut node.body {
                        if !n.keep {
                            p.replace(std::mem::take(&mut clips[i]), position, self.playing);
                        } else if position != self.position {
                            p.jump(position);
                        }
                        p.clips.iter().for_each(|c| self.sincs.prepare(c.table()));
                    }
                }
                NodeKind::Instrument => {
                    let sort = Sort::of(&n.sort);
                    if !matches!(&node.body, Body::Instrument(x) if x.sort() == sort) {
                        node.body = Body::Instrument(Instrument::new(sort, rate, hide));
                    }
                    if let Body::Instrument(x) = &mut node.body {
                        x.configure(n, &self.sounds, |s| place[s]);
                        if !n.keep {
                            x.replace(std::mem::take(&mut notes[i]), position);
                        }
                        for (_, table) in x.readings() {
                            let upwards = if sort == Sort::Sampler { usize::MAX } else { table };
                            (table..=upwards.min(7)).for_each(|t| self.sincs.prepare(t));
                        }
                    }
                }
                NodeKind::Sum => node.body = Body::Sum,
                NodeKind::Effect => match kinds[i] {
                    None => {
                        if !matches!(node.body, Body::Effect(None)) {
                            report(&mut self.problems, Problem::EffectUnknown, i);
                        }
                        node.body = Body::Effect(None);
                    }
                    Some(kind) => {
                        let mut values = Values::new(kind.params);
                        apply(&mut values, &n.params);
                        match &mut node.body {
                            Body::Effect(Some(fx)) if fx.kind.id == kind.id => {
                                fx.values = values;
                                fx.unit.set(&fx.values, moment.bpm);
                                fx.on = n.on;
                            }
                            body => {
                                let mut unit = kind.make(rate);
                                unit.set(&values, moment.bpm);
                                unit.reset(moment);
                                let by = vec![[0.0; 2]; unit.latency()];
                                let (wet, on) = (Glide::new(hide), n.on);
                                let (at, asleep, quiet) = (0, true, 0);
                                *body = Body::Effect(Some(Fx { kind, unit, values, on, wet, by, at, asleep, quiet }));
                                node.failed = false;
                            }
                        }
                    }
                },
                NodeKind::Strip => {
                    let gain = number(&n.params, "gain", 0.0, -1000.0, 100.0);
                    let pan = number(&n.params, "pan", 0.0, -1.0, 1.0);
                    let mute = n.params.iter().any(|(k, v)| k == "mute" && *v == Value::Flag(true));
                    match &mut node.body {
                        Body::Strip(s) => (s.gain, s.pan, s.mute) = (gain, pan, mute),
                        body => {
                            *body = Body::Strip(Strip { gain, pan, mute, level: Glide::new(hide * 2), peak: [0.0; 2] })
                        }
                    }
                }
            }

            // connections, sorted by where they lead; a node before this one has its new place already
            let first = self.edges.len();
            let mut known = 0;
            while let Some(j) = order.get(edge).copied().filter(|j| plan.connections[*j].to == i) {
                edge += 1;
                let c = plan.connections[j];
                let waits = late[i] - leaves[c.from];
                let ends = came_from[c.from].zip(before).map(|(a, b)| (a, c.port, b));
                let known_edge = ends.and_then(|k| old_ends.get(&k)).and_then(|e| old_edges[*e].take());
                let same = known_edge.as_ref().is_some_and(|e| e.wait.len() == waits);
                known += same as usize;
                let mut e = known_edge.filter(|_| same).unwrap_or_else(|| Edge {
                    from: 0,
                    port: c.port,
                    gain: 1.0,
                    curve: None,
                    level: Glide::new(hide * 2),
                    wait: vec![[0.0; 2]; waits],
                    at: 0,
                    quiet: waits,
                });
                e.from = c.from;
                e.gain = db_to_gain(c.gain);
                e.curve = edge_curves[j].take();
                self.edges.push(e);
            }
            let count = self.edges.len() - first;
            node.joined = !fresh && (known != count || count != node.inputs.len());
            node.inputs = first..self.edges.len();
            self.nodes.push(node);
        }

        // recordings nobody uses any more give their memory back
        let nodes = &self.nodes;
        for (i, s) in self.sounds.iter_mut().enumerate() {
            let read = |n: &Node| matches!(&n.body, Body::Instrument(x) if x.uses(i));
            if !place.contains(&i) && !nodes.iter().any(read) {
                *s = Sound::new("", s.rate, s.channels as u32, 0);
            }
        }
        while self.sounds.len() > place.len() && self.sounds.last().is_some_and(|s| s.frames == 0 && s.id.is_empty()) {
            self.sounds.pop();
        }

        self.latency = leaves.last().copied().unwrap_or(0);
        self.position = position;
        self.tempo = plan.tempo;
        self.checksum = if plan.patch { 0 } else { plan.checksum };
        self.length = plan.length;
        self.set_bpm(self.moment(position).bpm);
        Ok(())
    }

    // ------------------------------------------------------------------------------------------- transport

    /// Parts in the graph.
    pub fn size(&self) -> usize {
        self.nodes.len()
    }
    pub fn rate(&self) -> u32 {
        self.rate
    }
    /// Frames the sound comes out later than its position.
    pub fn latency(&self) -> usize {
        self.latency
    }
    /// The next frame of the song that is computed; also while a start still waits for old sound to fade.
    pub fn position(&self) -> i64 {
        self.waiting.map_or(self.position, |(at, _)| at)
    }
    pub fn length(&self) -> i64 {
        self.length
    }
    pub fn is_playing(&self) -> bool {
        self.playing || self.waiting.is_some()
    }

    /// Plays from a position. While playing it jumps there; otherwise everything begins fresh, so the sound is the
    /// same as in an export.
    pub fn start(&mut self, position: i64, turn: Option<(i64, i64)>) {
        let position = position.clamp(0, plan::MAX_FRAMES);
        let turn = usable(turn);
        if self.playing {
            (self.position, self.turn) = (position, turn);
            self.jump(position, false);
        } else if self.dirty {
            self.fade = if self.waiting.is_some() { self.fade } else { FADE };
            self.waiting = Some((position, turn));
        } else {
            self.begin(position, turn);
        }
    }

    /// Changes the loop while the song goes on, without a gap. A playhead outside the new loop runs on, or with `inside`
    /// moves to the same place of a turn.
    pub fn set_loop(&mut self, turn: Option<(i64, i64)>, inside: bool) {
        let turn = usable(turn);
        if let Some((_, waiting)) = &mut self.waiting {
            *waiting = turn;
        }
        self.turn = turn;
        if let Some((a, b)) = turn.filter(|(a, b)| self.playing && inside && !(*a..*b).contains(&self.position)) {
            self.position = a + (self.position - a).rem_euclid(b - a);
            self.turn_pending = false;
            self.jump(self.position, false);
        }
    }

    fn begin(&mut self, position: i64, turn: Option<(i64, i64)>) {
        self.reset();
        (self.position, self.turn, self.playing, self.dirty) = (position, turn, true, true);
        let moment = self.moment(position);
        self.set_bpm(moment.bpm);
        for n in &mut self.nodes {
            if let Body::Effect(Some(fx)) = &mut n.body {
                fx.unit.reset(moment);
            }
        }
        self.jump(position, false);
    }

    pub fn stop(&mut self) {
        self.waiting = None;
        self.fade = 0;
        if !std::mem::replace(&mut self.playing, false) {
            return;
        }
        for n in &mut self.nodes {
            match &mut n.body {
                Body::Player(p) => p.stop(),
                Body::Instrument(x) => x.stop(),
                _ => {}
            }
        }
    }

    /// Moves the resting playhead.
    pub fn seek(&mut self, position: i64) {
        if !self.is_playing() {
            self.position = position.clamp(0, plan::MAX_FRAMES);
        }
    }

    fn jump(&mut self, position: i64, wrap: bool) {
        for n in &mut self.nodes {
            match &mut n.body {
                Body::Player(p) => p.jump(position),
                Body::Instrument(x) => x.jump(position, wrap),
                _ => {}
            }
        }
    }

    /// Plays a note at once on the instrument of a track (`track`: [`fnv`] of its id). Returns the number to let it go
    /// with, or 0 when the track plays no notes.
    pub fn trigger(&mut self, track: u32, note: u8, velocity: u8) -> u32 {
        self.live = self.live.wrapping_add(1).max(1);
        for n in &mut self.nodes {
            if let (Body::Instrument(x), true) = (&mut n.body, n.track == track) {
                x.trigger(note.min(127), velocity.clamp(1, 127), self.live);
                self.dirty = true;
                return self.live;
            }
        }
        0
    }

    pub fn release(&mut self, live: u32) {
        for n in &mut self.nodes {
            if let Body::Instrument(x) = &mut n.body {
                x.let_go(live);
            }
        }
    }

    /// Silence everywhere, as after [`Engine::load`].
    pub fn reset(&mut self) {
        let moment = self.moment(self.position);
        for n in &mut self.nodes {
            match &mut n.body {
                Body::Player(p) => p.reset(),
                Body::Instrument(x) => x.reset(),
                Body::Effect(Some(fx)) => {
                    if !fx.asleep {
                        fx.unit.reset(moment);
                    }
                    fx.by.fill([0.0; 2]);
                    (fx.asleep, fx.quiet, fx.at) = (true, 0, 0);
                    fx.wet.reset();
                }
                Body::Strip(s) => s.level.reset(),
                _ => {}
            }
            (n.silent, n.out, n.last, n.joined) = (true, SILENCE, [0.0; 2], false);
            n.join.reset();
        }
        for e in &mut self.edges {
            e.wait.fill([0.0; 2]);
            (e.at, e.quiet) = (0, e.wait.len());
            e.level.reset();
        }
        self.meter.reset();
        self.dirty = false;
    }

    // ------------------------------------------------------------------------------------------- recorded sound

    /// Gives the engine a chunk of a source (`source`: [`fnv`] of its id). False when nobody wants it.
    pub fn put_chunk(&mut self, source: u32, index: usize, data: Box<[f32]>) -> bool {
        self.sounds.iter_mut().find(|s| s.hash == source && s.frames > 0).is_some_and(|s| s.put(index, data))
    }
    pub fn take_chunk(&mut self, source: u32, index: usize) -> Option<Box<[f32]>> {
        self.sounds.iter_mut().find(|s| s.hash == source && s.frames > 0)?.take(index)
    }

    // ------------------------------------------------------------------------------------------- meters

    /// The levels of all strips in the order of the plan, since the last call.
    pub fn strips(&mut self) -> impl Iterator<Item = Levels> + '_ {
        self.nodes.iter_mut().filter_map(|n| match &mut n.body {
            Body::Strip(s) => Some(Levels { peak: std::mem::take(&mut s.peak) }),
            _ => None,
        })
    }
    /// The present change of level of all effects in the order of the plan, in dB.
    pub fn reductions(&self) -> impl Iterator<Item = f32> + '_ {
        self.nodes.iter().filter_map(|n| match &n.body {
            Body::Effect(Some(fx)) if fx.on && !fx.asleep => Some(fx.unit.reduction()),
            Body::Effect(_) => Some(0.0),
            _ => None,
        })
    }
    pub fn loudness(&self) -> &loudness::Meter {
        &self.meter
    }
    /// What went wrong since the last call: the problem and the place of the part in the plan.
    pub fn next_problem(&mut self) -> Option<(Problem, u32)> {
        self.problems.pop()
    }

    // ------------------------------------------------------------------------------------------- sound

    fn moment(&self, position: i64) -> Moment {
        moment(&self.tempo, position, self.rate)
    }

    /// Effects that follow the beat need to know its speed.
    fn set_bpm(&mut self, bpm: f64) {
        if bpm != self.bpm {
            self.bpm = bpm;
            for n in &mut self.nodes {
                if let Body::Effect(Some(fx)) = &mut n.body {
                    fx.unit.set(&fx.values, bpm);
                }
            }
        }
    }

    /// Divides the next block at the ends of the loop and moves the position on.
    fn advance(&mut self) -> Parts {
        let mut parts = Parts::default();
        if !self.playing {
            return parts;
        }
        let (mut offset, mut wraps) = (0, false);
        for part in &mut parts.list {
            if offset == BLOCK {
                break;
            }
            let left = (BLOCK - offset) as i64;
            // a playhead behind the loop runs on
            let len = match self.turn {
                Some((_, end)) if self.position < end => left.min(end - self.position),
                _ => left,
            };
            *part = Some(Part { offset, len: len as usize, position: self.position, wraps });
            offset += len as usize;
            self.position += len;
            wraps = false;
            if let Some((start, _)) = self.turn.filter(|(_, end)| self.position == *end) {
                (self.position, wraps) = (start, true);
            }
        }
        // the jump at the very end of a block is made at the start of the next one
        if wraps {
            self.turn_pending = true;
        }
        parts
    }

    /// Computes the next [`BLOCK`] frames.
    pub fn process(&mut self) -> &Block {
        if let Some((position, turn)) = self.waiting
            && self.fade == 0
        {
            self.waiting = None;
            self.begin(position, turn);
        }
        let wrapped = std::mem::take(&mut self.turn_pending);
        let mut parts = self.advance();
        if let Some(first) = &mut parts.list[0] {
            first.wraps |= wrapped;
        }
        let bpm = moment(&self.tempo, parts.list[0].map_or(self.position, |p| p.position), self.rate).bpm;
        self.set_bpm(bpm);

        let playing = self.playing;
        let still = Part { offset: 0, len: BLOCK, position: self.position, wraps: false };
        for i in 0..self.nodes.len() {
            let (before, rest) = self.nodes.split_at_mut(i);
            let node = &mut rest[0];
            let rate = self.rate as f64;
            let mut io = SILENCE;
            let mut key = SILENCE;
            let (mut silent, mut keyed) = (true, false);
            for e in &mut self.edges[node.inputs.clone()] {
                let from = &before[e.from];
                let to = if e.port == 0 { &mut io } else { &mut key };
                keyed |= e.port == 1;
                let quiet = e.add(from, to, &parts, &still, node.late, rate);
                silent &= quiet || e.port == 1;
            }
            // new connections: the step they make becomes a short ramp
            if std::mem::take(&mut node.joined) {
                node.join.held(node.last);
                node.join.begin([io[0][0], io[1][0]]);
            }
            if node.join.moving() {
                let [l, r] = &mut io;
                for (l, r) in l.iter_mut().zip(r) {
                    [*l, *r] = node.join.next([*l, *r]);
                }
                silent = false;
            }
            node.last = [io[0][BLOCK - 1], io[1][BLOCK - 1]];

            // controls that change along the song
            let first = parts.list[0].unwrap_or(still);
            let now = first.position - node.late as i64;
            for (name, curve) in &node.curves {
                match &mut node.body {
                    Body::Effect(Some(fx)) => {
                        if let Some(p) = fx.values.index(name) {
                            let before = fx.values.get(p);
                            fx.values.set(p, curve.at(now, rate));
                            if fx.values.get(p) != before {
                                fx.unit.set(&fx.values, self.bpm);
                            }
                        }
                    }
                    Body::Instrument(x) => {
                        if let Some(p) = x.values.index(name) {
                            let before = x.values.get(p);
                            x.values.set(p, curve.at(now, rate));
                            if x.values.get(p) != before {
                                x.update();
                            }
                        }
                    }
                    _ => {}
                }
            }

            match &mut node.body {
                Body::Sum => {}
                Body::Player(p) => {
                    let mut here = true;
                    if !playing && !p.is_idle() {
                        here &= p.render(&mut io, 0, BLOCK, None, &self.sounds, &self.sincs, rate as f32);
                        silent = false;
                    }
                    for part in parts.iter() {
                        if part.wraps {
                            p.jump(part.position);
                        }
                        let at = Some(part.position);
                        here &= p.render(&mut io, part.offset, part.len, at, &self.sounds, &self.sincs, rate as f32);
                        silent = false;
                    }
                    if !here {
                        report(&mut self.problems, Problem::SoundMissing, i);
                    }
                    silent |= p.is_idle() && peak(io.as_flattened()) == Some(0.0);
                }
                Body::Instrument(x) => {
                    let mut here = true;
                    if !playing && !x.is_idle() {
                        here &= x.render(&mut io, 0, BLOCK, None, &self.sounds, &self.sincs);
                        silent = false;
                    }
                    for part in parts.iter() {
                        if part.wraps {
                            x.jump(part.position, true);
                        }
                        here &=
                            x.render(&mut io, part.offset, part.len, Some(part.position), &self.sounds, &self.sincs);
                        silent = false;
                    }
                    if !here {
                        report(&mut self.problems, Problem::SoundMissing, i);
                    }
                    silent |= x.is_idle() && peak(io.as_flattened()) == Some(0.0);
                }
                Body::Effect(None) => {}
                Body::Effect(Some(fx)) => {
                    if node.failed {
                        fx.pass(&mut io);
                    } else {
                        silent = fx.process(&mut io, keyed.then_some(&key), silent);
                        if peak(io.as_flattened()).is_none() {
                            node.failed = true;
                            io = SILENCE;
                            fx.by.fill([0.0; 2]);
                            report(&mut self.problems, Problem::EffectFailed, i);
                        }
                    }
                }
                Body::Strip(s) => {
                    s.process(&mut io, &node.curves, &parts, &still, node.late, rate, silent);
                }
            }
            match peak(&io[0]).zip(peak(&io[1])) {
                Some((l, r)) => {
                    if let Body::Strip(s) = &mut node.body {
                        s.peak = [s.peak[0].max(l), s.peak[1].max(r)];
                    }
                }
                None => (io, silent) = (SILENCE, true),
            }
            node.silent = silent;
            node.out = io;
        }

        self.out = self.nodes.last().map_or(SILENCE, |n| n.out);
        if self.waiting.is_some() {
            for i in 0..BLOCK {
                self.fade = self.fade.saturating_sub(1);
                let g = self.fade as f32 / FADE as f32;
                self.out[0][i] *= g;
                self.out[1][i] *= g;
            }
        }
        self.meter.process(&self.out, BLOCK);
        &self.out
    }
}

/// A loop the engine can turn in, or none.
fn usable(turn: Option<(i64, i64)>) -> Option<(i64, i64)> {
    let turn = turn.map(|(a, b)| (a.clamp(0, plan::MAX_FRAMES), b.clamp(0, plan::MAX_FRAMES)));
    turn.filter(|(a, b)| b - a >= MIN_LOOP)
}

fn moment(tempo: &[Tempo], position: i64, rate: u32) -> Moment {
    let i = tempo.partition_point(|t| t.frame <= position).saturating_sub(1);
    let beat = tick_of(tempo, position, rate) / PPQ;
    Moment { time: position as f64 / rate as f64, beat, bpm: tempo[i].bpm }
}

fn tick_of(tempo: &[Tempo], frame: i64, rate: u32) -> f64 {
    let t = &tempo[tempo.partition_point(|t| t.frame <= frame).saturating_sub(1)];
    t.tick as f64 + (frame - t.frame) as f64 * t.bpm * PPQ / (60.0 * rate as f64)
}

fn frame_of(tempo: &[Tempo], tick: f64, rate: u32) -> i64 {
    let t = &tempo[tempo.partition_point(|t| t.tick as f64 <= tick).saturating_sub(1)];
    let frame = t.frame as f64 + (tick - t.tick as f64) * 60.0 * rate as f64 / (t.bpm * PPQ);
    (frame.round() as i64).clamp(0, plan::MAX_FRAMES)
}

fn latency_of(kind: &EffectKind, rate: f32) -> usize {
    // only two kinds have one; making them is cheap and happens outside the audio callback
    if matches!(kind.id, "limiter" | "saturation") { kind.make(rate).latency() } else { 0 }
}

fn report(list: &mut Vec<(Problem, u32)>, problem: Problem, node: usize) {
    let entry = (problem, node as u32);
    if list.len() < PROBLEMS && !list.contains(&entry) {
        list.push(entry);
    }
}

/// Frames between two values of a level that follows a curve.
const GRID: usize = 16;

/// Multiplies a block by a level that may follow curves. `at(position)` gives the level.
fn shape<const N: usize>(
    level: &mut Glide<N>,
    moving: bool,
    at: impl Fn(i64) -> [f32; N],
    parts: &Parts,
    still: &Part,
    late: usize,
    mut use_it: impl FnMut(usize, [f32; N]),
) {
    let mut run = |part: &Part| {
        let position = part.position - late as i64;
        if !moving {
            let g = at(position);
            level.begin(g);
            for i in part.offset..part.offset + part.len {
                use_it(i, level.next(g));
            }
            return;
        }
        let mut a = at(position);
        level.begin(a);
        for from in (0..part.len).step_by(GRID) {
            let n = GRID.min(part.len - from);
            let b = at(position + (from + n) as i64);
            for i in 0..n {
                let t = i as f32 / n as f32;
                use_it(part.offset + from + i, level.next(std::array::from_fn(|c| a[c] + (b[c] - a[c]) * t)));
            }
            a = b;
        }
        level.held(a);
    };
    match parts.list[0] {
        None => run(still),
        Some(_) => parts.iter().for_each(run),
    }
}

impl Edge {
    /// Adds what comes through this connection; true when it was silent.
    fn add(&mut self, from: &Node, to: &mut Block, parts: &Parts, still: &Part, late: usize, rate: f64) -> bool {
        let n = self.wait.len();
        self.quiet = if from.silent { (self.quiet + BLOCK).min(n + BLOCK) } else { 0 };
        let silent = from.silent && self.quiet >= n + BLOCK || n == 0 && from.silent;
        if silent && !self.level.moving() {
            // the level still follows, so that sound which comes later finds it in place
            let p = parts.iter().last().map_or(still.position, |p| p.position + p.len as i64);
            let g = self.curve.as_ref().map_or(self.gain, |c| gain_at(c, p - late as i64, rate));
            self.level.held([g]);
            return true;
        }
        let delayed;
        let x = if n == 0 {
            &from.out
        } else {
            let mut out = SILENCE;
            for i in 0..BLOCK {
                let old = std::mem::replace(&mut self.wait[self.at], [from.out[0][i], from.out[1][i]]);
                self.at = if self.at + 1 == n { 0 } else { self.at + 1 };
                [out[0][i], out[1][i]] = old;
            }
            delayed = out;
            &delayed
        };
        let [l, r] = to;
        let curve = self.curve.as_ref();
        let gain = self.gain;
        let at = |p| [curve.map_or(gain, |c| gain_at(c, p, rate))];
        shape(&mut self.level, curve.is_some(), at, parts, still, late, |i, [g]| {
            l[i] += x[0][i] * g;
            r[i] += x[1][i] * g;
        });
        false
    }
}

fn gain_at(c: &Curve, position: i64, rate: f64) -> f32 {
    let db = c.at(position, rate) as f32;
    if db <= -144.0 { 0.0 } else { from_db(db.min(100.0)) }
}

impl Strip {
    #[allow(clippy::too_many_arguments)]
    fn process(
        &mut self,
        io: &mut Block,
        curves: &[(String, Curve)],
        parts: &Parts,
        still: &Part,
        late: usize,
        rate: f64,
        silent: bool,
    ) {
        let find = |name: &str| curves.iter().find(|(k, _)| k == name).map(|(_, c)| c);
        let (gain, pan) = (find("gain"), find("pan"));
        let fixed = db_to_gain(self.gain);
        let mute = self.mute;
        let sides = pan_gains(self.pan as f32);
        let at = |p: i64| {
            if mute {
                return [0.0; 2];
            }
            let g = gain.map_or(fixed, |c| gain_at(c, p, rate));
            let sides = pan.map_or(sides, |c| pan_gains(c.at(p, rate) as f32));
            [sides[0] * g, sides[1] * g]
        };
        let moving = gain.is_some() || pan.is_some();
        if silent && !self.level.moving() {
            let p = parts.iter().last().map_or(still.position, |p| p.position + p.len as i64);
            self.level.held(at(p - late as i64));
            return;
        }
        let [l, r] = io;
        shape(&mut self.level, moving, at, parts, still, late, |i, [a, b]| {
            l[i] *= a;
            r[i] *= b;
        });
    }
}

impl Fx {
    /// Lets the sound go by, as late as the effect would make it.
    fn pass(&mut self, io: &mut Block) {
        let n = self.by.len();
        if n == 0 {
            return;
        }
        let [l, r] = io;
        for (l, r) in l.iter_mut().zip(r) {
            [*l, *r] = std::mem::replace(&mut self.by[self.at], [*l, *r]);
            self.at = if self.at + 1 == n { 0 } else { self.at + 1 };
        }
    }

    /// Returns whether the output is silent.
    fn process(&mut self, io: &mut Block, key: Option<&Block>, silent: bool) -> bool {
        let goal = [self.on as u8 as f32];
        if silent && self.asleep {
            self.unit.advance(BLOCK);
            self.wet.held(goal);
            return true;
        }
        self.asleep = false;
        self.wet.begin(goal);
        let blending = self.wet.moving();
        if !self.on && !blending {
            self.pass(io);
            // what the unit remembers is old by the time it is switched on again
            if self.quiet != usize::MAX {
                self.unit.reset(Moment::START);
                self.quiet = usize::MAX;
            }
            return silent && self.by.is_empty();
        }
        if self.quiet == usize::MAX {
            self.quiet = 0;
        }
        if blending {
            let mut dry = *io;
            self.pass(&mut dry);
            self.unit.process(io, key);
            for i in 0..BLOCK {
                let [w] = self.wet.next(goal);
                for (x, dry) in io.iter_mut().zip(&dry) {
                    x[i] = dry[i] + (x[i] - dry[i]) * w;
                }
            }
        } else {
            if !self.by.is_empty() {
                let mut dry = *io;
                self.pass(&mut dry); // kept ready for a switch
            }
            self.unit.process(io, key);
        }
        let quiet = silent && peak(io.as_flattened()).is_some_and(|p| p < 1e-6);
        self.quiet = if quiet { self.quiet + BLOCK } else { 0 };
        if self.quiet > self.unit.tail() + self.by.len() {
            self.unit.reset(Moment::START);
            self.by.fill([0.0; 2]);
            (self.asleep, self.quiet) = (true, 0);
            *io = SILENCE;
            return true;
        }
        false
    }
}
