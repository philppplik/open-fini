import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/office/slides/model.js";
import * as A from "../../app/src/office/slides/anim.js";
import app from "../../app/src/office/slides/app.js";
import { readZip, text } from "../../app/src/engine/office/zip.js";
import { parseXml, findAll, attr } from "../../app/src/engine/office/xml.js";

const size = { w: 960, h: 540 };
const deckWith = (anims) => {
  let d = M.createDeck({ template: "blank" });
  const s = d.slides[0].id;
  d = M.updateSlide(d, s, { elements: [
    { id: "box", type: "shape", shape: "rect", x: 100, y: 100, w: 200, h: 100, fill: "#ff0000", text: "Box" },
    { id: "list", type: "text", x: 400, y: 100, w: 400, h: 200, text: "One\nTwo\nThree", style: { size: 20 } },
  ] });
  return M.updateSlide(d, s, { anims });
};
const slim = (list, slide) => list.map(({ id, ord, el, ...a }) => ({ ...a, el: slide.elements.findIndex((e) => e.id === el) }));
const all = [
  { el: "box", kind: "in", effect: "fly", dir: "left", start: "after", dur: 0.7, delay: 0.2 },
  { el: "box", kind: "emphasis", effect: "grow", amount: 1.8, start: "with", dur: 0.5 },
  ...[0, 1, 2].map((para) => ({ el: "list", para, kind: "in", effect: "fade", start: para ? "click" : "after", dur: 0.4 })),
  { el: "box", kind: "emphasis", effect: "spin", amount: -90, dur: 1 },
  { el: "box", kind: "emphasis", effect: "pulse", start: "with", dur: 0.6 },
  { el: "box", kind: "emphasis", effect: "teeter", start: "after", dur: 1 },
  { el: "box", kind: "path", effect: "path", path: A.PATHS.arc, dur: 2, delay: 1 },
  { el: "box", kind: "path", effect: "path", path: A.PATHS.left, start: "after", dur: 1 },
  { el: "list", kind: "in", effect: "wipe", dir: "top", dur: 0.5 },
  { el: "list", kind: "in", effect: "zoom", dur: 0.5 },
  { el: "box", kind: "in", effect: "appear" },
  { el: "box", kind: "out", effect: "wipe", dir: "right", dur: 0.5 },
  { el: "box", kind: "out", effect: "fly", dir: "bottom", dur: 0.5 },
  { el: "box", kind: "out", effect: "fade", dur: 0.5 },
  { el: "list", kind: "out", effect: "zoom", dur: 0.5 },
  { el: "list", kind: "out", effect: "appear" },
];

test("steps: one per click; with starts together, after when everything before is done", () => {
  const s = deckWith([
    { el: "box", kind: "in", effect: "fade", start: "with", dur: 1 },
    { el: "list", kind: "in", effect: "fade", start: "after", dur: 0.5, delay: 0.25 },
    { el: "box", kind: "emphasis", effect: "spin", start: "with", dur: 2 },
    { el: "box", kind: "out", effect: "fade", start: "click", dur: 1 },
    { el: "gone", kind: "in", effect: "fade" },
  ]).slides[0];
  const steps = A.showSteps(s);
  assert.deepEqual(steps.map((x) => [x.auto, x.dur, x.items.map((i) => i.at)]), [[true, 3, [0, 1.25, 1]], [false, 1, [0]]]);
  assert.equal(s.anims.length, 5, "an animation whose object is not there yet is kept");
});

test("state: hidden before entering, moving while playing, final afterwards, hidden after leaving", () => {
  const s = deckWith([
    { el: "box", kind: "in", effect: "fly", dir: "left", dur: 1 },
    { el: "box", kind: "emphasis", effect: "grow", amount: 2, dur: 1 },
    { el: "box", kind: "path", path: A.PATHS.right, dur: 1 },
    { el: "box", kind: "out", effect: "wipe", dir: "left", dur: 1 },
  ]).slides[0];
  const steps = A.showSteps(s);
  const at = (done, t = null) => A.showState(s, steps, done, t, size).get("box");
  assert.equal(at(0).visible, false);
  assert.deepEqual([at(0, 0).visible, at(0, 0).tx], [true, -300]);
  assert.equal(at(1).tx, 0);
  assert.equal(at(1, 0.5).scale, 1.5);
  assert.equal(at(2).scale, 2, "emphasis stays");
  assert.equal(at(3).tx, 240, "the object stays at the end of its path");
  assert.match(at(3, 0.5).clip, /^inset\(0% 0% 0% 50%\)$/);
  assert.equal(at(4).visible, false);
});

