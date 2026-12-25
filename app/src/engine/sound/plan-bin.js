// The sound plan as a versioned binary block, "OFSP" (docs/adr/0044-sound-engine.md). Pure.
//
//   encodePlan(plan, { base }?) → Uint8Array       the same plan always gives the same bytes
//   decodePlan(bytes) → plan                       the same plan again; throws PlanError for a damaged or newer block
//   checksumOf(bytes) → number                     the checksum a block carries (what a patch names as its `base`)
//
// This comment is the specification. The engine crate (engines/crates/of-sound) reads this layout, and
// tests/sound/model/fixtures/*.ofsp are examples of it.
//
// All numbers are little endian. u16, u32 unsigned; i32, i64 signed; f64 IEEE 754. Positions and lengths in frames and
// ticks are i64, always between 0 and 2^53. Every section starts at a multiple of 8, gaps are zero, and so is every
// field called "zero": a reader ignores it, a writer writes 0.
//
// HEADER, 64 bytes
//    0  4 bytes  "OFSP"                          24  i64  from
//    4  u16      version = 1                     32  i64  to
//    6  u16      flags: 1 = patch                40  i64  length of the song
//    8  u32      size of the block in bytes      48  u32  number of sections
//   12  u32      checksum: FNV-1a (32 bit) of    52  u32  zero
//                every byte from 16 to the end   56  u64  zero
//   16  u32      rate
//   20  u32      patch: checksum of the block it changes (0: not given); otherwise 0
//
// SECTION TABLE, from byte 64, 16 bytes per section
//    0  4 bytes  name     4  u32  offset from the start of the block     8  u32  number of records    12  u32  bytes per record
// Sections stand in the order below and all of them are present. A reader looks them up by name, skips names it does
// not know and accepts longer records than it knows: later 1.x layouts only add at the end of a record.
//
//   STRS   8  u32 offset (from the start of the section), u32 length: UTF-8 text, not terminated. The bytes follow the
//             records. String 0 is empty. Other sections name strings by index
//   TEMP  24  i64 frame, i64 tick, f64 bpm
//   METR  16  i64 frame, u32 num, u32 den
//   SRCS  32  u32 id (string), u32 ref (string), u32 kind (0 media, 1 asset), u32 rate, u32 channels, u32 zero, i64 frames
//   PARM  16  u32 name (string), u32 type, 8 bytes value: type 0 f64 · 1 u32 string, u32 zero · 2 u32 0 or 1, u32 zero.
//             The parameters of one owner are consecutive and sorted by name (UTF-16 order)
//   PADS  16  u32 note, i32 source (−1: none), u32 first parameter, u32 number of parameters
//   NODE  40  u32 id (string), u32 kind (0 player, 1 instrument, 2 sum, 3 effect, 4 strip), u32 track (string),
//             u32 type (string), u32 preset (string), u32 flags (1 = on, 2 = patch: keep the notes and clips you have for
//             this id), u32 first parameter, u32 number of parameters, u32 first pad, u32 number of pads
//   CONN  24  u32 from (node), u32 to (node), u32 port, u32 zero, f64 gain in dB
//   NOTE  32  i64 at, f64 gain in dB, u32 length in frames, u32 node, u16 note, u16 velocity, u32 zero
//   CLIP 104  i64 at, i64 len, i64 in, i64 frames, i64 fade in, i64 fade out (both in frames of the song), f64 gain in dB,
//             f64 speed, f64 stretch, f64 semitones, u32 node, u32 source, u32 id (string), u32 flags (1 = reverse),
//             u32 shape of the fade in, u32 shape of the fade out
//   CURV  24  u32 target (0 node, 1 connection), u32 index of it, u32 parameter (string), u32 first point, u32 number of
//             points, u32 zero
//   PNTS  24  i64 frame, f64 value, u32 shape to the next point, u32 zero
//
// Shapes: 0 linear, 1 hold, 2 smooth, 3 power, 4 sharp. NOTE and CLIP are sorted by `at`, then node.
// A patch has every section in full, except that NOTE and CLIP leave out the records of nodes with the flag 2. Those
// records stay valid as they are in the engine; their node and source are found again by the id strings.
import { NODE_KINDS, PLAN_VERSION, SHAPES } from "./plan.js";

