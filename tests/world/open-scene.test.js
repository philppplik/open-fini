// Opening a World scene: the first view is that of the scene camera as posed, and a switched-off studio says so.
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "../../app/src/world/camera.js";
import { worldMatrix } from "../../app/src/engine/world/tree.js";
import { evaluateAt } from "../../app/src/engine/world/evaluate.js";
import { newModel } from "../../app/src/capabilities/defs/world/new.js";
import { labsOff } from "../../app/src/ui/labs-card.js";

test("a camera with a target opens looking at it", async () => {
  const base = await newModel({ title: "S" });
  const [sid, sc] = Object.entries(base.scenes)[0];
  const model = {
    ...base,
    scenes: { ...base.scenes, [sid]: { ...sc, camera: "cam1" } },
    nodes: {
      ...base.nodes,
      aim1: { id: "aim1", type: "empty", name: "Aim", scene: sid, parent: null, ord: "a1", xf: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } },
      cam1: { id: "cam1", type: "camera", name: "Orbit", scene: sid, parent: null, ord: "a2", xf: { p: [5, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, track: { target: "aim1" }, cam: { kind: "persp", fov: 40, near: 0.1, far: 100 } },
    },
  };
  const now = evaluateAt(model, 0);
  const cam = C.camFromLens(C.lensFromMatrix(worldMatrix(now, "cam1"), now.nodes.cam1.cam), [[-1, -1, -1], [1, 1, 1]]);
  const l = C.lensOf(cam);
  const d = l.back;
  assert.ok(d[0] > 0.999, `looks along −X at the target, back is ${d}`);
});

test("only a document of a switched-off Labs studio gets the card", () => {
  const doc = (kind) => ({ office: { kind } });
  assert.deepEqual(labsOff(doc("world"), {}), { studio: "world", pref: "labsWorld" });
  assert.equal(labsOff(doc("world"), { labsWorld: true }), null);
  assert.deepEqual(labsOff(doc("proto"), { labsWorld: true }), { studio: "proto", pref: "labsProto" });
  for (const d of [null, {}, doc("sheet"), doc("constructor")]) assert.equal(labsOff(d, {}), null);
});

test("a finished scene opens as a picture, an empty one does not", async () => {
  const { starterModel } = await import("../../app/src/world/template.js");
  const o = { title: "S", created: "2026-01-01T00:00:00.000Z" };
  const studio = starterModel({ ...o, starter: "studio" });
  assert.equal(C.readyToShow(studio), true);
  assert.equal(C.readyToShow(starterModel({ ...o, starter: "empty" })), false);
  assert.equal(C.readyToShow(await newModel(o)), false, "the assistant's new scene");
  const without = (type) => ({ ...studio, nodes: Object.fromEntries(Object.entries(studio.nodes).filter(([, n]) => n.type !== type)) });
  for (const type of ["light", "camera", "mesh"]) assert.equal(C.readyToShow(without(type)), false, type);
});
