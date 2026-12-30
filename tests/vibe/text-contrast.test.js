// The contrast check judges the color that is drawn (issue #305): the same page gives the same answer however a color was
// set, and the repair leaves readable text alone.
import test from "node:test";
import assert from "node:assert/strict";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { textContrast } from "../../app/src/engine/color/text-contrast.js";
import { fakeApp } from "./helpers.js";

globalThis.OffscreenCanvas = class {
  constructor(w, h) {
    this.width = w;
    this.height = h;
  }
  getContext() {
    return { font: "", measureText: (s) => ({ width: s.length * 16, fontBoundingBoxAscent: 27, fontBoundingBoxDescent: 7, actualBoundingBoxAscent: 15 }) };
  }
};

function setup() {
  const app = fakeApp();
  const ctx = {};
  const by = new Map(createOpenFiniTools(app, ctx).map((t) => [t.name, t]));
  ctx.lookup = (n) => by.get(n);
  ctx.toolNames = () => [...by.keys()];
  app.doc.set(app.page, { bg: "#ffffff" });
  return { app, doc: app.doc, run: (name, args) => by.get(name).run(args, {}) };
}
const RULE = { rules: ["contrast"], scope: "document" };
const failing = async (run, names) => (await run("lint_design", RULE)).pages.flatMap((p) => p.issues).map((i) => names[i.ids[0]]).sort();
const drawn = (doc) => [...textContrast(doc, doc.pages[0]).values()].map((e) => e.spots.map((s) => s.color).join()).sort();

/** Six labels: three on a dark band, three on white paper; three of the six are unreadable. */
const LABELS = { Light45: ["#fff7e6", 40, 45], Dark45: ["#091220", 300, 45], Gold135: ["#ffd164", 40, 100], Gray135: ["#555555", 300, 100], Light300: ["#fff7e6", 40, 220], Dark300: ["#091220", 300, 220] };
const BAD = ["Dark45", "Gray135", "Light300"];
async function labels({ run, doc }, how) {
  await run("add_shape", { type: "rect", x: 0, y: 0, w: 600, h: 160, fill: "#091220" });
  const names = {};
  for (const [name, [color, x, y]] of Object.entries(LABELS)) {
    const { id } = await run("add_text", { text: name, x, y, fontSize: 34, ...(how === "add" ? { color } : {}) });
    names[id] = name;
    const n = doc.find(id);
    const entry = doc.stories[n.storyId];
    if (how === "set_style") await run("set_style", { ids: [id], fill: color });
    if (how === "layer") doc.set(n, { fill: { type: "solid", color, alpha: 1 } });
    if (how === "run") doc.setStory(n.storyId, { paragraphs: [{ runs: [{ text: name, attrs: { color } }] }] });
    if (how === "style") {
      doc.setStyles({ paragraph: { ...doc.styles.paragraph, [name]: { name, attrs: {}, char: { color } } }, character: {} });
      doc.setStory(n.storyId, { paragraphs: [{ ...entry.story.paragraphs[0], styleId: name }] });
    }
  }
  return names;
}

for (const how of ["add", "set_style", "layer", "run", "style"]) {
  test(`the color set by “${how}”: exactly the unreadable labels are reported, and only they are repaired`, async () => {
    const s = setup();
    const names = await labels(s, how);
    assert.deepEqual(await failing(s.run, names), BAD);
    const before = Object.fromEntries([...textContrast(s.doc, s.doc.pages[0])].map(([id, e]) => [names[id], e.spots[0].color]));
    const r = await s.run("fix_design_issues", RULE);
    assert.equal(r.remaining, 0);
    for (const [id, e] of textContrast(s.doc, s.doc.pages[0])) {
      assert.ok(e.spots.every((x) => x.ratio >= x.need), `${names[id]} is readable`);
      if (!BAD.includes(names[id])) assert.equal(e.spots[0].color, before[names[id]], `${names[id]} keeps its color`);
    }
    s.doc.undo();
    assert.deepEqual(await failing(s.run, names), BAD, "one undo step");
  });
}

test("transparent layers, hidden panels, small shapes and pictures behind the text", async () => {
  const { run, doc, app } = setup();
  const t = await run("add_text", { text: "On paper", x: 100, y: 100, fontSize: 30, color: "#111111" });
  const n = doc.find(t.id);
  const spots = () => textContrast(doc, app.page).get(t.id);
  const behind = async (o) => {
    const { id } = await run("add_shape", { type: "rect", x: 80, y: 80, w: 400, h: 80, fill: "#000000", ...o });
    doc.set(app.page.root, {});
    const node = doc.find(id);
    doc.move?.(node, app.page.root, 0);
    if (app.page.root.children.indexOf(node)) {
      doc.remove(node);
      doc.insert(node, app.page.root, 0);
    }
    return node;
  };
  const panel = await behind({});
  assert.ok(spots().spots.some((s) => s.ratio < 3), "black panel");
  doc.set(panel, { opacity: 0.1 });
  assert.ok(spots().spots.every((s) => s.ratio > 4.5 && s.background === "#e6e6e6"), "a faint panel lets the paper through");
  doc.set(panel, { opacity: 1, visible: false });
  assert.ok(spots().spots.every((s) => s.background === "#ffffff"), "a hidden panel does not count");
  doc.set(panel, { visible: true, fill: { type: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ o: 0, color: "#000000" }, { o: 1, color: "#ffffff" }] } });
  assert.equal(spots().unsure, true, "a gradient: nothing is claimed");
  const r = await run("lint_design", RULE);
  assert.equal(r.total, 0);
  assert.deepEqual(r.pages[0].contrastNotChecked, [n.id]);
});

test("text with a readable and an unreadable part is reported, not recolored", async () => {
  const { run, doc } = setup();
  const { id } = await run("add_text", { text: "x", x: 20, y: 20, fontSize: 30 });
  const sid = doc.find(id).storyId;
  doc.setStory(sid, { paragraphs: [{ runs: [{ text: "Dark ", attrs: { color: "#111111" } }, { text: "pale", attrs: { color: "#eeeeee" } }] }] });
  const lint = await run("lint_design", RULE);
  assert.equal(lint.total, 1);
  assert.equal(lint.pages[0].issues[0].fix, undefined);
  const r = await run("fix_design_issues", RULE);
  assert.deepEqual([r.applied, r.remaining], [0, 1], "the rest is reported honestly");
  assert.ok(drawn(doc)[0].includes("#111111"));
});

test("what counts as large text is measured in points, not in pixels", async () => {
  const { run, doc } = setup();
  const { id } = await run("add_text", { text: "Small in print", x: 20, y: 20, fontSize: 30, color: "#808080" });
  assert.equal(textContrast(doc, doc.pages[0]).get(id).spots[0].need, 3);
  doc.dpi = 300;
  assert.equal(textContrast(doc, doc.pages[0]).get(id).spots[0].need, 4.5, "30 px are 7 pt at 300 dpi");
});
