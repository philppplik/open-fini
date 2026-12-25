// The three.js boundary (docs/concepts/world-studio.md §4.1, task T4 acceptance): no module outside app/src/world/render/
// imports three.js, only world/render/three.js loads the vendored file (dynamically), and the pinned bundle is in place,
// on demand (never precached, never at start-up).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGraph, stripComments } from "../../../scripts/lib/import-graph.mjs";
import { THREE_VERSION } from "../../../app/src/world/render/three.js";

const posix = (p) => p.split(sep).join("/");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const APP = posix(join(root, "app"));
const graph = buildGraph({ roots: [`${APP}/src`] });
const rel = (f) => posix(f).slice(APP.length + 1);

function files(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...files(full));
    else if (/\.m?js$/.test(e.name)) out.push(full);
  }
  return out;
}

// an import statement (at the start of a line, so code templates inside strings do not count) of the bare "three"
const BARE = /^\s*(?:import|export)\b[^\n;]*?\bfrom\s*["']three(?:\/[^"']*)?["']|^\s*import\s*["']three(?:\/[^"']*)?["']|\bimport\(\s*["']three(?:\/[^"']*)?["']\s*\)/m;

test("no module outside world/render/ imports three.js", () => {
  const bad = [];
  for (const [file, node] of graph) {
    const r = rel(file);
    if (r.startsWith("src/world/render/")) continue;
    for (const t of [...node.static, ...node.dynamic]) if (rel(t).startsWith("vendor/three/")) bad.push(`${r} -> ${rel(t)}`);
  }
  for (const f of files(join(APP, "src"))) {
    const r = rel(f);
    if (!r.startsWith("src/world/render/") && BARE.test(stripComments(readFileSync(f, "utf8"), { literals: false }))) bad.push(`${r} -> three`);
  }
  assert.deepEqual(bad, [], "go through app/src/world/render/ (loadThree) instead");
});

test("inside world/render/, only three.js loads the vendored bundle, and only with import()", () => {
  const users = [];
  for (const [file, node] of graph) {
    const r = rel(file);
    if (!r.startsWith("src/world/render/")) continue;
    assert.ok(![...node.static].some((t) => rel(t).startsWith("vendor/three/")), `${r} imports three.js statically`);
    if ([...node.dynamic].some((t) => rel(t).startsWith("vendor/three/"))) users.push(r);
  }
  assert.deepEqual(users, ["src/world/render/three.js"]);
});

test("the pinned three.js bundle and its license are vendored and listed", () => {
  const bundle = join(APP, "vendor", "three", "three.webgpu.js");
  assert.ok(existsSync(bundle));
  assert.ok(existsSync(join(APP, "vendor", "three", "LICENSE")));
  assert.ok(readFileSync(bundle, "utf8").slice(0, 300).includes(`(${THREE_VERSION})`));
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.devDependencies.three, THREE_VERSION, "package.json pins the same version");
  assert.match(readFileSync(join(root, "THIRD_PARTY_NOTICES.md"), "utf8"), new RegExp(`three\\.js.*${THREE_VERSION.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}`));
});

test("the vendored bundle is on demand: not precached, not in the total budget", async () => {
  const { groupOf } = await import("../../../scripts/check-size.mjs");
  assert.equal(groupOf("vendor/three/three.webgpu.js"), "on-demand");
  // the precache exclusion line of build.mjs lists the on-demand vendor folders: /^vendor\/(pdfjs|…|three|…)\//
  const line = readFileSync(join(root, "scripts", "build.mjs"), "utf8").split("\n").find((l) => l.includes("large and on demand")) || "";
  assert.ok(line.slice(line.indexOf("(") + 1, line.indexOf(")")).split("|").includes("three"), "build.mjs keeps it out of the precache manifest");
});

test("three.js still has the frame counter that final frames advance (render/capture.js, newMoment)", () => {
  const three = readFileSync(new URL("../../../app/vendor/three/three.webgpu.js", import.meta.url), "utf8");
  assert.match(three, /this\._nodes=new /);
  assert.match(three, /nodes\.nodeFrame\.update\(\)/);
});