test("paths: parsing, points, bending, refusal", () => {
  assert.deepEqual(A.parsePath("m 0 0 l .25 0 0,1e-1 z E"), [["M", 0, 0], ["L", 0.25, 0], ["L", 0.25, 0.1], ["Z"]]);
  assert.equal(A.parsePath("M 0 0 Q 1 1 2 2"), null);
  assert.equal(A.parsePath("javascript:alert(1)"), null);
  assert.deepEqual(A.pathPoint(A.PATHS.right, 0.5), [120, 0]);
  assert.equal(A.bendPath(A.PATHS.right, 0, 120), "M0 0L0 120");
  assert.deepEqual(A.pathHandle(A.bendPath(A.PATHS.circle, 50, 50)).map(Math.round), [50, 50]);
});

test("animations go with their objects: delete, duplicate, copy a slide, records", () => {
  const d = deckWith(all);
  const s = d.slides[0];
  assert.ok(M.deleteElements(d, s.id, ["box"]).slides[0].anims.every((a) => a.el === "list"));
  const dup = M.duplicateElements(d, s.id, ["box"]);
  assert.equal(dup.deck.slides[0].anims.filter((a) => a.el === dup.ids[0]).length, all.filter((a) => a.el === "box").length);
  const copy = M.duplicateSlide(d, s.id).deck.slides[1];
  assert.deepEqual(slim(A.animsOf(copy), copy), slim(s.anims, s));
  assert.equal(new Set([...s.anims, ...copy.anims].map((a) => a.id)).size, all.length * 2);
  const recs = JSON.parse(JSON.stringify(M.deckRecords(d)));
  assert.deepEqual(M.applyDeckRecords(d, recs).slides[0].anims, s.anims);
  const key = Object.keys(recs).find((k) => k.startsWith("anim:"));
  assert.equal(M.applyDeckRecords(d, { [key]: null }).slides[0].anims.length, all.length - 1);
  assert.equal("anims" in M.createDeck({}).slides[0], false);
});

test("list changes: move, paragraph by paragraph", () => {
  const s = deckWith([{ el: "list", kind: "in", effect: "fade", start: "after" }, { el: "box", kind: "in", effect: "fade" }]).slides[0];
  assert.deepEqual(A.moveAnim(s.anims, s.anims[1].id, 0).map((a) => a.el), ["box", "list"]);
  const split = A.splitParagraphs(s.anims, s.anims[0].id, s.elements[1]);
  assert.deepEqual(split.map((a) => [a.el, a.para, a.start]), [["list", 0, "after"], ["list", 1, "click"], ["list", 2, "click"], ["box", undefined, "click"]]);
});

for (const format of ["pptx", "odp"]) {
  test(`${format}: every effect, order, timing, direction and path survives saving and opening`, async () => {
    const d = deckWith(all);
    const { bytes } = await app.save(d, format);
    const { model } = await app.open(bytes, `a.${format}`);
    const [s, b] = [d.slides[0], model.slides[0]];
    const [want, got] = [slim(s.anims, s), slim(b.anims, b)];
    assert.equal(got.length, want.length);
    want.forEach((w, i) => {
      if (w.path) {
        for (const p of [0, 0.3, 1]) A.pathPoint(w.path, p).forEach((v, k) => assert.ok(Math.abs(v - A.pathPoint(got[i].path, p)[k]) < 0.5, `${format} path ${i}`));
        got[i].path = w.path;
      }
      assert.deepEqual(got[i], w, `${format} ${i}`);
    });
  });
}

test("PowerPoint: ids are unique, every target exists, text builds are listed", async () => {
  const { bytes } = await app.save(deckWith(all), "pptx");
  const xml = text(readZip(bytes).entries, "ppt/slides/slide1.xml");
  const doc = parseXml(xml);
  const ids = findAll(doc, "cTn").map((c) => attr(c, "id"));
  assert.equal(new Set(ids).size, ids.length);
  const shapes = findAll(doc, "cNvPr").map((c) => attr(c, "id"));
  for (const x of findAll(doc, "spTgt")) assert.ok(shapes.includes(attr(x, "spid")));
  assert.deepEqual(findAll(doc, "bldP").map((x) => attr(x, "build") || "whole").sort(), ["p", "whole", "whole"]);
  assert.ok(xml.indexOf("<p:timing>") > xml.indexOf("</p:clrMapOvr>"));
  const plain = await app.save(M.createDeck({}), "pptx");
  assert.doesNotMatch(text(readZip(plain.bytes).entries, "ppt/slides/slide1.xml"), /p:timing/);
});

