// Styles, sizes in print documents, and text that runs on over pages.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.OffscreenCanvas = class {
  constructor(w, h) {
    this.width = w;
    this.height = h;
  }
  getContext() {
    return { font: "", measureText: (s) => ({ width: String(s).length * 7, fontBoundingBoxAscent: 10, fontBoundingBoxDescent: 3, actualBoundingBoxAscent: 8 }) };
  }
};
const { Doc } = await import("../../app/src/core/doc.js");
const ofini = await import("../../app/src/core/ofini.js");
const { addTextNode } = await import("../../app/src/core/text-ops.js");
const { addTableNode, addChartNode } = await import("../../app/src/core/data-nodes.js");
const { applyStylePreset } = await import("../../app/src/core/table-actions.js");
const { flowText, generateToc } = await import("../../app/src/core/text-flow.js");
const { applyParagraphStyle, stylesAt } = await import("../../app/src/engine/layout/style-ops.js");
const { getStoryLayout } = await import("../../app/src/engine/dl.js");
const { currentFormat } = await import("../../app/src/studios/tools/text.js");
const T = await import("../../app/src/engine/layout/text-model.js");
const { createNode, solid } = await import("../../app/src/core/nodes.js");

function setup({ pages = 1, dpi = 96 } = {}) {
  const doc = new Doc({ name: "D", width: 600, height: 800, pages, studio: "layout", dpi });
  doc.dpi = dpi;
  const app = {
    doc, page: doc.pages[0], selection: [], studio: "layout", style: {}, said: [], emit() {}, requestRender() {}, requestOverlay() {},
    get context() { return this.page.root; },
    select(n) { this.selection = n; }, setActivePage(p) { this.page = p; }, toast(m) { this.said.push(m); },
  };
  return { app, doc };
}
const styled = (doc, char) => doc.setStyles({ paragraph: { h: { name: "Heading 1", attrs: {}, char } }, character: {} });
const size = (doc, n) => getStoryLayout(doc, n).result.frames[0].lines[0].runs[0].font.size;
const longText = Array.from({ length: 60 }, (_x, i) => `Line ${i}`).join("\n");

test("a changed style changes every text that uses it, on all pages, and undo brings the look back", () => {
  const { app, doc } = setup({ pages: 2 });
  styled(doc, { fontSize: 20 });
  const nodes = doc.pages.map((p) => addTextNode(app, { text: "Title", w: 300, h: 100, parent: p.root }));
  doc.insert(createNode("rect", { w: 10, h: 10, fill: solid("#ff0000") }), doc.pages[0].root, 0); // stands before the text in the tree
  for (const n of nodes) doc.setStory(n.storyId, applyParagraphStyle(doc.stories[n.storyId].story, 0, 5, "h"));
  assert.deepEqual(nodes.map((n) => size(doc, n)), [20, 20]);
  const revs = nodes.map((n) => n._rev);
  styled(doc, { fontSize: 30 }); // same length as before: a cache by length would miss it
  assert.ok(nodes.every((n, i) => n._rev > revs[i]), "every text is drawn again");
  assert.deepEqual(nodes.map((n) => size(doc, n)), [30, 30]);
  doc.undo();
  assert.deepEqual(nodes.map((n) => size(doc, n)), [20, 20]);
});

test("the format shown for a text includes its style", () => {
  const { app, doc } = setup();
  styled(doc, { fontSize: 33, color: "#ff0000" });
  const n = addTextNode(app, { text: "Title", w: 300, h: 100 });
  doc.setStory(n.storyId, applyParagraphStyle(doc.stories[n.storyId].story, 0, 5, "h"));
  const f = currentFormat(app);
  assert.deepEqual([f.char.fontSize, f.char.color], [33, "#ff0000"]);
});

test("a style replaces formatting of the whole paragraph, keeps a bold word, and Alt+click clears both", () => {
  let s = T.storyFromPlain("One bold word\nNext");
  s = T.applyCharAttrs(s, 0, 13, { fontSize: 60 });
  s = T.applyCharAttrs(s, 4, 8, { fontWeight: 700 });
  s = T.applyParaAttrs(s, 0, 13, { align: "center" });
  const out = applyParagraphStyle(s, 2, 2, "h");
  assert.equal(out.paragraphs[0].styleId, "h");
  assert.equal(out.paragraphs[1].styleId, undefined, "the next paragraph stays");
  assert.deepEqual(out.paragraphs[0].runs.map((r) => [r.text, r.attrs]), [["One ", undefined], ["bold", { fontWeight: 700 }], [" word", undefined]]);
  assert.equal(out.paragraphs[0].attrs, undefined);
  assert.equal(stylesAt(out, 6).local, true);
  assert.equal(applyParagraphStyle(s, 2, 2, "h", { all: true }).paragraphs[0].runs.length, 1);
  assert.equal(T.plainText(out), T.plainText(s));
});

