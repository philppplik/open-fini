// Final frames although the graphics card fails (world/render/steady.js), with renderers that fail on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSteady, differ, LOOK, STEP_NOTES } from "../../../app/src/world/render/steady.js";
import { emptyDocument } from "../../../app/src/engine/world/schema.js";
import { seededRandom } from "../../../app/src/engine/world/ids.js";

const model = emptyDocument({ random: seededRandom(3) });
const fault = (code) => Object.assign(new Error(code), { code });
/** `play(n, o, renderer)` answers the n-th frame request of all renderers: throws, or returns the gray of the picture. */
function bench(play, { start } = {}) {
  const log = { opened: [], closed: 0, frames: [], careful: 0, accepted: 0 };
  const open = async ({ preference }) => {
    start?.(log.opened.length, preference);
    log.opened.push(preference);
    const r = { preference, sure: false, ok: false };
    return {
      async frame(o) {
        log.frames.push([o.t, o.parts, preference]);
        const v = await play(log.frames.length, o, r);
        return { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(v ?? 7) };
      },
      careful: () => (log.careful++, (r.sure = true)),
      accept: () => (log.accepted++, (r.ok = true)),
      info: () => ({ backend: { backend: preference === "webgl2" ? "webgl2" : "webgpu" } }),
      dispose: () => log.closed++,
    };
  };
  return { log, open };
}
const at = (t, more = {}) => ({ model, t, width: 2, height: 2, samples: 4, ...more });

test("a lost device: a new renderer draws the same frame", async () => {
  const { log, open } = bench((n) => { if (n === 1) throw fault("lost"); });
  const s = await createSteady({ open });
  assert.equal((await s.frame(at(1))).data[0], 7);
  assert.deepEqual(log.opened, ["auto", "auto"]);
  assert.equal(log.closed, 1);
  assert.deepEqual(s.notes(), []); // nothing a person has to know
});

test("too little memory: the picture in parts, and the frames after it as well", async () => {
  const { log, open } = bench((n, o) => { if (o.parts < 4) throw fault("memory"); });
  const s = await createSteady({ open });
  await s.frame(at(0));
  await s.frame(at(1));
  assert.deepEqual(log.frames.map((f) => f[1]), [1, 2, 4, 4]);
});

test("a device that is lost again and again: parts, then WebGL 2, then an error with its code; later calls start again", async () => {
  let broken = true;
  const { log, open } = bench(() => { if (broken) throw fault("lost"); });
  const s = await createSteady({ open });
  await assert.rejects(s.frame(at(0)), { code: "lost" });
  assert.ok(log.opened.includes("webgl2"));
  assert.ok(log.frames.length < 14, `it gives up in the end, after ${log.frames.length} tries`);
  broken = false;
  assert.equal((await s.frame(at(0))).data[0], 7);
});

test("a renderer that does not answer counts as lost", async () => {
  const { log, open } = bench((n) => (n === 1 ? new Promise(() => {}) : 7));
  const s = await createSteady({ open, answer: 30 });
  await s.frame(at(0));
  assert.equal(log.frames.length, 2);
});

test("a shader the card refuses: WebGL 2, then without that part, and a note says so", async () => {
  const { open } = bench((n, o, r) => { if (!r.ok) throw fault("invalid"); });
  const s = await createSteady({ open });
  await s.frame(at(0));
  assert.deepEqual(s.info().steps.map((x) => x.step), ["simple", "accept"]);
  assert.deepEqual(s.notes(), [STEP_NOTES.simple, STEP_NOTES.accept]);
});

test("WebGPU does not start: WebGL 2; no graphics at all: an error at once", async () => {
  const a = bench(() => {}, { start: (n, p) => { if (p !== "webgl2") throw fault("timeout"); } });
  await (await createSteady({ open: a.open })).frame(at(0));
  assert.deepEqual(a.log.opened, ["webgl2"]);
  const b = bench(() => {}, { start: () => { throw fault("no-gpu"); } });
  await assert.rejects(createSteady({ open: b.open }), { code: "no-gpu" });
});

test("cancelling is not a fault", async () => {
  const { log, open } = bench(() => {});
  const s = await createSteady({ open });
  await assert.rejects(s.frame(at(0, { signal: AbortSignal.abort() })), { name: "AbortError" });
  assert.equal(log.frames.length, 0);
});

test("the second look finds a frame with something of the frame before in it, and costs little", async () => {
  let last = null;
  const { log, open } = bench((n, o, r) => {
    const v = r.sure || last === null || last === o.t ? 7 : 90;
    last = o.t;
    return v;
  });
  const s = await createSteady({ open, preference: "webgl2" });
  const cut = (i) => (i % 2 ? "a" : "b");
  let healed = null;
  for (let i = 0; i < 200; i++) {
    const v = (await s.frame(at(i, { camera: cut(i) }))).data[0];
    if (s.info().repaired) healed ??= i;
    if (healed !== null) assert.equal(v, 7, `frame ${i}`);
  }
  assert.ok(healed !== null && healed < 40, `found at frame ${healed}`);
  assert.ok(log.careful >= 1);
  assert.deepEqual(s.notes(), [STEP_NOTES.repaired]);

  const sound = bench(() => 7);
  const s2 = await createSteady({ open: sound.open, preference: "webgl2" });
  for (let i = 0; i < 500; i++) await s2.frame(at(i, { camera: cut(i) }));
  assert.ok(s2.info().looks > 5);
  assert.ok(sound.log.frames.length <= 500 * (1 + LOOK) + 1, `${sound.log.frames.length} drawings for 500 frames`);
});

test("rounding is no difference", () => {
  assert.ok(!differ([1, 2, 3, 4, 5, 6], [2, 3, 4, 5, 6, 7]));
  assert.ok(!differ([0, 0, 0, 0], [9, 9, 9, 0]));
  assert.ok(differ([0, 0, 0, 0], [9, 9, 9, 9]));
});
