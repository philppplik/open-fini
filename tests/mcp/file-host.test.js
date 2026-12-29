// ofini mcp --file for every kind of project: the tools of the app on one file, without a window.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServer } from "../../app/src/engine/mcp/server.js";
import { createDocumentHost } from "../../cli/lib/mcp-file.mjs";
import { createFileHost } from "../../cli/lib/mcp.mjs";
import { writeOfini, readOfini } from "../../cli/lib/project.mjs";
import { Doc } from "../../app/src/core/doc.js";
import { createProject } from "../../cli/lib/project.mjs";
import { WebProject } from "../../app/src/core/web.js";

const dir = mkdtempSync(join(tmpdir(), "ofini-mcp-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

async function connect(host, name = "tester") {
  const server = createMcpServer({ host });
  const s = server.session();
  let n = 0;
  const rpc = async (method, params) => server.handle({ jsonrpc: "2.0", id: ++n, method, params }, s);
  await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name, version: "1" } });
  const call = async (tool, args = {}) => {
    const r = await rpc("tools/call", { name: tool, arguments: args });
    if (r.error) return { rpcError: r.error };
    const text = r.result.content?.[0]?.text || "";
    let value = text;
    try {
      value = JSON.parse(text);
    } catch {
      /* plain text */
    }
    return { ok: !r.result.isError, value, text, code: r.result.structuredContent?.code, result: r.result };
  };
  return { server, s, rpc, call };
}

function save(name, make) {
  const doc = new Doc({ name, width: 400, height: 300, studio: "vector" });
  make(doc);
  doc.history.clear();
  const path = join(dir, `${name}.ofini`);
  writeFileSync(path, writeOfini(doc));
  return path;
}
const host = (path, write = false) => createDocumentHost({ path, write, protoHost: createFileHost });

test("a drawing: look, find, change, version, undo", async () => {
  const path = save("poster", () => {});
  const { call, rpc } = await connect(await host(path, true));
  const names = (await rpc("tools/list")).result.tools.map((t) => t.name);
  assert.ok(names.length <= 12, names.join());
  assert.ok(names.includes("find_tools") && names.includes("run_tool") && !names.includes("show_document"));
  const docs = await call("list_documents");
  assert.equal(docs.value.documents[0].studio, "vector");
  const found = await call("find_tools", { query: "add a rectangle shape" });
  assert.ok(found.value.tools.some((t) => t.name === "add_shape"), found.text);
  const added = await call("run_tool", { tool: "add_shape", input: { type: "rect", x: 10, y: 10, w: 50, h: 40 } });
  assert.ok(added.ok, added.text);
  assert.equal((await readOfini(new Uint8Array(readFileSync(path)), "p")).doc.pages[0].root.children.length > 0, true);
  const st = await call("get_state");
  assert.equal(st.value.recent_changes[0].by, "you");
  assert.match(st.value.recent_changes[0].what, /^MCP · tester: /);
  const undone = await call("undo_my_changes");
  assert.ok(undone.ok, undone.text);
  assert.equal((await call("undo_my_changes")).ok, false);
  assert.equal(readdirSync(dir).filter((f) => f.endsWith(".tmp")).length, 0);
});

test("without --write nothing changes", async () => {
  const path = save("readonly", () => {});
  const before = readFileSync(path);
  const { call } = await connect(await host(path));
  const r = await call("run_tool", { tool: "add_shape", input: { type: "rect", x: 1, y: 1, w: 5, h: 5 } });
  assert.equal(r.ok, false);
  assert.equal(r.code, "not_allowed");
  assert.deepEqual(readFileSync(path), before);
});

for (const [kind, tool, input] of [
  ["document", null], ["sheet", null], ["slides", null], ["board", null], ["scene", null], ["world", "world_light", { look: "day" }],
]) {
  test(`${kind}: state with an outline${tool ? " and a change" : ""}`, async () => {
    const path = join(dir, `${kind}.ofini`);
    writeFileSync(path, writeOfini(await createProject(kind, { title: kind })));
    const { call } = await connect(await host(path, true));
    const st = await call("get_state");
    assert.ok(st.ok, st.text);
    assert.equal(st.value.studio, kind);
    assert.ok(st.value.outline && !st.value.outline.unavailable, JSON.stringify(st.value.outline));
    if (tool) {
      const r = await call("run_tool", { tool, input });
      assert.ok(r.ok, r.text);
    }
  });
}

