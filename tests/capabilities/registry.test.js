// The capability registry: one definition, the same behavior on every surface (docs/adr/0039-capability-registry.md).
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { ACCESS, defineCapability, strictest } from "../../app/src/capabilities/define.js";
import { CapabilityRegistry, loadCapabilities } from "../../app/src/capabilities/registry.js";
import { runCapability } from "../../app/src/capabilities/run.js";
import { resolvePages, resolveMaster } from "../../app/src/capabilities/refs.js";
import { errorResult } from "../../app/src/capabilities/errors.js";
import { capabilityTools } from "../../app/src/capabilities/adapters/tool.js";
import { callMcpTool, mcpTools } from "../../app/src/capabilities/adapters/mcp.js";
import { cliExample, cliFlags, cliInput, shellQuote } from "../../app/src/capabilities/adapters/cli.js";
import { cell } from "../../app/src/capabilities/adapters/docs.js";
import { registerCapabilityCommands } from "../../app/src/capabilities/adapters/command.js";
import { PresetList } from "../../app/src/capabilities/presets.js";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { fakeApp } from "../vibe/helpers.js";

const layout = await loadCapabilities("layout");
const base = (o = {}) => ({
  id: "layout.frame.update", label: "Change Frame", summary: "Changes a frame.", access: "write", undo: "step",
  input: { type: "object", properties: { name: { type: "string" } }, additionalProperties: false },
  examples: [{ says: "x", input: {} }], surfaces: { tool: "layout_frame" }, run: () => ({}), ...o,
});
const newDoc = (pages = 5) => {
  const doc = new Doc({ name: "Book", width: 400, height: 600, pages, studio: "layout" });
  doc.history.clear();
  return doc;
};
/** Document content without timestamps, for before and after comparisons. */
const content = (doc) => JSON.stringify({ ...doc.toJSON(), modifiedAt: 0 });
const code = (fn) => {
  try {
    fn();
  } catch (e) {
    return errorResult(e);
  }
  return null;
};

test("a definition is complete, checked and frozen", () => {
  const c = defineCapability(base());
  assert.equal(c.dryRun, true, "a write that is one undo step has a dry run");
  assert.throws(() => (c.access = "read"), TypeError);
  assert.throws(() => (c.input.properties.name.type = "number"), TypeError);
  for (const [patch, msg] of [
    [{ id: "frame" }, /studio\.noun\.verb/], [{ id: "layout.frame.frobnicate" }, /verbs/], [{ access: "harmless" }, /access/], [{ undo: undefined }, /undo/],
    [{ undo: "none" }, /undoReason/], [{ headless: false }, /headlessReason/], [{ examples: [] }, /example/], [{ examples: [{ says: "x", input: { nope: 1 } }] }, /does not fit/],
    [{ input: { type: "object", properties: {} } }, /additionalProperties/], [{ input: { type: "object", properties: { a: { $ref: "#" } }, additionalProperties: false } }, /schema subset/],
  ]) assert.throws(() => defineCapability(base(patch)), msg, JSON.stringify(patch));
});

test("access can be tightened, never loosened, and existing names cannot be taken over", () => {
  assert.equal(strictest("read", "write"), "write");
  assert.equal(strictest("exec", "read"), "exec");
  assert.equal(strictest("read", "made-up"), ACCESS.at(-1), "an unknown class counts as the strictest");
  const r = new CapabilityRegistry([base()]);
  // an extension declares a harmless read: a person is asked anyway
  const ext = r.add(base({ id: "app.weather.get", access: "read", undo: undefined, surfaces: { tool: "ext_weather" } }), { source: "extension" });
  assert.equal(ext.access, "external");
  const tool = capabilityTools(r, {}).find((t) => t.name === "ext_weather");
  assert.equal(tool.alwaysAsk, true);
  assert.ok(tool.needsApproval({}));
  assert.ok(!tool.readOnly);
  assert.throws(() => r.add(base({ access: "read", undo: undefined })), /exists already/);
  assert.throws(() => r.add(base({ id: "layout.other.get" }), { source: "extension" }), /ext_/);
  assert.throws(() => r.add(base({ id: "app.other.get", surfaces: { command: { id: "file.save" } } }), { source: "extension" }), /command ids/);
  assert.throws(() => r.add(base({ id: "layout.other.get", access: "read", undo: undefined }), { source: "document" }), /cannot come from document/);
  assert.throws(() => r.add(base({ id: "layout.frame.get", access: "read", undo: undefined })), /would mix/, "reads and writes never share a tool");
  assert.equal(r.get("layout.frame.update").access, "write");
});

