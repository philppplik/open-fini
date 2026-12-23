// `ofini world …`, `ofini new world` and the 3D side of `ofini convert` (cli/lib/world*.mjs, docs/cli.md ▸ World,
// task T16): every command runs in-process through main(), with exit codes, JSON shapes and files.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, readdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { main, COMMANDS } from "../../cli/lib/main.mjs";
import { completionScript } from "../../cli/lib/completion.mjs";
import { WORLD_COMMANDS } from "../../cli/lib/world.mjs";
import { LINT_RULES } from "../../cli/lib/world-lint.mjs";
import { readPng } from "../../cli/lib/png-read.mjs";
import { presetMaterial } from "../../app/src/engine/world/material/presets.js";

const FORMATS = ["ofini", "glb", "gltf", "obj", "stl", "ply"];
const FIXTURES = new URL("./fixtures/", import.meta.url);

let dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "ofini-world-cli-"));
  await ok("new", "world", "box.ofini");
  await ok("world", "apply", "box.ofini", "--ops", JSON.stringify({ op: "node.create", type: "mesh", id: "nbox", fields: { name: "Box" } }), "--in-place");
});
after(() => rmSync(dir, { recursive: true, force: true }));

function sink() {
  const chunks = [];
  return { isTTY: false, write: (s) => (chunks.push(Buffer.from(s)), true), bytes: () => Buffer.concat(chunks) };
}
async function ofini(argv, { stdin, env = {} } = {}) {
  const stdout = sink();
  const stderr = sink();
  const io = { stdout, stderr, env, cwd: dir, tmpdir: dir };
  if (stdin !== undefined) {
    io.stdin = {};
    io.readStdin = () => Buffer.from(stdin);
  }
  const code = await main(argv, io);
  return { code, out: stdout.bytes().toString("utf8"), bytes: stdout.bytes(), err: stderr.bytes().toString("utf8") };
}
async function ok(...argv) {
  const r = await ofini(argv);
  assert.equal(r.code, 0, `${argv.join(" ")}\n${r.err}${r.out}`);
  return r;
}
const json = async (...argv) => JSON.parse((await ok(...argv, "--json")).out);
const p = (name) => join(dir, name);

/** RGBA pixels of a PNG written by the CLI (8-bit RGBA, filter 0). */
function pixels(bytes) {
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const idat = [];
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) if (bytes.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(idat));
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (width * 4 + 1)], 0);
    raw.copy(data, y * width * 4, y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1));
  }
  return { width, height, data };
}

test("new world: every template is a valid scene that the generic commands know", async () => {
  for (const t of ["studio", "product", "empty", "turntable"]) {
    await ok("new", "world", `t-${t}.ofini`, "--template", t);
    await ok("world", "validate", `t-${t}.ofini`, "--strict");
    await ok("validate", `t-${t}.ofini`);
  }
  assert.equal((await json("info", "t-studio.ofini")).info.kind, "world");
  assert.equal((await json("world", "info", "t-turntable.ofini")).animation.channels, 1);
  assert.equal((await ofini(["new", "world", "x.ofini", "--template", "nope"])).code, 2);
});

test("convert: every pair of supported formats keeps the box", async () => {
  for (const from of FORMATS) await ok("world", "convert", "box.ofini", `src-${from}.${from}`);
  for (const from of FORMATS)
    for (const to of FORMATS) {
      const out = `pair-${from}-to-${to}.${to}`;
      await ok("world", "convert", `src-${from}.${from}`, out);
      assert.equal((await json("world", "info", out)).triangles, 12, `${from} → ${to}`);
    }
});

test("convert: ofini convert delegates 3D files; existing files need --force", async () => {
  await ok("convert", "box.ofini", "deleg.glb");
  await ok("convert", "deleg.glb", "deleg.ofini");
  assert.equal((await ofini(["convert", "box.ofini", "deleg.glb"])).code, 3);
  await ok("convert", "box.ofini", "deleg.glb", "--force");
  const stdout = await ok("world", "convert", "box.ofini", "-", "--format", "glb");
  assert.equal(stdout.bytes.subarray(0, 4).toString("latin1"), "glTF");
  assert.equal((await ofini(["world", "convert", "box.ofini", "a.usdz"])).code, 4);
});

test("info, tree, inspect and diff", async () => {
  const tree = (await ok("world", "tree", "box.ofini")).out;
  assert.match(tree, /nbox mesh “Box”/);
  const inspect = JSON.parse((await ok("world", "inspect", "box.ofini", "--node", "Box", "--evaluated")).out);
  assert.equal(inspect.evaluated.triangles, 12);
  assert.equal((await ofini(["world", "diff", "box.ofini", "box.ofini"])).code, 0);
  assert.equal((await ofini(["world", "diff", "src-obj.obj", "src-obj.obj"])).code, 0);
  const d = await ofini(["world", "diff", "box.ofini", "t-empty.ofini", "--json"]);
  assert.equal(d.code, 1);
  assert.ok(JSON.parse(d.out).changes.length);
});

