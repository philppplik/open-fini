// The extensions for digital graphics: sizes, colors, containers and areas are measured. What needs a canvas (drawing the icons,
// formats and mockups) runs in the browser, see tests/journeys/extensions.journey.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { fillValues } from "../../extensions/_shared/tools.js";
import * as icons from "../../extensions/app-icons/src/lib.js";
import * as sizes from "../../extensions/social-sizes/src/lib.js";
import * as vision from "../../extensions/color-vision/src/lib.js";
import * as info from "../../extensions/infographics/src/lib.js";
import * as mock from "../../extensions/mockup-frames/src/lib.js";

test("icons: the plan has every place once, and the web files point to files that exist", () => {
  const plan = icons.plan(fillValues(icons.CONTROLS, { phone: true, computer: true, name: 'Tea "& more"', background: "#112233" }));
  assert.equal(new Set(plan.map((f) => f.path)).size, plan.length);
  const manifest = JSON.parse(plan.find((f) => f.path.endsWith(".webmanifest")).text);
  assert.equal(manifest.name, 'Tea "& more"');
  assert.equal(manifest.theme_color, "#112233");
  const paths = new Set(plan.map((f) => f.path));
  for (const i of manifest.icons) assert.ok(paths.has(`website${i.src}`), i.src);
  for (const [, href] of plan.find((f) => f.path.endsWith("head.html")).text.matchAll(/href="\/([^"]+)"/g)) assert.ok(paths.has(`website/${href}`), href);
  assert.deepEqual(icons.plan(fillValues(icons.CONTROLS, { website: false })), []);
});

test("icons: ICO and ICNS containers point at the pictures", () => {
  const pic = (n, len) => new Uint8Array(len).fill(n);
  const u = icons.ico([{ size: 16, data: pic(1, 10) }, { size: 256, data: pic(2, 20) }]);
  const d = new DataView(u.buffer);
  assert.deepEqual([d.getUint16(2, true), d.getUint16(4, true), u[6], u[22]], [1, 2, 16, 0], "256 is written as 0");
  assert.deepEqual([d.getUint32(14, true), d.getUint32(18, true)], [10, 38]);
  assert.deepEqual([d.getUint32(30, true), d.getUint32(34, true)], [20, 48]);
  assert.equal(u[48], 2);
  assert.equal(u.length, 68);
  const c = icons.icns({ 16: pic(3, 5), 128: pic(4, 6) });
  const v = new DataView(c.buffer);
  assert.equal(String.fromCharCode(...c.subarray(0, 4)), "icns");
  assert.equal(v.getUint32(4), c.length);
  assert.equal(String.fromCharCode(...c.subarray(8, 12)), "icp4");
  assert.equal(v.getUint32(12), 13);
  assert.equal(String.fromCharCode(...c.subarray(21, 25)), "ic07");
});

test("formats: showing everything loses nothing, filling leaves no gap", () => {
  const pic = { width: 1600, height: 900 };
  for (const s of sizes.SIZES) {
    const all = sizes.placeIn(pic, s, "color");
    assert.ok(all.lost < 1e-9 && all.x >= -1e-6 && all.y >= -1e-6 && all.w <= s.w + 1e-6 && all.h <= s.h + 1e-6, s.id);
    const fill = sizes.placeIn(pic, s, "fill");
    assert.ok(fill.x <= 1e-6 && fill.y <= 1e-6 && fill.x + fill.w >= s.w - 1e-6 && fill.y + fill.h >= s.h - 1e-6, s.id);
  }
  const square = { w: 1000, h: 1000 };
  assert.equal(sizes.placeIn(pic, square, "fill", "left").x, 0);
  const right = sizes.placeIn(pic, square, "fill", "right");
  assert.ok(Math.abs(right.x + right.w - 1000) < 1e-6);
  assert.ok(Math.abs(sizes.placeIn(pic, square, "fill").lost - 7 / 16) < 1e-9);
});

test("color vision: gray stays gray, red and green meet, blue and yellow do not", () => {
  for (const t of Object.keys(vision.TYPES)) for (const g of [0, 128, 255]) for (const c of vision.simulate([g, g, g], t)) assert.ok(Math.abs(c - g) <= 1, `${t} ${g} ${c}`);
  for (const rgb of [[12, 200, 90], [255, 0, 0], [30, 30, 220]]) vision.fromOklab(vision.oklab(rgb)).forEach((v, i) => assert.ok(Math.abs(v - rgb[i]) <= 1));
  assert.deepEqual(vision.mixUps(["#c0392b", "#5d7a1f"]).map((p) => p.types.includes("deutan")), [true]);
  assert.deepEqual(vision.mixUps(["#1f4fd8", "#f2c200"]), []);
  assert.deepEqual(vision.mixUps(["#c0392b", "#c0392c"]), [], "the same color twice is no mistake");
});