test("every example of every capability runs, dry-runs without a trace and is one undo step", () => {
  for (const cap of layout.list()) {
    for (const ex of cap.examples) {
      const doc = newDoc(8);
      cap.exampleSetup?.(doc);
      doc.history.clear();
      const before = content(doc);
      const name = `${cap.id}: ${ex.says}`;
      if (cap.dryRun) {
        const dry = runCapability(cap, { doc }, ex.input, { dryRun: true });
        assert.equal(dry.dryRun, true, name);
        assert.equal(content(doc), before, `${name}: the dry run changed the document`);
        assert.equal(doc.history.entries.length, 0, name);
      }
      const r = runCapability(cap, { doc }, ex.input);
      assert.ok(r.ok && r.summary && Number.isInteger(r.rev), name);
      if (cap.access === "read") assert.equal(content(doc), before, name);
      else {
        assert.equal(doc.history.entries.length, 1, `${name}: one undo step`);
        const after = content(doc);
        doc.undo();
        assert.equal(content(doc), before, `${name}: undo restores the document`);
        doc.redo();
        assert.equal(content(doc), after, `${name}: redo`);
      }
    }
  }
});

test("prepare runs before the step and again when the document changed; after and pictures", async () => {
  const doc = newDoc(1);
  let tries = 0;
  let shown = 0;
  const cap = defineCapability(base({
    dryRun: true,
    async prepare(ctx) {
      tries++;
      await null;
      if (tries === 1) runCapability(layout.get("layout.page.create"), { doc: ctx.doc });
      return tries;
    },
    run(ctx, _input, ready) {
      ctx.after(() => shown++);
      doc.name = `Ready ${ready}`;
      return { images: [{ mime: "image/png", data: "AA==" }] };
    },
  }));
  const app = { doc, page: doc.pages[0] };
  await runCapability(cap, { doc, app });
  assert.deepEqual([tries, shown, doc.name], [2, 1, "Ready 2"]);
  await runCapability(cap, { doc, app }, {}, { dryRun: true });
  assert.equal(shown, 1, "nothing is shown after a dry run");
  const r = await callMcpTool(new CapabilityRegistry([cap]), { doc }, "layout_frame", {}, { allow: ["read", "write"] });
  assert.deepEqual(r.content[1], { type: "image", mimeType: "image/png", data: "AA==" });
  assert.equal(r.structuredContent.images, undefined);
});

test("page references", () => {
  const doc = newDoc(6);
  const nums = (ref, o) => resolvePages(doc, ref, o).map((p) => doc.pages.indexOf(p) + 1);
  assert.deepEqual(nums("page:3"), [3]);
  assert.deepEqual(nums(2), [2]);
  assert.deepEqual(nums("page:2-4"), [2, 3, 4]);
  assert.deepEqual(nums("5-"), [5, 6]);
  assert.deepEqual(nums("page:last"), [6]);
  assert.deepEqual(nums("page:odd"), [1, 3, 5]);
  assert.deepEqual(nums("even"), [2, 4, 6]);
  assert.deepEqual(nums("page:inner"), [2, 3, 4, 5]);
  assert.deepEqual(nums("all,!page:1"), [2, 3, 4, 5, 6]);
  assert.deepEqual(nums("!first"), [2, 3, 4, 5, 6]);
  assert.deepEqual(nums(["page:5", doc.pages[0].id]), [1, 5], "document order");
  assert.deepEqual(nums("page:current", { current: doc.pages[3] }), [4]);
  assert.equal(code(() => nums("page:current")).code, "needs_window");
  assert.equal(code(() => nums("page:9")).code, "not_found");
  assert.equal(code(() => nums("cover")).candidates.length, 6);
  doc.addMaster("Chapter");
  assert.equal(resolveMaster(doc, "master:chapter").name, "Chapter");
  doc.addMaster("Chapter");
  assert.equal(code(() => resolveMaster(doc, "Chapter")).code, "ambiguous");
});

