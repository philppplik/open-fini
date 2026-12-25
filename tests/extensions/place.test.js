// openfini.document.place (app/src/extensions/place-api.js): sizes, checks, and what each kind of document gets.
import test from "node:test";
import assert from "node:assert/strict";
import { fitSize, placeForExtension, sizedSvg, svgSize } from "../../app/src/extensions/place-api.js";
import { checkPermission } from "../../app/src/extensions/permissions.js";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><path d="M0 0h40v20z"/></svg>';

test("the size of an SVG comes from width and height, else from the viewBox", () => {
  assert.deepEqual(svgSize(SVG), { w: 40, h: 20 });
  assert.deepEqual(svgSize('<svg width="30px" height="10" viewBox="0 0 3 1">'), { w: 30, h: 10 });
  assert.deepEqual(svgSize('<svg width="100%" height="100%" viewBox="0 0 3 1">'), { w: 3, h: 1 });
  assert.deepEqual(svgSize("<svg>"), { w: 100, h: 100 });
});

test("a new size keeps the coordinates", () => {
  const s = sizedSvg(SVG, 80, 40);
  assert.match(s, /^<svg width="80" height="40" xmlns=[^>]* viewBox="0 0 40 20">/);
  assert.match(sizedSvg('<svg width="30" height="10"><g/></svg>', 60, 20), /^<svg width="60" height="20" viewBox="0 0 30 10"><g\/>/);
});

test("one side is enough, and a drawing without a size fits the page", () => {
  const n = { w: 400, h: 200 };
  assert.deepEqual(fitSize(n, { w: 100 }, null), { w: 100, h: 50 });
  assert.deepEqual(fitSize(n, { h: 100 }, null), { w: 200, h: 100 });
  assert.deepEqual(fitSize(n, { w: 9, h: 9 }, null), { w: 9, h: 9 });
  assert.deepEqual(fitSize(n, {}, { w: 250, h: 1000 }), { w: 200, h: 100 });
  assert.deepEqual(fitSize(n, {}, { w: 1000, h: 1000 }), n);
});

test("placing needs the permission to change documents", () => {
  assert.equal(checkPermission(["document.write"], "document.place").ok, true);
  const r = checkPermission(["document.read", "ui"], "document.place");
  assert.equal(r.ok, false);
});

const run = async (app, options) => {
  const calls = [];
  const tool = async (name, args) => (calls.push({ name, args }), { id: "n1", element: "e1" });
  const result = await placeForExtension(app, options, tool, (_app, svg, name, o) => tool("placeSvg", { svg, name, ...o }));
  return { calls, result };
};
const design = { doc: { pages: [{}], dpi: 300 }, page: { w: 1000, h: 800 } };

test("design page: layers in the middle; millimeters use the resolution of the document", async () => {
  const { calls, result } = await run(design, { svg: SVG, name: "Badge", width: 25.4, unit: "mm" });
  assert.deepEqual(result, { placed: "layers", id: "n1" });
  assert.deepEqual([calls[0].name, calls[0].args.fit], ["placeSvg", false], "the size is not changed to fit the page");
  assert.match(calls[0].args.svg, /width="300" height="150"/);
});

test("website: a file with a free name and an image; the name cannot break out of the HTML", async () => {
  const files = new Map([["images/a-b.svg", ""]]);
  const { calls, result } = await run({ doc: { web: { files } } }, { svg: SVG, name: 'A "><b>' });
  assert.equal(result.path, "images/a-b-2.svg");
  assert.deepEqual(calls.map((c) => c.name), ["write_file", "insert_html"]);
  assert.ok(!calls[1].args.html.includes("<b>"));
});

test("document and presentation take a picture; a spreadsheet says that it cannot", async () => {
  const d = await run({ doc: { office: { kind: "document" } } }, { svg: SVG });
  assert.match(d.calls[0].args.markdown, /^!\[Drawing\]\(data:image\/svg\+xml;base64,/);
  const doc = { office: { kind: "slides", model: { size: { w: 960, h: 540 }, slides: [{ id: 1 }, { id: 2 }] } } };
  const s = await run({ doc, officeUI: { doc, cur: 2 } }, { svg: SVG, width: 100 });
  assert.deepEqual([s.calls[0].args.slide, s.calls[0].args.w, s.calls[0].args.h], ["2", 100, 50]);
  await assert.rejects(run({ doc: { office: { kind: "spreadsheet" } } }, { svg: SVG }), { code: "NOT_HERE" });
});

test("wrong options are refused before anything changes", async () => {
  await assert.rejects(run(design, { svg: "not a drawing" }), /<svg>/);
  await assert.rejects(run(design, { data: new Uint8Array(3), mime: "text/html" }));
  await assert.rejects(run(design, { svg: SVG, unit: "inch" }));
  await assert.rejects(run(design, { svg: SVG, width: -1 }));
});

test("newDocument: the page has the size of the drawing, in the studio that is open", async () => {
  const from = async (studio, options) => (await run({ ...design, studio }, { svg: SVG, name: "Card", newDocument: true, ...options })).calls;
  const [opened, placed] = await from("pixel", { width: 400, height: 200 });
  assert.deepEqual([opened.name, opened.args], ["new_document", { name: "Card", width: 400, height: 200, studio: "pixel" }]);
  assert.equal(placed.name, "placeSvg");
  assert.deepEqual((await from("scene", { width: 25.4, height: 50.8, unit: "mm" }))[0].args, { name: "Card", width: 96, height: 192, studio: "layout" });
  assert.equal((await from("scene", { width: 10, height: 10 }))[0].args.studio, "vector");
  await assert.rejects(from("layout", { width: 400 }), /width and height/);
  await assert.rejects(from("layout", { width: 20000, height: 10 }), /16,000/);
});
