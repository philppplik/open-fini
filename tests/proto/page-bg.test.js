// The transparent canvas of Proto pages: stored as a color with alpha 0, painted nowhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDocument } from "../../app/src/engine/proto/schema.js";
import { apply, applyAll } from "../../app/src/engine/proto/ops.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { backdrop, clearOf, isClear, isTranslucent, pageColor, solidOf } from "../../app/src/engine/proto/page-bg.js";
import { renderSvg, renderSvgSheet } from "../../app/src/engine/proto/svg.js";
import { imagePlan } from "../../app/src/proto/export-image.js";
import { describe, updateOps } from "../../app/src/proto/ai-ops.js";
import { exportCode } from "../../app/src/engine/proto/codegen/index.js";
import { exportPrototype } from "../../app/src/engine/proto/prototype-html.js";
import { lint } from "../../app/src/engine/proto/lint.js";

function design() {
  const m = emptyDocument();
  const page = Object.keys(m.pages)[0];
  const frame = (id, x, fills) => ({ op: "node.create", id, page, type: "frame", fields: { name: id, x, y: 0, w: { mode: "fixed", value: 100 }, h: { mode: "fixed", value: 80 }, fills } });
  const model = applyAll(m, [frame("open", 0, []), frame("filled", 150, [{ type: "solid", color: "#ff0000" }])]).model;
  return { model, page };
}

test("transparent is a color with alpha 0; undo and the switch bring the color back", () => {
  const { model, page } = design();
  const before = pageColor(model, page);
  const r = apply(model, { op: "page.update", id: page, set: { bg: "transparent" } });
  assert.equal(r.model.pages[page].bg, "#00000000");
  assert.ok(validate(r.model).ok, "older versions accept the value too");
  assert.equal(backdrop(r.model, page), null);
  assert.equal(pageColor(apply(r.model, r.inverse).model, page), before);
  assert.equal(clearOf("#e2e8f0"), "#e2e8f000");
  assert.equal(solidOf("#e2e8f000"), "#e2e8f0");
  assert.equal(solidOf("#00000000"), "#f4f4f5");
  assert.ok(isClear("#e2e8f000") && isTranslucent("#e2e8f080") && !isTranslucent("#e2e8f0") && !isTranslucent("#e2e8f0ff"));
  assert.equal(apply(model, { op: "page.create", name: "Two", bg: "transparent" }).model.pages[page].bg, model.pages[page].bg, "other pages stay");
});

test("a page background bound to a variable is resolved", () => {
  const { model, page } = design();
  const bound = { ...model, pages: { ...model.pages, [page]: { ...model.pages[page], bg: { $var: "gone" } } } };
  assert.equal(pageColor(bound, page), "#f4f4f5", "a missing variable falls back to the default");
});

test("pictures: the canvas is behind pages and unfilled frames, and nothing when it is transparent", () => {
  const { model, page } = design();
  const clear = apply(model, { op: "page.update", id: page, set: { bg: "transparent" } }).model;
  assert.deepEqual([imagePlan(model, { page }).w, imagePlan(model, { page }).h], [250, 80]);
  assert.equal(imagePlan(model, { page }).bg, pageColor(model, page));
  assert.equal(imagePlan(model, { ids: ["open"] }).bg, pageColor(model, page));
  assert.equal(imagePlan(model, { ids: ["filled"] }).bg, null, "a filled frame has its own background");
  for (const o of [{ page }, { ids: ["open"] }, { ids: ["filled"] }]) assert.equal(imagePlan(clear, o).bg, null);
});

test("SVG: one sheet with unique ids; no background rectangle when transparent", () => {
  const { model } = design();
  const parts = [{ id: "open", x: 0, y: 0 }, { id: "filled", x: 150, y: 0 }];
  const plain = renderSvgSheet(model, parts, { w: 250, h: 80, title: "a < b" }).svg;
  assert.equal((plain.match(/<rect/g) || []).length, 1, "only the filled frame");
  assert.match(plain, /<title>a &lt; b<\/title>/);
  assert.match(renderSvgSheet(model, parts, { w: 250, h: 80, background: "#112233" }).svg, /<rect width="250" height="80" fill="#112233"\/>/);
  const ids = [...plain.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!renderSvg(model, "open").svg.includes("<rect"));
});

test("code and prototype exports have no background rule for a transparent canvas", async () => {
  const { model, page } = design();
  const clear = apply(model, { op: "page.update", id: page, set: { bg: "transparent" } }).model;
  for (const format of ["html", "react", "tailwind"]) {
    const res = await exportCode(clear, { format, ids: ["open"] });
    for (const f of res.files) if (typeof f.text === "string") assert.doesNotMatch(f.text, /background(-color)?:(?!\s*(none|transparent))|\bbg-/, `${format}: ${f.path}`);
  }
  const html = (await exportPrototype(clear)).files[0].text;
  assert.match(html, /html\.is-clear,\.is-clear body\{background:transparent\}/);
  assert.match(html, /"bg":"#00000000"/);
});

test("the assistant sets and reads the background; contrast is not judged on a transparent canvas", () => {
  const { model, page } = design();
  const ops = updateOps(model, [{ id: page, set: { background: "transparent" } }]);
  assert.deepEqual(ops, [{ op: "page.update", id: page, set: { bg: "#00000000" } }]);
  assert.throws(() => updateOps(model, [{ id: page, set: { w: 10 } }]), /only name and background/);
  let clear = applyAll(model, ops).model;
  assert.match(describe(clear, { page }).pages[0], /transparent background/);
  const pale = { op: "node.create", page, type: "text", fields: { name: "Pale", x: 0, y: 200, text: { runs: [{ t: "Hello" }], style: { font: "Inter", color: "#f0f0f0", size: 14 } } } };
  const found = (m) => lint(m, { rules: ["contrast"] }).issues.filter((i) => i.rule === "contrast").length;
  assert.equal(found(apply(model, pale).model), 1);
  assert.equal(found(apply(clear, pale).model), 0);
});
