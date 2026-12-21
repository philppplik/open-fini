// The shared gradient model (engine/paint/gradient.js): sampling, expansion for plain renderers, stop editing, the
// rasterizer, display lists, SVG output and the document format.
import test from "node:test";
import assert from "node:assert/strict";
import { sampleGradient, expandStops, isPlainGradient, normalizeGradient, normalizeStops, addStop, reverseStops, distributeStops, spreadRange, MAX_EXPANDED } from "../../app/src/engine/paint/gradient.js";
import { renderGradient, gradientT, conicImage } from "../../app/src/engine/paint/gradient-raster.js";
import { paintFrom, ensurePaintEngines, gradientExtras } from "../../app/src/engine/dl.js";
import { displayListToSVGResult } from "../../app/src/engine/backends/svg.js";
import { createPDF } from "../../app/src/engine/backends/pdf.js";
import { migrateDocumentJson, writeVersion } from "../../app/src/core/ofini-migrate.js";
import { gradientHandles, dragGradientHandle, hitGradientHandle } from "../../app/src/ui/gradient-handles.js";

const S = (o, color, extra = {}) => ({ o, color, alpha: 1, ...extra });
const rb = { type: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [S(0, "#ff0000"), S(1, "#0000ff")] };
const near = (a, b, eps = 1) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= eps), `${a} ≈ ${b}`);

test("sampling: blend spaces, midpoints, easing, steps and spread", () => {
  near(sampleGradient(rb, 0.5).slice(0, 3), [127.5, 0, 127.5]);
  near(sampleGradient({ ...rb, space: "linear" }, 0.5).slice(0, 3), [188, 0, 188]);
  near(sampleGradient({ ...rb, space: "oklab" }, 0.5).slice(0, 3), [140, 83, 162]);
  for (const space of ["linear", "oklab"]) for (const t of [0, 1]) near(sampleGradient({ ...rb, space }, t), sampleGradient(rb, t));
  const mid = { ...rb, stops: [S(0, "#ff0000", { mid: 0.2 }), S(1, "#0000ff")] };
  near(sampleGradient(mid, 0.2).slice(0, 3), [127.5, 0, 127.5]);
  const eased = { ...rb, stops: [S(0, "#ff0000", { ease: "smooth" }), S(1, "#0000ff")] };
  assert.ok(sampleGradient(eased, 0.25)[2] < sampleGradient(rb, 0.25)[2]);
  const steps = { ...rb, steps: 3 };
  assert.deepEqual([0.1, 0.5, 0.9].map((t) => Math.round(sampleGradient(steps, t)[2])), [0, 128, 255]);
  near(sampleGradient({ ...rb, spread: "repeat" }, 1.25), sampleGradient(rb, 0.25));
  near(sampleGradient({ ...rb, spread: "reflect" }, 1.25), sampleGradient(rb, 0.75));
  near(sampleGradient({ ...rb, spread: "reflect" }, -0.25), sampleGradient(rb, 0.25));
});

test("a fade to transparent keeps its color (premultiplied blending)", () => {
  near(sampleGradient({ stops: [S(0, "#ff0000"), { o: 1, color: "#0000ff", alpha: 0 }] }, 0.5), [255, 0, 0, 0.5], 0.01);
});

test("plain gradients pass through with their CMYK values; extras expand", () => {
  assert.ok(isPlainGradient(rb));
  assert.equal(expandStops(rb), rb.stops);
  const steps = expandStops({ ...rb, steps: 4 });
  assert.equal(steps.length, 8);
  assert.equal(steps[1].o, steps[2].o);
  assert.notEqual(steps[1].color, steps[2].color);
  // expanded stops reproduce the ramp with linear blending
  const g = { ...rb, space: "oklab", stops: [S(0, "#ff0000", { mid: 0.3 }), S(0.6, "#00ff00"), S(1, "#0000ff")] };
  const flat = { stops: expandStops(g) };
  for (let t = 0; t <= 1; t += 0.05) near(sampleGradient(flat, t).slice(0, 3), sampleGradient(g, t).slice(0, 3), 8);
  const hard = expandStops({ space: "oklab", stops: [S(0, "#ff0000"), S(0.5, "#ff0000"), S(0.5, "#00ff00"), S(1, "#00ff00")] });
  assert.ok(hard.every((s) => (s.o < 0.5 ? s.color === "#ff0000" : s.o > 0.5 ? s.color === "#00ff00" : true)));
});