test("errors say how to repair the call", () => {
  const doc = newDoc(2);
  const bad = code(() => runCapability(layout.get("layout.page.create"), { doc }, { count: 0 }));
  assert.deepEqual([bad.code, bad.path, bad.retry], ["invalid_input", "count", true]);
  assert.match(bad.message, /count must be >= 1/);
  assert.equal(code(() => runCapability(layout.get("layout.page.delete"), { doc }, { pages: "all" })).code, "limit");
  assert.equal(code(() => runCapability(layout.get("layout.page.create"), { doc }, {}, { ifRev: doc.rev - 1 })).code, "conflict");
  assert.equal(code(() => runCapability(layout.get("layout.page.create"), {}, {})).code, "not_found");
  assert.equal(doc.pages.length, 2);
});

test("tools: grouped actions, dry run, and the older names with their schema, permission and result", () => {
  const app = fakeApp();
  const tools = new Map(createOpenFiniTools(app, {}).map((t) => [t.name, t]));
  const made = tools.get("layout_page").run({ action: "create", count: 2, name: "Chapter" }, {});
  assert.deepEqual(app.doc.pages.map((p) => p.name), ["Page 1", "Chapter 1", "Chapter 2"]);
  assert.equal(app.page.id, made.id, "shows the first new page");
  assert.equal(tools.get("layout_page").run({ action: "delete", pages: "page:2-3", dryRun: true }, {}).dryRun, true);
  assert.equal(app.doc.pages.length, 3);
  assert.throws(() => tools.get("layout_page").run({ action: "delete", pages: "page:7" }, {}), /has 3 pages.*Available:/s);
  assert.equal(tools.get("layout_page_list").readOnly, true);
  assert.ok(!tools.get("layout_page").readOnly && !tools.get("layout_page").needsApproval);

  // add_page and reorder_pages as they were before the registry
  const add = tools.get("add_page");
  assert.deepEqual(Object.keys(add.inputSchema.properties), ["width", "height", "name"]);
  assert.ok(!add.readOnly && !add.needsApproval && !add.alwaysAsk);
  const r = add.run({ width: 300, height: 200, name: "Back" }, {});
  assert.deepEqual(Object.keys(r), ["id", "name"]);
  assert.equal(r.name, "Back");
  const move = tools.get("reorder_pages");
  assert.deepEqual([move.inputSchema.required, !!move.readOnly, move.needsApproval], [["page", "to"], false, undefined]);
  const order = move.run({ page: r.id, to: 1 }, {});
  assert.equal(order.pages[0], r.id);
  assert.equal(move.run({ page: "1", to: 99 }, {}).pages.at(-1), r.id);
});

test("MCP: annotations follow the access class, a write needs a grant, wrong input is a result", async () => {
  const doc = newDoc(3);
  const defs = new Map(mcpTools(layout).map((t) => [t.name, t]));
  assert.equal(defs.get("layout_page_list").annotations.readOnlyHint, true);
  assert.equal(defs.get("layout_page").annotations.readOnlyHint, false);
  assert.ok(!defs.has("add_page"), "older names are not offered to external agents");
  const read = await callMcpTool(layout, { doc }, "layout_page_list", {});
  assert.equal(read.structuredContent.pages.length, 3);
  const denied = await callMcpTool(layout, { doc }, "layout_page", { action: "create" });
  assert.deepEqual([denied.isError, denied.structuredContent.code, doc.pages.length], [true, "not_allowed", 3]);
  await callMcpTool(layout, { doc }, "layout_page", { action: "create" }, { allow: ["read", "write"] });
  assert.equal(doc.pages.length, 4);
  const bad = await callMcpTool(layout, { doc }, "layout_page", { action: "explode" }, { allow: ["read", "write"] });
  assert.equal(bad.structuredContent.code, "invalid_input");
});

test("CLI: flags and examples come from the schema", () => {
  const cap = layout.get("layout.page.create");
  assert.equal(cliFlags(cap).count.type, "string");
  assert.deepEqual(cliInput(cap, { count: "3", after: "page:0" }), { count: 3, after: "page:0" });
  assert.equal(cliExample(cap, cap.examples[1]), "ofini layout page-create file.ofini --after page:0 --count 3");
  const master = layout.get("layout.master.create");
  assert.equal(cliExample(master, master.examples[0]), 'ofini layout master-create file.ofini --header="{title}" --footer="{date}" --page-number --apply-to page:inner');
});

