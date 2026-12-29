// The Canvas panel of the Vibe Studio shows every studio. A new studio without a view fails here, instead of being forgotten.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import "../../app/src/studios/index.js";
import { listStudios } from "../../app/src/studios/registry.js";
import { PAGE_STUDIOS, VIEWS, canvasView } from "../../app/src/ui/vibe/canvas-views.js";
import { editableStudios, naturalStudio } from "../../app/src/core/tab-studio.js";
import { SCENE_STUDIO } from "../../app/src/studios/scene.js";
import { WORLD_STUDIO } from "../../app/src/studios/world.js";
import { emptyScene } from "../../app/src/scene/model.js";
import { ancestors } from "../../app/src/engine/proto/tree.js";

/** Every studio of the app, also those behind a Labs switch: the ids in the files of app/src/studios. */
const files = readdirSync(new URL("../../app/src/studios/", import.meta.url)).filter((f) => f.endsWith(".js"));
const declared = files.flatMap((f) => [...readFileSync(new URL(`../../app/src/studios/${f}`, import.meta.url), "utf8").matchAll(/export const \w+_STUDIO = \{\s*id: "([a-z-]+)"/g)].map((m) => m[1]));

test("every studio has a picture in the Canvas panel", () => {
  assert.ok(declared.includes(WORLD_STUDIO.id) && declared.includes(SCENE_STUDIO.id) && declared.length >= 5, declared.join());
  for (const id of new Set([...listStudios().map((s) => s.id), ...declared])) {
    if (id === "vibe") continue;
    assert.ok(PAGE_STUDIOS.includes(id) || typeof VIEWS[id]?.picture === "function", `The Vibe Studio cannot show “${id}”: add a view in ui/vibe/canvas-views.js.`);
  }
});

test("a document gets the view of its studio, and Open in names that studio first", () => {
  const doc = (kind) => ({ office: { kind, model: {} }, pages: [{ root: { children: [] } }] });
  for (const id of ["scene", "world", "proto", "sound"]) {
    assert.equal(canvasView(doc(id)), VIEWS[id]);
    assert.equal(naturalStudio(doc(id)), id);
    assert.deepEqual(editableStudios(doc(id)), [id]);
  }
  for (const kind of ["document", "sheet", "slides", "board", undefined]) assert.equal(canvasView(doc(kind)), VIEWS.office);
  assert.equal(canvasView(doc("something-new")), null);
  assert.equal(canvasView({ web: {}, pages: [{ root: { children: [] } }] }), null);
  assert.equal(canvasView(null), null);
});

test("a film has a time as soon as it has a clip; a moment is found by its clip", () => {
  const model = { ...emptyScene(), clips: { c1: { id: "c1", start: 4, dur: 6 } } };
  assert.equal(VIEWS.scene.span({}, { office: {} }, emptyScene()), null);
  assert.deepEqual(VIEWS.scene.span({}, { office: { view: { scene: { t: 5 } } } }, model), { from: 0, to: 10, at: 5 });
  assert.deepEqual(VIEWS.scene.find(model, ["x", "c1"]), { time: 5 });
});

test("a layer deep in a design leads to its screen", async () => {
  const node = (id, parent, page, ord) => ({ id, type: "frame", parent, page, ord, name: id });
  const model = { pages: { p1: { id: "p1", name: "One", ord: "a0" }, p2: { id: "p2", name: "Two", ord: "a1" } }, nodes: { a: node("a", null, "p1", "a0"), b: node("b", null, "p2", "a0"), inner: node("inner", "b", "p2", "a0") } };
  assert.deepEqual(ancestors(model, "inner"), ["b"]);
  assert.deepEqual(await VIEWS.proto.find(model, ["inner"]), { index: 1 });
  assert.deepEqual(VIEWS.proto.changed(model, { ...model, nodes: { ...model.nodes, a: { ...model.nodes.a, name: "x" } } }), ["a"]);
});
