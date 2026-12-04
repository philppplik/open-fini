// Figma plugin compatibility (docs/figma-plugins.md): small self-written plugins run against a Proto design through
// the same runtime and bridge as in the app; plus manifests, network rules and the bridge's guards.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDocument } from "../../../app/src/engine/proto/schema.js";
import { applyAll } from "../../../app/src/engine/proto/ops.js";
import { validate } from "../../../app/src/engine/proto/validate.js";
import { parseManifest, allowedUrl, uiCsp, commandsOf, ManifestError } from "../../../app/src/engine/proto/plugins/manifest.js";
import { createBridge, PLUGIN_OPS } from "../../../app/src/engine/proto/plugins/bridge.js";
import { runPlugin, startPlugin, tick } from "./harness.js";

function design() {
  let m = emptyDocument({ pageId: "p1", created: "2026-01-01T00:00:00Z" });
  m = applyAll(m, [
    { op: "node.create", type: "frame", id: "nf1", page: "p1", fields: { name: "Screen", x: 0, y: 0, w: { mode: "fixed", value: 400 }, h: { mode: "fixed", value: 300 } } },
    { op: "node.create", type: "rect", id: "nr1", parent: "nf1", fields: { name: "Box A", x: 10, y: 10 } },
    { op: "node.create", type: "rect", id: "nr2", parent: "nf1", fields: { name: "Box B", x: 120, y: 10 } },
  ]).model;
  return m;
}
const valid = (m) => assert.deepEqual(validate(m).errors, [], "the design stays valid");
const byName = (m, n) => Object.values(m.nodes).find((x) => x.name === n);

test("plugin: create shapes, auto layout and text in one undo step", async () => {
  const s = await runPlugin(
    `
    const frame = figma.createFrame();
    frame.name = "Card";
    frame.resize(320, 200);
    frame.layoutMode = "VERTICAL";
    frame.itemSpacing = 12;
    frame.paddingLeft = frame.paddingRight = 16;
    frame.primaryAxisSizingMode = "AUTO";
    frame.fills = [{ type: "SOLID", color: { r: 1, g: 0, b: 0 } }];
    frame.cornerRadius = 8;
    frame.effects = [{ type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 0, visible: true, blendMode: "NORMAL" }];
    const r = figma.createRectangle();
    r.name = "Hero";
    r.resize(100, 50);
    r.layoutSizingHorizontal = "FILL";
    frame.appendChild(r);
    const e = figma.createEllipse();
    frame.appendChild(e);
    figma.loadFontAsync({ family: "Inter", style: "Bold" }).then(() => {
      const t = figma.createText();
      t.fontName = { family: "Inter", style: "Bold" };
      t.characters = "Hello";
      t.fontSize = 20;
      frame.insertChild(0, t);
      figma.currentPage.selection = [frame];
      figma.closePlugin("done");
    });
  `,
    { model: design(), manifest: { name: "Shapes", id: "shapes", api: "1.0.0", main: "code.js" } },
  );
  valid(s.model);
  assert.equal(s.closed, "done");
  const card = byName(s.model, "Card");
  assert.deepEqual(card.layout, { type: "flex", dir: "column", gap: 12, pad: [0, 16, 0, 16] });
  assert.deepEqual(card.h, { mode: "hug" });
  assert.deepEqual(card.fills, [{ type: "solid", color: "#ff0000" }]);
  assert.equal(card.radius, 8);
  assert.equal(card.effects[0].color, "#00000040");
  const kids = Object.values(s.model.nodes).filter((n) => n.parent === card.id).sort((a, b) => (a.ord < b.ord ? -1 : 1));
  assert.deepEqual(kids.map((n) => n.type), ["text", "rect", "ellipse"]);
  assert.equal(kids[0].text.runs[0].t, "Hello");
  assert.equal(kids[0].text.style.weight, 700);
  assert.equal(kids[0].text.style.size, 20);
  assert.deepEqual(kids[1].w, { mode: "fill" });
  assert.deepEqual(s.selection, [card.id]);
  assert.ok(s.steps.length <= 2, `at most one step per task (${s.steps.length})`);
  assert.ok(s.steps.every((x) => x.label === "Plugin: Shapes"));
});

