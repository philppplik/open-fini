// Vector operations of the Proto Studio (docs/proto-studio.md ▸ Vectors): derived path data, boolean groups, flatten,
// outline stroke, path functions, SVG out and back, code export and the assistant's shapes.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDocument, NODE_TYPES } from "../../app/src/engine/proto/schema.js";
import { apply } from "../../app/src/engine/proto/ops.js";
import * as V from "../../app/src/proto/tools/vector.js";
import { selectionSvg } from "../../app/src/proto/tools/svg-out.js";
import { createResolver } from "../../app/src/engine/proto/resolve.js";
import { treeCss } from "../../app/src/engine/proto/css.js";
import { entriesFor, planPatch } from "../../app/src/proto/patch.js";
import { applyPlan } from "../../app/src/proto/view.js";
import { exportCode, textFiles } from "../../app/src/engine/proto/codegen/index.js";
import { importSvg } from "../../app/src/engine/proto/import/svg.js";
import { createOps } from "../../app/src/proto/ai-ops.js";
import { pencilNet } from "../../app/src/proto/tools/pen.js";
import { LIBRARY } from "../../app/src/proto/tools/shape-library.js";
import { normShape } from "../../app/src/engine/vector/shapes.js";
import { svgDToPath, pathBBox } from "../../app/src/engine/vector/path.js";
import { setPointProps, movePoints } from "../../app/src/engine/vector/network.js";

const fx = (value) => ({ mode: "fixed", value });
const rect = (id, x, y, w, h, extra = {}) => ({ op: "node.create", type: "rect", id, page: "p1", parent: null, fields: { name: id, x, y, w: fx(w), h: fx(h), fills: [{ type: "solid", color: "#ff0000" }], ...extra } });
function base(...ops) {
  let m = emptyDocument();
  const page = Object.keys(m.pages)[0];
  for (const op of ops) m = apply(m, { ...op, page }).model;
  return m;
}
/** Applies and checks that undo restores the exact model. */
function run(m, op) {
  assert.ok(op, "operation expected");
  const r = apply(m, op);
  assert.deepEqual(apply(r.model, r.inverse).model.nodes, m.nodes, "undo restores the layers");
  return r;
}
const two = () => base(rect("a", 0, 0, 100, 100), rect("b", 50, 50, 100, 100));

test("boolean group: live, changes with its operands and operation", () => {
  assert.ok(NODE_TYPES.includes("boolean"));
  const r = run(two(), V.booleanOp(two(), ["b", "a"], "union"));
  const id = r.ids.find((x) => r.model.nodes[x]?.type === "boolean");
  const g = r.model.nodes[id];
  assert.equal(g.bool, "union");
  assert.deepEqual([g.x, g.y, g.w.value, g.h.value], [0, 0, 150, 150]);
  const sub = run(r.model, V.booleanOp(r.model, [id], "intersect"));
  // the box spans the operands; the path is the result
  const b = pathBBox(svgDToPath(sub.model.nodes[id].d));
  assert.deepEqual([sub.model.nodes[id].w.value, b.x, b.w], [150, 50, 50]);
  // moving an operand moves the result; the picture stays where it is
  const moved = run(r.model, { op: "node.update", id: "b", set: { x: 100 } });
  assert.equal(moved.model.nodes[id].w.value, 200);
  assert.equal(V.booleanOp(two(), ["a"], "union"), null);
  assert.equal(V.booleanOp(two(), ["a", "b"], "nope"), null);
});

test("flatten and rectangles as networks", () => {
  const m = two();
  const g = apply(m, V.booleanOp(m, ["a", "b"], "subtract"));
  const id = g.ids.find((x) => g.model.nodes[x]?.type === "boolean");
  const f = run(g.model, V.flattenOp(g.model, [id]));
  const v = Object.values(f.model.nodes);
  assert.equal(v.length, 1);
  assert.equal(v[0].type, "vector");
  assert.equal(v[0].net.pts.length, 6);
  const c = run(m, V.toVectorOp(m, "a"));
  assert.equal(c.model.nodes.a.type, "vector");
  assert.equal(c.model.nodes.a.net.pts.length, 4);
  // an edited network changes box and path data; the other points stay in place
  const e = run(c.model, V.netUpdate(c.model, "a", movePoints(c.model.nodes.a.net, [0], -20, 0)));
  assert.deepEqual([e.model.nodes.a.x, e.model.nodes.a.w.value], [-20, 120]);
  const rr = run(c.model, V.netUpdate(c.model, "a", setPointProps(c.model.nodes.a.net, [0], { r: 10 })));
  assert.match(rr.model.nodes.a.d, /C/);
});

