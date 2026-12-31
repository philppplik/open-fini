// Prototype HTML export (engine/proto/prototype-html.js, docs/proto-studio.md ▸ Prototypes ▸ Export as an HTML
// prototype): the structure of the file, the escaping of design text, the Content-Security-Policy, the wiring of flows,
// interactions, variables and media into the embedded data, the options, the exportCode format, the live-room presence
// of a presented preview, and that the inlined player (prototype-runtime.gen.js) matches its sources.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { exportPrototype, scriptJson, scriptText, PROTOTYPE_FILE } from "../../app/src/engine/proto/prototype-html.js";
import { exportCode, EXPORT_FORMATS, FORMATS } from "../../app/src/engine/proto/codegen/index.js";
import { RUNTIME_JS } from "../../app/src/engine/proto/prototype-runtime.gen.js";
import { parseHtml } from "../../app/src/engine/web/html.js";
import { validateMessage } from "../../app/src/collab/protocol.js";
import { flowModel } from "./flow-fixture.js";

const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
const EVIL = '</script><img src=x onerror="alert(1)"><!-- & \u2028\u2029';

/** The scripts of a file: [{ attrs, body }]. */
const scripts = (html) =>
  parseHtml(html).elements.filter((e) => e.tag === "script").map((e) => ({ attrs: html.slice(e.open.start + "<script".length, e.open.end - 1), body: html.slice(e.open.end, e.close.start) }));
const dataOf = (html) => JSON.parse(scripts(html).find((s) => s.attrs.includes("application/json")).body);

test("golden structure: one document, the design as JSON, one hashed inline player, a strict policy", async () => {
  const res = await exportPrototype(flowModel());
  assert.equal(res.format, "prototype-html");
  assert.equal(res.entry, PROTOTYPE_FILE);
  assert.deepEqual(res.files.map((f) => f.path), ["prototype.html"]);
  const html = res.files[0].text;
  const lines = html.split("\n");
  assert.deepEqual(lines.slice(0, 4), ["<!doctype html>", '<html lang="en">', "<head>", '<meta charset="utf-8">']);
  assert.match(html, /<title>Flow<\/title>/);
  assert.ok(html.trimEnd().endsWith("</body>\n</html>"));
  const list = scripts(html);
  assert.equal(list.length, 2, "the data and the player, nothing else");
  assert.equal(list[0].attrs, ' type="application/json" id="of-proto-data"');
  assert.equal(list[1].attrs, "");
  assert.equal(list[1].body, RUNTIME_JS, "the player is inlined unchanged");
  // the policy allows exactly that script (by hash) and no network
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)[1];
  const hash = createHash("sha256").update(list[1].body, "utf8").digest("base64");
  assert.equal(csp, `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'`);
  assert.doesNotMatch(html, /\s(src|href)=/i, "no external resources");
  assert.doesNotMatch(html.replace(list[1].body, ""), /\son[a-z]+=/i, "no inline event handlers outside the escaped data");
  assert.deepEqual(res.stats, { screens: 4, flows: 1, interactions: 5, media: 0, bytes: Buffer.byteLength(html) });
  assert.deepEqual(res.warnings, []);
  // byte-identical for the same design
  assert.equal((await exportPrototype(flowModel())).files[0].text, html);
});