test("apply: all or nothing, dry run, stdin and seeded ids", async () => {
  const before = readFileSync(p("box.ofini"));
  const bad = await ofini(["world", "apply", "box.ofini", "--ops", JSON.stringify([{ op: "node.create", type: "mesh" }, { op: "node.delete", ids: ["nope"] }]), "--in-place"]);
  assert.equal(bad.code, 1);
  assert.deepEqual(readFileSync(p("box.ofini")), before);
  const r = await ofini(["world", "apply", "box.ofini", "-", "--dry-run", "--seed", "1", "--json"], { stdin: '{"op":"node.create","type":"group"}' });
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).written, null);
  assert.equal((await ofini(["world", "apply", "box.ofini", "--ops", "{}"])).code, 2);
});

test("export with modifiers baked, optimize report and bake maps", async () => {
  copyFileSync(p("box.ofini"), p("mods.ofini"));
  await ok("world", "apply", "mods.ofini", "--ops", JSON.stringify([{ op: "node.update", id: "nbox", set: { mods: [{ id: "d1", type: "subsurf", on: true, view: 1, render: 2 }] } }]), "--in-place");
  await ok("world", "export", "mods.ofini", "--format", "glb", "--bake", "-o", "sub.glb");
  assert.ok((await json("world", "info", "sub.glb")).triangles > 12);
  const o = await json("world", "optimize", "sub.glb", "small.glb", "--max-tris", "40", "--quantize", "--texture-max", "64");
  assert.ok(o.after.faces < o.before.faces);
  assert.ok(o.skipped.some((s) => /image codec/.test(s)));
  await ok("new", "world", "mat.ofini", "--template", "studio");
  const baked = await json("world", "bake", "mat.ofini", "--material", "Red", "--size", "4", "--out", "maps");
  assert.equal(baked.written.length, 3);
  assert.deepEqual([...readPng(readFileSync(p("maps/Red-baseColor.png"))).data.subarray(0, 4)], [192, 57, 43, 255]);
});

test("node materials: bake maps, export as images, lint", async () => {
  await ok("new", "world", "nodes.ofini", "--template", "studio");
  const box = { id: "nbox" };
  const { name: _, ...fields } = presetMaterial("tiles", "Tiles");
  await ok("world", "apply", "nodes.ofini", "--ops", JSON.stringify([{ op: "material.create", id: "mtiles", fields: { ...fields, name: "Tiles" } }, { op: "node.update", id: box.id, set: { mats: ["mtiles"] } }]), "--in-place");
  await ok("world", "validate", "nodes.ofini", "--strict");
  const maps = await json("world", "bake", "nodes.ofini", "--material", "Tiles", "--size", "64", "--out", "tiles");
  assert.deepEqual(maps.written.map((f) => f.replace(/^.*Tiles-/, "")), ["baseColor.png", "metallic.png", "roughness.png", "normal.png"]);
  const color = readPng(readFileSync(p("tiles/Tiles-baseColor.png")));
  assert.ok(new Set(color.data).size > 8, "a pattern, not one color");
  assert.equal((await ofini(["world", "bake", "nodes.ofini", "--material", "Tiles", "--object", "nope"])).code, 2);
  const r = await ofini(["world", "export", "nodes.ofini", "--format", "glb", "-o", "nodes.glb"]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out + r.err, /“Tiles” as images/);
  assert.ok((await json("world", "info", "nodes.glb")).textures.length >= 3);
  // an image texture in the graph is read back
  const again = await json("world", "bake", "nodes.glb", "--material", "Tiles", "--size", "64", "--seam", "0", "--out", "again");
  assert.deepEqual(again.skipped, []);
  const back = readPng(readFileSync(p("again/Tiles-baseColor.png"))).data;
  assert.ok(back.reduce((a, v, i) => a + Math.abs(v - color.data[i]), 0) / back.length < 30);
});

/** A check of the parts of SARIF 2.1.0 that the specification requires and this output uses. */
function assertSarif(s) {
  assert.equal(s.version, "2.1.0");
  assert.match(s.$schema, /sarif-2\.1\.0\.json$/);
  assert.ok(Array.isArray(s.runs) && s.runs.length === 1);
  const { driver } = s.runs[0].tool;
  assert.equal(typeof driver.name, "string");
  for (const r of driver.rules) assert.ok(typeof r.id === "string" && typeof r.shortDescription.text === "string" && ["none", "note", "warning", "error"].includes(r.defaultConfiguration.level));
  assert.equal(new Set(driver.rules.map((r) => r.id)).size, driver.rules.length);
  for (const x of s.runs[0].results) {
    assert.equal(driver.rules[x.ruleIndex].id, x.ruleId);
    assert.ok(["none", "note", "warning", "error"].includes(x.level));
    assert.equal(typeof x.message.text, "string");
    for (const l of x.locations) assert.equal(typeof l.physicalLocation.artifactLocation.uri, "string");
  }
}