test("outline stroke, offset, simplify, smooth, reverse, pixel grid", async () => {
  const m = base(rect("a", 10.4, 0, 100, 100, { fills: [], strokes: [{ color: "#00ff00", w: 10, align: "inside" }] }));
  const o = run(m, V.outlineStrokeOp(m, ["a"]));
  const v = Object.values(o.model.nodes)[0];
  assert.equal(v.type, "vector");
  assert.deepEqual([v.w.value, v.fills[0].color, v.net.pts.length], [100, "#00ff00", 8]);
  for (const [fn, args] of [["offset", { distance: 5 }], ["simplify", { tolerance: 1 }], ["smooth"], ["reverse"], ["pixel"]]) {
    const r = run(m, await V.pathFnOp(m, ["a"], fn, args));
    assert.equal(r.model.nodes.a.type, "vector", fn);
    if (fn === "offset") assert.deepEqual([r.model.nodes.a.x, r.model.nodes.a.w.value], [5.4, 110]);
    if (fn === "pixel") assert.equal(r.model.nodes.a.x, 10);
  }
  assert.equal(await V.pathFnOp(m, ["a"], "offset", { distance: -80 }), null);
  const b = two();
  const g = apply(b, V.booleanOp(b, ["a", "b"], "union"));
  const id = g.ids.find((x) => g.model.nodes[x]?.type === "boolean");
  const r = run(g.model, await V.pathFnOp(g.model, [id], "offset", { distance: 10 }));
  const n = Object.values(r.model.nodes);
  assert.deepEqual([n.length, n[0].x, n[0].w.value], [1, -10, 170]);
});

