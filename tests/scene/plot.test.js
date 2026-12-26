// The table charts (app/src/scene/plot.js): every kind draws from ordinary, thin and odd tables without failing,
// writes the numbers it was given, and says when an axis does not start at zero.
import test from "node:test";
import assert from "node:assert/strict";
import { drawPlot } from "../../app/src/scene/plot.js";
import { parseTable } from "../../app/src/scene/table.js";
import * as M from "../../app/src/scene/model.js";
import { TABLE_CHARTS } from "../../app/src/scene/extras.js";

/** A canvas that only writes down its words; a coordinate that is not a number fails the test. */
function paper() {
  const words = [];
  const ctx = new Proxy({ words, font: "10px x", globalAlpha: 1 }, {
    get(o, k) {
      if (k in o) return o[k];
      if (k === "roundRect") return undefined;
      if (k === "measureText") return (s) => ({ width: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (/Gradient$/.test(String(k))) return () => ({ addColorStop() {} });
      return (...a) => {
        for (const n of a) if (typeof n === "number") assert.ok(Number.isFinite(n), `${String(k)}(${a.join(", ")})`);
        if (k === "fillText") words.push(String(a[0]));
      };
    },
    set: (o, k, v) => ((o[k] = v), true),
  });
  return ctx;
}
const TABLES = {
  normal: "Month\tNorth\tSouth\n2026-01-01\t10\t8\n2026-02-01\t14\t9\n2026-03-01\t12\t11",
  one: "\tValue\nOnly\t5",
  negative: "\tA\tB\nx\t-5\t3\ny\t0\t-2",
  gaps: "\tA\tB\nx\t\t3\ny\t4\t",
  equal: "\tA\nx\t7\ny\t7\nz\t7",
  candles: "Day\tOpen\tHigh\tLow\tClose\n2026-01-05\t10\t12\t9\t11\n2026-01-06\t11\t13\t10\t10.5",
};
const shape = (type, tb, more = {}, p = 1) => {
  const r = M.addClip(M.emptyScene(), { type: "shape", start: 0, dur: 5, shape: { kind: "chart", w: 1200, h: 600, fill: "#33cc88", p, chart: { type, table: parseTable(tb), loc: "en", paper: "#101010", ink: "#ffffff", ...more } } });
  return r.model.clips[r.id].shape;
};
const draw = (s) => {
  const ctx = paper();
  drawPlot(ctx, s, { font: (weight, size) => `${weight} ${size}px Inter` });
  return ctx.words;
};

test("every table chart draws from every table, at every moment of the build", () => {
  for (const type of ["bar", "hbar", "line", "area", "donut", ...TABLE_CHARTS])
    for (const [name, tb] of Object.entries(TABLES))
      for (const p of [0, 0.35, 1]) assert.doesNotThrow(() => draw(shape(type, tb, {}, p)), `${type} from ${name} at ${p}`);
});

test("the numbers in the picture are the numbers of the table, in the chosen notation", () => {
  const words = draw(shape("list", "\t2025\t2026\nRent\t920\t965\nPower\t214.5\t189", { fmt: "eur", loc: "de", dec: 2 })).join(" | ");
  for (const s of ["965,00", "214,50", "Rent"]) assert.ok(words.includes(s), `${s} in ${words}`);
});

test("bars that do not start at zero say so, a line shows the numbers of its axis", () => {
  const high = "\tA\n2026-01-01\t1000\n2026-02-01\t1010\n2026-03-01\t1005";
  assert.match(draw(shape("bar", high, { from: 900 })).join(" "), /Axis starts at 900/);
  assert.match(draw(shape("bar", high, { from: 900, loc: "de" })).join(" "), /Achse beginnt bei 900/);
  assert.doesNotMatch(draw(shape("bar", high)).join(" "), /Axis starts at/);
  assert.match(draw(shape("line", high)).join(" "), /1,000 1,002/);
});
