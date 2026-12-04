// Figma .fig import (Labs, read only, best effort; ADR 0034 amendment A): the Zstandard decoder, the Kiwi reader, the
// container, the mapping to Proto, the Labs gate, the limits and robustness against damaged files. Every .fig here
// is synthetic (tests/proto/import/fig-fixture.js); no real Figma file is used.
import test from "node:test";
import assert from "node:assert/strict";
import { zstdCompressSync, constants } from "node:zlib";
import { readFileSync } from "node:fs";
import { emptyDocument } from "../../../app/src/engine/proto/schema.js";
import { applyAll } from "../../../app/src/engine/proto/ops.js";
import { validate } from "../../../app/src/engine/proto/validate.js";
import { seededRandom } from "../../../app/src/engine/proto/ids.js";
import { createResolver } from "../../../app/src/engine/proto/resolve.js";
import { importInto, applyImport, detectFormat, designFromImport } from "../../../app/src/engine/proto/import/index.js";
import { ImportError } from "../../../app/src/engine/proto/import/common.js";
import { zstdDecompress, ZstdError } from "../../../app/src/engine/proto/import/zstd.js";
import { decodeSchema, decodeMessage, KiwiError } from "../../../app/src/engine/proto/import/kiwi.js";
import { readFig, importFig, pathFromBlob, FIG_LIMITS } from "../../../app/src/engine/proto/import/fig.js";
import { SCHEMA, encodeSchema, encodeMessage, canvasBytes, figArchive, sampleMessage, squareBlob, IMAGE_HASH } from "./fig-fixture.js";
import { PNG } from "./fixtures.js";

const blank = () => emptyDocument({ pageId: "p1", created: "2026-01-01T00:00:00Z" });
const run = (bytes, o = {}) => {
  const model = blank();
  const result = importInto(model, { name: "design.fig", bytes, allowFig: true, random: seededRandom(7), ...o });
  const out = designFromImport(model, result);
  assert.deepEqual(validate(out).errors, [], "the imported design is valid");
  return { out, result };
};
const byName = (m, name) => Object.values(m.nodes).find((n) => n.name === name);
const kids = (m, id) => Object.values(m.nodes).filter((n) => n.parent === id).sort((a, b) => (a.ord < b.ord ? -1 : a.ord > b.ord ? 1 : 0));
const sample = () => figArchive(sampleMessage(), { images: { [IMAGE_HASH]: PNG } });

// ------------------------------------------------------------------------------------------------ zstd

test("zstd: decodes what a reference compressor writes, at every level, with and without checksums", () => {
  const inputs = [new Uint8Array(0), new TextEncoder().encode("abcabcabcabc hello hello hello"), readFileSync(new URL("../../../app/src/engine/proto/ops.js", import.meta.url)), new Uint8Array(300000).fill(42)];
  let x = 1;
  const noisy = new Uint8Array(200000);
  for (let i = 0; i < noisy.length; i++) noisy[i] = ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16) & (i % 3 ? 255 : 15);
  inputs.push(noisy);
  for (const level of [-3, 1, 3, 9, 19])
    for (const input of inputs) {
      const packed = zstdCompressSync(input, { params: { [constants.ZSTD_c_compressionLevel]: level, [constants.ZSTD_c_checksumFlag]: 1 } });
      assert.deepEqual(zstdDecompress(new Uint8Array(packed)), new Uint8Array(input), `level ${level}, ${input.length} bytes`);
    }
});

test("zstd: output limit, garbage and truncation fail with a ZstdError", () => {
  const big = new Uint8Array(zstdCompressSync(new Uint8Array(4 * 1048576)));
  assert.throws(() => zstdDecompress(big, { maxOutput: 1048576 }), (e) => e instanceof ZstdError && /more than/.test(e.message));
  assert.throws(() => zstdDecompress(Uint8Array.of(1, 2, 3, 4, 5)), ZstdError);
  const ok = new Uint8Array(zstdCompressSync(readFileSync(new URL("../../../app/src/engine/proto/ops.js", import.meta.url))));
  for (const cut of [5, 20, ok.length >> 1, ok.length - 3]) assert.throws(() => zstdDecompress(ok.subarray(0, cut)), ZstdError);
});