test("plugin: rename the selected layers and read the selection", async () => {
  const s = await runPlugin(
    `
    const sel = figma.currentPage.selection;
    figma.notify(sel.length + " selected: " + sel.map((n) => n.type + " " + n.name).join(", "));
    sel.forEach((n, i) => (n.name = "Item " + (i + 1)));
    const found = figma.currentPage.findAll((n) => n.type === "RECTANGLE").length;
    figma.closePlugin("renamed " + found);
  `,
    { model: design(), selection: ["nr1", "nr2"] },
  );
  valid(s.model);
  assert.equal(s.notes[0].text, "2 selected: RECTANGLE Box A, RECTANGLE Box B");
  assert.equal(s.model.nodes.nr1.name, "Item 1");
  assert.equal(s.model.nodes.nr2.name, "Item 2");
  assert.equal(s.closed, "renamed 2");
  assert.equal(s.steps.length, 1, "the renames are one undo step");
});

test("plugin: tree navigation, parent, children, clone, remove, getNodeById", async () => {
  const s = await runPlugin(
    `
    const a = figma.getNodeById("nr1");
    if (a.parent.name !== "Screen" || a.parent.children.length !== 2) throw new Error("tree");
    const copy = a.clone();
    copy.x = 300;
    figma.getNodeById("nr2").remove();
    if (figma.getNodeById("nr2") !== null && !figma.getNodeById("nr2").removed) throw new Error("removed");
    figma.closePlugin(String(a.parent.children.length) + " " + (a === figma.getNodeById("nr1")));
  `,
    { model: design() },
  );
  valid(s.model);
  assert.equal(s.closed, "2 true");
  assert.equal(s.model.nodes.nr2, undefined);
  const copies = Object.values(s.model.nodes).filter((n) => n.name === "Box A");
  assert.equal(copies.length, 2);
  assert.ok(copies.some((n) => n.x === 300));
});

test("plugin: a UI round trip through figma.ui and pluginMessage", async () => {
  const p = startPlugin(
    `
    figma.showUI(__html__, { width: 240, height: 120 });
    figma.ui.onmessage = (msg) => {
      if (msg.type === "create") {
        for (let i = 0; i < msg.count; i++) figma.createRectangle().name = "R" + i;
        figma.ui.postMessage({ type: "created", count: msg.count });
      }
      if (msg.type === "close") figma.closePlugin();
    };
  `,
    { model: design(), html: "<button>Create</button>" },
  );
  await tick();
  assert.deepEqual(p.state.ui.shown, { html: "<button>Create</button>", width: 240, height: 120, visible: true, title: "" });
  p.bridge.uiMessage({ type: "create", count: 3 });
  await tick();
  assert.deepEqual(p.state.ui.posted, [{ type: "created", count: 3 }]);
  p.bridge.uiMessage({ type: "close" });
  const s = await p.done;
  valid(s.model);
  assert.equal(Object.values(s.model.nodes).filter((n) => /^R\d$/.test(n.name)).length, 3);
  assert.ok(s.ui.closed);
});

test("plugin: writing text without loading its font fails like in Figma; separate tasks are separate undo steps", async () => {
  const s = await runPlugin(
    `
    const t = figma.createText();
    let msg = "";
    try { t.characters = "x"; } catch (e) { msg = e.message; }
    setTimeout(() => {
      figma.getNodeById("nr1").name = "Later";
      figma.commitUndo();
      figma.getNodeById("nr2").name = "Later 2";
      figma.closePlugin(msg.includes("unloaded font") ? "font" : "no error");
    }, 0);
  `,
    { model: design() },
  );
  assert.equal(s.closed, "font");
  assert.equal(s.steps.length, 3, "create, then two steps split by commitUndo");
});

