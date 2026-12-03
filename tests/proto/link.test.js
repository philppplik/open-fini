// The Code studio link of a Proto design (docs/concepts/proto-studio.md §10.2 and §10.3, task T14): the `code.update`
// operation, the three-way tokens sync (design → file, file → design, both, conflicts and their decisions, deletions,
// a new link with tokens on both sides), the generated files with guarded regions (created, regenerated, hand edits
// kept, conflicts, markers removed), finding a layer's code and the code → design refresh through the HTML importer.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as L from "../../app/src/engine/proto/link.js";
import * as O from "../../app/src/engine/proto/ops.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { exportCode } from "../../app/src/engine/proto/codegen/index.js";
import { importHtml } from "../../app/src/engine/proto/import/html.js";
import { parseRegions, resolveRegion } from "../../app/src/engine/proto/regions.js";

const KIT = JSON.parse(readFileSync(new URL("./fixtures/codegen/kit.json", import.meta.url), "utf8"));
const varId = (m, name) => Object.keys(m.vars.items).find((id) => m.vars.items[id].name === name);
const linked = () => O.apply(structuredClone(KIT), L.linkOp({ project: { name: "Site" }, tokensFile: "tokens/tokens.json", links: { home: {} } })).model;

/** One sync as the app runs it: plan, apply to the design, write the file, store the state. */
function sync(model, fileText, o = {}) {
  const plan = L.planTokens({ model, fileText, ...o });
  assert.equal(plan.error, undefined);
  let next = model;
  const ops = L.tokenOps(plan);
  if (ops.length) next = O.applyAll(next, ops).model;
  const text = plan.fileText ?? fileText;
  next = O.apply(next, L.linkOp({ sync: { tokens: L.nextSyncState(model, next, text ? JSON.parse(text) : {}, plan) } })).model;
  assert.deepEqual(validate(next).errors, []);
  return { model: next, text, plan };
}
const setColor = (m, name, hex) => O.apply(m, { op: "var.update", id: varId(m, name), set: { "values.light": hex } }).model;
const editFile = (text, fn) => {
  const j = JSON.parse(text);
  fn(j);
  return `${JSON.stringify(j, null, 2)}\n`;
};
const colorOf = (m, name) => m.vars.items[varId(m, name)].values.light;

test("code.update: link fields, undo, validation", () => {
  const m = linked();
  const link = L.linkOf(m);
  assert.deepEqual({ ...link, sync: undefined }, { project: { name: "Site" }, tokensFile: "tokens/tokens.json", dir: "proto", format: "html", live: true, css: true, ids: ["home"], sync: undefined });
  assert.equal(L.linkOf(KIT), null);
  const r = O.apply(m, L.linkOp({ dir: "src/ui", live: false }));
  assert.equal(L.linkOf(r.model).dir, "src/ui");
  assert.deepEqual(O.apply(r.model, r.inverse).model.code, m.code);
  for (const bad of [{ dir: "../up" }, { tokensFile: "/etc/x.json" }, { format: "cobol" }, { live: "yes" }, { project: { path: 3 } }, { links: { "bad id": {} } }, { nope: 1 }]) assert.throws(() => O.apply(m, L.linkOp(bad)), O.OpError, JSON.stringify(bad));
  assert.deepEqual(validate(r.model).errors, []);
});

test("tokens: a new link writes the file; then edits flow both ways", () => {
  let { model, text, plan } = sync(linked(), null);
  assert.ok(plan.push.length >= 4);
  assert.match(text, /"brand"/);
  // in sync: nothing to do
  const again = L.planTokens({ model, fileText: text });
  assert.deepEqual([again.push, again.pull, again.conflicts, again.fileText], [[], [], [], null]);
  // design → file
  model = setColor(model, "color/brand", "#ff0000");
  ({ model, text, plan } = sync(model, text));
  assert.deepEqual(plan.push, ["color.brand"]);
  assert.equal(JSON.parse(text).color.brand.$value.hex, "#ff0000");
  // file → design (the file is written the way another tool would: a plain hex string)
  text = editFile(text, (j) => (j.color.surface.$value = "#00ff00"));
  ({ model, text, plan } = sync(model, text));
  assert.deepEqual(plan.pull, ["color.surface"]);
  assert.equal(colorOf(model, "color/surface"), "#00ff00");
  assert.equal(plan.fileText, null, "pulling does not rewrite the developer's file");
  // and it is in sync afterwards although both sides print the token differently
  const after = L.planTokens({ model, fileText: text });
  assert.deepEqual([after.push, after.pull, after.conflicts], [[], [], []]);
});

