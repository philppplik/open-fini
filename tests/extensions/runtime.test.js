import test from "node:test";
import assert from "node:assert/strict";
import { historyMark, mergeSince } from "../../app/src/extensions/history.js";
import { History } from "../../app/src/core/history.js";
import { buildPanelDocument, buildMainDocument, resolveRef, FRAME_CSP, MAIN_CSP, scriptUrl } from "../../app/src/extensions/html.js";
import { RUNTIME_SRC } from "../../app/src/extensions/runtime-src.js";
import { buildScaffold } from "../../app/src/extensions/scaffold.js";
import { validateManifest, describePermission, shortTitle, STUDIO_IDS } from "../../app/src/extensions/manifest.js";
import { localizeManifest } from "../../app/src/extensions/i18n.js";
import { KIT_SRC } from "../../app/src/extensions/kit-src.js";
import vm from "node:vm";

const entry = (label, n = 1) => ({ label, ops: Array.from({ length: n }, () => ({ undo() {}, redo() {} })), bytes: 10, touched: new Set([label]), structure: label === "b" });

test("every entry an extension command adds becomes one undo step", () => {
  const h = new History();
  h.push(entry("before"));
  const mark = historyMark(h);
  h.push(entry("a", 2));
  h.push(entry("b", 3));
  h.push(entry("c"));
  assert.equal(h.entries.length, 4);
  assert.equal(mergeSince(h, mark, "Ext: Grid"), 3);
  assert.equal(h.entries.length, 2);
  assert.equal(h.index, 2);
  const merged = h.entries[1];
  assert.equal(merged.label, "Ext: Grid");
  assert.equal(merged.ops.length, 6);
  assert.equal(merged.structure, true);
  assert.deepEqual([...merged.touched].sort(), ["a", "b", "c"]);
  assert.equal(h.undo().label, "Ext: Grid");
  assert.equal(h.index, 1);
});

test("a single entry is only relabeled; no entries do nothing", () => {
  const h = new History();
  const mark = historyMark(h);
  assert.equal(mergeSince(h, mark, "x"), 0);
  h.push(entry("one"));
  assert.equal(mergeSince(h, mark, "Ext: One"), 0);
  assert.equal(h.entries[0].label, "Ext: One");
});

test("merging is skipped when the old history was trimmed away", () => {
  const h = new History({ limitEntries: 3 });
  for (const n of ["1", "2", "3"]) h.push(entry(n));
  const mark = historyMark(h);
  for (const n of ["a", "b", "c"]) h.push(entry(n));
  assert.equal(mergeSince(h, mark, "Ext"), 0);
});

test("resolveRef finds package files and ignores URLs", () => {
  const files = { "panel/ui.js": 1, "shared.css": 1 };
  assert.equal(resolveRef("ui.js", "panel/index.html", files), "panel/ui.js");
  assert.equal(resolveRef("../shared.css", "panel/index.html", files), "shared.css");
  assert.equal(resolveRef("https://x.test/a.js", "panel/index.html", files), null);
  assert.equal(resolveRef("missing.js", "panel/index.html", files), null);
});