test("design text cannot break out of the data or the title", async () => {
  const m = flowModel();
  m.nodes.h1.text.runs[0].t = EVIL;
  m.nodes.go.name = EVIL;
  m.meta.title = EVIL;
  const html = (await exportPrototype(m, { labels: { noscript: EVIL } })).files[0].text;
  assert.equal(scripts(html).length, 2, "still exactly two scripts");
  assert.equal(html.match(/<\/script>/g).length, 2);
  assert.ok(!html.includes("<img"), "no markup from the design");
  assert.ok(!html.includes("<!-- &"));
  assert.ok(!/[\u2028\u2029]/.test(scripts(html)[0].body), "line and paragraph separators are escaped in the data");
  assert.match(html, /<title>&lt;\/script&gt;&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  const data = dataOf(html);
  assert.equal(data.model.nodes.h1.text.runs[0].t, EVIL, "the text round-trips exactly");
  assert.equal(data.model.nodes.go.name, EVIL);
  assert.equal(data.labels.noscript, EVIL);
  // the helpers
  assert.equal(scriptJson({ a: "</script>&" }), '{"a":"\\u003c/script\\u003e\\u0026"}');
  assert.equal(scriptText('x="</SCRIPT>";y="<!--"'), 'x="<\\/SCRIPT>";y="<\\!--"');
  assert.doesNotMatch(RUNTIME_JS, /<\/script|<!--|innerHTML|insertAdjacentHTML|document\.write|fetch\(|XMLHttpRequest|\beval\(|new Function/i, "the player parses no HTML and fetches nothing");
});

test("interactions wiring: flows, start, interactions, variables and overlays reach the player unchanged", async () => {
  const m = flowModel();
  const data = dataOf((await exportPrototype(m)).files[0].text);
  assert.equal(data.v, 1);
  assert.deepEqual(data.flows, [{ id: "f1", name: "Onboarding", start: "home" }]);
  assert.equal(data.flow, "f1", "the first flow starts the prototype");
  assert.equal(data.start, null);
  for (const id of ["go", "back-btn", "done-btn", "h1", "card1"]) assert.deepEqual(data.model.nodes[id].proto, m.nodes[id].proto, id);
  assert.deepEqual(data.model.nodes.go.proto[0].do[0], { act: "navigate", to: "details", tr: { type: "smart", dur: 300, ease: "ease-out" } });
  assert.deepEqual(data.model.vars, m.vars, "variables (and their expressions' targets) are embedded");
  assert.deepEqual(Object.keys(data.model).sort(), ["breakpoints", "media", "meta", "nodes", "pages", "schema", "styles", "vars"].filter((k) => k in data.model).sort());
  assert.equal(data.model.code, undefined, "code links stay out");
  assert.deepEqual(data.labels.back, "Back");
});

test("options: a flow by id or name, a start layer, a page; errors and warnings", async () => {
  const m = flowModel();
  m.pages.p1.flows.push({ id: "f2", name: "Shortcut", start: "details" });
  assert.equal(dataOf((await exportPrototype(m, { flow: "Shortcut" })).files[0].text).flow, "f2");
  assert.equal(dataOf((await exportPrototype(m, { flow: "f2" })).files[0].text).flow, "f2");
  const fromLayer = dataOf((await exportPrototype(m, { start: "done-btn" })).files[0].text);
  assert.equal(fromLayer.flow, null);
  assert.equal(fromLayer.start, "details", "a layer starts at its top-level frame");
  await assert.rejects(exportPrototype(m, { flow: "Nope" }), /There is no flow “Nope”/);
  await assert.rejects(exportPrototype(m, { start: "nope" }), /There is no layer/);
  await assert.rejects(exportPrototype(m, { page: "p9" }), /There is no page/);
  // an interaction that points nowhere is reported, the file is still written
  m.nodes.h3.proto = [{ on: { type: "click" }, do: [{ act: "navigate", to: "gone" }] }];
  m.pages.p1.flows.push({ id: "f3", name: "End", start: "done" });
  const res = await exportPrototype(m);
  assert.ok(res.warnings.some((w) => w.key === "h3" && /may not play as designed/.test(w.message)));
  const empty = await exportPrototype({ ...m, pages: { p1: { ...m.pages.p1, flows: [] } }, nodes: {} });
  assert.ok(empty.warnings.some((w) => /no frame to play/.test(w.message)));
});

test("images are embedded as data: URLs (other media types are left out); bytes never reach the model JSON", async () => {
  const m = flowModel();
  m.media = { m1: { id: "m1", mime: "image/png", name: "dot", bytes: PNG }, m2: { id: "m2", mime: "video/mp4", name: "clip", bytes: new Uint8Array([1, 2]) } };
  const res = await exportPrototype(m);
  const data = dataOf(res.files[0].text);
  assert.equal(data.media.m1, `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`);
  assert.equal(data.media.m2, undefined);
  assert.deepEqual(data.model.media.m1, { id: "m1", mime: "image/png", name: "dot" });
  assert.equal(res.stats.media, 1);
  assert.ok(res.warnings.some((w) => w.key === "m2"));
});

test("exportCode knows the format; the code formats (and Code studio links) do not", async () => {
  assert.ok(EXPORT_FORMATS.includes("prototype-html"));
  assert.ok(!FORMATS.includes("prototype-html"));
  const res = await exportCode(flowModel(), { format: "prototype-html", ids: ["card2"] });
  assert.equal(res.entry, "prototype.html");
  assert.equal(res.ir, null);
  assert.equal(dataOf(res.files[0].text).start, "details");
});

test("a presented preview travels in the live room's presence (and is validated)", () => {
  const ok = validateMessage({ t: "presence", ts: 1, studio: "proto", doc: "d_1", page: "p1", play: { frame: "home", flow: "f1", ov: [{ id: "menu", pos: "bottom", dim: "#00000066" }] } });
  assert.equal(ok.ok, true, ok.error);
  assert.deepEqual(ok.msg.play, { frame: "home", flow: "f1", ov: [{ id: "menu", pos: "bottom", dim: "#00000066" }] });
  assert.equal(validateMessage({ t: "presence", ts: 1, studio: "proto", play: { frame: "home", ov: [{ id: "menu", pos: "middle" }] } }).ok, false);
  assert.match(validateMessage({ t: "presence", ts: 1, studio: "proto", play: { ov: [] } }).error, /frame/);
  assert.equal(validateMessage({ t: "presence", ts: 1, studio: "proto", play: { frame: "home", script: "x" } }).ok, false);
  assert.equal(validateMessage({ t: "presence", ts: 1, studio: "proto", play: { frame: "<b>" } }).ok, false);
});

test("the inlined player is up to date with its sources (npm run proto:runtime)", async (t) => {
  let fresh;
  try {
    ({ runtimeIsFresh: fresh } = await import("../../scripts/proto-runtime.mjs"));
    await import("esbuild");
  } catch {
    return t.skip("esbuild is not installed");
  }
  assert.ok(await fresh(), "app/src/engine/proto/prototype-runtime.gen.js is out of date: run npm run proto:runtime");
});