test("text typed after a page number is not part of it", () => {
  const s = T.insertText(T.emptyStory(), 0, "#", { field: "pageNumber", fontSize: 20 });
  const runs = T.insertText(s, 1, " of 9").paragraphs[0].runs;
  assert.deepEqual(runs.map((r) => [r.text, r.attrs]), [["#", { field: "pageNumber", fontSize: 20 }], [" of 9", { fontSize: 20 }]]);
});

test("new tables and charts have a readable size at 300 dpi; at 96 dpi nothing changes", () => {
  const at = (dpi) => {
    const { app } = setup({ dpi });
    app.page.w = 2480;
    app.doc.tableStyles ||= {};
    const n = addTableNode(app, { rows: 3, cols: 3 });
    app.tableSel = null;
    applyStylePreset(app, "grid");
    return { size: n.tstyle.size, row: n.rows[0], w: addChartNode(app, { preset: "column" }).w };
  };
  assert.deepEqual(at(96), { size: 14, row: 34, w: 520 });
  assert.deepEqual(at(300), { size: 43.75, row: 106.25, w: 1625 });
});

test("text runs on until all of it is visible, never over something, in one undo step, and after reopening", async () => {
  const { app, doc } = setup({ pages: 2 });
  const f = addTextNode(app, { text: longText, x: 50, y: 50, w: 400, h: 300, defaults: { char: { fontSize: 20 } } });
  const photo = createNode("rect", { w: 300, h: 300, fill: solid("#00ff00"), m: [1, 0, 0, 1, 60, 60] });
  doc.insert(photo, doc.pages[1].root, 0);
  const before = JSON.stringify({ ...doc.toJSON(), modifiedAt: 0 });
  const at = doc.history.index;
  flowText(app);
  const chain = doc.framesOfStory(f.storyId);
  assert.ok(chain.length > 3);
  assert.equal(getStoryLayout(doc, f).result.overflow, false);
  assert.deepEqual(chain.map((n) => doc.pages.indexOf(n._page)), chain.map((_n, i) => i), "one page after the other");
  assert.equal(photo._page.root.children.length, 1, "the page with the photo stays as it was");
  assert.equal(doc.pages.at(-1), photo._page);
  assert.equal(doc.history.index, at + 1);
  const again = await ofini.loadOfini(new Uint8Array(await ofini.saveOfini(doc)));
  assert.equal(getStoryLayout(again, again.framesOfStory(f.storyId)[0]).result.overflow, false);
  doc.undo();
  assert.equal(JSON.stringify({ ...doc.toJSON(), modifiedAt: 0 }), before);
});

test("a frame that cannot hold one line does not fill the document with pages", () => {
  const { app, doc } = setup();
  addTextNode(app, { text: longText, w: 400, h: 5, defaults: { char: { fontSize: 90 } } });
  flowText(app);
  assert.ok(doc.pages.length <= 2 && app.said.length === 1);
});

test("the table of contents takes German heading styles, avoids content and is updated in place", () => {
  const { app, doc } = setup({ pages: 2 });
  doc.setStyles({ paragraph: { h: { name: "Überschrift 1", attrs: {}, char: {} } }, character: {} });
  const n = addTextNode(app, { text: "Start", x: 50, y: 50, w: 300, h: 100 });
  doc.setStory(n.storyId, applyParagraphStyle(doc.stories[n.storyId].story, 0, 5, "h"));
  const m = addTextNode(app, { text: "End", x: 50, y: 50, w: 300, h: 100, parent: doc.pages[1].root });
  doc.setStory(m.storyId, applyParagraphStyle(doc.stories[m.storyId].story, 0, 3, "h"));
  generateToc(app);
  const tocs = () => doc.pages.flatMap((p) => p.root.children.filter((x) => x.toc));
  assert.equal(doc.pages.indexOf(tocs()[0]._page), 1, "on a page of its own");
  assert.match(T.plainText(doc.stories[tocs()[0].storyId].story), /Start\t1\nEnd\t3$/);
  doc.setStory(m.storyId, T.insertText(doc.stories[m.storyId].story, 3, "ing"));
  generateToc(app);
  assert.equal(tocs().length, 1);
  assert.match(T.plainText(doc.stories[tocs()[0].storyId].story), /Ending\t3$/);
});
