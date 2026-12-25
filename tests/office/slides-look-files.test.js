// The look of slides in PowerPoint and OpenDocument files: what each format can hold comes back.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/office/slides/model.js";
import { SHAPES, MASKS } from "../../app/src/office/slides/look.js";
import { readPptx, writePptx } from "../../app/src/office/slides/pptx.js";
import { readOdp, writeOdp } from "../../app/src/office/slides/odp.js";
import { readZip, writeZip } from "../../app/src/engine/office/zip.js";

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const linear = { type: "linear", angle: 45, stops: [{ at: 0, color: "#ff0000" }, { at: 0.5, color: "#00ff00" }, { at: 1, color: "#0000ff" }] };
const radial = { type: "radial", angle: 90, stops: [{ at: 0, color: "#ffffff" }, { at: 1, color: "#222222" }] };
const box = { x: 100, y: 80, w: 200, h: 120 };
const deckOf = (slides) => M.normalizeDeck({ size: { w: 960, h: 540 }, theme: { id: "office" }, media: { pic: { id: "pic", mime: "image/png", name: "a.png", w: 400, h: 200, bytes: PNG } }, slides });
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not ${b}`);
const FORMATS = { pptx: (d) => readPptx(writePptx(M.exportDeck(d))), odp: (d) => readOdp(writeOdp(M.exportDeck(d))) };
const partOf = (bytes, name) => new TextDecoder().decode(readZip(bytes).entries[name]);

for (const [format, trip] of Object.entries(FORMATS)) {
  test(`${format}: every shape keeps its kind and place`, () => {
    const closed = SHAPES.filter((s) => s !== "path" && s !== "line");
    const d = deckOf([{ elements: closed.map((shape, i) => ({ type: "shape", shape, ...box, x: i * 20, fill: "#336699", rot: shape === "speech" ? 30 : 0 })) }]);
    const back = trip(d).slides[0].elements;
    assert.deepEqual(back.map((e) => e.shape), closed);
    back.forEach((e, i) => {
      for (const k of ["x", "y", "w", "h"]) near(e[k], d.slides[0].elements[i][k], 1.01, `${closed[i]} ${k}`);
    });
  });

  test(`${format}: gradients, shadows, transparency, dashes, arrowheads and freeforms`, () => {
    const d = deckOf([{ background: { gradient: linear }, elements: [
      { type: "shape", ...box, gradient: linear, shadow: { x: 0, y: 6, blur: 20, alpha: 0.4 }, stroke: "#112233", strokeWidth: 4, dash: "dash" },
      { type: "shape", shape: "ellipse", ...box, gradient: radial, opacity: 0.5 },
      { type: "shape", shape: "line", ...box, stroke: "#112233", strokeWidth: 3, dash: "dot", ends: "both" },
      { type: "shape", shape: "path", ...box, fill: "#aa0000", path: { d: "M0 0L24 0L24 12C24 20 12 24 0 24Z", w: 24, h: 24 } },
    ] }, { background: { gradient: radial }, elements: [] }]);
    const round = trip(deckOf([{ elements: [{ type: "shape", shape: "roundRect", radius: 0.07, ...box, fill: "#aa0000" }] }])).slides[0].elements[0];
    assert.deepEqual([round.shape, round.radius], ["roundRect", 0.07]);
    const back = trip(d);
    const [a, b, line, path] = back.slides[0].elements;
    assert.deepEqual(back.slides[0].background.gradient, linear);
    assert.deepEqual(back.slides[1].background.gradient, radial);
    assert.deepEqual(a.gradient, linear);
    near(a.shadow.y, 6, 0.1, "shadow");
    near(a.shadow.blur, 20, 0.1, "blur");
    assert.equal(a.shadow.alpha, 0.4);
    assert.equal(a.dash, "dash");
    assert.equal(a.stroke, "#112233");
    assert.deepEqual([b.gradient, b.opacity], [radial, 0.5]);
    assert.deepEqual([line.shape, line.dash, line.ends], ["line", "dot", "both"]);
    assert.equal(path.shape, "path");
    near(path.path.w / path.path.h, format === "odp" ? 200 / 120 : 1, 0.01, "box of the outline");
    assert.equal(path.path.d.match(/[MLCZ]/g).join(""), "MLLCZ");
  });

  test(`${format}: crops, mirrored pictures, groups and turned objects`, () => {
    const d = deckOf([{ elements: [
      { type: "image", media: "pic", ...box, crop: { l: 0.1, t: 0.2, r: 0.3, b: 0 }, stroke: "#ff0000", strokeWidth: 3, flipH: true, opacity: 0.6 },
      { type: "shape", ...box, fill: "#336699", rot: 30, group: "g1" }, { type: "text", ...box, x: 400, text: "in a group", group: "g1" },
      { type: "text", ...box, text: "alone" },
    ] }]);
    const [pic, a, b, c] = trip(d).slides[0].elements;
    if (format === "pptx") assert.deepEqual(pic.crop, d.slides[0].elements[0].crop);
    assert.deepEqual([pic.stroke, pic.flipH, pic.opacity], ["#ff0000", true, 0.6]);
    near(pic.strokeWidth, 3, 0.05, "stroke");
    assert.ok(a.group && a.group === b.group && !c.group);
    near(a.x, 100, 1, "x");
    near(a.rot, 30, 0.1, "turned");
  });

  test(`${format}: transitions with direction, length and time`, () => {
    const all = [{ type: "none", duration: 0.5 }, { type: "fade", duration: 0.7 }, { type: "zoom", duration: 1.2 }, { type: "fade", duration: 0.5, after: 4 }];
    for (const type of ["slide", "wipe", "cover"]) for (const dir of ["left", "right", "up", "down"]) all.push({ type, duration: 0.6, ...(dir === "left" ? {} : { dir }) });
    const back = trip(deckOf(all.map((transition) => ({ transition, elements: [] }))));
    back.slides.forEach((s, i) => assert.deepEqual(s.transition, all[i]));
  });
}

test("odp: a crop comes back in the picture's own measure", () => {
  const media = { pic: { id: "pic", mime: "image/png", name: "a.png", w: 1, h: 1, bytes: PNG } };
  const d = M.normalizeDeck({ media, slides: [{ elements: [{ type: "image", media: "pic", ...box, crop: { l: 0.25, t: 0.5, r: 0, b: 0 } }] }] });
  const crop = FORMATS.odp(d).slides[0].elements[0].crop;
  near(crop.l, 0.25, 0.03, "left");
  near(crop.t, 0.5, 0.03, "top");
});

test("pptx: masks, sections and morph with the names PowerPoint pairs objects by", () => {
  const d = deckOf([
    { section: "Start", elements: [{ id: "a", type: "shape", ...box, fill: "#336699" }, { id: "x", type: "shape", ...box }] }, { elements: [{ id: "b", twin: "a", type: "shape", ...box, x: 500, fill: "#336699" }], transition: { type: "morph", duration: 2 } },
    { section: "End", elements: MASKS.filter((m) => m !== "speech").map((mask) => ({ type: "image", media: "pic", ...box, mask })) }]);
  const bytes = writePptx(M.exportDeck(d));
  const back = readPptx(bytes);
  assert.deepEqual(back.slides.map((s) => s.section), ["Start", undefined, "End"]);
  assert.deepEqual(back.slides[1].transition, { type: "morph", duration: 2 });
  assert.equal(back.slides[0].elements[0].twin, "a");
  assert.equal(back.slides[1].elements[0].twin, "a");
  assert.equal(back.slides[0].elements[1].twin, undefined);
  assert.deepEqual(back.slides[2].elements.map((e) => e.mask), MASKS.filter((m) => m !== "speech"));
  assert.match(partOf(bytes, "ppt/slides/slide2.xml"), /<mc:Fallback><p:transition spd="slow"><p:fade\/><\/p:transition><\/mc:Fallback>/);
});

test("pptx: graphics of the master stay on the master, those of a layout come to the slide", () => {
  const zip = readZip(writePptx(M.exportDeck(deckOf([{ layout: "title-only", elements: [{ type: "text", ph: "title", ...box, text: "Hi" }] }])))).entries;
  const text = (n) => new TextDecoder().decode(zip[n]);
  const bar = (id, y) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Bar"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="${y}"/><a:ext cx="952500" cy="95250"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr></p:sp>`;
  const layout = /slideLayout(\d+)\.xml/.exec(text("ppt/slides/_rels/slide1.xml.rels"))[0];
  const add = (n, y) => (zip[n] = new TextEncoder().encode(text(n).replace("</p:spTree>", `${bar(90, y)}</p:spTree>`)));
  add("ppt/slideMasters/slideMaster1.xml", 0);
  add(`ppt/slideLayouts/${layout}`, 9525);
  const back = readPptx(writeZip(Object.entries(zip)));
  assert.deepEqual(back.master.elements.map((e) => [e.y, e.w, e.fill]), [[0, 100, back.theme.accent]]);
  assert.deepEqual(back.slides[0].elements.map((e) => [e.y, e.text]), [[1, ""], [80, "Hi"]]);
});

