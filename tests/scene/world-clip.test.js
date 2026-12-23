// 3D scenes as clips (scene/world-link.js, scene/model.js) and the plan of a final render (world/render-out.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDocument, nodeDefaults } from "../../app/src/engine/world/schema.js";
import { applyScript } from "../../app/src/engine/world/anim-ops.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";
import * as M from "../../app/src/scene/model.js";
import { addWorld, packWorld, replaceWorld, sendWorld, unpackWorld, worldFacts, worldItem, worldTime, worldVersion } from "../../app/src/scene/world-link.js";
import { unlink, isLinked } from "../../app/src/core/links.js";
import { applySceneRecords, sceneRecords } from "../../app/src/scene/collab.js";
import { renderFilm, renderPlan } from "../../app/src/world/render-out.js";
import { sourceTime } from "../../app/src/scene/evaluate.js";
import { worldSize } from "../../app/src/scene/frames.js";

function world(move = 4) {
  const m = emptyDocument({ random: seededRandom(3) });
  const scene = Object.keys(m.scenes)[0];
  return applyScript(m, [
    { op: "node.create", id: "box", type: "mesh", scene, fields: { ...nodeDefaults("mesh"), name: "Box" } },
    { op: "node.create", id: "cam", type: "camera", scene, fields: { ...nodeDefaults("camera"), name: "Front" } },
    { op: "timeline.update", set: { start: 0, end: 4, fps: 25, loop: true } },
    ...(move ? [{ op: "anim.key", id: "box", t: 0, set: { "xf.p": [0, 0, 0] } }, { op: "anim.key", id: "box", t: 4, set: { "xf.p": [move, 0, 0] } }] : []),
  ]).model;
}
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
async function film() {
  const item = await worldItem(world(), { id: "w1", path: "C:/w.ofini", name: "Shoe" });
  const base = M.emptyScene({ width: 1280, height: 720, fps: 25 });
  return { base, item, ...addWorld(base, item, { start: 1 }) };
}

test("a packed scene comes back whole; the version is its content, not its name or time", async () => {
  const m = world();
  const back = await unpackWorld(await packWorld(m, { id: "w1", name: "Shoe" }));
  assert.equal(back.name, "Shoe");
  assert.equal(back.id, "w1");
  assert.deepEqual(back.model.nodes.box.anim, m.nodes.box.anim);
  assert.equal(await worldVersion(back.model), await worldVersion(m));
  assert.notEqual(await worldVersion(world(5)), await worldVersion(m));
  await assert.rejects(unpackWorld(new Uint8Array([1, 2, 3])));
});

test("facts and time: loops go round, others hold their end", () => {
  const m = world();
  const f = worldFacts(m);
  assert.deepEqual([f.duration, f.fps, f.still, f.cameras.find((c) => c.id === "cam").name], [4, 25, false, "Front"]);
  assert.equal(worldFacts(world(0)).still, true);
  near(worldTime(m, 5), 1);
  near(worldTime(m, 4), 0);
  const once = { ...m, timeline: { ...m.timeline, start: 1, end: 5, loop: false } };
  near(worldTime(once, 9), 5);
  near(worldTime(once, 2), 3);
});

test("send, trim, speed, split and slip like a video; the clip may be longer than the scene", async () => {
  const { model, media, clip } = await film();
  const c = model.clips[clip];
  assert.deepEqual([c.type, c.start, c.dur, model.media[media].kind], ["world", 1, 4, "world"]);
  assert.equal(isLinked(model.links[media]), true);
  const long = M.trimClip(model, clip, "end", 11);
  assert.equal(long.clips[clip].dur, 10);
  const fast = M.setSpeed(model, clip, 2);
  near(fast.clips[clip].dur, 2);
  near(sourceTime(fast.clips[clip], 1), 2);
  const cut = M.splitClip(model, clip, 3);
  const parts = M.clipList(cut.model || cut);
  assert.equal(parts.length, 2);
  near(parts.find((x) => x.start === 3).in, 2);
  near(M.slipClip(model, clip, 1).clips[clip].in, 1);
});

