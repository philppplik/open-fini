import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ADJUSTMENTS } from "../../app/src/engine/pixel/adjustments.js";
import { curvesFromPick, curveAt, wheelPoint, wheelValues } from "../../app/src/engine/pixel/tone-tools.js";
import { Doc } from "../../app/src/core/doc.js";
import { createNode } from "../../app/src/core/nodes.js";
import { saveOfini, loadOfini } from "../../app/src/core/ofini.js";

const hsl = (img, p) => ADJUSTMENTS.hsl.apply(img, p, { scale: 1 }).data;
const colors = (...list) => ({ width: list.length, height: 1, data: new Uint8ClampedArray(list.flatMap((c) => [...c, 255])) });

test("Hue / Saturation without color ranges gives the same bytes as 1.4.0-beta.2", () => {
  const img = () => {
    const d = new Uint8ClampedArray(64 * 64 * 4);
    let s = 7;
    for (let i = 0; i < d.length; i++) (s = (Math.imul(s, 1103515245) + 12345) >>> 0), (d[i] = i % 4 === 3 ? 255 : s >>> 24);
    return { width: 64, height: 64, data: d };
  };
  // the checksums were made with the code of v1.4.0-beta.2
  const old = [[{ hue: 25 }, "0084bead3d11"], [{ saturation: 40 }, "499bfb435f9e"], [{ saturation: -30, lightness: 12 }, "0b1468619d61"], [{ hue: -90, saturation: 80, lightness: -40 }, "3e531c265f2a"]];
  for (const [p, sum] of old) for (const more of [{}, { ranges: null }, { ranges: { blue: [0, 0, 0] } }])
    assert.equal(createHash("sha1").update(hsl(img(), { ...p, ...more })).digest("hex").slice(0, 12), sum, JSON.stringify({ ...p, ...more }));
});

test("a color range changes its color and leaves the opposite color and grays alone", () => {
  const out = hsl(colors([40, 60, 200], [200, 190, 40], [128, 128, 128]), { ranges: { blue: [0, -100, 0] } });
  assert.ok(Math.max(...out.slice(0, 3)) - Math.min(...out.slice(0, 3)) < 40, "blue lost its color");
  assert.deepEqual([...out.slice(4, 11)], [200, 190, 40, 255, 128, 128, 128]);
});

test("color ranges and unknown values survive saving and opening", async () => {
  const doc = new Doc({ name: "x" });
  const params = { hue: 3, saturation: 0, lightness: 0, ranges: { blue: [0, 40, -10] }, fromTheFuture: { a: [1] } };
  doc.insert(createNode("adjust", { name: "h", effect: { group: "adjustment", id: "hsl" }, params }), doc.pages[0].root);
  assert.deepEqual((await loadOfini(await saveOfini(doc))).pages[0].root.children[0].params, params);
});

test("curves: a picked color becomes black, neutral or white", () => {
  const id = { red: [[0, 0], [1, 1]], green: [[0, 0], [1, 1]], blue: [[0, 0], [1, 1]] };
  const at = (p, rgb) => ["red", "green", "blue"].map((k, i) => Math.round(curveAt(p[k], rgb[i] / 255) * 255));
  assert.deepEqual(at(curvesFromPick(id, "black", [20, 10, 30]), [20, 10, 30]), [0, 0, 0]);
  assert.deepEqual(at(curvesFromPick(id, "white", [220, 240, 230]), [220, 240, 230]), [255, 255, 255]);
  const gray = at(curvesFromPick(id, "gray", [120, 100, 140]), [120, 100, 140]);
  assert.ok(Math.max(...gray) - Math.min(...gray) <= 1, String(gray));
});

test("color wheel: positions and values belong together", () => {
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.02, `${a} ${b}`));
  assert.deepEqual(wheelValues([1, 0]), [100, -50, -50]);
  for (const p of [[0, 0], [0.4, 0.2], [-0.3, 0.6], [0.1, -0.9]]) near(wheelPoint(wheelValues(p)), p);
  assert.deepEqual(wheelValues(wheelPoint([30, 10, 20]), [30, 10, 20]), [30, 10, 20], "values set by numbers stay");
});