test("repeat covers the shape and stays bounded", () => {
  const p = { type: "linear", x0: 40, y0: 0, x1: 60, y1: 0 };
  assert.deepEqual(spreadRange(p, { x: 0, y: 0, w: 100, h: 10 }), [-2, 3]);
  const s = expandStops({ ...rb, spread: "repeat" }, -2, 3);
  assert.equal(s.length, 10);
  assert.ok(s.every((x, i) => i === 0 || x.o >= s[i - 1].o));
  assert.ok(expandStops({ ...rb, spread: "repeat", space: "oklab" }, -32, 32).length <= MAX_EXPANDED);
});

test("normalizing and editing stops", () => {
  const n = normalizeGradient({ type: "linear", steps: 1, spread: "pad", space: "nope", stops: [{ at: 2, color: "#0000ff80" }, { o: 0, color: "#fff" }] });
  assert.deepEqual(Object.keys(n).sort(), ["stops", "type"]);
  assert.deepEqual(n.stops.map((s) => [s.o, s.color, +s.alpha.toFixed(2)]), [[0, "#ffffff", 1], [1, "#0000ff", 0.5]]);
  assert.equal(normalizeStops([S(0.4, "#123456")]).length, 2);
  const a = addStop(rb, 0.5);
  assert.equal(a.index, 1);
  assert.equal(a.stops[1].color, "#800080");
  const g = { stops: [S(0, "#ff0000", { mid: 0.2 }), S(0.3, "#00ff00"), S(1, "#0000ff")] };
  const r = { stops: reverseStops(g.stops) };
  // (between a stop and its midpoint the curve is not symmetric, so the check uses stops, midpoints and plain parts)
  for (const t of [0, 0.06, 0.3, 0.5, 0.9]) near(sampleGradient(r, 1 - t), sampleGradient(g, t));
  assert.deepEqual(distributeStops(g.stops).map((s) => s.o), [0, 0.5, 1]);
});

test("the rasterizer: shapes, focal point and dithering", () => {
  const geo = { p0: [0, 0], p1: [10, 0] };
  assert.equal(gradientT("linear", geo)(15, 3), 1.5, "not clamped, so spread can repeat it");
  assert.equal(gradientT("reflected", geo)(-5, 3), 0.5);
  assert.equal(gradientT("radial", geo)(0, 5), 0.5);
  assert.equal(gradientT("conic", geo)(0, 5), 0.25);
  const f = gradientT("radial", { ...geo, focal: [5, 0] });
  assert.ok(Math.abs(f(5, 0)) < 1e-9 && Math.abs(f(10, 0) - 1) < 1e-9 && Math.abs(f(-10, 0) - 1) < 1e-9);
  const slow = { stops: [S(0, "#404040"), S(1, "#444444")] };
  const o = { width: 256, height: 8, shape: "linear", geo: { p0: [0, 0], p1: [256, 0] } };
  const plain = renderGradient(slow, o).data;
  const dith = renderGradient(slow, { ...o, dither: true }).data;
  const column = (d, x) => new Set(Array.from({ length: 8 }, (_, y) => d[(y * 256 + x) * 4])).size;
  assert.equal(column(plain, 30), 1);
  assert.ok(column(dith, 30) > 1);
  assert.ok(dith.filter((_, i) => i % 4 === 3).every((a) => a === 255), "opaque stays opaque");
});

const box = { x: 0, y: 0, w: 100, h: 50 };
const list = (fill, stroke = null) => ({ width: 100, height: 50, items: [{ t: "path", d: [["M", 0, 0], ["L", 100, 0], ["L", 100, 50], ["Z"]], rule: "nonzero", fill, stroke, m: [1, 0, 0, 1, 0, 0] }] });