// ------------------------------------------------------------------------------------------------ kiwi

test("kiwi: schema and message round trip (integers, floats, strings, arrays, enums, nested messages)", () => {
  const schema = decodeSchema(encodeSchema(SCHEMA));
  assert.ok(schema.byName.get("NodeChange").fields.some((f) => f.name === "stackMode" && f.type === "StackMode"));
  const msg = { type: "NODE_CHANGES", nodeChanges: [{ guid: { sessionID: 3, localID: 123456 }, name: "Ünïcode ✓", opacity: 0.25, size: { x: -1.5, y: 1e6 }, dashPattern: [1, 2.5], stackMode: "VERTICAL", textData: { characters: "a", characterStyleIDs: [0, 300] } }], blobs: [{ bytes: Uint8Array.of(1, 2, 3) }] };
  const out = decodeMessage(schema, encodeMessage(SCHEMA, "Message", msg));
  assert.equal(out.nodeChanges[0].name, "Ünïcode ✓");
  assert.equal(out.nodeChanges[0].guid.localID, 123456);
  assert.equal(out.nodeChanges[0].opacity, 0.25);
  assert.deepEqual(out.nodeChanges[0].size, { x: -1.5, y: 1e6 });
  assert.deepEqual(out.nodeChanges[0].dashPattern, [1, 2.5]);
  assert.equal(out.nodeChanges[0].stackMode, "VERTICAL");
  assert.deepEqual(out.nodeChanges[0].textData.characterStyleIDs, [0, 300]);
  assert.deepEqual([...out.blobs[0].bytes], [1, 2, 3]);
});

test("kiwi: hostile schemas and data cannot pollute prototypes or run away", () => {
  const evil = [{ name: "Message", kind: "MESSAGE", fields: [["__proto__", "string"], ["constructor", "string"]] }];
  const schema = decodeSchema(encodeSchema(evil));
  const out = decodeMessage(schema, encodeMessage([{ name: "Message", kind: "MESSAGE", fields: [["a", "string"], ["b", "string"]] }], "Message", { a: "x", b: "y" }));
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(out.__proto___, "x");
  assert.equal({}.polluted, undefined);
  // an array that claims more elements than there are bytes
  const arr = [{ name: "Message", kind: "MESSAGE", fields: [["list", "uint", true]] }];
  assert.throws(() => decodeMessage(decodeSchema(encodeSchema(arr)), Uint8Array.of(1, 0xff, 0xff, 0xff, 0x0f)), KiwiError);
  assert.throws(() => decodeMessage(decodeSchema(encodeSchema(arr)), Uint8Array.of(9)), KiwiError);
  assert.throws(() => decodeSchema(Uint8Array.of(0xff, 0xff, 0xff, 0x7f)), KiwiError);
});

// ------------------------------------------------------------------------------------------------ container and mapping

test("fig: detection by name and content; the Labs gate refuses without allowFig", () => {
  const bytes = sample();
  assert.equal(detectFormat("design.fig"), "fig");
  assert.equal(detectFormat("x", bytes), "fig");
  assert.equal(detectFormat("x", canvasBytes(sampleMessage())), "fig");
  assert.throws(() => importInto(blank(), { name: "design.fig", bytes }), (e) => e instanceof ImportError && e.code === "labs" && /Settings ▸ Labs/.test(e.message));
});