test("pptx: objects of a turned and stretched group land where the group shows them", () => {
  const zip = readZip(writePptx(M.exportDeck(deckOf([{ elements: [{ type: "shape", x: 0, y: 0, w: 100, h: 50, fill: "#336699", group: "g" }, { type: "shape", x: 100, y: 0, w: 100, h: 50, fill: "#336699", group: "g" }] }])))).entries;
  const n = "ppt/slides/slide1.xml";
  zip[n] = new TextEncoder().encode(new TextDecoder().decode(zip[n]).replace(/<a:xfrm><a:off x="0" y="0"\/><a:ext cx="1905000" cy="476250"\/><a:chOff/, '<a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="3810000" cy="952500"/><a:chOff'));
  const [a, b] = readPptx(writeZip(Object.entries(zip))).slides[0].elements;
  // twice as large, a quarter turn around the middle (200, 50)
  assert.deepEqual([a.x, a.y, a.w, a.h, a.rot].map(Math.round), [100, -100, 200, 100, 90]);
  assert.deepEqual([b.x, b.y, b.rot].map(Math.round), [100, 100, 90]);
});

test("pptx: a gradient that fades out keeps the transparency of every color", () => {
  const gradient = { type: "linear", angle: 90, stops: [{ at: 0, color: "#000000", alpha: 0 }, { at: 1, color: "#000000", alpha: 0.9 }] };
  assert.deepEqual(FORMATS.pptx(deckOf([{ elements: [{ type: "shape", ...box, gradient }] }])).slides[0].elements[0].gradient, gradient);
});

test("tables keep which lines they show (pptx)", () => {
  for (const grid of ["rows", "none", undefined]) {
    const e = FORMATS.pptx(deckOf([{ elements: [{ type: "table", ...box, rows: [["A", "B"], ["1", "2"]], stroke: "#112233", fill: "#eeeeee", ...(grid ? { grid } : {}) }] }])).slides[0].elements[0];
    assert.equal(e.grid, grid);
    assert.equal(e.fill, "#eeeeee");
    if (grid !== "none") assert.equal(e.stroke, "#112233");
    assert.deepEqual(e.rows, [["A", "B"], ["1", "2"]]);
  }
});
