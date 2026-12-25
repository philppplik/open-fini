// Presentation app: the look of objects (gradients, crop, masks, shapes, effects) and operations on several objects.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/office/slides/model.js";
import * as L from "../../app/src/office/slides/look.js";
import * as O from "../../app/src/office/slides/objects.js";
import { snapMove, snapResize } from "../../app/src/office/slides/guides.js";

const deckWith = (...els) => {
  let deck = M.createDeck({ template: "blank" });
  const slide = deck.slides[0].id;
  const ids = els.map((e) => {
    const r = M.addElement(deck, slide, { type: "shape", shape: "rect", w: 100, h: 50, ...e });
    deck = r.deck;
    return r.id;
  });
  return { deck, slide, ids, el: (d, i) => M.slideById(d, slide).elements.find((e) => e.id === ids[i]) };
};

test("look: every shape stays inside its box and hostile values are dropped", () => {
  for (const s of L.SHAPES) for (const [w, h] of [[200, 100], [60, 240], [1, 1]]) {
    const d = L.shapePath(s, w, h);
    assert.ok(d.length > 1, s);
    for (const [, ...v] of d) v.forEach((n, i) => assert.ok(n >= -0.01 && n <= (i % 2 ? h : w) + 0.01, `${s} ${w}x${h}: ${n}`));
  }
  const e = M.normElement({ type: "shape", shape: "path", path: { d: "M0 0L1 1<script>", w: 1, h: 1 }, gradient: { stops: [{ at: 0, color: "url(x)" }, { at: 1, color: "#fff" }] }, opacity: 7, dash: "x", shadow: { alpha: 0 } });
  assert.equal(e.shape, "rect");
  for (const k of ["path", "gradient", "opacity", "dash", "shadow"]) assert.equal(e[k], undefined, k);
  assert.deepEqual(L.parsePath("M0 0 10 0L10 10Z"), [["M", 0, 0], ["L", 10, 0], ["L", 10, 10], ["Z"]]);
});

test("look: gradients, crop and cover", () => {
  const g = L.normGradient({ angle: -90, stops: [{ at: 1, color: "#FF0000" }, { at: 0, color: "#0000ff" }] });
  assert.equal(g.angle, 270);
  assert.deepEqual(g.stops.map((s) => s.color), ["#0000ff", "#ff0000"]);
  const line = L.gradientLine({ type: "linear", angle: 90 }, 100, 40);
  assert.deepEqual(Object.values(line).map((v) => Math.round(v) + 0), [50, 0, 50, 40]);
  assert.equal(L.gradientCss({ ...g, angle: 0 }), "linear-gradient(90deg, #0000ff 0%, #ff0000 100%)");
  assert.equal(L.normCrop({ l: 0.6, r: 0.6 }), null);
  const c = L.coverCrop(200, 100, 100, 100);
  assert.deepEqual(c, { l: 0.25, t: 0, r: 0.25, b: 0 });
  assert.deepEqual(L.cropBox({ w: 100, h: 100, crop: c }), { x: -50, y: 0, w: 200, h: 100 });
});

test("groups are picked, aligned and copied as one", () => {
  const { deck, slide, ids, el } = deckWith({ x: 10, y: 10 }, { x: 300, y: 80 }, { x: 150, y: 40 });
  const g = O.group(deck, slide, [ids[0], ids[2]]);
  const s = M.slideById(g.deck, slide);
  assert.deepEqual(O.withGroups(s, [ids[0]]).sort(), [ids[0], ids[2]].sort());
  const a = O.align(g.deck, slide, O.withGroups(s, [ids[0]]), "left");
  assert.equal(el(a, 0).x, 0, "a single group goes to the slide's edge");
  assert.equal(el(a, 2).x, 140, "and keeps its inner distances");
  const d = M.duplicateElements(g.deck, slide, [ids[0], ids[2]]);
  const copies = M.slideById(d.deck, slide).elements.filter((e) => d.ids.includes(e.id));
  assert.equal(copies[0].group, copies[1].group);
  assert.notEqual(copies[0].group, g.group);
  assert.ok(M.slideById(O.ungroup(g.deck, slide, [ids[0]]), slide).elements.every((e) => !e.group));
});