test("fig: pages, auto layout, text runs, shapes, paints, effects and constraints", () => {
  const { out, result } = run(sample());
  const pages = Object.values(out.pages).map((p) => p.name).sort();
  assert.deepEqual(pages, ["Components", "Screens"], "the internal page is not a page");
  assert.equal(Object.values(out.pages).find((p) => p.name === "Screens").bg, "#f2f2f5");
  const home = byName(out, "Home");
  assert.equal(home.type, "frame");
  assert.deepEqual([home.x, home.y], [100, 50]);
  assert.deepEqual(home.layout, { type: "flex", dir: "column", gap: 12, pad: [32, 24, 32, 24], align: "start", justify: "start" });
  assert.deepEqual(home.effects, [{ type: "shadow", x: 0, y: 4, blur: 16, spread: 0, color: "#00000040" }]);
  assert.deepEqual(kids(out, home.id).map((n) => n.name), ["Title", "Card", "Primary", "Star", "Group", "Me"], "children in position order; the sticky note is dropped");
  const title = byName(out, "Title");
  assert.deepEqual(title.w, { mode: "fill" }, "stretch in the cross axis");
  assert.deepEqual(title.h, { mode: "hug" });
  assert.equal(title.text.autoSize, "height");
  assert.deepEqual(title.text.runs, [{ t: "Hello ", s: {} }, { t: "world", s: { weight: 700, italic: true, color: "#ff0000" } }]);
  assert.equal(title.text.style.lineHeight.px, 32);
  assert.equal(title.text.style.tracking, 0.48, "2 % of 24 px");
  assert.equal(title.text.style.align, "center");
  const card = byName(out, "Card");
  assert.deepEqual([card.w, card.h], [{ mode: "fill" }, { mode: "fill" }], "grow along the main axis, stretch across");
  assert.deepEqual(card.radius, [12, 12, 0, 0]);
  assert.equal(card.fills[0].type, "linear");
  assert.equal(card.fills[0].angle, 90);
  assert.deepEqual(card.strokes, [{ color: "#00000080", w: 2, align: "inside", dash: [4, 2] }]);
  const star = byName(out, "Star");
  assert.equal(star.type, "vector");
  assert.equal(star.pos, "abs");
  assert.equal(star.cx, "right");
  assert.equal(star.rule, "evenodd");
  assert.equal(star.d, "M0 0L10 0L10 10L0 10Z");
  const group = byName(out, "Group");
  assert.deepEqual([group.type, group.clip, group.fills], ["frame", false, []]);
  assert.equal(byName(out, "Divider").type, "line");
  const rot = byName(out, "Rotated");
  assert.equal(rot.rot, 45);
  assert.deepEqual([rot.x, rot.y], [567.68, 128.03], "the unrotated box around the same center");
  assert.equal(rot.fills[0].opacity, 0.5);
  assert.equal(byName(out, "Gone"), undefined, "removed layers are skipped");
  const avatar = byName(out, "Avatar");
  assert.equal(avatar.fills[0].type, "image");
  assert.equal(out.media[avatar.fills[0].media].mime, "image/png");
  // the report lists what was not mapped
  const dropped = result.report.by("dropped").join("\n");
  assert.match(dropped, /type sticky/);
  assert.match(dropped, /prototypeInteractions/);
  assert.match(dropped, /override/);
  assert.ok(result.report.by("note").some((n) => /cannot save \.fig/.test(n)));
  assert.ok(result.report.by("note").some((n) => /Best-effort/.test(n)));
});

test("fig: components, variants, properties, instances with overrides, variables and bound fills", () => {
  const { out } = run(sample());
  const set = byName(out, "Button");
  assert.equal(set.type, "componentSet");
  assert.deepEqual(set.props.Size, { type: "variant", options: ["sm", "lg"], default: "sm" });
  assert.deepEqual(set.props.Label, { type: "text", default: "Button" });
  assert.deepEqual(set.props["Show icon"], { type: "bool", default: true });
  const variants = kids(out, set.id);
  assert.deepEqual(variants.map((v) => v.variant.Size), ["sm", "lg"]);
  const lg = variants[1];
  assert.equal(lg.type, "component");
  assert.deepEqual(lg.layout, { type: "flex", dir: "row", gap: 8, pad: [8, 16, 8, 16], align: "center", justify: "center" });
  assert.deepEqual([lg.w, lg.h], [{ mode: "hug" }, { mode: "hug" }]);
  const [label, icon] = kids(out, lg.id);
  assert.equal(lg.bind[`${label.id}.text`], "Label");
  assert.equal(lg.bind[`${icon.id}.visible`], "Show icon");
  assert.equal(label.text.style.weight, 600);
  const primary = byName(out, "Primary");
  assert.equal(primary.type, "instance");
  assert.equal(primary.of, set.id);
  assert.deepEqual(primary.variant, { Size: "lg", State: "default" });
  assert.deepEqual(primary.props, { "Show icon": false });
  assert.equal(primary.over[label.id].text.runs[0].t, "Pay now");
  assert.equal(byName(out, "Me").of, byName(out, "Avatar").id);
  // the resolver expands the instance with the override
  const r = createResolver(out);
  const tree = r.tree(primary.id);
  const texts = [];
  const walk = (n) => (n.type === "text" && texts.push(n.node.text.runs.map((x) => x.t).join("")), (n.children || []).forEach(walk));
  walk(tree);
  assert.deepEqual(texts, ["Pay now"]);
  // variables
  const coll = Object.values(out.vars.collections)[0];
  assert.equal(coll.name, "Theme");
  assert.deepEqual(coll.modes.map((m) => m.name), ["Light", "Dark"]);
  const items = Object.entries(out.vars.items);
  const brand = items.find(([, v]) => v.name === "color/brand");
  assert.deepEqual(brand[1].values, { m1: "#3366ff", m2: "#1a1a80" });
  assert.deepEqual(items.find(([, v]) => v.name === "color/accent")[1].values.m1, { $var: brand[0] });
  assert.equal(items.find(([, v]) => v.name === "space/md")[1].type, "number");
  assert.deepEqual(lg.fills[0].color, { $var: brand[0] }, "a fill bound to a variable keeps the binding");
});