test("color vision: the fix solves the pair and touches only its layers", async () => {
  const layers = [{ id: "a", type: "rect", fill: "#5d7a1f" }, { id: "g", type: "group", children: [{ id: "b", type: "rect", fill: "#c0392b" }, { id: "c", type: "rect", fill: "#c0392b", visible: false }] }];
  const calls = [];
  const api = { document: { readLayers: async () => ({ layers }), callTool: async (n, a) => calls.push([n, a]) } };
  const run = (args) => vision.TOOLS.check.run(fillValues(vision.CONTROLS, args), api);
  const seen = await run({});
  assert.equal(calls.length, 0, "looking changes nothing");
  assert.equal(seen.data.mixedUp.length, 1);
  const { a, better } = seen.data.mixedUp[0];
  assert.deepEqual(vision.mixUps([a, better]), []);
  const r = await run({ fix: true });
  assert.equal(r.data.changed, 1);
  assert.deepEqual(calls, [["set_style", { ids: ["b"], fill: better }]]);
});

test("infographics: numbers are read as people write them", () => {
  assert.deepEqual(info.parseData("Apples: 12\nPears = 1.234,5\nPlums\t1,234.5\nFigs; 12,5 %\nNuts: 1,000").map((r) => r.value), [12, 1234.5, 1234.5, 12.5, 1000]);
  assert.equal(info.parseData("Plan B: fast: 7")[0].label, "Plan B: fast");
  assert.throws(() => info.parseData("only words"), /name and a number/);
  assert.throws(() => info.parseData("Loss: -4"), /zero or more/);
  assert.throws(() => info.parseData(" \n"), /one line/);
});

test("infographics: shares add up to 100 and treemap areas match the numbers", () => {
  assert.deepEqual(info.shares([1, 1, 1], 100), [34, 33, 33]);
  assert.equal(info.shares([0.2, 7, 3.1, 99], 100).reduce((a, b) => a + b), 100);
  assert.throws(() => info.shares([0, 0], 100), /zero/);
  const values = [9, 4, 0, 2, 1];
  const boxes = info.treemap(values, 0, 10, 400, 200);
  values.forEach((v, i) => (v ? assert.ok(Math.abs(boxes[i].w * boxes[i].h - (v / 16) * 80000) < 1e-6) : assert.equal(boxes[i], undefined)));
  for (const b of boxes.filter(Boolean)) assert.ok(b.x >= -1e-9 && b.y >= 10 - 1e-9 && b.x + b.w <= 400 + 1e-6 && b.y + b.h <= 210 + 1e-6 && Math.max(b.w / b.h, b.h / b.w) < 4);
});

test("infographics: time plans take dates or numbers, and explain mistakes", () => {
  assert.deepEqual(info.parsePlan("A: 2027-02-27 to 2027-03-02").rows.map((r) => r.to - r.from), [4], "both days count");
  assert.deepEqual(info.parsePlan("A: 1-3\nB: 4").rows, [{ label: "A", from: 1, to: 4 }, { label: "B", from: 4, to: 5 }]);
  assert.throws(() => info.parsePlan("A: 3-1"), /before/);
  assert.throws(() => info.parsePlan("A: 1-3\nB: 2027-01-01"), /not both/);
  assert.throws(() => info.parsePlan("A: 2027-13-01"), /does not exist/);
});

test("infographics: every kind draws, escapes texts and warns", () => {
  const make = (a) => info.TOOLS.make.run(fillValues(info.CONTROLS, a));
  for (const kind of ["people", "waffle", "treemap", "funnel", "pyramid", "plan"]) {
    const r = make({ kind, title: "A < B & C" });
    assert.ok(!/NaN|undefined|Infinity/.test(r.svg), kind);
    assert.match(r.svg, /A &lt; B &amp; C/);
  }
  assert.ok(make({ kind: "funnel", data: "a: 1\nb: 5" }).notes.some((n) => n.kind === "warning"));
});

test("mockups: the screen lies within every frame, and a design fills it from the top", () => {
  for (const [name, frame] of Object.entries(mock.FRAMES)) for (const turn of [false, true]) for (const aspect of [0.5, 2]) {
    const { w, h, screen: s, back, front } = frame({ c: ["#000000", "#111111", "#222222"], turn, aspect });
    assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.w <= w && s.y + s.h <= h, name);
    assert.ok(!/NaN|undefined/.test(back + front), name);
  }
  assert.deepEqual(mock.crop({ width: 100, height: 400 }, { w: 200, h: 200 }, "fill"), { x: 0, y: 0, w: 200, h: 800 });
  assert.deepEqual(mock.crop({ width: 100, height: 400 }, { w: 200, h: 200 }, "all"), { x: 75, y: 0, w: 50, h: 200 });
});
