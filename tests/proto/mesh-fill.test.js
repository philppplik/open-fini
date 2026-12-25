// Mesh gradient fills in the Proto model: validation, the CSS background image and the code export asset.
import test from "node:test";
import assert from "node:assert/strict";
import { createResolver } from "../../app/src/engine/proto/resolve.js";
import { treeCss, declsToObject } from "../../app/src/engine/proto/css.js";
import { nodeProblems } from "../../app/src/engine/proto/validate.js";
import { lower } from "../../app/src/engine/proto/codegen/index.js";
import { exportPrototype } from "../../app/src/engine/proto/prototype-html.js";
import { createMesh } from "../../app/src/engine/paint/mesh-gradient.js";
import { meshPng, meshDataUrl } from "../../app/src/engine/paint/mesh-image.js";

const fx = (value) => ({ mode: "fixed", value });
const mesh = () => createMesh({ rows: 2, cols: 2, colors: (r, c) => (r === 1 && c === 1 ? "#ffffff" : "#3366ff") });

function model(fills) {
  return {
    schema: 1,
    meta: { title: "t", created: "2026-12-05T00:00:00Z", unit: "px", app: "OpenFini" },
    pages: { p1: { id: "p1", name: "Page", ord: "V", bg: "#ffffff", flows: [] } },
    nodes: {
      par: { id: "par", type: "frame", name: "Screen", page: "p1", parent: null, ord: "V", w: fx(400), h: fx(300), layout: { type: "none" } },
      n: { id: "n", type: "rect", name: "Card", page: "p1", parent: "par", ord: "V", w: fx(100), h: fx(50), fills },
    },
    vars: { collections: {}, items: {} },
    styles: {},
    breakpoints: [],
    code: { links: {}, tokensFile: null },
    media: {},
  };
}

test("a mesh fill is valid with a matching grid and an error otherwise", () => {
  const m = model([mesh()]);
  assert.deepEqual(nodeProblems(m, m.nodes.n).filter((p) => p.level === "error" || p.code === "mesh"), []);
  const bad = model([{ ...mesh(), rows: 3 }]);
  assert.ok(nodeProblems(bad, bad.nodes.n).some((p) => p.code === "mesh"));
});

test("css.js paints a mesh fill as a stretched PNG background", () => {
  const m = model([mesh()]);
  const resolver = createResolver(m);
  const d = declsToObject(treeCss(resolver.tree("par"), { resolver, meshUrl: meshDataUrl }).get("n").decls);
  assert.match(d["background-image"], /^url\("data:image\/png;base64,[A-Za-z0-9+/=]+"\)$/);
  // without an image source a mesh shows the mean color of its points
  const plain = declsToObject(treeCss(resolver.tree("par"), { resolver }).get("n").decls);
  assert.match(plain["background-image"], /#4a77ff/i);
  const evil = declsToObject(treeCss(resolver.tree("par"), { resolver, meshUrl: () => 'x"); background: url(evil' }).get("n").decls);
  assert.ok(!String(evil["background-image"] || "").includes("evil"));
  assert.equal(d["background-size"], "100% 100%");
  assert.equal(d["background-repeat"], "no-repeat");
  const png = meshPng(mesh());
  assert.deepEqual([...png.slice(1, 4)], [80, 78, 71], "PNG signature");
  assert.equal(meshDataUrl(mesh()), meshDataUrl(mesh()), "cached");
  assert.equal(meshDataUrl({ type: "mesh", rows: 1, cols: 1, points: [] }), "");
});

test("the code export turns a mesh fill into one PNG asset", () => {
  const m = model([mesh(), mesh()]);
  const ir = lower(m);
  const meshAssets = ir.assets.filter((a) => a.id.startsWith("mesh:"));
  assert.equal(meshAssets.length, 1, "the same mesh is one asset");
  const faded = lower(model([mesh(), { ...mesh(), opacity: 0.5 }])).assets.filter((a) => a.id.startsWith("mesh:"));
  assert.equal(faded.length, 2, "the opacity of a fill is part of its picture: CSS cannot fade a background image");
  assert.equal(meshAssets[0].mime, "image/png");
  assert.ok(meshAssets[0].bytes instanceof Uint8Array && meshAssets[0].bytes.length > 100);
  assert.match(meshAssets[0].file, /^mesh-gradient.*\.png$/);
});

test("the HTML prototype plays a mesh fill as an embedded image", async () => {
  const m = model([mesh()]);
  m.pages.p1.flows = [{ id: "f1", name: "Flow", start: "par" }];
  const html = (await exportPrototype(m)).files[0].text;
  const data = JSON.parse([...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script[^>]*>/gi)].find((x) => x[1].includes("application/json"))[2]);
  const f = data.model.nodes.n.fills[0];
  assert.equal(f.type, "image");
  assert.equal(f.fit, "fill");
  assert.match(data.media[f.media], /^data:image\/png;base64,/);
  assert.equal(data.model.meshMedia, undefined);
});