test("tokens: both sides changed different tokens: both kept; the same token: a conflict until decided", () => {
  let { model, text } = sync(linked(), null);
  model = setColor(model, "color/brand", "#111111");
  text = editFile(text, (j) => (j.color.text.$value = "#222222"));
  let plan;
  ({ model, text, plan } = sync(model, text));
  assert.deepEqual([plan.push, plan.pull], [["color.brand"], ["color.text"]]);
  assert.equal(colorOf(model, "color/text"), "#222222");
  assert.equal(JSON.parse(text).color.brand.$value.hex, "#111111");
  // conflict
  model = setColor(model, "color/brand", "#aaaaaa");
  text = editFile(text, (j) => (j.color.brand.$value = "#bbbbbb"));
  ({ model, text, plan } = sync(model, text));
  assert.deepEqual(plan.conflicts.map((c) => c.path), ["color.brand"]);
  assert.equal(colorOf(model, "color/brand"), "#aaaaaa", "unresolved: the design keeps its value");
  assert.equal(JSON.parse(text).color.brand.$value, "#bbbbbb", "unresolved: the file keeps its value");
  // still a conflict on the next sync
  assert.deepEqual(L.planTokens({ model, fileText: text }).conflicts.map((c) => c.path), ["color.brand"]);
  // decide: the file wins
  ({ model, text, plan } = sync(model, text, { decide: (p) => (p === "color.brand" ? "file" : undefined) }));
  assert.equal(colorOf(model, "color/brand"), "#bbbbbb");
  assert.deepEqual(L.planTokens({ model, fileText: text }).conflicts, []);
  // another conflict, the design wins
  model = setColor(model, "color/brand", "#cccccc");
  text = editFile(text, (j) => (j.color.brand.$value = "#dddddd"));
  ({ model, text } = sync(model, text, { prefer: "design" }));
  assert.equal(JSON.parse(text).color.brand.$value.hex, "#cccccc");
});

test("tokens: deletions in the file delete (detach) the variable; in the design they leave the file", () => {
  let { model, text } = sync(linked(), null);
  text = editFile(text, (j) => delete j.color.text);
  let plan;
  ({ model, text, plan } = sync(model, text));
  assert.deepEqual(plan.deletes.map((d) => d.path), ["color.text"]);
  assert.equal(varId(model, "color/text"), undefined);
  // design deletes a variable
  model = O.apply(model, { op: "var.delete", ids: [varId(model, "color/surface")], detach: true }).model;
  ({ model, text, plan } = sync(model, text));
  assert.deepEqual(plan.push, ["color.surface"]);
  assert.equal(JSON.parse(text).color.surface, undefined);
  // a token added to the file becomes a variable
  text = editFile(text, (j) => (j.color.accent = { $type: "color", $value: "#123456" }));
  ({ model, text, plan } = sync(model, text));
  assert.ok(varId(model, "color/accent"));
});

test("tokens: a new link to an existing file merges, differing tokens are conflicts; invalid JSON is an error", () => {
  const file = `${JSON.stringify({ color: { brand: { $type: "color", $value: "#000001" }, extra: { $type: "color", $value: "#000002" } } }, null, 2)}\n`;
  const plan = L.planTokens({ model: linked(), fileText: file });
  assert.deepEqual(plan.conflicts.map((c) => c.path), ["color.brand"]);
  assert.ok(plan.pull.includes("color.extra"));
  assert.ok(plan.push.includes("color.surface"));
  const { model } = sync(linked(), file, { prefer: "file" });
  assert.equal(colorOf(model, "color/brand"), "#000001");
  assert.ok(varId(model, "color/extra"));
  assert.match(L.planTokens({ model: linked(), fileText: "{ nope" }).error, /not valid JSON/);
});