export const MAGIC = "OFSP";
const HEADER = 64;
const ENTRY = 16;
const SECTIONS = { STRS: 8, TEMP: 24, METR: 16, SRCS: 32, PARM: 16, PADS: 16, NODE: 40, CONN: 24, NOTE: 32, CLIP: 104, CURV: 24, PNTS: 24 };

export class PlanError extends Error {
  constructor(message) {
    super(message);
    this.name = "PlanError";
  }
}

function fnv(bytes, from) {
  let h = 0x811c9dc5;
  for (let i = from; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return h >>> 0;
}
export const checksumOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true);
const pad8 = (n) => (n + 7) & ~7;

/** Writes one field after the other. */
class Writer {
  constructor(view, at) {
    this.v = view;
    this.at = at;
  }
  u16(...n) {
    for (const x of n) this.v.setUint16(this.at, x, true), (this.at += 2);
  }
  u32(...n) {
    for (const x of n) this.v.setUint32(this.at, x, true), (this.at += 4);
  }
  f64(...n) {
    for (const x of n) this.v.setFloat64(this.at, x, true), (this.at += 8);
  }
  /** Positions are never negative, so both halves are unsigned. */
  i64(...n) {
    for (const x of n) this.u32(x % 4294967296, Math.floor(x / 4294967296));
  }
}

