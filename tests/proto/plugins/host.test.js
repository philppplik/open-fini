// The app side of Figma plugins that runs without a browser: the worker prelude compiles, plugin packages are read
// from files, and the UI document gets its policy first and its inline scripts as data: URLs.
import test from "node:test";
import assert from "node:assert/strict";
import { RUNTIME_SRC, pluginFromFiles, uiDocument } from "../../../app/src/proto/plugins/host.js";
import { uiCsp, parseManifest } from "../../../app/src/engine/proto/plugins/manifest.js";

const enc = (s) => new TextEncoder().encode(s);

test("host: the worker prelude is valid JavaScript and defines __ofxBoot", () => {
  const f = new Function("__OFX_CFG", "self", "parent", `${RUNTIME_SRC}\nreturn typeof __ofxBoot;`);
  const self = { addEventListener() {}, setTimeout, postMessage() {} };
  assert.equal(f({ html: "", uiFiles: {} }, self, {}), "function");
  assert.equal(typeof self.figma.createRectangle, "function");
});

test("host: a plugin from a folder or ZIP (manifest at the top or one folder down)", () => {
  const p = pluginFromFiles({ "my-plugin/manifest.json": enc(JSON.stringify({ name: "Hi", id: "42", api: "1.0.0", main: "dist/code.js", ui: "dist/ui.html", editorType: ["figma"] })), "my-plugin/dist/code.js": enc("figma.closePlugin()"), "my-plugin/dist/ui.html": enc("<p>UI</p>") });
  assert.equal(p.id, "42");
  assert.equal(p.main, "figma.closePlugin()");
  assert.equal(p.html, "<p>UI</p>");
  assert.throws(() => pluginFromFiles({ "a.js": enc("") }), /manifest\.json/);
  assert.throws(() => pluginFromFiles({ "manifest.json": enc(JSON.stringify({ name: "X", main: "missing.js" })) }), /missing/);
});

test("host: the UI document puts the policy first and turns inline scripts into data: URLs", () => {
  const csp = uiCsp(parseManifest({ name: "U", main: "c.js" }).manifest, false);
  const doc = uiDocument(`<script>parent.postMessage({ pluginMessage: 1 }, "*")</script><script src="data:text/javascript,1"></script><b>x</b>`, csp);
  assert.ok(doc.indexOf("Content-Security-Policy") < doc.indexOf("<script"));
  assert.match(doc, /connect-src 'none'/);
  assert.ok(!/<script>[^<]/i.test(doc), "no inline script bodies remain");
  assert.match(doc, /<script src="data:text\/javascript;charset=utf-8,parent\.postMessage/);
});