test("tokens: a change in the design appears in the file text in well under a second", () => {
  let { model, text } = sync(linked(), null);
  const t0 = performance.now();
  model = setColor(model, "color/brand", "#010203");
  ({ text } = sync(model, text));
  assert.ok(performance.now() - t0 < 1000);
  assert.match(text, /#010203/);
});

test("files: created, regenerated, hand edits kept, conflicts, markers removed, nothing outside markers changes", async () => {
  let model = linked();
  const disk = new Map();
  const read = (p) => disk.get(p) ?? null;
  const write = (plan) => plan.files.filter((f) => f.write).forEach((f) => disk.set(f.path, f.text ?? f.bytes));
  let plan = await L.planFiles(model, { read, exportCode });
  assert.deepEqual(plan.files.map((f) => [f.path, f.status]), [["proto/index.html", "created"], ["proto/styles.css", "created"]]);
  write(plan);
  const html = disk.get("proto/index.html");
  assert.equal(parseRegions(html, "proto/index.html").regions[0].id, "home");
  assert.match(html.slice(0, html.indexOf("@ofini-proto")), /<head>[\s\S]*<body>/, "the head is outside the guards");
  // unchanged design: nothing to write
  plan = await L.planFiles(model, { read, exportCode });
  assert.deepEqual(plan.files.map((f) => f.status), ["unchanged", "unchanged"]);
  // the developer adds a script in the head and a rule after the region
  disk.set("proto/index.html", html.replace("</head>", '  <script src="app.js"></script>\n</head>'));
  disk.set("proto/styles.css", `${disk.get("proto/styles.css")}\n.mine { color: red; }\n`);
  // a design change regenerates both regions and keeps the developer's code
  const title = Object.values(model.nodes).find((n) => n.type === "text" && n.parent && model.nodes[n.parent]?.page === "p1");
  model = O.apply(model, { op: "node.update", id: title.id, set: { name: "Renamed title" } }).model;
  model = O.apply(model, { op: "node.update", id: "home", set: { "layout.gap": 31 } }).model;
  plan = await L.planFiles(model, { read, exportCode });
  assert.deepEqual(plan.files.map((f) => f.status), ["updated", "updated"]);
  write(plan);
  assert.match(disk.get("proto/index.html"), /app\.js/);
  assert.match(disk.get("proto/styles.css"), /\.mine \{ color: red; \}\n$/);
  assert.match(disk.get("proto/styles.css"), /gap: 31px/);
  // a hand edit inside the CSS region, then a design change: conflict, file untouched until resolved
  const edited = disk.get("proto/styles.css").replace("gap: 31px", "gap: 2px");
  disk.set("proto/styles.css", edited);
  plan = await L.planFiles(model, { read, exportCode });
  assert.equal(plan.files[1].status, "edited");
  model = O.apply(model, { op: "node.update", id: "home", set: { "layout.gap": 40 } }).model;
  plan = await L.planFiles(model, { read, exportCode });
  const css = plan.files[1];
  assert.equal(css.status, "conflict");
  assert.equal(css.write, false);
  const c = css.results.find((r) => r.status === "conflict");
  const resolved = resolveRegion(edited, css.path, c.id, "design", c.design);
  assert.match(resolved, /gap: 40px/);
  assert.match(resolved, /\.mine/);
  // markers removed: the file is the developer's
  disk.set("proto/index.html", "<p>mine</p>\n");
  plan = await L.planFiles(model, { read, exportCode });
  assert.equal(plan.files[0].status, "detached");
  assert.equal(plan.files[0].write, false);
});

test("open in code / open in Proto: locate a layer and the layer at an offset", async () => {
  const model = linked();
  const plan = await L.planFiles(model, { read: () => null, exportCode });
  const files = plan.files.map((f) => ({ path: f.path, text: f.text }));
  const at = L.locateNode(files, "home");
  assert.equal(at.path, "proto/index.html");
  assert.ok(files[0].text.slice(at.from).startsWith("<"));
  assert.equal(L.nodeIdAt(files[0].text, at.to + 5), "home");
  assert.equal(L.locateNode(files, "nothing"), null);
});

test("code → design: a linked screen edited as HTML comes back with its ids", async () => {
  const model = linked();
  const plan = await L.planFiles(model, { read: () => null, exportCode });
  const html = parseRegions(plan.files[0].text, "proto/index.html").regions[0].body.replace(/<\/div>\s*$/, '<p class="extra">Added in code</p></div>\n');
  const css = plan.files[1].text;
  const { ops } = L.refreshOps(model, "home", { html, css, importHtml, apply: O.apply });
  const next = O.applyAll(model, ops).model;
  assert.deepEqual(validate(next).errors, []);
  assert.ok(next.nodes.home, "the screen keeps its id");
  assert.equal(next.nodes.home.x, model.nodes.home.x);
  assert.ok(Object.values(next.nodes).some((n) => n.type === "text" && JSON.stringify(n.text).includes("Added in code")));
  const kept = Object.keys(model.nodes).filter((id) => next.nodes[id]);
  assert.ok(kept.length > 3, "elements with data-proto-id keep their ids");
});
