// Random but repeatable editing of a song: used by the tests of operations, plans and live editing.
//
//   randomOp(model, random) → an operation that makes sense for this model (it may still be refused, e.g. a bus cycle)
import { MASTER, TRACK_TYPES } from "../../../app/src/engine/sound/model.js";
import { OPERATIONS } from "../../../app/src/engine/sound/ops.js";

export const NAMES = OPERATIONS.filter((n) => n !== "restore");

export function randomOp(m, random, name = null) {
  const int = (a, b) => a + Math.floor(random() * (b - a + 1));
  const pick = (list) => list[Math.floor(random() * list.length)];
  const maybe = (p = 0.5) => random() < p;
  const ids = (map, test = () => true) => Object.keys(m[map]).filter((id) => test(m[map][id], id));
  const some = (list, n = 3) => [...new Set(Array.from({ length: int(1, n) }, () => pick(list)))].filter((x) => x !== undefined);
  const track = (...types) => pick(ids("tracks", (t) => types.includes(t.type)));
  const anyTrack = () => pick(ids("tracks", (_, id) => id !== MASTER));
  const tick = () => int(0, 64) * 240;
  const hit = () => [int(0, 31) * 120, int(1, 127), ...(maybe(0.3) ? [pick([{ chance: 0.5 }, { repeats: 3, len: 480 }, { shift: -30 }])] : [])];
  const hits = () => [...new Map(Array.from({ length: int(1, 8) }, hit).map((h) => [h[0], h])).values()];
  const point = () => [tick(), int(-60, 12), ...(maybe() ? [pick(["linear", "hold", "smooth"])] : [])];
  const points = () => [...new Map(Array.from({ length: int(1, 6) }, point).map((p) => [p[0], p])).values()];
  const control = () => {
    const t = pick(ids("tracks"));
    const own = [`${t}/gain`, `${t}/pan`, ...(m.tracks[t].sends || []).map((s) => `${t}/send:${s.to}`)];
    return pick([...own, ...ids("effects").slice(0, 3).map((x) => `${x}/mix`)]);
  };
  const note = () => int(30, 80);
  const word = () => pick(["Verse", "Bass", "Hook", "Ünï", ""]) + int(1, 99);
  const makers = {
    "song.update": () => ({ set: pick([{ swing: 0.5 + int(0, 25) / 100 }, { tempo: [{ at: 0, bpm: int(60, 180) }, ...(maybe() ? [{ at: 3840 * int(1, 6), bpm: int(60, 180) }] : [])] }, { title: word() }, { seed: int(0, 1e9) }, { key: maybe() ? null : { root: "D", scale: "dorian" } }, { chords: [{ at: 0, name: "Am" }, { at: 3840, name: word() }] }, { rate: pick([44100, 48000]) }]) }),
    "track.create": () => ({ type: pick(TRACK_TYPES.filter((t) => t !== MASTER)), fields: { name: word() }, index: int(0, 5) }),
    "track.update": () => {
      const id = pick(ids("tracks"));
      const bus = pick(ids("tracks", (t, b) => t.type === "bus" && b !== id));
      return { id, set: pick([{ gain: int(-60, 12) }, { pan: int(-10, 10) / 10 }, { mute: maybe() }, { name: word() }, ...(id === MASTER ? [] : [{ sends: bus ? [{ to: bus, gain: -6, ...(maybe() && { pre: true }) }] : [] }, { out: bus || MASTER }])]) };
    },
    "track.move": () => ({ ids: some([anyTrack()]), index: int(0, 6) }),
    "track.duplicate": () => ({ id: anyTrack() }),
    "track.delete": () => ({ ids: [anyTrack()] }),
    "clip.create": () => {
      const t = track("pattern", "audio", "speech");
      const type = m.tracks[t]?.type;
      if (type === "pattern") return { track: t, fields: { pattern: pick(ids("patterns")), at: tick(), len: int(1, 32) * 480, ...(maybe(0.3) && { transpose: int(-12, 12) }) } };
      if (type === "audio" && maybe(0.2)) return { track: t, type: "design", fields: { design: pick(ids("designs")), at: tick(), len: 4800 } };
      return { track: t, fields: { src: pick(ids("sources")), at: tick() } };
    },
    "clip.update": () => {
      const id = pick(ids("clips"));
      return { id, set: pick([{ gain: int(-20, 6) }, { mute: maybe() }, { name: word() }, ...(m.clips[id]?.type === "audio" ? [{ speed: int(5, 20) / 10 }, { stretch: int(5, 20) / 10 }, { reverse: maybe() }, { "fade.0": int(0, 2000) }] : [])]) };
    },
    "clip.move": () => ({ ids: some(ids("clips")), ...(maybe() ? { by: int(-8, 8) * 240 } : { at: tick() }), ...(maybe(0.2) && { track: track("audio", "speech", "pattern") }) }),
    "clip.duplicate": () => ({ ids: some(ids("clips"), 2) }),
    "clip.split": () => {
      const id = pick(ids("clips"));
      return { id, at: (m.clips[id]?.at || 0) + int(1, 9) * 240 };
    },
    "clip.trim": () => {
      const id = pick(ids("clips"));
      const at = m.clips[id]?.at || 0;
      return { id, ...(maybe() ? { start: Math.max(0, at + int(-2, 4) * 120) } : { end: at + int(1, 12) * 480 }) };
    },
    "clip.delete": () => ({ ids: some(ids("clips"), 2) }),
    "pattern.create": () => ({ fields: { len: 3840, lanes: { 36: [[0, 100], [960, 90]] } } }),
    "pattern.update": () => ({ id: pick(ids("patterns")), set: pick([{ len: int(1, 8) * 960 }, { swing: 0.6 }, { step: 120 }, { humanize: { time: 20, velocity: 10 } }]) }),
    "pattern.delete": () => ({ ids: some(ids("patterns"), 1) }),
    "pattern.duplicate": () => ({ id: pick(ids("patterns")) }),
    "pattern.lane": () => ({ id: pick(ids("patterns")), note: note(), hits: maybe(0.2) ? null : hits() }),
    "pattern.notes": () => {
      const id = pick(ids("patterns"));
      const lanes = Object.entries(m.patterns[id]?.lanes || {}).filter(([, l]) => l.length);
      const gone = lanes.length && maybe() ? pick(lanes) : null;
      return { id, add: hits().map((h) => [note(), ...h]), ...(gone && { remove: [[+gone[0], gone[1][0][0]]] }) };
    },
    "instrument.create": () => ({ fields: { type: "drums", params: { tone: 0.5 } }, ...(maybe(0.7) && { track: track("pattern") }) }),
    "instrument.update": () => ({ id: pick(ids("instruments")), set: { "params.cutoff": int(100, 9000) } }),
    "instrument.delete": () => ({ ids: some(ids("instruments"), 1) }),
    "instrument.pad": () => ({ id: pick(ids("instruments")), note: note(), set: maybe(0.2) ? null : { name: word(), gain: int(-9, 3), ...(maybe() && { src: pick(ids("sources")) }) } }),
    "effect.create": () => ({ track: pick(ids("tracks")), type: pick(["reverb", "eq", "compressor"]), fields: { params: { mix: 0.5 }, ...(maybe(0.3) && { key: anyTrack() }) }, index: int(0, 3) }),
    "effect.update": () => ({ id: pick(ids("effects")), set: pick([{ on: maybe() }, { "params.mix": random() }, { key: maybe() ? null : anyTrack() }]) }),
    "effect.move": () => ({ id: pick(ids("effects")), track: pick(ids("tracks")), index: int(0, 3) }),
    "effect.delete": () => ({ ids: some(ids("effects"), 1) }),
    "source.create": () => (maybe() ? { fields: { asset: "kits/test/kick@1", rate: 48000, channels: 1, frames: int(5000, 90000) } } : { fields: { rate: 44100, channels: 2, frames: int(5000, 90000) }, media: { mime: "audio/wav", name: word(), bytes: new Uint8Array([int(0, 255)]) } }),
    "source.update": () => ({ id: pick(ids("sources")), set: pick([{ name: word() }, { frames: int(1000, 90000) }, { rate: pick([44100, 48000]) }]) }),
    "source.delete": () => ({ ids: some(ids("sources"), 1) }),
    "curve.set": () => ({ id: control(), points: maybe(0.2) ? null : points() }),
    "curve.points": () => ({ id: control(), add: points(), remove: [tick()] }),
    "freeze.set": () => ({ track: track("pattern", "audio"), src: pick(ids("sources")), hash: `h${int(1, 99)}` }),
    "freeze.update": () => ({ track: pick(ids("frozen")), on: maybe() }),
    "freeze.clear": () => ({ track: pick(ids("frozen")) }),
    batch: () => ({ ops: Array.from({ length: int(2, 4) }, () => randomOp(m, random, pick(NAMES.filter((n) => n !== "batch")))) }),
  };
  for (const [kind, fields] of [["section", { name: "A", at: tick(), len: 3840 }], ["marker", { name: "M", at: tick() }], ["design", { name: "Boom", len: 9600 }]]) {
    makers[`${kind}.create`] = () => ({ fields });
    makers[`${kind}.update`] = () => ({ id: pick(ids(`${kind}s`)), set: { name: word() } });
    makers[`${kind}.delete`] = () => ({ ids: some(ids(`${kind}s`), 1) });
  }
  const op = name || pick(NAMES);
  return { op, ...makers[op]() };
}