export function encodePlan(plan, { base = plan.base || 0 } = {}) {
  const texts = new Map([["", 0]]);
  const str = (s) => {
    if (!texts.has(s)) texts.set(s, texts.size);
    return texts.get(s);
  };
  const params = [];
  const addParams = (p) => {
    const first = params.length;
    for (const k of Object.keys(p).sort()) params.push([str(k), p[k]]);
    for (let i = first; i < params.length; i++) if (typeof params[i][1] === "string") str(params[i][1]);
    return [first, params.length - first];
  };
  const pads = [];
  const points = [];
  const keep = new Set(plan.keep || []);

  // rows first (they fill the string table), bytes afterwards
  const sources = plan.sources.map((s) => [str(s.id), str(s.ref), s]);
  const nodes = plan.nodes.map((n) => {
    const own = addParams(n.params);
    const first = pads.length;
    for (const p of n.pads) pads.push([p.note, p.source, ...addParams(p.params)]);
    return [str(n.id), NODE_KINDS.indexOf(n.kind), str(n.track), str(n.type), str(n.preset), (n.on ? 1 : 0) | (keep.has(n.id) ? 2 : 0), ...own, first, pads.length - first];
  });
  const clips = plan.clips.map((c) => [str(c.id), c]);
  const curves = plan.curves.map((c) => {
    const first = points.length;
    points.push(...c.points);
    return [c.target === "connection" ? 1 : 0, c.index, str(c.param), first, c.points.length, 0];
  });
  const encoder = new TextEncoder();
  const strings = [...texts.keys()].map((s) => encoder.encode(s));
  const textBytes = strings.reduce((n, b) => n + b.length, 0);

  const counts = { STRS: strings.length, TEMP: plan.tempo.length, METR: plan.meter.length, SRCS: sources.length, PARM: params.length, PADS: pads.length, NODE: nodes.length, CONN: plan.connections.length, NOTE: plan.notes.length, CLIP: clips.length, CURV: curves.length, PNTS: points.length };
  const names = Object.keys(SECTIONS);
  const offsets = {};
  let size = HEADER + names.length * ENTRY;
  for (const name of names) {
    offsets[name] = size;
    size = pad8(size + counts[name] * SECTIONS[name] + (name === "STRS" ? textBytes : 0));
  }

  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  const w = new Writer(view, 0);
  bytes.set(encoder.encode(MAGIC), 0);
  w.at = 4;
  w.u16(PLAN_VERSION, plan.patch ? 1 : 0);
  w.u32(size, 0, plan.rate, plan.patch ? base : 0);
  w.i64(plan.from, plan.to, plan.length);
  w.u32(names.length);
  w.at = HEADER;
  for (const name of names) {
    bytes.set(encoder.encode(name), w.at);
    w.at += 4;
    w.u32(offsets[name], counts[name], SECTIONS[name]);
  }

  const section = (name, rows, write) => {
    w.at = offsets[name];
    for (const row of rows) write(row);
  };
  let text = counts.STRS * SECTIONS.STRS;
  section("STRS", strings, (b) => {
    w.u32(text, b.length);
    bytes.set(b, offsets.STRS + text);
    text += b.length;
  });
  section("TEMP", plan.tempo, (t) => (w.i64(t.frame, t.tick), w.f64(t.bpm)));
  section("METR", plan.meter, (m) => (w.i64(m.frame), w.u32(m.num, m.den)));
  section("SRCS", sources, ([id, ref, s]) => (w.u32(id, ref, s.kind === "asset" ? 1 : 0, s.rate, s.channels, 0), w.i64(s.frames)));
  section("PARM", params, ([name, v]) => {
    if (typeof v === "number") w.u32(name, 0), w.f64(v);
    else if (typeof v === "string") w.u32(name, 1, str(v), 0);
    else w.u32(name, 2, v ? 1 : 0, 0);
  });
  section("PADS", pads, (p) => w.u32(...p)); // −1 wraps to 0xffffffff, which an i32 reads as −1
  section("NODE", nodes, (n) => w.u32(...n));
  section("CONN", plan.connections, (c) => (w.u32(c.from, c.to, c.port, 0), w.f64(c.gain)));
  section("NOTE", plan.notes, (n) => (w.i64(n.at), w.f64(n.gain), w.u32(n.len, n.node), w.u16(n.note, n.velocity), w.u32(0)));
  section("CLIP", clips, ([id, c]) => {
    w.i64(c.at, c.len, c.in, c.frames, c.fadeIn, c.fadeOut);
    w.f64(c.gain, c.speed, c.stretch, c.semitones);
    w.u32(c.node, c.source, id, c.reverse ? 1 : 0, SHAPES.indexOf(c.shapeIn), SHAPES.indexOf(c.shapeOut));
  });
  section("CURV", curves, (c) => w.u32(...c));
  section("PNTS", points, ([at, value, shape]) => (w.i64(at), w.f64(value), w.u32(SHAPES.indexOf(shape), 0)));
  view.setUint32(12, fnv(bytes, 16), true);
  return bytes;
}

