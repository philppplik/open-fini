// Proto gradient fills: the shared model's options as CSS, validation, SwiftUI and the way back from CSS.
import test from "node:test";
import assert from "node:assert/strict";
import { gradientCss, gradientStopList, toModel, fromModel, linearLine, radialRadii, takeSpace } from "../../app/src/engine/proto/gradient.js";
import { nodeProblems } from "../../app/src/engine/proto/validate.js";
import { exportCode, textFiles } from "../../app/src/engine/proto/codegen/index.js";
import { exportPrototype } from "../../app/src/engine/proto/prototype-html.js";
import { emptyDocument } from "../../app/src/engine/proto/schema.js";
import { apply } from "../../app/src/engine/proto/ops.js";
import { importHtml } from "../../app/src/engine/proto/import/html.js";

const stops = [{ at: 0, color: "#ff0000" }, { at: 1, color: "#0000ff" }];
const lin = { type: "linear", angle: 90, stops };
const css = (f) => gradientCss(f, (i, hex) => (i === null ? hex : `c${i}`));

test("plain gradients keep their CSS", () => {
  assert.equal(css(lin), "linear-gradient(90deg, c0 0%, c1 100%)");
  assert.equal(css({ type: "radial", stops }), "radial-gradient(at 50% 50%, c0 0%, c1 100%)");
  assert.equal(css({ type: "conic", angle: 45, center: [0.25, 0.5], stops }), "conic-gradient(from 45deg at 25% 50%, c0 0%, c1 100%)");
});

test("steps, midpoints, repeats, spaces and radii", () => {
  assert.equal(css({ ...lin, steps: 2 }), "linear-gradient(90deg, #ff0000 0%, #ff0000 50%, #0000ff 50%, #0000ff 100%)");
  assert.equal(css({ ...lin, stops: [{ ...stops[0], mid: 0.3 }, stops[1]] }), "linear-gradient(90deg, c0 0%, 30%, c1 100%)");
  assert.equal(css({ ...lin, spread: "repeat", period: 0.2 }), "repeating-linear-gradient(90deg, c0 0%, c1 20%)");
  assert.equal(css({ ...lin, spread: "reflect", period: 0.2, stops: [{ ...stops[0], mid: 0.3 }, stops[1]] }), "repeating-linear-gradient(90deg, c0 0%, 6%, c1 20%, 34%, c0 40%)");
  assert.equal(css({ ...lin, spread: "repeat", period: 0.5, stops: [{ at: 0.5, color: "#ff0000" }, { at: 0.75, color: "#0000ff" }] }), "repeating-linear-gradient(90deg, c0 0%, c0 25%, c1 37.5%, c1 50%)");
  assert.equal(css({ ...lin, space: "oklab" }), "linear-gradient(90deg in oklab, c0 0%, c1 100%)");
  assert.equal(css({ type: "radial", radius: [0.5, 0.25], stops }), "radial-gradient(50% 25% at 50% 50%, c0 0%, c1 100%)");
  assert.ok(!css({ ...lin, steps: 3, space: "oklab" }).includes("oklab"), "computed stops already hold the blend");
});

test("the editor's model round-trips, variable bindings survive", () => {
  const f = { ...lin, opacity: 0.5, spread: "repeat", period: 0.3, steps: 4, stops: [{ at: 0, color: { $var: "v1" } }, { at: 0.5, color: "#00ff0080", mid: 0.3, ease: "smooth" }, { at: 1, color: "#0000ff" }] };
  assert.deepEqual(fromModel(f, toModel(f)), f);
  const plain = fromModel(f, { ...toModel(f), steps: 0, spread: "pad" });
  assert.ok(!("steps" in plain) && !("spread" in plain) && !("period" in plain));
});

test("geometry follows CSS", () => {
  assert.deepEqual(linearLine(90, 100, 50).map(Math.round), [0, 25, 100, 25]);
  assert.deepEqual(linearLine(180, 100, 50).map((v) => Math.round(v) + 0), [50, 0, 50, 50]);
  assert.deepEqual(radialRadii({}, 100, 50).map((v) => +v.toFixed(2)), [70.71, 35.36]);
  assert.deepEqual(takeSpace("90deg in oklab"), ["90deg", "oklab"]);
});