test("copy as SVG and paste it back", () => {
  const m = base(rect("a", 10, 20, 100, 50), { op: "node.create", type: "ellipse", id: "e", parent: null, fields: { x: 150, y: 20, w: fx(40), h: fx(40), fills: [{ type: "solid", color: "#0000ff" }], strokes: [{ color: "#111111", w: 2, align: "center", cap: "round", join: "bevel", dash: [4, 2] }] } });
  const svg = selectionSvg(m, ["a", "e"]);
  assert.match(svg, /^<svg xmlns/);
  assert.match(svg, /stroke-linejoin="bevel"/);
  assert.ok(!/var\(|NaN|undefined/.test(svg));
  assert.equal(selectionSvg(base(), []), null);
  const m2 = emptyDocument();
  const { ops } = importSvg(svg, { model: m2 });
  const back = Object.values(apply(m2, { op: "batch", ops }).model.nodes);
  const e = back.find((n) => n.strokes?.length);
  assert.deepEqual([e.strokes[0].cap, e.strokes[0].join, e.strokes[0].w, e.strokes[0].dash], ["round", "bevel", 2, [4, 2]]);
  assert.ok(back.some((n) => n.w?.value === 100 && n.h?.value === 50));
});

test("every library entry and assistant shape becomes a drawn vector", () => {
  for (const e of LIBRARY) {
    const f = V.shapeFields(e.shape.kind, e.shape);
    assert.deepEqual(f.shape, normShape(e.shape), e.name);
  }
  const m = emptyDocument();
  const specs = [{ type: "star", points: 7, ratio: 0.4 }, { type: "arc", start: 0, sweep: 180, ratio: 0.5, w: 80, h: 80 }, { type: "donut" }, { type: "arrow", variant: "left" }, { type: "corners", corners: [{ t: "cut", r: 8 }, { t: "round", r: 8 }, { t: "notch", r: 8 }, { t: "square", r: 0 }] }, { type: "boolean", bool: "subtract", w: 100, h: 100, children: [{ type: "rect", x: 0, y: 0, w: 100, h: 100 }, { type: "ellipse", x: 50, y: 50, w: 100, h: 100 }] }];
  const { ops, ids } = createOps(m, specs, { page: Object.keys(m.pages)[0] });
  const r = run(m, { op: "batch", ops });
  const n = r.model.nodes;
  assert.equal(n[ids[0]].shape.points, 7);
  assert.equal(n[ids[0]].type, "vector");
  assert.equal(n[ids[3]].shape.variant, "left");
  for (const id of ids.slice(0, 5)) {
    const b = pathBBox(svgDToPath(n[id].d));
    assert.ok(Math.abs(b.w - n[id].w.value) < 0.6, n[id].name);
  }
  const g = Object.values(n).find((x) => x.type === "boolean");
  assert.ok(g.d ? g.d.length > 10 : g.w.value === 100);
});

test("a pencil stroke becomes a few smooth points", () => {
  const pts = Array.from({ length: 80 }, (_, i) => [i * 2, Math.sin(i / 10) * 30]);
  const net = pencilNet(pts, false, 2);
  assert.ok(net.pts.length < 12 && net.segs.length === net.pts.length - 1);
});

test("the canvas keeps a boolean group's drawing next to its operands", () => {
  // just enough DOM for applyPlan
  const place = (parent, el, at) => {
    el.remove();
    parent.children.splice(at, 0, el);
    el.parent = parent;
  };
  class El {
    constructor(ns) {
      this.namespaceURI = ns;
      this.children = [];
      this.attrs = {};
      this.style = { setProperty() {}, removeProperty() {} };
    }
    get firstElementChild() {
      return this.children[0] || null;
    }
    setAttribute(k, v) {
      this.attrs[k] = v;
    }
    remove() {
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    }
    insertBefore(el, ref) {
      el.remove();
      place(this, el, ref ? this.children.indexOf(ref) : this.children.length);
    }
    append(el) {
      el.remove();
      place(this, el, this.children.length);
    }
    prepend(el) {
      place(this, el, 0);
    }
    replaceChildren(...list) {
      for (const c of [...this.children]) c.remove();
      for (const c of list) place(this, c, this.children.length);
    }
  }
  const before = globalThis.document;
  globalThis.document = { createElement: () => new El("html"), createElementNS: (ns) => new El(ns) };
  try {
    const m = two();
    const g = apply(m, V.booleanOp(m, ["a", "b"], "union")).model;
    const id = Object.values(g.nodes).find((n) => n.type === "boolean").id;
    const entries = (model) => {
      const resolver = createResolver(model);
      const tree = resolver.tree(id);
      return entriesFor(tree, treeCss(tree, { resolver, model }));
    };
    const rec = { els: new Map(), content: new El("html") };
    applyPlan(rec, planPatch(null, entries(g)));
    const root = rec.content.children[0];
    const path = () => root.children[0].children[0].attrs.d;
    assert.equal(root.children.length, 3);
    assert.equal(path(), g.nodes[id].d);
    const next = apply(g, V.booleanOp(g, [id], "subtract")).model;
    applyPlan(rec, planPatch(entries(g), entries(next)));
    assert.equal(root.children.length, 3);
    assert.equal(path(), next.nodes[id].d);
  } finally {
    globalThis.document = before;
  }
});

const RAMP = [{ at: 0, color: "#ff0000" }, { at: 1, color: "#0000ff" }];
const D = "M0 0L100 0L50 80Z";
const vectorWith = (fill) => {
  const m = base({ ...rect("v", 0, 0, 100, 80, { d: D, fills: [{ type: "solid", color: "#ffffff" }, fill] }), type: "vector" });
  return { m, svg: treeCss(createResolver(m).tree("v"), { model: m }).get("v").svg };
};

test("gradient fills on vectors: the CSS paint of other layers, clipped to the path", async () => {
  const cases = [
    [{ type: "linear", angle: 90, stops: RAMP }, "linear-gradient(90deg, #ff0000 0%, #0000ff 100%)"],
    [{ type: "conic", angle: 45, stops: RAMP }, "conic-gradient(from 45deg at 50% 50%, #ff0000 0%, #0000ff 100%)"],
    [{ type: "linear", angle: 90, steps: 2, stops: RAMP }, "linear-gradient(90deg, #ff0000 0%, #ff0000 50%, #0000ff 50%, #0000ff 100%)"],
  ];
  for (const [fill, css] of cases) {
    const { m, svg } = vectorWith(fill);
    assert.equal(svg.fill, "none");
    const paint = Object.fromEntries(svg.paint);
    assert.equal(paint["background-image"], css);
    assert.equal(paint["background-color"], "#ffffff", "the solid fill below stays");
    assert.equal(paint["clip-path"], `path(nonzero, "${D}")`);
    const html = textFiles(await exportCode(m, { format: "html", ids: ["v"] })).map((f) => f.text).join("\n");
    assert.ok(html.includes("<foreignObject") && html.includes(css), "HTML export");
  }
  const { svg } = vectorWith({ type: "solid", color: "#00ff00" });
  assert.equal(svg.fill, "#00ff00");
  assert.equal(svg.paint, undefined, "solid fills stay plain SVG");
});

test("gradient fills on boolean groups", () => {
  const m = two();
  const r = run(m, V.booleanOp(m, ["a", "b"], "union"));
  const id = r.ids.find((x) => r.model.nodes[x]?.type === "boolean");
  const g = run(r.model, { op: "node.update", id, set: { fills: [{ type: "linear", angle: 90, stops: RAMP }] } }).model;
  const { svg } = treeCss(createResolver(g).tree(id), { model: g }).get(id);
  assert.match(Object.fromEntries(svg.paint)["background-image"], /^linear-gradient\(90deg/);
  assert.match(selectionSvg(g, [id]), /<linearGradient [^>]*x1="0" y1="75" x2="150" y2="75"/);
});

test("Copy as SVG writes gradients other programs can read", () => {
  const out = (f) => selectionSvg(vectorWith(f).m, ["v"]);
  const lin = out({ type: "linear", angle: 90, spread: "repeat", period: 0.5, opacity: 0.5, stops: RAMP });
  assert.match(lin, /<linearGradient id="(g\w+)" gradientUnits="userSpaceOnUse" x1="0" y1="40" x2="50" y2="40" spreadMethod="repeat"><stop offset="0" stop-color="#ff0000"\/><stop offset="1" stop-color="#0000ff"\/><\/linearGradient><\/defs><path [^>]*fill="url\(#\1\)" fill-opacity="0.5"/);
  assert.equal(out({ type: "linear", angle: 90, steps: 2, stops: RAMP }).match(/<stop /g).length, 4);
  const conic = out({ type: "conic", stops: RAMP });
  assert.match(conic, /<clipPath id="(g\w+)">.*<g clip-path="url\(#\1\)">/);
  for (const s of [lin, conic]) assert.ok(!/foreignObject|NaN|undefined/.test(s));
});