test("CLI examples and docs escape backslashes, quotes and pipes", () => {
  // what a POSIX shell makes of a double-quoted argument
  const shell = (s) => (s[0] === '"' ? s.slice(1, -1).replace(/\\([\\"$`])/g, "$1") : s);
  for (const v of ["C:\\Books\\", 'say "hi"', '\\"; rm x; "', "a\\\\b", "$HOME `date`", '{"left":"\\"q\\""}', "plain"]) {
    const q = shellQuote(v);
    assert.equal(shell(q), v);
    if (q[0] === '"') assert.match(q, /^"(?:[^\\"$`]|\\[\\"$`])*"$/, `${v}: the quote ends only at the end`);
  }
  assert.equal(shellQuote('a\\"b'), '"a\\\\\\"b"');
  assert.equal(cell("a|b"), "a\\|b");
  assert.equal(cell("a\\|b\nc"), "a\\\\\\|b c");
});

test("master page with header, footer and page number on all inner pages: one call for an assistant", () => {
  const app = fakeApp();
  while (app.doc.pages.length < 6) app.doc.addPage();
  app.doc.history.clear();
  const tools = new Map(createOpenFiniTools(app, {}).map((t) => [t.name, t]));
  const r = tools.get("layout_master").run({ action: "create", header: true, footer: "{date}", pageNumber: true, applyTo: "page:inner" }, {});
  assert.deepEqual(app.doc.pages.map((p) => p.masterId === r.id), [false, true, true, true, true, false]);
  assert.deepEqual(r.items.map((x) => x.name), ["Header", "Footer center", "Page number"]);
  assert.equal(app.doc.history.entries.length, 1);
  // delete always asks, the rest is an ordinary change
  assert.ok(tools.get("layout_master_delete").alwaysAsk && !tools.get("layout_master").alwaysAsk);
  assert.throws(() => tools.get("layout_master").run({ action: "update", master: r.id, basedOn: r.id }, {}), /based on itself/);
  assert.throws(() => tools.get("layout_master").run({ action: "apply", master: "master:Chaper", pages: "page:2" }, {}), /No master page is named.*Master A/s);
});

test("commands keep their ids, labels and enabled states", async () => {
  const app = fakeApp();
  const commands = new Map();
  app.registerCommand = (id, def) => commands.set(id, def);
  registerCapabilityCommands(app);
  assert.deepEqual(["doc.addPage", "doc.duplicatePage", "doc.deletePage", "doc.addMaster"].map((id) => commands.get(id)?.label), ["Add Page", "Duplicate Page", "Delete Page", "Add Master Page…"]);
  assert.equal(commands.get("doc.deletePage").enabled(app), false, "a single page cannot be deleted");
  await commands.get("doc.addPage").run(app);
  assert.equal(app.doc.pages.length, 2);
  assert.equal(app.page, app.doc.pages[1]);
  assert.equal(commands.get("doc.deletePage").enabled(app), true);
});

test("a page added in the middle does not cover the next one", () => {
  const doc = newDoc(3);
  runCapability(layout.get("layout.page.create"), { doc }, { after: "page:1" });
  const x = doc.pages.map((p) => p.x);
  assert.deepEqual(x, [...x].sort((a, b) => a - b));
  assert.equal(new Set(x).size, 4);
});

test("preset lists take imported entries as data, next to the built-in ones", () => {
  const list = new PresetList({
    kind: "swatches", label: "Swatch books", schema: { type: "object", properties: { colors: { type: "array", items: { type: "string", pattern: "^#[0-9a-f]{6}$" } } }, required: ["colors"], additionalProperties: false },
    builtin: [{ id: "web", name: "Web", data: { colors: ["#ff0000"] } }],
  });
  const [mine] = list.import([{ id: "web", name: "House colors", data: { colors: ["#123456"] }, license: "own" }]);
  assert.deepEqual([mine.id, mine.origin], ["user:web", "user"]);
  assert.equal(list.get("web").origin, "builtin", "an import cannot replace a built-in entry");
  assert.equal(list.get("house colors").data.colors[0], "#123456");
  assert.equal(code(() => list.import([{ id: "ok", name: "Ok", data: { colors: [] } }, { id: "bad", name: "Bad", data: { colors: ["red"] } }])).code, "invalid_input");
  assert.equal(list.list().length, 2, "all or nothing");
  assert.match(code(() => list.import([{ id: "x", name: "X", access: "read", data: { colors: [] } }])).message, /cannot set it/);
  const [plain] = list.import([{ id: "fn", name: "Fn", data: { colors: [], run() {} } }]);
  assert.ok(!("run" in plain.data), "code does not survive");
  assert.equal(list.remove("web"), false);
  assert.equal(list.remove("user:web"), true);
});
