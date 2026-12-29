import test from "node:test";
import assert from "node:assert/strict";
import { MINIMAL_MENUS, isMinimalMenubar, menuVisible, pixelItems } from "../../app/src/ui/menubar-select.js";

const E = (label, studios) => ({ label, studios });

test("start page: only File, View, Studio, Help", () => {
  const s = { doc: null, studio: "vector" };
  assert.ok(isMinimalMenubar(s));
  const menus = [E("File"), E("Edit", ["vector"]), E("Layer", ["vector"]), E("View", ["vector"]), E("View", ["code"]), E("Studio"), E("Help")];
  assert.deepEqual(menus.filter((m) => menuVisible(m, s)).map((m) => m.label), ["File", "View", "Studio", "Help"]);
  assert.deepEqual([...MINIMAL_MENUS], ["File", "View", "Studio", "Help"]);
});

test("a document restores the full menus; Vibe keeps its own", () => {
  assert.ok(menuVisible(E("Edit", ["vector"]), { doc: {}, studio: "vector" }));
  assert.ok(!menuVisible(E("Edit", ["vector"]), { doc: {}, studio: "code" }));
  assert.ok(!isMinimalMenubar({ doc: null, studio: "vibe" }));
  assert.ok(menuVisible(E("Edit", ["vibe"]), { doc: null, studio: "vibe" }));
});

test("Pixel leaves Layout and Vector commands out until a document has such objects", () => {
  const items = ["layer.addMask", "-", "bool.union", "shape.trace", { label: "Path", items: ["shape.offset", "-", "shape.smooth"] }, { label: "Master Pages", items: ["doc.addMaster", "layout.applyMaster"] }, "doc.addPage", "text.insertDate", "text.outlines", "layout.linkFrames", "layout.insertTable", { dynamic: "filters" }];
  const flat = (state) => pixelItems(items, state).map((i) => i.label || i.dynamic || i).filter((i) => i !== "-");
  assert.deepEqual(flat({ paged: false, types: ["pixel"] }), ["layer.addMask", "shape.trace", "filters"]);
  assert.deepEqual(flat({ paged: true, types: [] }), ["layer.addMask", "shape.trace", "Master Pages", "doc.addPage", "text.insertDate", "filters"]);
  assert.deepEqual(flat({ paged: false, types: ["path"] }), ["layer.addMask", "bool.union", "shape.trace", "Path", "filters"]);
  assert.deepEqual(flat({ paged: false, types: ["text", "table"] }), ["layer.addMask", "bool.union", "shape.trace", "Path", "text.outlines", "layout.linkFrames", "layout.insertTable", "filters"]);
});