test("fig: a bare DEFLATE canvas reads too (no images: reported); --one-page layout", () => {
  const { out, result } = run(canvasBytes(sampleMessage(), { compression: "deflate" }), { pages: "current" });
  assert.equal(Object.keys(out.pages).length, 1);
  assert.ok(byName(out, "Home") && byName(out, "Button"));
  assert.match(result.report.by("dropped").join("\n"), /could not be found in the file/);
});

test("fig: the import is one batch of engine operations that can be placed into an existing design", () => {
  const model = blank();
  const result = importFig(sample(), { model, random: seededRandom(3), pages: "current" });
  const ops = applyImport(result, { page: "p1", at: [1000, 1000] });
  const out = applyAll(model, ops).model;
  assert.deepEqual(validate(out).errors, []);
  assert.ok(Object.values(out.nodes).filter((n) => !n.parent).every((n) => n.x >= 1000));
});

test("fig: geometry blobs decode moves, lines, quadratic and cubic curves", () => {
  const f = (...v) => [...new Uint8Array(new Float32Array(v).buffer)];
  const blob = Uint8Array.from([1, ...f(0, 0), 3, ...f(5, 5, 10, 0), 4, ...f(1, 2, 3, 4, 5, 6), 0, 9]);
  assert.equal(pathFromBlob(blob), "M0 0Q5 5 10 0C1 2 3 4 5 6Z");
  assert.equal(pathFromBlob(squareBlob(2)), "M0 0L2 0L2 2L0 2Z");
});

// ------------------------------------------------------------------------------------------------ limits and damage

test("fig: limits (decompressed size, chunk lengths) and damaged files fail with an ImportError", () => {
  const canvas = canvasBytes(sampleMessage());
  assert.throws(() => readFig(canvas, { limits: { ...FIG_LIMITS, data: 1000 } }), (e) => e instanceof ImportError && e.code === "limit");
  assert.throws(() => readFig(canvasBytes(sampleMessage(), { compression: "deflate" }), { limits: { ...FIG_LIMITS, data: 1000 } }), (e) => e instanceof ImportError && e.code === "limit");
  const cut = canvas.slice(0, 40);
  assert.throws(() => readFig(cut), ImportError);
  assert.throws(() => readFig(new TextEncoder().encode("not a figma file at all")), ImportError);
  // seeded random damage: either a valid import or an ImportError, never a crash
  const rnd = seededRandom(11);
  for (let i = 0; i < 150; i++) {
    const b = (i % 2 ? canvasBytes(sampleMessage(), { compression: "deflate" }) : canvas).slice();
    for (let k = 0; k < 1 + (i % 4); k++) b[12 + Math.floor(rnd() * (b.length - 12))] ^= 1 << Math.floor(rnd() * 8);
    try {
      const model = blank();
      const res = importFig(b, { model, random: seededRandom(i) });
      const after = applyAll(model, applyImport(res, { page: "p1" })).model;
      assert.deepEqual(validate(after).errors, []);
    } catch (e) {
      assert.ok(e instanceof ImportError || e?.name === "OpError", `damage ${i}: ${e?.name}: ${e?.message}`);
    }
  }
});
