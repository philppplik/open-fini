// Faults of `ofini mcp --file` found with real agents (issues #306, #307, #308, #309).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServer } from "../../app/src/engine/mcp/server.js";
import { createDocumentHost } from "../../cli/lib/mcp-file.mjs";
import { createFileHost } from "../../cli/lib/mcp.mjs";
import { createProject, writeOfini, readOfini } from "../../cli/lib/project.mjs";
import { main } from "../../cli/lib/main.mjs";

const dir = mkdtempSync(join(tmpdir(), "ofini-faults-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

async function open(kind, { write = true, template } = {}) {
  const made = await createProject(kind, { title: kind, ...(template ? { template } : {}) });
  const path = join(dir, `${kind}.ofini`);
  writeFileSync(path, writeOfini(made.doc || made));
  const host = await createDocumentHost({ path, write, protoHost: createFileHost });
  const server = createMcpServer({ host });
  const s = server.session();
  let n = 0;
  const rpc = (method, params) => server.handle({ jsonrpc: "2.0", id: ++n, method, params }, s);
  await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  const call = async (name, args = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    const text = r.result?.content?.[0]?.text ?? JSON.stringify(r.error);
    let value;
    try {
      value = JSON.parse(text);
    } catch { /* plain text */ }
    return { ok: !!r.result && !r.result.isError, text, value, code: r.result?.structuredContent?.code };
  };
  return { path, call, web: async () => (await readOfini(new Uint8Array(readFileSync(path)), "p")).doc.web };
}
const cli = async (...argv) => {
  let out = "";
  const sink = { write: (s) => ((out += s), true) };
  const code = await main(argv, { stdout: sink, stderr: sink, env: {}, cwd: dir });
  return { code, out };
};

test("#306: preview tools without a window say so, with another way, and run nothing", async () => {
  const { call, path } = await open("code");
  const before = readFileSync(path);
  for (const [tool, input] of [["preview_state", {}], ["preview_query", { selector: "body" }], ["preview_interact", { steps: [{ action: "press", key: "Enter" }] }], ["get_viewport", {}], ["measure_element", { id: 1 }]]) {
    const r = await call(tool === "preview_interact" ? "run_tool" : "run_read_tool", { tool, input });
    assert.equal(r.ok, false, tool);
    assert.equal(r.code, "needs_window", `${tool}: ${r.text}`);
    assert.match(r.text, /preflight_site/, tool);
    assert.doesNotMatch(r.text, /undefined|cannot read/i, tool);
  }
  assert.ok((await call("run_read_tool", { tool: "preflight_site", input: {} })).ok);
  assert.deepEqual(readFileSync(path), before);
});

test("#307: list_export_options takes the only open document", async () => {
  for (const kind of ["vector", "layout"]) {
    const { call } = await open(kind);
    for (const format of ["svg", "pdf", "png", undefined]) {
      const input = format ? { format } : {};
      const a = await call("run_read_tool", { tool: "list_export_options", input });
      const b = await call("run_read_tool", { tool: "list_export_options", input, document: kind });
      assert.ok(a.ok, `${kind} ${format}: ${a.text}`);
      assert.equal(a.text, b.text);
    }
    const no = await call("run_read_tool", { tool: "list_export_options", input: {}, document: "nope" });
    assert.equal(no.code, "not_found");
  }
});

test("#308: Sound is a studio everywhere, and says what agents can do there", async () => {
  const { call } = await open("sound", { template: "song" });
  const st = await call("get_state");
  assert.equal(st.value.studio, "sound");
  assert.ok(st.value.outline.tracks.length > 1, st.text);
  const found = await call("find_tools", { studio: "sound" });
  assert.ok(found.ok, found.text);
  assert.ok(found.value.tools.length || /no tools for agents yet/.test(found.value.note));
  assert.ok((await call("list_studio_tools", { studio: "sound" })).ok);
  assert.equal((await call("find_tools", { studio: "sond" })).ok, false);
  const one = await cli("studios", "sound");
  assert.equal(one.code, 0, one.out);
  assert.match(one.out, /beats and songs/);
  assert.equal((await cli("studios", "sond")).code, 2);
  assert.equal((await cli("mcp", "--file", "sound.ofini", "--studio", "sond")).code, 2);
});

test("#309: files of a template are replaced without a window, and the file on disk has them", async () => {
  const { call, web, path } = await open("code");
  const paths = [...(await web()).paths];
  const css = paths.find((p) => p.endsWith(".css"));
  const js = paths.find((p) => p.endsWith(".js"));
  const files = { "index.html": "<!doctype html><title>New</title>\n", [css]: "body{color:red}\n", [js]: "const ok = 1;\n", "new.html": "<title>Test</title>" };
  for (const [p, content] of Object.entries(files)) {
    const r = await call("run_tool", { tool: "write_file", input: { path: p, content } });
    assert.ok(r.ok, `${p}: ${r.text}`);
  }
  const back = await web();
  for (const [p, content] of Object.entries(files)) assert.equal(back.text(p), content, p);
  // a conflict leaves everything as it is
  const now = readFileSync(path);
  const stale = await call("run_tool", { tool: "write_file", input: { path: "index.html", content: "x" }, version: 1 });
  assert.equal(stale.code, "conflict", stale.text);
  assert.deepEqual(readFileSync(path), now);
  const outside = await call("run_tool", { tool: "write_file", input: { path: "../x.html", content: "x" } });
  assert.ok(outside.ok && (await web()).has("x.html"), "a path never leaves the project");
});