test("update keeps place, length and look; unlink keeps the content", async () => {
  const { model, media, clip } = await film();
  const placed = M.updateClip(M.trimClip(model, clip, "end", 3), clip, { opacity: 0.5, view: { scene: null, camera: "cam", transparent: true } });
  const item = await worldItem(world(9), { id: "w1", name: "Shoe 2" });
  const next = replaceWorld(placed, media, item);
  assert.deepEqual(next.clips, placed.clips);
  assert.equal(next.links[media].version, item.version);
  assert.notEqual(next.media[media].bytes, placed.media[media].bytes);
  const free = unlink(next, media);
  assert.equal(isLinked(free.links[media]), false);
  assert.equal(free.media[media], next.media[media]);
  assert.throws(() => replaceWorld(model, "nope", item));
});

test("a stored film reads back; a link without its media item is dropped", async () => {
  const { model, media, clip } = await film();
  const back = M.normalizeScene({ ...model, links: { ...model.links, gone: model.links[media] } });
  assert.deepEqual(back.clips[clip].view, model.clips[clip].view);
  assert.deepEqual(Object.keys(back.links), [media]);
});

test("collaboration: link and view travel, the file path stays at home", async () => {
  const { base, model, media, clip } = await film();
  const recs = sceneRecords(model);
  assert.equal(JSON.stringify([...(recs.entries ? recs.entries() : Object.entries(recs))].map(([k, v]) => [k, v?.path, v?.value?.path])).includes("w.ofini"), false);
  const other = applySceneRecords(base, recs);
  const got = other.model || other;
  assert.equal(got.links[media].doc, "w1");
  assert.deepEqual(got.clips[clip].view, model.clips[clip].view);
});

test("render plan: limits, range and frames; each frame of the film is its moment in the scene", () => {
  const m = { ...world(), timeline: { start: 1, end: 5, fps: 25, loop: true } };
  const p = renderPlan(m, { width: 1080, height: 1080, from: 2, to: 4, samples: 9999 });
  assert.deepEqual([p.frames, p.width, p.samples, p.from, p.to], [50, 1080, 256, 2, 4]);
  assert.deepEqual([renderPlan(m, { from: 4, to: 2 }).from, renderPlan(m, { width: "" }).width], [2, 1920]);
  assert.throws(() => renderPlan(m, { camera: "nope" }), /cam \(Front\)/);
  const f = renderFilm(m, p);
  const c = M.clipList(f)[0];
  near(M.duration(f), 2);
  for (const i of [0, 1, 24, 49]) near(worldTime(m, sourceTime(c, i / 25)), 2 + i / 25);
});

test("an enlarged clip is rendered larger, within the limit of graphics cards", () => {
  const md = { w: 1920, h: 1080 };
  assert.deepEqual(worldSize(md, { sx: 1, sy: 1 }, 1), { width: 1920, height: 1080 });
  assert.equal(worldSize(md, { sx: 0.5, sy: { kf: [{ t: 0, v: 0.5 }, { t: 1, v: 2 }] } }, 1).width, 3840);
  assert.equal(worldSize(md, { sx: 50, sy: 50 }, 2).width, 8192 > 1920 * 8 ? 1920 * 8 : 8192);
});

test("send to scene: known scenes are updated, a range and a held moment become further clips", async () => {
  const original = { id: "w1", office: { kind: "world" } };
  const base = M.emptyScene({ width: 1280, height: 720, fps: 25 });
  const one = sendWorld(base, await worldItem(world(), { id: "w1", name: "Shoe" }), { original });
  const two = sendWorld(one.model, await worldItem(world(9), { id: "w1", name: "Shoe" }), { original, from: 1, start: 3 });
  assert.deepEqual([one.updated, two.updated, two.clip === one.clip, M.clipList(two.model).length], [false, true, true, 1]);
  const more = sendWorld(two.model, await worldItem(world(9), { id: "w1", name: "Shoe" }), { original, from: 1, dur: 2, start: 10, again: true });
  assert.deepEqual([more.media, more.model.clips[more.clip].in, more.model.clips[more.clip].start], [one.media, 1, 10]);
  const held = sendWorld(more.model, await worldItem(world(9), { id: "w1", name: "Shoe" }), { original, from: 1.5, dur: 5, freeze: true });
  const c = held.model.clips[held.clip];
  assert.deepEqual([sourceTime(c, 0), sourceTime(c, 4), c.dur], [1.5, 1.5, 5]);
});
