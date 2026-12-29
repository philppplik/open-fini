// Values sent as text over MCP: put right before the check and before the person is asked (ai/tool-args.js in engine/mcp).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServer } from "../../app/src/engine/mcp/server.js";
import { createDocumentHost } from "../../cli/lib/mcp-file.mjs";
import { createFileHost } from "../../cli/lib/mcp.mjs";
import { createProject, writeOfini } from "../../cli/lib/project.mjs";
import { Doc } from "../../app/src/core/doc.js";
import { validateSchema } from "../../app/src/core/json-schema.js";
import { repairCall } from "../../app/src/ai/tool-args.js";

const dir = mkdtempSync(join(tmpdir(), "ofini-values-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

async function connect(path, change = () => {}) {
  const host = await createDocumentHost({ path, write: true, protoHost: createFileHost });
  change(host);
  const server = createMcpServer({ host });
  const s = server.session();
  let n = 0;
  const rpc = (method, params) => server.handle({ jsonrpc: "2.0", id: ++n, method, params }, s);
  await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "tester", version: "1" } });
  return async (name, args) => {
    const r = await rpc("tools/call", { name, arguments: args });
    const texts = r.result.content.map((c) => c.text || "");
    let value = null;
    try {
      value = JSON.parse(texts[0]);
    } catch {
      /* text */
    }
    return { ok: !r.result.isError, text: texts[0], note: texts.slice(1).find((t) => t.startsWith("Note:")) || "", value, code: r.result.structuredContent?.code };
  };
}
let k = 0;
function drawing() {
  const doc = new Doc({ name: "Values", width: 400, height: 300, studio: "vector" });
  doc.history.clear();
  const path = join(dir, `d${++k}.ofini`);
  writeFileSync(path, writeOfini(doc));
  return path;
}
const RECT = { type: "rect", x: "10", y: "20", w: "80", h: "40" };

test("numbers, true and false, lists and the whole input as text", async () => {
  const call = await connect(drawing());
  const r = await call("run_tool", { tool: "add_shape", input: RECT });
  assert.ok(r.ok, r.text);
  assert.match(r.note, /x: "10" is text; used the number 10/);
  assert.ok((await call("run_tool", { tool: "add_shape", input: JSON.stringify(RECT) })).ok);
  assert.ok((await call("find_tools", { query: "add a shape", limit: "3" })).ok);
  assert.ok((await call("get_state", { outline: "False" })).ok);
  assert.ok((await call("describe_tools", { names: '["add_shape"]' })).ok);
  const clean = await call("run_tool", { tool: "add_shape", input: { type: "rect", x: 1, y: 1, w: 5, h: 5 } });
  assert.equal(clean.note, "");
});

test("a value that says something else is refused, and the third time there is one call to copy", async () => {
  const call = await connect(drawing());
  const bad = () => call("run_tool", { tool: "add_shape", input: { ...RECT, x: "left" } });
  const first = await bad();
  assert.equal(first.code, "invalid_input");
  assert.match(first.text, /The call is add_shape/);
  await bad();
  const third = await bad();
  assert.match(third.text, /^The same mistake for the 3rd time/);
  const example = JSON.parse(third.text.split("run_tool ")[1]);
  assert.ok((await call("run_tool", example)).ok, "the example works as it stands");
  assert.doesNotMatch((await bad()).text, /same mistake/, "a call that fits starts again");
});

test("a document named in the wrong place is never ignored", async () => {
  const call = await connect(drawing());
  for (const field of ["document", "doc", "document_id", "dry_run"]) {
    const r = await call("run_tool", { tool: "add_shape", input: { ...RECT, [field]: "other" } });
    assert.equal(r.code, "invalid_input", `${field}: ${r.text}`);
  }
  assert.equal((await call("undo_my_changes", { doc: "other" })).code, "invalid_input");
  // a field without a meaning here may go
  const r = await call("run_tool", { tool: "add_shape", input: { ...RECT, reason: "a card" } });
  assert.ok(r.ok, r.text);
  assert.match(r.note, /reason: there is no such field/);
});

test("the person sees the call that runs; tools that ask stay strict", async () => {
  const asked = [];
  const call = await connect(drawing(), (host) => {
    const S = host.suite;
    const own = S.catalog();
    const t = { name: "beam_up", title: "Beam up", description: "Sends.", cls: "ask:send", studio: "all", group: "", keywords: [], needsDoc: false, schema: { type: "object", properties: { copies: { type: "number" }, all: { type: "boolean" } }, required: ["copies"], additionalProperties: false } };
    S.catalog = () => new Map([...own, [t.name, t]]);
    S.approve = (_s, q) => (asked.push(q), { answer: Promise.resolve(true), take: () => true });
    S.profile = () => ({ id: "work" });
    const run = S.run;
    S.run = (s, doc, name, input, o) => (name === "beam_up" ? { out: input } : run(s, doc, name, input, o));
  });
  const r = await call("run_tool", { tool: "beam_up", input: { copies: "2", all: "True" } });
  assert.ok(r.ok, r.text);
  assert.deepEqual(asked[0].input, { copies: 2, all: true });
  assert.deepEqual(r.value.result, asked[0].input);
  assert.equal((await call("run_tool", { tool: "beam_up", input: { copies: 2, reason: "x" } })).code, "invalid_input");
  assert.equal(asked.length, 1);
});

test("find_tools shows the types of the fields", async () => {
  const call = await connect(drawing());
  const r = await call("find_tools", { query: "add a shape" });
  assert.match(r.value.tools.find((t) => t.name === "add_shape").call, /x\??: number/);
  assert.match(r.value.note, /without quotation marks/);
});

test("Proto tools and the steps of a plan", async () => {
  const path = join(dir, "p.ofini");
  writeFileSync(path, writeOfini(await createProject("proto", { title: "P" })));
  const call = await connect(path);
  const r = await call("run_read_tool", { tool: "proto_get_tree", input: { depth: "2" } });
  assert.ok(r.ok, r.text);
  assert.match(r.note, /depth: "2" is text/);
  const plan = await (await connect(drawing()))("run_tool", { tool: "run_plan", input: { steps: [{ id: "a", tool: "add_shape", args: RECT }] } });
  assert.ok(plan.ok, plan.text);
  assert.match(plan.note, /step a, add_shape: x/);
});

test("every example of a tool survives when all its values are sent as text", async () => {
  let catalog;
  const call = await connect(drawing(), (host) => (catalog = host.suite.catalog()));
  assert.ok(call);
  let n = 0;
  const lost = [];
  for (const t of catalog.values()) for (const e of t.examples || []) {
    const input = Object.fromEntries(Object.entries(e.input).filter(([, v]) => v !== undefined));
    const text = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === "string" ? v : v === true ? "True" : v === false ? "False" : JSON.stringify(v)]));
    if (!Object.values(input).some((v) => typeof v !== "string") || validateSchema(input, t.schema).length) continue;
    // a field that takes a name or a list of names: the text is valid as it stands, so it is not touched
    if (!validateSchema(text, t.schema).length) continue;
    n++;
    const r = repairCall({ name: t.name, inputSchema: t.schema, accept: t.accept, alwaysAsk: !["read", "write"].includes(t.cls) }, text, { aim: true });
    if (JSON.stringify(r.input) !== JSON.stringify(input)) lost.push(`${t.name} ${JSON.stringify(input)} -> ${JSON.stringify(r.input)}`);
  }
  assert.ok(n > 12, `${n} examples`);
  assert.deepEqual(lost, [], `${lost.length} of ${n}`);
});
