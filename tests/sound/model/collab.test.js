// Editing a song together (sound/collab.js through collab/office-sync.js): peers in memory, records through JSON like on
// the wire. After every message every song must be valid, and when all messages arrived all songs must be equal.
import test from "node:test";
import assert from "node:assert/strict";
import { VALID } from "./make-fixtures.mjs";
import { randomOp } from "./random-ops.mjs";
import { OfficeSync } from "../../../app/src/collab/office-sync.js";
import { validateRecordOp } from "../../../app/src/collab/office-records.js";
import { canShareLive } from "../../../app/src/core/live-kinds.js";
import { applySoundRecords, soundCollabAdapter, soundRecords } from "../../../app/src/sound/collab.js";
import { emptyModel, LIMITS, seededRandom, starterModel } from "../../../app/src/engine/sound/model.js";
import { apply, applyAll, OpError } from "../../../app/src/engine/sound/ops.js";
import { validate } from "../../../app/src/engine/sound/validate.js";
import { compilePlan } from "../../../app/src/engine/sound/plan.js";

const errors = (m) => validate(m).filter((p) => p.severity === "error");

class Peer {
  constructor(model, site, state = null) {
    this.model = model;
    this.site = site;
    this.sync = new OfficeSync(soundCollabAdapter, model, { site, state });
    if (state) this.model = this.sync.replaceState(state, model);
    this.out = [];
    this.steps = [];
  }
  /** One undo step, like sound/workspace.js. */
  run(op, options) {
    const from = this.model;
    const r = Array.isArray(op) ? applyAll(from, op, options) : apply(from, op, options);
    this.model = r.model;
    if (from !== r.model) this.steps.push([from, r.model]);
    this.flush();
    return r.ids;
  }
  undo() {
    const [from, to] = this.steps.pop();
    this.model = this.sync.rebase(this.model, to, from);
    this.flush();
  }
  /** Like ui/collab/live.js ▸ OfficeBinding.flush. */
  flush() {
    const ops = this.sync.local(this.model);
    if (!ops.length) return;
    this.out.push(JSON.parse(JSON.stringify(ops)));
    if (this.sync.unapplied.size) this.model = this.sync.remote([], this.model).model;
  }
  receive(batch) {
    this.flush();
    this.model = this.sync.remote(batch.map(validateRecordOp), this.model).model;
    assert.deepEqual(errors(this.model), [], `${this.site} holds a broken song`);
  }
}
function deliver(peers, order = (x) => x) {
  for (let round = 0; round < 12; round++) {
    const msgs = peers.flatMap((p) => p.out.splice(0).map((b) => [p, b]));
    if (!msgs.length) return;
    for (const [from, b] of order(msgs)) for (const p of peers) if (p !== from) p.receive(b);
  }
  throw new Error("no rest");
}
const equal = (peers) => peers.slice(1).forEach((p) => assert.deepEqual(p.model, peers[0].model, `${p.site} differs`));
const room = (model, n = 2) => ["a", "b", "c"].slice(0, n).map((s) => new Peer(model, s));

test("songs can be shared live", () => assert.equal(canShareLive({ office: { kind: "sound" } }), true));

test("records hold the whole song", () => {
  for (const [name, make] of Object.entries(VALID)) {
    const m = make();
    const back = applySoundRecords(emptyModel(), JSON.parse(JSON.stringify(soundRecords(m))));
    for (const x of Object.values(back.media)) delete x.missing;
    assert.deepEqual(back, { ...m, media: Object.fromEntries(Object.entries(m.media).map(([id, { bytes: _b, ...x }]) => [id, x])) }, name);
  }
});

test("two people edit two clips, and both changes survive", () => {
  const [a, b] = room(VALID.audio());
  a.run({ op: "clip.move", ids: ["c1"], by: 960 });
  b.run({ op: "clip.update", id: "c2", set: { gain: -9 } });
  deliver([a, b]);
  equal([a, b]);
  assert.equal(a.model.clips.c1.at, VALID.audio().clips.c1.at + 960);
  assert.equal(a.model.clips.c2.gain, -9);
});

test("the same track and the same pattern can be edited in different places", () => {
  const [a, b] = room(VALID.beat());
  a.run({ op: "track.update", id: "t1", set: { gain: -12 } });
  b.run({ op: "effect.create", track: "t1", type: "eq", id: "f9" });
  a.run({ op: "pattern.notes", id: "p1", add: [[36, 120, 99]] });
  b.run({ op: "pattern.notes", id: "p1", add: [[50, 0, 80]] });
  deliver([a, b]);
  equal([a, b]);
  const { tracks, patterns } = a.model;
  assert.deepEqual([tracks.t1.gain, tracks.t1.fx.includes("f9")], [-12, true]);
  assert.ok(patterns.p1.lanes[36].some((h) => h[0] === 120) && patterns.p1.lanes[50]);
});

test("undo takes back only the own step", () => {
  const [a, b] = room(VALID.audio());
  a.run({ op: "track.update", id: "t1", set: { gain: -12 } });
  deliver([a, b]);
  b.run({ op: "track.update", id: "t1", set: { pan: 0.5 } });
  deliver([a, b]);
  a.undo();
  deliver([a, b]);
  equal([a, b]);
  assert.deepEqual([b.model.tracks.t1.gain, b.model.tracks.t1.pan], [VALID.audio().tracks.t1.gain, 0.5]);
});

