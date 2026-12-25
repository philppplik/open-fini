// ofini app and the relay of ofini mcp against a server with the wire format of src-tauri/src/mcp_server.rs.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServer } from "../../app/src/engine/mcp/server.js";
import { createDocumentHost } from "../../cli/lib/mcp-file.mjs";
import { createFileHost } from "../../cli/lib/mcp.mjs";
import { createProject, writeOfini } from "../../cli/lib/project.mjs";
import { APP_COMMANDS, connectApp } from "../../cli/lib/app.mjs";

const TOKEN = "t".repeat(64);
const dir = mkdtempSync(join(tmpdir(), "ofini-app-"));
let http;
let access = async () => "write";
const file = join(dir, "work.ofini");

test.before(async () => {
  writeFileSync(file, writeOfini(await createProject("vector", { title: "Work" })));
  const base = await createDocumentHost({ path: file, write: true, protoHost: createFileHost });
  const host = { ...base, documents: base.documents, access: (s) => access(s) };
  const server = createMcpServer({ host });
  const sessions = new Map();
  http = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end();
    if (req.method === "DELETE") return sessions.delete(req.headers["mcp-session-id"]), res.writeHead(204).end();
    let s = sessions.get(req.headers["mcp-session-id"]);
    if (!s) sessions.set((s = server.session()).id, s);
    const out = await server.handle(JSON.parse(body), s);
    res.writeHead(out ? 200 : 202, { "content-type": "application/json", "mcp-session-id": s.id }).end(out ? JSON.stringify(out) : "");
  });
  http.sessions = sessions;
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  writeFileSync(join(dir, "endpoint.json"), JSON.stringify({ url: `http://127.0.0.1:${http.address().port}/mcp`, token: TOKEN }));
});
test.after(() => {
  http.close();
  http.closeAllConnections();
  rmSync(dir, { recursive: true, force: true });
});

async function app(name, args = [], flags = {}) {
  const lines = [];
  const hints = [];
  const ctx = { cwd: dir, io: { env: {} }, out: { json: true, data: (v) => lines.push(v), result: (v) => lines.push(v), hint: (v) => hints.push(v) } };
  await APP_COMMANDS[name].run({ endpoint: join(dir, "endpoint.json"), ...flags }, args, ctx);
  return { value: lines[0], hints };
}

test("list, find, run, state, log; the session is closed after each command", async () => {
  assert.equal((await app("list")).value.documents[0].id, "work");
  assert.ok((await app("find", ["add", "a", "shape"])).value.tools.length);
  assert.equal((await app("describe", ["add_shape"])).value.tools[0].name, "add_shape");
  const r = (await app("run", ["add_shape", '{"type":"rect","x":1,"y":2,"w":3,"h":4}'])).value;
  assert.equal(r.document, "work");
  assert.equal((await app("state")).value.recent_changes[0].by, "you");
  assert.equal((await app("log")).value.entries[0].tool, "get_state");
  assert.equal(http.sessions.size, 0);
});

test("--if-version refuses a change of a document that moved on", async () => {
  const { version } = (await app("state")).value;
  await app("run", ["add_shape", '{"type":"rect"}'], { "if-version": String(version) });
  await assert.rejects(app("run", ["add_shape", '{"type":"rect"}'], { "if-version": String(version) }), /changed since/);
});

test("bad input and refusals are plain errors", async () => {
  await assert.rejects(app("run", ["add_shape", "{oops"]), /JSON object/);
  await assert.rejects(app("run", ["run_command", "{}"]), /does not offer/);
  await assert.rejects(app("picture"), /--out/);
});

test("a wrong token, a foreign address and a missing app", async () => {
  const io = { env: {} };
  const out = { hint() {} };
  writeFileSync(join(dir, "bad.json"), JSON.stringify({ url: JSON.parse(readFileSync(join(dir, "endpoint.json"))).url, token: "x".repeat(64) }));
  await assert.rejects(connectApp({ io, out }, { endpoint: join(dir, "bad.json") }), /does not know this connection/);
  writeFileSync(join(dir, "far.json"), JSON.stringify({ url: "http://example.com:80/mcp", token: TOKEN }));
  await assert.rejects(connectApp({ io, out }, { endpoint: join(dir, "far.json") }), /Settings/);
  await assert.rejects(connectApp({ io, out }, { endpoint: join(dir, "none.json") }), /Settings/);
});

test("a program uses the token of its own connection; without one it is told what to do", async () => {
  const { url } = JSON.parse(readFileSync(join(dir, "endpoint.json")));
  const endpoint = join(dir, "own.json");
  writeFileSync(endpoint, JSON.stringify({ url }));
  const out = { hint() {} };
  const open = (env) => connectApp({ io: { env }, out }, { endpoint });
  await (await open({ OFINI_MCP_TOKEN: TOKEN })).close();
  await assert.rejects(open({}), /OFINI_MCP_TOKEN is not set.*Connect an agent/);
  for (const bad of ["y".repeat(64), "bad token with spaces and more letters", "zz\r\nx"]) await assert.rejects(open({ OFINI_MCP_TOKEN: bad }), (e) => !e.message.includes(bad) && /Connect an agent/.test(e.message));
  // the own token goes before the shared one of the file
  writeFileSync(endpoint, JSON.stringify({ url, token: "x".repeat(64) }));
  await (await open({ OFINI_MCP_TOKEN: TOKEN })).close();
  await assert.rejects(open({}), /does not know this connection/);
});