test("panel documents inline local scripts and styles, drop remote ones, and start with the CSP", () => {
  const enc = (s) => new TextEncoder().encode(s);
  const files = { "p/ui.js": enc("window.x = 1;"), "p/ui.css": enc("b{color:red}") };
  const html = `<!doctype html><html><head><base href="https://evil.test/"><link rel="stylesheet" href="ui.css"><link rel="stylesheet" href="https://evil.test/x.css"></head><body><script src="ui.js"></script><script src="https://evil.test/x.js"></script><script>alert(1)</script><img src="https://evil.test/p.gif"></body></html>`;
  const out = buildPanelDocument({ config: { id: "a.b" }, runtimeSrc: RUNTIME_SRC, html, htmlPath: "p/index.html", files });
  assert.ok(out.indexOf("Content-Security-Policy") < out.indexOf("<script"), "CSP comes before any script");
  assert.ok(out.includes(FRAME_CSP.replace(/"/g, "&quot;")));
  assert.ok(!/evil\.test\/(x\.js|x\.css)/.test(out) && !out.includes("<base"));
  assert.ok(out.includes("<style>b{color:red}</style>"));
  assert.ok(out.includes(scriptUrl("window.x = 1;")));
  assert.ok(!/<script\b[^>]*>[^<]/i.test(out), "no inline script bodies remain");
  assert.ok(/<script src="data:text\/javascript;charset=utf-8,__ofxBoot/.test(out) || out.includes(scriptUrl("__ofxBoot()")));
});

test("the main document is a relay that runs config, runtime and extension code in a blob: worker", () => {
  const out = buildMainDocument({ config: { id: "a.b", version: "1.0.0" }, runtimeSrc: RUNTIME_SRC, mainCode: "function activate(){}" });
  assert.ok(!/<script\b[^>]*>[^<]/i.test(out), "no inline scripts");
  assert.match(out, /connect-src 'none'/);
  assert.ok(out.includes(MAIN_CSP) && /worker-src blob:/.test(MAIN_CSP) && !/worker-src blob:/.test(FRAME_CSP), "only the background frame may start a (blob:) worker");
  const relay = decodeURIComponent(/src="data:text\/javascript;charset=utf-8,([^"]*)"/.exec(out)[1]);
  assert.ok(relay.includes("new Worker(") && relay.includes("terminate()"), "starts and can kill a worker");
  assert.ok(relay.includes(JSON.stringify("function activate(){}")), "carries the extension code");
  new Function(relay); // eslint-disable-line no-new-func -- syntax check only
});

test("the runtime source is a self-contained IIFE", () => {
  assert.match(RUNTIME_SRC, /^\(function runtime\(\)/);
  assert.ok(RUNTIME_SRC.endsWith(")()"));
  assert.doesNotThrow(() => new Function(RUNTIME_SRC)); // parses
});

test("scaffolded extensions pass the manifest validator", () => {
  const s = buildScaffold({ name: "Hello Tools", description: "Says hello", permissions: ["ui"], commands: [{ id: "hello", title: "Say Hello", studios: ["vector"] }] });
  assert.equal(s.id, "local.hello-tools");
  const r = validateManifest(JSON.parse(s.files["openfini-extension.json"]), { hostVersion: "0.4.0" });
  assert.deepEqual(r.errors, []);
  assert.match(s.files["main.js"], /async function activate\(openfini\)/);
  assert.match(s.files["main.js"], /commands\.register\("hello"/);
  const custom = buildScaffold({ name: "X", mainJs: "// mine", commands: [{ title: "Run it" }] });
  assert.equal(custom.files["main.js"], "// mine\n");
  assert.equal(JSON.parse(custom.files["openfini-extension.json"]).contributes.commands[0].id, "run.it");
});

/** Starts the serialized runtime the way a background worker does. */
function boot(config) {
  const sent = [];
  const ctx = vm.createContext({ postMessage: (m) => sent.push(m), addEventListener() {}, setTimeout, clearTimeout, TextEncoder, TextDecoder, Intl, console });
  vm.runInContext(`const __OFX_CFG = ${JSON.stringify(config)}; globalThis.WorkerGlobalScope = class {}; ${RUNTIME_SRC}`, ctx);
  return { openfini: ctx.openfini, sent };
}

test("openfini.i18n translates with the English text as the key, with parameters and plurals", () => {
  const key = "{n, plural, one {# layer} other {# layers}} in {what}";
  const { openfini } = boot({ id: "a.b", locale: "de-DE", messages: { Insert: "Einfügen", [key]: "{n, plural, one {# Ebene} other {# Ebenen}} in {what}" }, theme: {}, settings: {} });
  assert.equal(openfini.i18n.locale, "de-DE");
  assert.equal(openfini.i18n.t("Insert"), "Einfügen");
  assert.equal(openfini.i18n.t("Not translated {x}", { x: 1 }), "Not translated 1");
  assert.equal(openfini.i18n.t(key, { n: 1, what: "A" }), "1 Ebene in A");
  assert.equal(openfini.i18n.t(key, { n: 1234, what: "A" }), "1.234 Ebenen in A");
  assert.equal(openfini.kit, undefined, "a background script has no controls");
});

test("the kit is plain code that a panel document carries", () => {
  assert.doesNotThrow(() => new vm.Script(KIT_SRC));
  const files = { "p.html": new TextEncoder().encode("<body></body>") };
  const doc = buildPanelDocument({ config: { id: "a.b" }, runtimeSrc: RUNTIME_SRC, kitSrc: KIT_SRC, html: "<body></body>", htmlPath: "p.html", files });
  assert.match(doc, /k-field/, "with its styles");
});

test("a manifest is translated by its English texts; ids and texts for the model stay", () => {
  const raw = { id: "a.b", name: "Tool", description: "Does it.", contributes: { commands: [{ id: "Go", title: "Go" }], vibeTools: [{ name: "go", description: "Go" }] } };
  const files = { "locales/de.json": JSON.stringify({ Tool: "Werkzeug", "Does it.": "Macht es.", Go: "Los" }) };
  const de = localizeManifest(raw, files, "de-AT");
  assert.deepEqual([de.name, de.description, de.contributes.commands[0], de.contributes.vibeTools[0].description], ["Werkzeug", "Macht es.", { id: "Go", title: "Los" }, "Go"]);
  assert.equal(localizeManifest(raw, files, "fr"), raw);
});

test("permissions are explained in words, with an icon the app has", async () => {
  const { existsSync } = await import("node:fs");
  for (const p of ["document.read", "document.write", "ui", "storage", "files", "export", "vibe", "commands", "assets", "network:https://a.b"]) {
    const d = describePermission(p);
    assert.ok(d.label && d.text, p);
    assert.ok(existsSync(new URL(`../../app/vendor/shoelace/assets/icons/${d.icon}.svg`, import.meta.url)), `${p}: icon ${d.icon}`);
  }
  assert.equal(shortTitle("Palette Pro: Check", "Palette Pro"), "Check");
});

test("a manifest can name every studio and a preview", () => {
  const m = { id: "acme.kit", name: "X", version: "1.0.0", engines: { openfini: ">=0.4.0" }, preview: "preview.svg", permissions: [], contributes: { panels: [{ id: "p", title: "P", html: "p.html", studios: STUDIO_IDS.filter((s) => s !== "vibe") }] } };
  const r = validateManifest(m, { hostVersion: "1.0.0" });
  assert.deepEqual(r.errors, []);
  assert.equal(r.manifest.preview, "preview.svg");
  assert.equal(validateManifest({ ...m, preview: "../x.svg" }, { hostVersion: "1.0.0" }).ok, false);
});