test("a clip on a track that someone deletes at the same time is left out and comes back with the undo", () => {
  const [a, b] = room(VALID.audio());
  a.run({ op: "track.delete", ids: ["t1"] });
  const [id] = b.run({ op: "clip.create", track: "t1", fields: { src: "s1", at: 0 } });
  b.run({ op: "track.update", id: "t1", set: { name: "Still here?" } });
  deliver([a, b]);
  equal([a, b]);
  assert.equal(a.model.tracks.t1, undefined, "deleting wins over renaming");
  assert.equal(a.model.clips[id], undefined);
  a.undo();
  deliver([a, b]);
  equal([a, b]);
  assert.ok(a.model.clips[id], "the clip is back for both");
});

test("two buses that two people connect with each other do not form a circle", () => {
  const start = applyAll(emptyModel(), [{ op: "track.create", type: "bus", id: "b1" }, { op: "track.create", type: "bus", id: "b2" }]).model;
  const [a, b] = room(start);
  a.run({ op: "track.update", id: "b1", set: { out: "b2" } });
  b.run({ op: "track.update", id: "b2", set: { out: "b1" } });
  deliver([a, b]);
  equal([a, b]);
  assert.deepEqual([a.model.tracks.b1.out, a.model.tracks.b2.out], ["b2", "master"]);
});

test("a malformed record breaks nothing and changes nothing", () => {
  const start = VALID.audio();
  start.patterns.p1 = VALID.beat().patterns.p1;
  const junk = [null, 7, "x", [], {}, [[]], [[-1, 5]], { type: "pattern" }, { at: -5 }, { gain: "loud" }, { len: 0 }, JSON.parse('{"__proto__":{"polluted":1}}')];
  const keys = [...Object.keys(soundRecords(start)), "clip:new", "clip:", "clip:__proto__", "clip:constructor", "track:master", "track:new/gain", "track:t1/zzz", "track:t1/gain/x", "lane:p1/200#0", "lane:p1/__proto__#0", "lane:zz/36#0", "lane:p1/36#-1", "lane:p1/36", "curve:__proto__#0", "curve:#0", "curve:t1/nothing#0", "song:schema", "song:__proto__", "song:clips", "nonsense", ":", "media:x"];
  for (const k of keys)
    for (const v of junk) {
      if (v === null) continue; // deleting is an ordinary edit
      const m = applySoundRecords(start, { [k]: v });
      assert.deepEqual(errors(m), [], `${k} = ${JSON.stringify(v)}`);
      compilePlan(m);
    }
  assert.equal({}.polluted, undefined);
  // deleting any single record leaves a valid song too, and the master stays
  for (const k of keys) {
    const m = applySoundRecords(start, { [k]: null });
    assert.deepEqual(errors(m), [], `${k} deleted`);
    assert.ok(m.tracks.master, k);
  }
  const bad = applySoundRecords(start, { "clip:c1": { type: "audio" }, "track:t1/gain": "loud", "song:tempo": [] });
  assert.deepEqual(bad, start);
});

test("limits hold when several people add at the same time", () => {
  const add = (n) => Array.from({ length: n }, () => ({ op: "track.create", type: "audio" }));
  const [a, b] = room(applyAll(emptyModel(), add(LIMITS.tracks - 1)).model);
  a.run(add(1)[0]);
  b.run(add(1)[0]);
  deliver([a, b]);
  equal([a, b]);
  assert.equal(Object.keys(a.model.tracks).length, LIMITS.tracks + 1);
});

test("sound files travel with the song, and someone who joins later has the same one", () => {
  const [a, b] = room(starterModel("speech"));
  const bytes = new Uint8Array(150000).map((_, i) => (i * 7) & 255);
  a.run([{ op: "source.create", id: "s1", fields: { rate: 48000, channels: 1, frames: 75000 }, media: { mime: "audio/wav", name: "take.wav", bytes } }, { op: "clip.create", track: "t1", fields: { src: "s1" } }]);
  deliver([a, b], (msgs) => msgs.flatMap(([p, ops]) => ops.map((op) => [p, [op]])).reverse());
  const got = Object.values(b.model.media)[0];
  assert.deepEqual([got.bytes, got.missing], [bytes, undefined]);
  equal([a, b]);
  const c = new Peer(a.model, "c", JSON.parse(JSON.stringify(a.sync.stateJSON())));
  c.flush();
  assert.equal(c.out.length, 0);
  c.run({ op: "song.update", set: { title: "Three" } });
  deliver([a, b, c]);
  equal([a, b, c]);
});

test("three people edit at random with late and shuffled messages: always valid, equal in the end", () => {
  for (let seed = 1; seed <= (Number(process.env.SOUND_COLLAB_SEEDS) || 12); seed++) {
    const random = seededRandom(seed);
    const make = Object.values(VALID)[seed % 5];
    const peers = room(make(), 3);
    const shuffle = (list) => list.map((x) => [random(), x]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
    for (let i = 0; i < 90; i++) {
      const p = peers[Math.floor(random() * 3)];
      if (p.steps.length && random() < 0.15) p.undo();
      else
        try {
          p.run(randomOp(p.model, random), { random });
        } catch (e) {
          if (!(e instanceof OpError)) throw e;
        }
      assert.deepEqual(errors(p.model), [], `seed ${seed}, step ${i}`);
      if (random() < 0.2) deliver(peers, shuffle);
    }
    deliver(peers, shuffle);
    try {
      equal(peers);
    } catch (e) {
      e.message = `seed ${seed}: ${e.message}`;
      throw e;
    }
  }
});