test("distribute gives equal gaps, resizeTo scales text only with a corner", () => {
  const { deck, slide, ids, el } = deckWith({ x: 0 }, { x: 110 }, { x: 400, w: 200 });
  const d = O.distribute(deck, slide, ids, "horizontal");
  assert.deepEqual([0, 1, 2].map((i) => el(d, i).x), [0, 200, 400]);
  const els = M.slideById(deck, slide).elements.filter((e) => ids.includes(e.id));
  const from = M.bounds(els);
  assert.equal(O.resizeTo(els, from, { ...from, w: from.w * 2, h: from.h * 2 }).get(ids[0]).style.size, els[0].style.size * 2);
  assert.equal(O.resizeTo(els, from, { ...from, w: from.w * 2 }).get(ids[0]).style, undefined);
});

test("the format painter carries the look, not content or place", () => {
  const { deck, slide, ids, el } = deckWith({ x: 0, fill: "#ff0000", opacity: 0.5, style: { size: 40, bold: true } }, { x: 200, text: "Keep" });
  const d = O.applyFormat(deck, slide, [ids[1]], O.takeFormat(el(deck, 0)));
  const e = el(d, 1);
  assert.deepEqual([e.fill, e.opacity, e.style.size, e.style.bold, e.text, e.x], ["#ff0000", 0.5, 40, true, "Keep", 200]);
  assert.equal(el(O.applyFormat(d, slide, [ids[1]], O.takeFormat(M.normElement({ type: "shape" }))), 1).opacity, undefined, "effects are taken off again");
});

test("a new theme recolors objects in the old theme's colors, other colors stay", () => {
  const { deck, slide, ids, el } = deckWith({ fill: M.createDeck({}).theme.accent }, { fill: "#123456" });
  const to = M.THEMES.find((t) => t.accent !== deck.theme.accent);
  const d = M.applyTheme(deck, to.id);
  assert.equal(el(d, 0).fill, to.accent);
  assert.equal(el(d, 1).fill, "#123456");
});

test("pictures: a side handle crops instead of distorting, crop mode keeps the picture in place", () => {
  const e = M.normElement({ type: "image", media: "m", x: 0, y: 0, w: 200, h: 100 }); // a 400×200 picture
  const c = L.refitCrop(e, 400, 200, 100, 100);
  assert.deepEqual(c, { l: 0.25, t: 0, r: 0.25, b: 0 });
  assert.equal(L.refitCrop({ ...e, w: 100, h: 100, crop: c }, 400, 200, 200, 100), null, "and back again");
  assert.deepEqual(L.refitCrop(e, 400, 200, 400, 100), { l: 0, t: 0.25, r: 0, b: 0.25 }, "it grows when there is no more picture");
  assert.deepEqual(L.cropSides(e, { L: 50 }), { l: 0.25, t: 0, r: 0, b: 0 });
  assert.deepEqual(L.cropSides({ ...e, flipH: true }, { L: 50 }), { l: 0, t: 0, r: 0.25, b: 0 });
  assert.deepEqual(L.cropShift({ ...e, w: 100, crop: c }, 500, 0), { l: 0, t: 0, r: 0.5, b: 0 }, "it cannot leave its frame");
});

test("smart guides: edges, centers and equal spacing", () => {
  const slide = { w: 960, h: 540 };
  const a = { x: 100, y: 100, w: 100, h: 50 }, b = { x: 240, y: 100, w: 100, h: 50 };
  const s = snapMove({ x: 377, y: 113, w: 90, h: 50 }, [a, b], slide, 6);
  assert.deepEqual([s.dx, s.dy], [3, 0], "beside two objects with a gap of 40");
  assert.deepEqual(s.gaps.map((g) => g.value), [40, 40]);
  const mid = snapMove({ x: 202, y: 110, w: 37, h: 20 }, [a, b], slide, 6);
  assert.deepEqual(mid.gaps.length ? mid.gaps[0].value === mid.gaps[1].value : mid.guides.length > 0, true);
  const r = snapResize({ x: 100, y: 300, w: 137, h: 50 }, "e", [a, b], slide, 6);
  assert.equal(r.dx, 3);
  assert.equal(r.guides[0].v, 240);
});