export function decodePlan(bytes) {
  const bad = (why) => {
    throw new PlanError(`This is not a sound plan that can be read: ${why}.`);
  };
  if (!(bytes instanceof Uint8Array) || bytes.length < HEADER) bad("it is too short");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at) => v.getUint16(at, true);
  const u32 = (at) => v.getUint32(at, true);
  const f64 = (at) => v.getFloat64(at, true);
  const i64 = (at) => u32(at) + u32(at + 4) * 4294967296;
  const name4 = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (name4(0) !== MAGIC) bad("the mark is missing");
  if (u16(4) !== PLAN_VERSION) bad(`its version is ${u16(4)}, this program reads ${PLAN_VERSION}`);
  if (u32(8) !== bytes.length) bad("it is incomplete");
  if (u32(12) !== fnv(bytes, 16)) bad("the checksum does not match");

  const table = {};
  const sections = u32(48);
  if (HEADER + sections * ENTRY > bytes.length) bad("the section table is damaged");
  for (let i = 0; i < sections; i++) {
    const at = HEADER + i * ENTRY;
    const [offset, count, stride] = [u32(at + 4), u32(at + 8), u32(at + 12)];
    if (offset + count * stride > bytes.length) bad("a section reaches past the end");
    table[name4(at)] = { offset, count, stride };
  }
  const rows = (name, read) => {
    const s = table[name];
    if (!s || s.stride < SECTIONS[name]) bad(`the section ${name} is missing or too small`);
    return Array.from({ length: s.count }, (_, i) => read(s.offset + i * s.stride));
  };
  const at = (list, i, what) => (i < list.length ? list[i] : bad(`${what} ${i} does not exist`));

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const strings = rows("STRS", (o) => {
    const from = table.STRS.offset + u32(o);
    if (from + u32(o + 4) > bytes.length) bad("a text reaches past the end");
    try {
      return decoder.decode(bytes.subarray(from, from + u32(o + 4)));
    } catch {
      return bad("a text is damaged");
    }
  });
  const str = (o) => at(strings, u32(o), "the text");
  const parms = rows("PARM", (o) => [str(o), u32(o + 4) === 0 ? f64(o + 8) : u32(o + 4) === 1 ? str(o + 8) : u32(o + 8) === 1]);
  const part = (list, first, count, what) => (first + count <= list.length ? list.slice(first, first + count) : bad(`${what} reach past the end`));
  const params = (o) => Object.fromEntries(part(parms, u32(o), u32(o + 4), "parameters"));
  const pads = rows("PADS", (o) => ({ note: u32(o), source: v.getInt32(o + 4, true), params: params(o + 8) }));
  const keep = [];
  const patch = (u16(6) & 1) === 1;
  const plan = { version: PLAN_VERSION, rate: u32(16), from: i64(24), to: i64(32), length: i64(40) };
  plan.tempo = rows("TEMP", (o) => ({ frame: i64(o), tick: i64(o + 8), bpm: f64(o + 16) }));
  plan.meter = rows("METR", (o) => ({ frame: i64(o), num: u32(o + 8), den: u32(o + 12) }));
  plan.sources = rows("SRCS", (o) => ({ id: str(o), kind: u32(o + 8) === 1 ? "asset" : "media", ref: str(o + 4), rate: u32(o + 12), channels: u32(o + 16), frames: i64(o + 24) }));
  plan.nodes = rows("NODE", (o) => {
    const flags = u32(o + 20);
    const id = str(o);
    if (flags & 2) keep.push(id);
    return { id, kind: at(NODE_KINDS, u32(o + 4), "the node kind"), track: str(o + 8), type: str(o + 12), preset: str(o + 16), on: (flags & 1) === 1, params: params(o + 24), pads: part(pads, u32(o + 32), u32(o + 36), "pads") };
  });
  const node = (o) => (at(plan.nodes, u32(o), "the node"), u32(o));
  plan.connections = rows("CONN", (o) => ({ from: node(o), to: node(o + 4), port: u32(o + 8), gain: f64(o + 16) }));
  plan.notes = rows("NOTE", (o) => ({ at: i64(o), len: u32(o + 16), node: node(o + 20), note: u16(o + 24), velocity: u16(o + 26), gain: f64(o + 8) }));
  plan.clips = rows("CLIP", (o) => ({
    at: i64(o), len: i64(o + 8), node: node(o + 80), id: str(o + 88), source: (at(plan.sources, u32(o + 84), "the source"), u32(o + 84)), in: i64(o + 16), frames: i64(o + 24),
    gain: f64(o + 48), fadeIn: i64(o + 32), fadeOut: i64(o + 40), shapeIn: at(SHAPES, u32(o + 96), "the shape"), shapeOut: at(SHAPES, u32(o + 100), "the shape"),
    speed: f64(o + 56), stretch: f64(o + 64), semitones: f64(o + 72), reverse: (u32(o + 92) & 1) === 1,
  }));
  const points = rows("PNTS", (o) => [i64(o), f64(o + 8), at(SHAPES, u32(o + 16), "the shape")]);
  plan.curves = rows("CURV", (o) => ({ target: u32(o) === 1 ? "connection" : "node", index: (at(u32(o) === 1 ? plan.connections : plan.nodes, u32(o + 4), "the target of a curve"), u32(o + 4)), param: str(o + 8), points: part(points, u32(o + 12), u32(o + 16), "points") }));
  return patch ? { ...plan, patch: true, keep, ...(u32(20) && { base: u32(20) }) } : plan;
}