test("plugin: variables, modes, bound paints and client storage", async () => {
  const store = new Map();
  const s = await runPlugin(
    `
    (async () => {
      const c = figma.variables.createVariableCollection("Theme");
      const dark = c.addMode("Dark");
      const v = figma.variables.createVariable("brand", c, "COLOR");
      v.setValueForMode(c.defaultModeId, { r: 0, g: 0, b: 1 });
      v.setValueForMode(dark, { r: 0, g: 0, b: 0.5 });
      const r = figma.getNodeById("nr1");
      r.fills = [figma.variables.setBoundVariableForPaint({ type: "SOLID", color: { r: 0, g: 0, b: 0 } }, "color", v)];
      await figma.clientStorage.setAsync("last", { id: v.id });
      const back = await figma.clientStorage.getAsync("last");
      const list = await figma.variables.getLocalVariablesAsync("COLOR");
      figma.closePlugin(list.length + " " + (back.id === v.id) + " " + r.boundVariables.fills[0].id.startsWith("v"));
    })();
  `,
    { model: design(), storage: store },
  );
  valid(s.model);
  assert.equal(s.closed, "1 true true");
  const [vid, v] = Object.entries(s.model.vars.items)[0];
  assert.equal(v.name, "brand");
  assert.deepEqual(Object.values(v.values), ["#0000ff", "#000080"]);
  assert.deepEqual(s.model.nodes.nr1.fills[0].color, { $var: vid });
  assert.ok(store.has("last"));
});

test("plugin: components, instances and variants", async () => {
  const s = await runPlugin(
    `
    const a = figma.createComponent(); a.name = "Size=sm";
    const b = figma.createComponent(); b.name = "Size=lg";
    const set = figma.combineAsVariants([a, b], figma.currentPage);
    const inst = b.createInstance();
    inst.x = 500;
    figma.commitUndo();
    // no waiting for the host: the mirror already knows the set's variant properties
    inst.setProperties({ Size: "sm" });
    figma.closePlugin(inst.type + " " + set.type + " " + inst.mainComponent.name);
  `,
    { model: design() },
  );
  valid(s.model);
  assert.equal(s.closed, "INSTANCE COMPONENT_SET Size=sm");
  const inst = Object.values(s.model.nodes).find((n) => n.type === "instance");
  assert.deepEqual(inst.variant, { Size: "sm" });
  assert.equal(s.model.nodes[inst.of].type, "componentSet");
});

test("plugin: no network globals; fetch only with approval and an allowed domain", async () => {
  const calls = [];
  const fetch = async (url) => (calls.push(url), { status: 200, statusText: "OK", headers: {}, body: '{"ok":true}' });
  const manifest = { name: "Net", id: "net", api: "1.0.0", main: "code.js", networkAccess: { allowedDomains: ["https://api.example.com"] } };
  const code = `
    (async () => {
      const out = [typeof XMLHttpRequest, typeof WebSocket, typeof require, typeof process];
      try { const r = await fetch("https://api.example.com/x"); out.push((await r.json()).ok); } catch (e) { out.push("denied"); }
      try { await fetch("https://evil.example.org/"); out.push("leak"); } catch (e) { out.push("blocked"); }
      figma.closePlugin(out.join(","));
    })();
  `;
  let s = await runPlugin(code, { model: design(), manifest, fetch });
  assert.equal(s.closed, "undefined,undefined,undefined,undefined,denied,blocked");
  s = await runPlugin(code, { model: design(), manifest, fetch, network: { approved: true } });
  assert.equal(s.closed, "undefined,undefined,undefined,undefined,true,blocked");
  assert.deepEqual(calls, ["https://api.example.com/x"]);
});

test("plugin: errors in the plugin are reported, the design is untouched by refused batches", async () => {
  const p = startPlugin(`figma.getNodeById("nr1").name = "ok"; throw new Error("boom");`, { model: design() });
  await tick(10);
  assert.ok(p.state.errors.some((e) => /boom/.test(e)));
  assert.equal(p.state.model.nodes.nr1.name, "ok");
  // a hostile message straight to the bridge: an operation plugins may not run, and an invalid change
  const before = p.state.model;
  p.bridge.receive({ ofp: 1, t: "ops", seq: 99, ops: [{ op: "restore", nodes: {} }] });
  p.bridge.receive({ ofp: 1, t: "ops", seq: 100, ops: [{ op: "node.update", id: "nr1", set: { w: { mode: "bogus" } } }] });
  assert.equal(p.state.model, before);
  assert.ok(p.state.errors.some((e) => /cannot run “restore”/.test(e)));
});