test("OpenDocument: animated objects and paragraphs have ids, the animations stand before the notes", async () => {
  let d = deckWith(all);
  d = M.updateSlide(d, d.slides[0].id, { notes: "Note" });
  const xml = text(readZip((await app.save(d, "odp")).bytes).entries, "content.xml");
  const ids = [...xml.matchAll(/ xml:id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of xml.matchAll(/smil:targetElement="([^"]+)"/g)) assert.ok(ids.includes(id), id);
  assert.ok(xml.indexOf("timing-root") < xml.indexOf("<presentation:notes>"));
});

test("PowerPoint: unknown effects become simple ones and are reported, groups move together", async () => {
  const { readPptxAnims } = await import("../../app/src/office/slides/anim-io.js");
  const notes = [];
  const report = { flattened: (n) => notes.push(n), dropped: (n) => notes.push(n) };
  const eff = (cls, id, more = "") => `<p:par><p:cTn id="9" presetID="${id}" presetClass="${cls}" nodeType="clickEffect"><p:stCondLst><p:cond delay="500"/></p:stCondLst><p:childTnLst><p:animEffect><p:cBhvr><p:cTn id="8" dur="750"/><p:tgtEl><p:spTgt spid="4">${more}</p:spTgt></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par>`;
  const doc = parseXml(`<p:sld xmlns:p="p"><p:timing><p:cTn id="1" nodeType="mainSeq"><p:childTnLst>${eff("entr", 31)}${eff("entr", 10, '<p:txEl><p:pRg st="1" end="2"/></p:txEl>')}${eff("mediacall", 1)}</p:childTnLst></p:cTn><p:cTn id="2" nodeType="interactiveSeq"><p:childTnLst>${eff("entr", 1)}</p:childTnLst></p:cTn></p:timing></p:sld>`);
  const list = readPptxAnims(doc, { target: () => ["a", "b"], size, report });
  assert.deepEqual(list.slice(0, 2).map((a) => [a.el, a.effect, a.start, a.dur, a.delay]), [["a", "fade", "click", 0.75, 0.5], ["b", "fade", "with", 0.75, 0.5]]);
  assert.deepEqual(list.slice(2).map((a) => [a.el, a.para, a.start]), [["a", 1, "click"], ["a", 2, "with"], ["b", 1, "with"], ["b", 2, "with"]]);
  assert.equal(notes.length, 3);
});

test("the assistant sets animations as one undo step and gets plain errors", async () => {
  const { slidesTools } = await import("../../app/src/vibe/tools/office-slides.js");
  const { Doc } = await import("../../app/src/core/doc.js");
  const { OfficeProject } = await import("../../app/src/core/office.js");
  const doc = new Doc({ name: "x", studio: "office", width: 10, height: 10, pages: 1 });
  doc.office = new OfficeProject(deckWith([]), "slides");
  const run = (n, a) => slidesTools({ doc }).find((x) => x.name === n).run(a);
  const r = await run("slides_animate", { slide: "1", animations: [{ element: "box", effect: "fly", direction: "left", start: "after" }, { element: "list", effect: "fade", paragraphs: true }, { element: "box", kind: "path", path: "circle" }] });
  assert.deepEqual([r.animations, r.clicks], [5, 4]);
  assert.equal((await run("slides_describe", {})).slides[0].animations[1].paragraph, 1);
  doc.undo();
  assert.equal(doc.office.model.slides[0].anims, undefined);
  for (const [a, m] of [[{ element: "nope" }, /no element/], [{ element: "box", effect: "spin" }, /not an effect of in/], [{ element: "box", kind: "path", path: "Q1" }, /path must be/], [{ element: "list", paragraph: 9 }, /3 paragraphs/]]) await assert.rejects(async () => run("slides_animate", { slide: "1", animations: [a] }), m);
});