test("lint: profiles, rules, exit codes and SARIF", async () => {
  await ok("new", "world", "lint.ofini", "--template", "studio");
  const sarif = JSON.parse((await ok("world", "lint", "lint.ofini", "--format", "sarif")).out);
  assertSarif(sarif);
  assert.equal(sarif.runs[0].tool.driver.rules.length, Object.keys(LINT_RULES).length);
  assert.ok(sarif.runs[0].results.some((x) => x.ruleId === "open-edges" && x.level === "note"));
  const print = await json("world", "lint", "lint.ofini", "--profile", "print", "--rules", "open-edges");
  assert.equal(print.findings[0].severity, "warning");
  assert.equal((await ofini(["world", "lint", "lint.ofini", "--profile", "print", "--strict"])).code, 1);
  assert.equal((await ofini(["world", "lint", "lint.ofini", "--rules", "nope"])).code, 2);
});

test("validate: a damaged file fails", async () => {
  writeFileSync(p("broken.glb"), "glTF and nothing else");
  assert.equal((await ofini(["world", "validate", "broken.glb"])).code, 1);
  assert.equal((await ofini(["world", "validate", "missing.ofini"])).code, 3);
});

test("render: the software preview matches the fixture; turntable frames differ", async () => {
  await ok("new", "world", "shot.ofini", "--template", "product");
  await ok("world", "render", "shot.ofini", "--preview", "--size", "96x72", "--out", "shot.png");
  const got = pixels(readFileSync(p("shot.png")));
  const want = pixels(readFileSync(new URL("world-product-96x72.png", FIXTURES)));
  assert.deepEqual([got.width, got.height], [want.width, want.height]);
  let off = 0;
  for (let i = 0; i < got.data.length; i++) if (Math.abs(got.data[i] - want.data[i]) > 2) off++;
  assert.ok(off < got.data.length * 0.005, `${off} channel values differ`);
  await ok("world", "render", "shot.ofini", "--preview", "--size", "64x64", "--turntable", "4", "--out", "frames");
  assert.deepEqual(readdirSync(p("frames")), ["frame-0001.png", "frame-0002.png", "frame-0003.png", "frame-0004.png"]);
  assert.notDeepEqual(pixels(readFileSync(p("frames/frame-0001.png"))).data, pixels(readFileSync(p("frames/frame-0002.png"))).data);
});

test("render: without --preview and without a running app the exit code is 4", async () => {
  const r = await ofini(["world", "render", "box.ofini"], { env: { OFINI_MCP_ENDPOINT: p("no-endpoint.json") } });
  assert.equal(r.code, 4);
  assert.match(r.err, /--preview/);
  assert.ok(!existsSync(p("box.png")));
});

test("help and completion list the commands", async () => {
  assert.deepEqual(Object.keys(COMMANDS.world.subcommands), Object.keys(WORLD_COMMANDS));
  assert.match((await ok("help", "world", "render")).out, /--turntable/);
  for (const shell of ["bash", "zsh", "fish", "powershell"]) assert.match(completionScript(shell, COMMANDS), /turntable/);
});

test("starter materials: list, preview, add to an object, operations with a preset", async () => {
  const list = await json("world", "materials", "--group", "wood", "--preview", "wood.png");
  assert.ok(list.materials.some((m) => m.id === "oak" && m.controls.some((c) => c.path.startsWith("graph.nodes."))));
  assert.equal(readPng(readFileSync(p("wood.png"))).height, 160);
  assert.match((await ok("world", "materials", "--search", "floor")).out, /parquet/);
  await ok("new", "world", "lib.ofini", "--template", "studio");
  const r = await json("world", "materials", "lib.ofini", "--add", "oak", "--to", "Box,Floor", "--in-place");
  assert.equal(r.assigned.length, 2);
  await ok("world", "apply", "lib.ofini", "--ops", JSON.stringify([{ op: "material.create", id: "mtsnow", preset: "snow" }, { op: "node.update", id: "nbox", set: { mats: ["mtsnow"] } }]), "--in-place");
  await ok("world", "validate", "lib.ofini", "--strict");
  assert.equal((await ofini(["world", "materials", "lib.ofini", "--add", "nope", "--in-place"])).code, 2);
  assert.equal((await ofini(["world", "apply", "lib.ofini", "--ops", '{"op":"material.create","preset":"nope"}', "--dry-run"])).code, 1);
});
