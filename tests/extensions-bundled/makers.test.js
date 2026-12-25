// The extensions that make drawings: what they draw is measured, not only that they draw.
import test from "node:test";
import assert from "node:assert/strict";
import { fillValues, schemaOf } from "../../extensions/_shared/tools.js";
import { clip, contrast } from "../../extensions/_shared/svg.js";
import * as codes from "../../extensions/code-maker/src/lib.js";
import * as patterns from "../../extensions/pattern-maker/src/lib.js";
import * as paper from "../../extensions/paper-maker/src/lib.js";
import * as sheet from "../../extensions/print-sheet/src/lib.js";
import * as boxes from "../../extensions/box-maker/src/lib.js";
import * as tech from "../../extensions/technical-shapes/src/lib.js";

const make = (lib, args = {}, api) => lib.TOOLS.make.run(fillValues(lib.TOOLS.make.controls, args), api);
const kinds = (r) => (r.notes || []).map((n) => n.kind);
/** Every number pair of a path stays within the drawing (absolute commands only: M, L, H, V). */
const points = (svg) => [...svg.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

test("shared: values are filled, limited and checked", () => {
  const c = [{ name: "a", type: "range", min: 1, max: 9, default: 3 }, { name: "b", type: "switch" }, { name: "c", type: "select", options: [{ value: "x" }, { value: "y" }] }, { name: "d", type: "color", default: "#000000" }, { name: "e", type: "number", default: 1, auto: (v) => v.a * 2 }];
  assert.deepEqual(fillValues(c), { a: 3, b: false, c: "x", d: "#000000", e: 6 });
  assert.deepEqual(fillValues(c, { a: "99", b: "true", c: "y", d: "F00", e: 0 }), { a: 9, b: true, c: "y", d: "#ff0000", e: 0 });
  assert.throws(() => fillValues(c, { c: "z" }), /must be one of x, y/);
  assert.throws(() => fillValues(c, { a: "many" }), /number/);
  assert.throws(() => fillValues(c, { d: "red;" }), /color/);
  const s = schemaOf(c);
  assert.deepEqual(s.properties.c.enum, ["x", "y"]);
  assert.equal(s.properties.a.maximum, 9);
});

test("shared: a polygon is cut at the edge of the area", () => {
  assert.deepEqual(clip([[-5, -5], [5, -5], [5, 5], [-5, 5]], 10, 10).map((p) => p.map(Math.round).join()).sort(), ["0,0", "0,5", "5,0", "5,5"]);
  assert.deepEqual(clip([[20, 20], [30, 20], [30, 30]], 10, 10), []);
  assert.equal(Math.round(contrast("#000000", "#ffffff").ratio), 21);
});

// ---------------------------------------------------------------- codes

/** Reads an EAN-13 or UPC-A back from its modules. */
function readEan(bits) {
  const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
  const inv = (s) => [...s].map((c) => (c === "0" ? "1" : "0")).join("");
  const G = L.map((s) => [...inv(s)].reverse().join(""));
  assert.equal(bits.length, 95);
  assert.deepEqual([bits.slice(0, 3), bits.slice(45, 50), bits.slice(92)], ["101", "01010", "101"]);
  let parity = "";
  let out = "";
  for (let i = 0; i < 6; i++) {
    const s = bits.slice(3 + i * 7, 10 + i * 7);
    const l = L.indexOf(s);
    parity += l >= 0 ? "L" : "G";
    out += l >= 0 ? l : G.indexOf(s);
  }
  for (let i = 0; i < 6; i++) out += L.indexOf(inv(bits.slice(50 + i * 7, 57 + i * 7)));
  return ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"].indexOf(parity) + out;
}

test("codes: product barcodes read back, check digits are added and wrong ones explained", () => {
  assert.equal(readEan(codes.ean("400638133393", 13).bits), "4006381333931");
  assert.equal(readEan(codes.ean("4006381333931", 13).bits), "4006381333931");
  assert.equal(readEan(codes.ean("03600029145", 12).bits), "0036000291452");
  assert.equal(codes.ean("7351353", 8).label, "73513537");
  assert.equal(codes.gs1("1540014128876", 14), "15400141288763");
  assert.throws(() => codes.ean("4006381333932", 13), /should be 1/);
  assert.throws(() => codes.ean("12", 13), /13 digits/);
});

test("codes: Code 128 reads back, digits use the short form", () => {
  const read = ({ codes: c }) => {
    let set = c[0] === 105 ? "C" : "B";
    let out = "";
    for (const v of c.slice(1, -1)) {
      if (set === "C") v === 100 ? (set = "B") : (out += String(v).padStart(2, "0"));
      else v === 99 ? (set = "C") : (out += String.fromCharCode(v + 32));
    }
    assert.equal(c.at(-1), c.slice(0, -1).reduce((s, v, i) => s + v * Math.max(1, i), 0) % 103);
    return out;
  };
  for (const s of ["AB-123456", "1234567", "12345678", "A1", "x12345", "2026-12-24", "00"]) assert.equal(read(codes.code128(s)), s);
  assert.equal(codes.code128("12345678").codes.length, 6, "four pairs, start and check");
  assert.equal(codes.code128("AB").bits.length, 11 * 4 + 13);
  assert.throws(() => codes.code128("Ä"), /QR code/);
});

test("codes: ITF-14 has narrow and wide bars of 1 to 3", () => assert.equal(codes.itf14("15400141288763").bits.length, 4 + 14 * (2 * 3 + 3) + 5));

test("codes: what a QR code says", () => {
  const p = (args) => codes.payload(fillValues(codes.CONTROLS, args));
  assert.equal(p({ kind: "wifi", network: "Caf;e", password: 'a"b' }), 'WIFI:T:WPA;S:Caf\\;e;P:a\\"b;;');
  assert.equal(p({ kind: "wifi", network: "Open" }), "WIFI:T:nopass;S:Open;;");
  assert.match(p({ kind: "contact", name: "Ada Mary Example", company: "A, B" }), /N:Example;Ada Mary;;;\nFN:Ada Mary Example\nORG:A\\, B\nEND/);
  // the example of the European Payments Council uses this layout; the IBAN is the published test number
  assert.equal(p({ kind: "payment", name: "Shop", iban: "DE89 3704 0044 0532 0130 00", amount: "12,5", reference: "R 1" }), "BCD\n002\n1\nSCT\n\nShop\nDE89370400440532013000\nEUR12.50\n\n\nR 1");
  assert.throws(() => p({ kind: "payment", name: "Shop", iban: "DE88370400440532013000" }), /IBAN is not correct/);
  assert.throws(() => p({ kind: "wifi" }), /name of the network/);
});

test("codes: the checks for print", () => {
  assert.deepEqual(kinds(make(codes, {})), ["ok", "ok"]);
  assert.ok(kinds(make(codes, { size: 8, content: "x".repeat(200) })).includes("warning"));
  assert.ok(kinds(make(codes, { color: "#ffffff", background: "#000000" })).includes("error"));
  assert.ok(kinds(make(codes, { quiet: false })).includes("warning"));
  assert.throws(() => make(codes, { content: "x".repeat(2000) }), /too much text/);
  const r = make(codes, { kind: "ean13", number: "4006381333931" });
  assert.deepEqual([r.width, r.unit], [38, "mm"]);
});

// ---------------------------------------------------------------- patterns

test("patterns: every kind draws within the area, and a tile fits to its neighbor", () => {
  for (const { value: kind } of patterns.CONTROLS[0].options) {
    const r = make(patterns, { kind, width: 300, height: 200 });
    for (const [x, y] of points(r.svg)) assert.ok(x >= -0.01 && x <= 300.01 && y >= -0.01 && y <= 200.01, `${kind} ${x},${y}`);
    assert.ok(r.svg.length < 700_000, `${kind}: ${r.svg.length}`);
    // what leaves a tile on the right edge comes back on the left one
    const t = make(patterns, { kind, output: "tile" });
    const cuts = (edge) => [...new Set(points(t.svg.replace(/<path[^>]*id="Background"[^>]*>/, "")).filter(([x, y]) => Math.abs(x - edge) < 0.002 && y > 0.01 && y < t.height - 0.01).map(([, y]) => y.toFixed(1)))].sort().join();
    assert.equal(cuts(0), cuts(t.width), `${kind} seam`);
  }
  assert.throws(() => make(patterns, { size: 6, width: 4000, height: 4000 }), /larger pattern/);
  assert.equal(make(patterns, { kind: "terrazzo", seed: 5 }).svg, make(patterns, { kind: "terrazzo", seed: 5 }).svg);
  const css = patterns.TOOLS.css.run(fillValues(patterns.TOOLS.css.controls, { kind: "waves" })).text;
  assert.match(css, /^background: #f6efe4 url\("data:image\/svg\+xml,[^"]*"\);$/);
});

// ---------------------------------------------------------------- paper

test("paper: calendar weeks and week numbers", () => {
  assert.deepEqual(paper.weeks(2027, 1, true)[0], [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(paper.weeks(2027, 1, false)[0], [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(paper.weeks(2024, 1, true).flat().filter(Boolean).length, 29);
  assert.equal(paper.isoWeek(2021, 0, 3), 53);
  assert.equal(paper.isoWeek(2026, 11, 31), 53);
  assert.equal(paper.isoWeek(2024, 11, 30), 1);
  assert.equal(paper.dayNames(true)[0], "Mon");
});

test("paper: exact distances, inside the margins", () => {
  for (const { value: kind } of paper.CONTROLS[0].options) {
    const r = make(paper, { kind, paper: "a5", landscape: true });
    assert.deepEqual([r.width, r.height, r.unit], [210, 148, "mm"]);
    for (const [x, y] of points(r.svg.replace(/<path[^>]*id="Paper"[^>]*>/, ""))) assert.ok(x >= 11 && x <= 199 && y >= 11.9 && y <= 136.1, `${kind} ${x},${y}`);
  }
  const ys = [...new Set(points(make(paper, { kind: "lines", spacing: 7 }).svg).map((p) => p[1]))].filter(Boolean);
  assert.ok(ys.slice(1).every((y, i) => Math.abs(y - ys[i] - 7) < 1e-6));
  assert.throws(() => make(paper, { paper: "a6", landscape: true, margin: 40 }), /margins/);
});

// ---------------------------------------------------------------- cards on a sheet

const card = (over = {}) => ({ kind: "design", index: 0, count: 1, width: (85 / 25.4) * 96, height: (55 / 25.4) * 96, dpi: 96, ...over });
const apiFor = (info, asked = []) => ({ asked, document: { pageInfo: async () => info, export: async (o) => (asked.push(o), { mime: "image/png", data: new Uint8Array(30) }) } });

test("sheet: ten business cards on A4, crop marks at every cut", async () => {
  const api = apiFor(card());
  const r = await make(sheet, {}, api);
  assert.equal(r.data.perSheet, 10);
  assert.equal((r.svg.match(/<use /g) || []).length, 9);
  assert.equal((r.svg.match(/<image /g) || []).length, 1);
  assert.ok(Math.abs(api.asked[0].scale - 300 / 96) < 1e-6);
  const v = fillValues(sheet.CONTROLS, { bleed: 3 });
  const p = sheet.arrange(v, { w: 91, h: 61 });
  assert.deepEqual([p.trim.w, p.trim.h], [85, 55]);
  const marks = points(sheet.cropMarks(p, 3));
  assert.ok(marks.some(([x]) => Math.abs(x - (p.x + 3)) < 0.001), "the cut lies inside the bleed");
  for (const [x, y] of marks) assert.ok(x > 0 && y > 0 && x < p.w && y < p.h, "marks are on the paper");
  assert.ok(marks.every(([x, y]) => x <= p.x || x >= p.w - p.x || y <= p.y || y >= p.h - p.y), "marks never run through a card");
});

test("sheet: every page once, over several sheets", async () => {
  const info = card({ count: 13 });
  assert.deepEqual(sheet.assign({ what: "each", sheet: 2 }, 10, info), [10, 11, 12, -1, -1, -1, -1, -1, -1, -1]);
  const api = apiFor(info);
  const r = await make(sheet, { what: "each", sheet: 2 }, api);
  assert.deepEqual(api.asked.map((a) => a.page), [10, 11, 12]);
  assert.ok(kinds(r).includes("warning"));
  await assert.rejects(make(sheet, {}, apiFor(null)), /Open the design/);
  await assert.rejects(make(sheet, {}, apiFor(card({ width: 4000 }))), /does not fit/);
  await assert.rejects(make(sheet, { bleed: 20 }, apiFor(card({ width: 120 }))), /smaller than/);
});

// ---------------------------------------------------------------- boxes and technical shapes

test("boxes: the walls have the size of the content", () => {
  const r = make(boxes, { kind: "sleeve", length: 80, width: 40, height: 50 });
  assert.equal(r.data.flat.w, 15 + 2 * 81 + 2 * 41);
  const tray = make(boxes, { kind: "tray", length: 80, width: 40, height: 20 });
  assert.deepEqual([tray.data.flat.w, tray.data.flat.h], [120, 80]);
  const lid = make(boxes, { kind: "lid", length: 80, width: 40, height: 20, thickness: 0.5 });
  assert.equal(lid.data.flat.w, 122);
  for (const { value: kind } of boxes.CONTROLS[0].options) {
    const b = make(boxes, { kind });
    for (const [x, y] of points(b.svg)) assert.ok(x >= 4.99 && y >= 4.99 && x <= b.width - 4.99 && y <= b.height - 4.99, `${kind} ${x},${y}`);
    assert.ok(b.svg.includes('id="Fold"') && b.svg.includes('id="Cut"'));
  }
  assert.throws(() => make(boxes, { length: 20, width: 90 }), /Swap/);
});

test("gears: two gears of the same module touch at the pitch circle", () => {
  const g = { module: 2, teeth: 20, angle: 20 };
  assert.deepEqual(tech.gearSize(g), { pitch: 20, base: 20 * Math.cos(Math.PI / 9), tip: 22, root: 17.5 });
  // tooth and gap are equally wide on the pitch circle; the play makes the tooth thinner
  assert.ok(Math.abs(tech.halfTooth(g, 20) - Math.PI / 40) < 1e-12);
  assert.ok(tech.halfTooth({ ...g, play: 0.1 }, 20) < Math.PI / 40);
  assert.ok(tech.halfTooth(g, 22) > 0, "the tip has some width");
  assert.ok(tech.halfTooth(g, 22) < tech.halfTooth(g, 20));
  const r = make(tech, { teeth: 20, module: 2 });
  assert.deepEqual([r.data.pitchDiameter, r.data.tipDiameter], [40, 44]);
  assert.ok(kinds(make(tech, { teeth: 8 })).includes("warning"));
});

test("technical shapes: impossible sizes are explained, bolts of every size draw", () => {
  assert.throws(() => make(tech, { kind: "flange", holes: 40, hole: 20 }), /overlap/);
  assert.throws(() => make(tech, { kind: "flange", circle: 98 }), /do not fit/);
  assert.throws(() => make(tech, { teeth: 10, module: 1, bore: 9 }), /too large/);
  for (const d of Object.keys(tech.BOLTS)) assert.ok(make(tech, { kind: "bolt", size: d }).width > 40);
  assert.equal(make(tech, { kind: "ruler", long: 100 }).width, 110);
  assert.ok(make(tech, { kind: "protractor" }).svg.includes(">180<"));
});