const fx = (value) => ({ mode: "fixed", value });
const model = (fills) => ({
  schema: 1,
  meta: { title: "t", created: "2026-12-05T00:00:00Z", unit: "px", app: "OpenFini" },
  pages: { p1: { id: "p1", name: "Page", ord: "V", bg: "#ffffff", flows: [] } },
  nodes: {
    par: { id: "par", type: "frame", name: "Screen", page: "p1", parent: null, ord: "V", w: fx(400), h: fx(300), layout: { type: "none" } },
    n: { id: "n", type: "rect", name: "Card", page: "p1", parent: "par", ord: "V", w: fx(100), h: fx(50), fills },
  },
  vars: { collections: {}, items: {} }, styles: {}, breakpoints: [], code: { links: {}, tokensFile: null }, media: {},
});

test("validation accepts the options and names wrong ones", () => {
  const good = model([{ ...lin, steps: 5, spread: "reflect", period: 0.2, space: "oklab", stops: [{ ...stops[0], mid: 0.4, ease: "smooth" }, stops[1]] }, { type: "radial", radius: [0.5, 0.5], stops }]);
  assert.deepEqual(nodeProblems(good, good.nodes.n), []);
  const bad = model([{ ...lin, steps: 900, spread: "x", space: "y" }]);
  assert.equal(nodeProblems(bad, bad.nodes.n).length, 3);
});

test("code export: HTML, React, Tailwind and SwiftUI", async () => {
  const m = model([{ ...lin, steps: 2, spread: "repeat", period: 0.5 }]);
  const text = async (format) => textFiles(await exportCode(m, { format })).map((f) => f.text).join("\n");
  for (const format of ["html", "react", "react-tailwind", "tailwind"]) assert.match(await text(format), /repeating-linear-gradient\(90deg,[ _]?#ff0000[ _]0%/i, format);
  const swift = await text("swiftui");
  assert.match(swift, /LinearGradient\(stops: \[.*location: 0\.5\).*location: 0\.5\)/);
  assert.match(swift, /repeating gradient/);
  assert.equal(gradientStopList({ ...lin, steps: 2 }).length, 4);
});

test("the HTML prototype carries the options", async () => {
  const out = await exportPrototype(model([{ ...lin, steps: 3 }]));
  const html = out.files[0].text;
  assert.match(html, /"steps":3/);
});

test("CSS import reads repeats, midpoints and the blend space", () => {
  const html = `<div style="width:100px;height:50px;background:repeating-linear-gradient(90deg in oklab, #ff0000 0%, 6%, #0000ff 20%)">x</div>`;
  const m = emptyDocument({ pageId: "p1", created: "2026-01-01T00:00:00Z" });
  const r = importHtml(html, { model: m });
  const op = r.op || { op: "batch", ops: r.ops };
  const f = Object.values(apply(m, op).model.nodes).flatMap((n) => n.fills || []).find((x) => x.type === "linear");
  assert.deepEqual(f, { type: "linear", angle: 90, space: "oklab", spread: "repeat", period: 0.2, stops: [{ at: 0, color: "#ff0000", mid: 0.3 }, { at: 1, color: "#0000ff" }] });
});

test("gradientPaint: repeats written out, clean fades to transparent, elliptical radial gradients", async () => {
  const { gradientPaint } = await import("../../app/src/engine/proto/gradient.js");
  const two = [{ at: 0, color: "#ff0000" }, { at: 1, color: "#0000ff" }];
  const rep = gradientPaint({ type: "linear", angle: 90, spread: "repeat", period: 0.5, stops: two }, 100, 50);
  assert.deepEqual(rep.stops.map((s) => s.at), [0, 0.5, 0.5, 1]);
  assert.equal(Math.round(rep.x1), 100);
  const fade = gradientPaint({ type: "linear", angle: 90, stops: [{ at: 0, color: "#ff0000" }, { at: 1, color: "#0000ff00" }] }, 100, 50);
  assert.equal(fade.stops[4].color, "#ff000080", "half faded is still pure red, as in CSS");
  const rad = gradientPaint({ type: "radial", stops: two }, 200, 100);
  assert.equal(rad.rx / rad.ry, 2);
  assert.equal(gradientPaint({ type: "conic", spread: "repeat", period: 0.4, stops: two }, 10, 10).stops.at(-1).at, 1);
});
