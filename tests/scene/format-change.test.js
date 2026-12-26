// Frame format changes, references of copied clips, and sound detection (scene/format.js, model.js ▸ remapRefs, media.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/scene/model.js";
import { resizeSeq } from "../../app/src/scene/format.js";
import { hasSoundTrack } from "../../app/src/scene/media.js";
import { toNodes, toPath } from "../../app/src/scene/path-tool.js";

const scene = () => M.normalizeScene({ width: 1920, height: 1080 });

test("a background still fills the frame after 16:9 → 9:16, layers keep their place", () => {
  let m = M.addClip(scene(), { id: "bg", type: "solid", start: 0, dur: 5 }).model;
  m = M.addClip(m, { id: "tx", type: "text", start: 0, dur: 5, x: 960, y: 270, text: { text: "Hi" } }).model;
  m = M.addClip(m, { id: "panel", type: "shape", start: 0, dur: 5, shape: { kind: "rect", w: 1920, h: 1080 } }).model;
  const n = resizeSeq(m, 1080, 1920);
  assert.equal(n.clips.bg.sx, 1);
  assert.deepEqual([n.clips.bg.x, n.clips.bg.y], [540, 960]);
  assert.deepEqual([n.clips.tx.x, n.clips.tx.y, n.clips.tx.sx], [540, 480, 0.5625]);
  assert.deepEqual([n.clips.panel.shape.w, n.clips.panel.shape.h, n.clips.panel.sx], [1080, 1920, 1]);
});

test("a full-frame composition changes its format with the sequence", () => {
  let m = M.addClip(scene(), { id: "bg", type: "solid", start: 0, dur: 5 }).model;
  const r = M.precompose(m, ["bg"], "Back");
  m = resizeSeq(r.model, 1080, 1080);
  assert.equal(m.comps[r.comp].width, 1080);
  assert.equal(m.clips[r.id].sx, 1);
});

test("copies point at copies", () => {
  let m = M.addClip(scene(), { id: "a", type: "text", start: 0, dur: 5, text: { text: "A" } }).model;
  m = M.addClip(m, { id: "b", type: "shape", start: 0, dur: 5, parent: "a", hug: { to: ["a"], w: 40, h: 20 }, matte: { clip: "a", mode: "alpha" } }).model;
  const r = M.duplicateClips(m, ["a", "b"]);
  const copies = r.ids.map((id) => r.model.clips[id]);
  const b = copies.find((c) => c.type === "shape");
  const a = copies.find((c) => c.type === "text");
  assert.equal(b.parent, a.id);
  assert.deepEqual(b.hug.to, [a.id]);
  assert.equal(b.matte.clip, a.id);
  assert.equal(r.model.clips.b.parent, "a");
});

test("the header of a video tells whether it has sound", () => {
  const box = (tag, body) => {
    const n = 8 + body.length;
    return [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...Buffer.from(tag), ...body];
  };
  const hdlr = (kind) => box("hdlr", [0, 0, 0, 0, 0, 0, 0, 0, ...Buffer.from(kind), 0, 0, 0, 0]);
  const file = (...kinds) => new Uint8Array([...box("ftyp", [...Buffer.from("isom"), 0, 0, 0, 0]), ...box("moov", kinds.flatMap(hdlr))]);
  assert.equal(hasSoundTrack(file("vide")), false);
  assert.equal(hasSoundTrack(file("vide", "soun")), true);
  assert.equal(hasSoundTrack(new Uint8Array(100)), null);
});

test("path points survive a round trip", () => {
  const d = "M0 0L100 0C150 0 150 100 100 100L0 100Z";
  const subs = toNodes(d);
  assert.equal(subs[0].nodes.length, 4);
  assert.equal(subs[0].closed, true);
  assert.equal(toPath(subs), "M0 0L100 0C150 0 150 100 100 100L0 100Z");
});