test("a website: files are read, edited and undone", async () => {
  const path = save("site", (d) => {
    d.studio = "code";
    d.web = new WebProject();
    d.web.create("index.html", "<h1>Hello</h1>");
  });
  const { call } = await connect(await host(path, true));
  const st = await call("get_state");
  assert.match(JSON.stringify(st.value.outline), /index\.html/);
  const r = await call("run_tool", { tool: "write_file", input: { path: "about.html", content: "<h1>About</h1>" } });
  assert.ok(r.ok, r.text);
  const after = await readOfini(new Uint8Array(readFileSync(path)), "p");
  assert.equal(after.doc.web.text("about.html"), "<h1>About</h1>");
  assert.match((await call("get_state")).text, /"saved":\s*true/);
  const u = await call("undo_my_changes");
  assert.ok(u.ok, u.text);
  assert.equal((await readOfini(new Uint8Array(readFileSync(path)), "p")).doc.web.files.has("about.html"), false);
});

test("a website is checked without the app, and the answer says what was not checked", async () => {
  const path = save("faulty", (d) => {
    d.studio = "code";
    d.web = new WebProject();
    d.web.create("index.html", '<!doctype html><html lang="en"><head><title>A</title></head><body><a href="gone.html">x</a></body></html>');
    d.web.create("data.json", "{oops");
  });
  const { call } = await connect(await host(path));
  const r = await call("run_read_tool", { tool: "check_problems", input: {} });
  assert.ok(r.ok, r.text);
  assert.match(r.text, /gone\.html/);
  assert.match(r.text, /error data\.json/);
  assert.match(r.text, /JavaScript and the console need the OpenFini window/);
});

test("a file that changed on disk is read again and not overwritten", async () => {
  const path = save("shared", () => {});
  const { call } = await connect(await host(path, true));
  await call("get_state");
  save("shared", (d) => d.pages[0].name = "Someone else's page name that is longer");
  const r = await call("run_tool", { tool: "add_shape", input: { type: "rect", x: 1, y: 1, w: 5, h: 5 } });
  assert.equal(r.code, "conflict", r.text);
  assert.match(r.text, /get_state/);
  assert.equal((await readOfini(new Uint8Array(readFileSync(path)), "p")).doc.pages[0].name, "Someone else's page name that is longer");
  await call("get_state");
  assert.ok((await call("run_tool", { tool: "add_shape", input: { type: "rect", x: 1, y: 1, w: 5, h: 5 } })).ok);
});

test("what needs a person is refused without a window", async () => {
  const { call } = await connect(await host(save("alone", () => {}), true));
  for (const tool of ["clear_history", "export_file", "get_app_logs"]) {
    const r = await call("run_tool", { tool, input: {} });
    if (r.code === "not_found" || r.code === "invalid_input") continue;
    assert.ok(["needs_person", "not_allowed"].includes(r.code), `${tool}: ${r.text}`);
  }
});

test("a song: described, changed and looped through its tools", async () => {
  const path = join(dir, "song.ofini");
  const made = await createProject("sound", { template: "song", title: "Song" });
  writeFileSync(path, writeOfini(made.doc || made));
  const { call } = await connect(await host(path, true));
  const found = await call("find_tools", { query: "write drum steps" });
  assert.match(found.text, /sound_notes/);
  const edit = await call("run_tool", { tool: "sound_song", input: { tempo: 90 } });
  assert.ok(edit.ok, edit.text);
  const loop = await call("run_tool", { tool: "sound_play", input: { loop: "song" } });
  assert.ok(loop.ok, loop.text);
  assert.match((await call("run_read_tool", { tool: "sound_describe", input: {} })).text, /Loop: whole song/);
  const m = readOfini(new Uint8Array(readFileSync(path)), "song.ofini").doc.office.model;
  assert.deepEqual([m.tempo[0].bpm, m.loop.mode], [90, "song"]);
});