test("plugin: selection and page changes from the editor reach the plugin as events", async () => {
  const p = startPlugin(
    `
    let n = 0;
    figma.on("selectionchange", () => {
      n++;
      figma.closePlugin(n + ":" + figma.currentPage.selection.map((x) => x.name).join(","));
    });
  `,
    { model: design() },
  );
  await tick();
  p.state.selection = ["nr2"];
  p.bridge.changed({ selection: true });
  const s = await p.done;
  assert.equal(s.closed, "1:Box B");
});

// ------------------------------------------------------------------------------------------------ manifests

test("manifest: validation, warnings, commands", () => {
  const { manifest, warnings } = parseManifest({ name: "X", id: "1", api: "1.0.0", main: "code.js", ui: "ui.html", editorType: ["figma", "figjam"], permissions: ["currentuser"], menu: [{ name: "A", command: "a" }, { separator: true }, { name: "Sub", menu: [{ name: "B", command: "b" }] }] });
  assert.equal(manifest.ui, "ui.html");
  assert.ok(warnings.some((w) => /currentuser/.test(w)));
  assert.ok(warnings.some((w) => /networkAccess/.test(w)));
  assert.deepEqual(commandsOf(manifest).map((c) => [c.command, c.path.join("/")]), [["a", ""], ["b", "Sub"]]);
  assert.throws(() => parseManifest({ name: "X", main: "../code.js" }), ManifestError);
  assert.throws(() => parseManifest({ name: "X", main: "c.js", editorType: ["dev"] }), /Dev Mode/);
  assert.throws(() => parseManifest({ name: "X", main: "c.js", editorType: ["figjam"] }), /figjam/);
  assert.throws(() => parseManifest({ name: "X", main: "c.js", containsWidget: true }), /Widgets/);
  assert.throws(() => parseManifest("{"), /JSON/);
});

test("manifest: network allowlist and UI policy", () => {
  const { manifest } = parseManifest({ name: "N", main: "c.js", networkAccess: { allowedDomains: ["api.example.com", "*.cdn.example.net", "https://x.example.org/v1/", "wss://live.example.com"], devAllowedDomains: ["http://localhost:3000"] } });
  const ok = (u, o = { approved: true }) => allowedUrl(u, manifest, o);
  assert.ok(ok("https://api.example.com/a"));
  assert.ok(!ok("http://api.example.com/a"), "https only without a scheme");
  assert.ok(!ok("https://api.example.com/a", { approved: false }), "needs the user's approval");
  assert.ok(ok("https://a.cdn.example.net/x"));
  assert.ok(!ok("https://cdn.example.net/x"));
  assert.ok(ok("https://x.example.org/v1/items"));
  assert.ok(!ok("https://x.example.org/v2/items"));
  assert.ok(ok("wss://live.example.com/"));
  assert.ok(!ok("https://user:pw@api.example.com/"));
  assert.ok(!ok("http://localhost:3000/"));
  assert.ok(ok("http://localhost:3000/", { approved: true, dev: true }));
  assert.ok(!allowedUrl("https://a.com", parseManifest({ name: "N", main: "c.js", networkAccess: { allowedDomains: ["none"] } }).manifest, { approved: true }));
  assert.match(uiCsp(manifest, false), /connect-src 'none'/);
  assert.match(uiCsp(manifest, true), /connect-src https:\/\/api\.example\.com/);
});

test("bridge: only the listed operations, and every batch is one labeled step", () => {
  assert.ok(!PLUGIN_OPS.includes("restore") && !PLUGIN_OPS.includes("node.place") && !PLUGIN_OPS.includes("tokens.import"));
  const steps = [];
  const sent = [];
  let model = design();
  const b = createBridge({ manifest: parseManifest({ name: "B", main: "c.js" }).manifest, post: (m) => sent.push(m), getState: () => ({ model, page: "p1", selection: [] }), apply: (ops, label) => ((model = applyAll(model, ops).model), steps.push(label)) });
  b.receive({ ofp: 1, t: "ops", seq: 1, ops: [{ op: "node.update", id: "nr1", set: { name: "A" } }, { op: "node.update", id: "nr2", set: { name: "B" } }] });
  assert.deepEqual(steps, ["Plugin: B"]);
  assert.equal(sent[0].t, "ack");
  assert.equal(sent[0].ok, true);
  assert.equal(sent[0].snapshot.model.nodes.nr1.name, "A");
  assert.equal(sent[0].snapshot.model.media, undefined, "media bytes stay in the app");
});