test("SVG: hard steps, repeats and a conic image for fills and strokes", async () => {
  await ensurePaintEngines();
  const steps = displayListToSVGResult(list(paintFrom({ ...rb, steps: 3 }, box))).svg;
  assert.equal((steps.match(/<stop /g) || []).length, 6);
  const rep = paintFrom({ ...rb, x1: 0.25, spread: "repeat" }, box);
  assert.ok(rep.x0 === 0 && rep.x1 === 100 && rep.stops.length === 8);
  const conic = paintFrom({ type: "conic", cx: 0.5, cy: 0.5, angle: 0, stops: rb.stops }, box);
  const img = conicImage(conic);
  assert.deepEqual([img.x, img.y, img.w, img.h], [0, 0, 100, 50]);
  const at = (x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
  near(at(img.width - 1, img.height / 2 + 1), [254, 0, 1], 3);
  near(at(0, img.height / 2), [127, 0, 128], 3);
  const conicImageHook = (p) => ({ href: "data:image/png;base64,AAAA", ...conicImage(p), width: undefined, data: undefined });
  const r = displayListToSVGResult(list(conic, { paint: conic, width: 2, cap: "butt", join: "miter", miterLimit: 4 }), { conicImage: conicImageHook });
  assert.match(r.svg, /<pattern id="cg1"[^>]*width="100" height="50"><image /);
  assert.match(r.svg, /fill="url\(#cg1\)"/);
  assert.match(r.svg, /stroke="url\(#cg2\)"/);
  assert.match(displayListToSVGResult(list(conic)).svg, /fill="#0000ff"/, "without a renderer: a stop color");
});

test("PDF: steps become a stitched shading", async () => {
  await ensurePaintEngines();
  const bytes = createPDF([list(paintFrom({ ...rb, steps: 3 }, box))]);
  const text = Buffer.from(bytes).toString("latin1");
  assert.match(text, /\/ShadingType 2/);
  assert.match(text, /\/FunctionType 3/);
});

test("documents: only gradients with extras need format 4, older stops are tidied", () => {
  const doc = (fill, stroke) => ({ format: "openfini", version: 3, pages: [{ root: { type: "group", children: [{ type: "rect", fill, stroke }] } }] });
  assert.equal(writeVersion(doc(rb)), 1);
  for (const x of [{ steps: 4 }, { spread: "reflect" }, { space: "oklab" }]) {
    assert.equal(writeVersion(doc({ ...rb, ...x })), 4);
    assert.equal(writeVersion(doc(null, { fill: { ...rb, ...x } })), 4);
    assert.ok(gradientExtras({ ...rb, ...x }));
  }
  assert.equal(writeVersion(doc({ ...rb, stops: [S(0, "#000000", { mid: 0.3 }), S(1, "#ffffff")] })), 4);
  const { json } = migrateDocumentJson(doc({ type: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ offset: 1, color: "#fff" }, { at: 0, color: "#000" }] }, { fill: { ...rb } }));
  const n = json.pages[0].root.children[0];
  assert.deepEqual(n.fill.stops, [{ color: "#000", o: 0, alpha: 1 }, { color: "#fff", o: 1, alpha: 1 }]);
  assert.deepEqual(n.stroke.fill, rb);
});

test("canvas handles: positions, dragging and the focal point", () => {
  const M = { toPage: (u, v) => [u * 200, v * 100], box: { w: 200, h: 100 } };
  const f = { type: "radial", cx: 0.5, cy: 0.5, r: 0.25, fx: 0.5, fy: 0.5, stops: [S(0, "#000000"), S(0.5, "#ff0000"), S(1, "#ffffff")] };
  const hs = gradientHandles(f, M);
  assert.deepEqual(hs.find((x) => x.id === "r").p, [150, 50]);
  assert.equal(hitGradientHandle(hs, 100, 50, 5), "c", "the center wins where the focal point sits on it");
  assert.equal(hitGradientHandle(hs, 100, 50, 5, { focal: true }), "f");
  dragGradientHandle(f, "f", 0.9, 0.5, M);
  assert.ok(Math.abs((f.fx - 0.5) * 200 - 49) < 1e-6, "the focal point stays inside the circle");
  dragGradientHandle(f, "s1", 0.6, 0.5, M);
  assert.ok(Math.abs(f.stops[1].o - 0.4) < 1e-9);
  const c = { type: "conic", cx: 0.5, cy: 0.5, angle: 0, stops: rb.stops };
  dragGradientHandle(c, "a", 0.75, 1, M);
  assert.ok(Math.abs(c.angle - Math.PI / 4) < 1e-9, "angles are measured in document units, not in the unit box");
});
