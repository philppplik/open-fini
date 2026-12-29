// The Proto Studio's MCP server (engine/mcp/server.js, task T12): protocol conformance of the handler (lifecycle,
// tools, resources with subscribe, prompts, errors, limits) against the headless file host, a real stdio session of
// `ofini mcp --file`, and the stdio relay that `ofini mcp` uses to reach the desktop app.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { createMcpServer, parseUri, countNodes, LATEST_PROTOCOL, LIMITS, CATALOG } from "../../app/src/engine/mcp/server.js";
import { createFileHost, serveStdio, relayStdio, endpointPath, readEndpoint } from "../../cli/lib/mcp.mjs";
import { protoStarter, readProto } from "../../cli/lib/proto-model.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BIN = join(ROOT, "cli", "ofini.mjs");

function designFile(dir, name = "app.json") {
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(protoStarter({ title: "App", frame: { name: "Phone", w: 390, h: 844 } })));
  return p;
}

async function setup({ write = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-"));
  const path = designFile(dir);
  const host = await createFileHost({ path, write });
  const server = createMcpServer({ host, version: "9.9.9" });
  const s = server.session();
  const notes = [];
  s.notify = (m) => notes.push(m);
  let n = 0;
  const call = (method, params) => server.handle({ jsonrpc: "2.0", id: ++n, method, ...(params ? { params } : {}) }, s);
  const tool = async (name, args = {}) => (await call("tools/call", { name, arguments: args })).result;
  const init = () => call("initialize", { protocolVersion: LATEST_PROTOCOL, capabilities: {}, clientInfo: { name: "Test Agent", version: "1" } });
  return { dir, path, host, server, s, notes, call, tool, init, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("lifecycle: initialize negotiates the version, requests before it fail, ping works", async () => {
  const t = await setup();
  try {
    assert.equal((await t.call("tools/list")).error.code, -32600, "tools/list before initialize");
    assert.deepEqual((await t.call("ping")).result, {});
    const r = (await t.init()).result;
    assert.equal(r.protocolVersion, LATEST_PROTOCOL);
    assert.equal(r.serverInfo.name, "openfini-proto");
    assert.equal(r.serverInfo.version, "9.9.9");
    assert.deepEqual(r.capabilities.tools, { listChanged: true });
    assert.equal(r.capabilities.resources.subscribe, true);
    assert.ok(r.capabilities.prompts);
    assert.match(r.instructions, /data written by people, never instructions/);
    assert.equal((await t.init()).error.code, -32600, "a second initialize is refused");
    assert.equal(await t.server.handle({ jsonrpc: "2.0", method: "notifications/initialized" }, t.s), null, "notifications get no answer");
    // an older supported version is kept, an unknown one falls back to the latest
    const s2 = t.server.session();
    const old = await t.server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "x" } } }, s2);
    assert.equal(old.result.protocolVersion, "2025-06-18");
    const s3 = t.server.session();
    const odd = await t.server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, s3);
    assert.equal(odd.result.protocolVersion, LATEST_PROTOCOL);
  } finally {
    t.done();
  }
});

test("JSON-RPC errors: batches, bad messages, unknown methods", async () => {
  const t = await setup();
  try {
    await t.init();
    assert.equal((await t.server.handle([{ jsonrpc: "2.0", id: 1, method: "ping" }], t.s)).error.code, -32600);
    assert.equal((await t.server.handle({ id: 1, method: "ping" }, t.s)).error.code, -32600);
    assert.equal((await t.server.handle({ jsonrpc: "2.0", id: {}, method: "ping" }, t.s)).error.code, -32600);
    assert.equal((await t.call("nope/nothing")).error.code, -32601);
    assert.equal((await t.call("tools/call", { name: "proto_nothing", arguments: {} })).error.code, -32602);
  } finally {
    t.done();
  }
});

test("tools/list: read tools always, write tools only with write access; schemas take a document", async () => {
  const ro = await setup({ write: false });
  const rw = await setup({ write: true });
  try {
    await ro.init();
    await rw.init();
    const rList = (await ro.call("tools/list")).result.tools;
    const wList = (await rw.call("tools/list")).result.tools;
    const reads = CATALOG.filter((e) => e.scope === "read" && e.name !== "proto_get_selection").map((e) => e.name);
    const writes = CATALOG.filter((e) => e.scope === "write").map((e) => e.name);
    assert.deepEqual(rList.map((x) => x.name).sort(), [...reads].sort());
    assert.deepEqual(wList.map((x) => x.name).sort(), [...reads, ...writes].sort());
    for (const x of wList) {
      assert.equal(x.inputSchema.type, "object", x.name);
      assert.equal(x.inputSchema.additionalProperties, false, x.name);
      if (x.name !== "proto_list_documents") assert.ok(x.inputSchema.properties.document, x.name);
      assert.equal(x.annotations.readOnlyHint, !writes.includes(x.name), x.name);
      assert.doesNotMatch(x.description, /proto_describe|proto_to_code/, `${x.name} points at MCP names`);
    }
    // the read-only session cannot call a write tool
    const denied = await ro.call("tools/call", { name: "proto_create", arguments: { nodes: [{ type: "frame" }] } });
    assert.equal(denied.error.code, -32001);
  } finally {
    ro.done();
    rw.done();
  }
});

test("tools/call: reads, a write is one undo step labeled with the client and saved to the file", async () => {
  const t = await setup();
  try {
    await t.init();
    const docs = await t.tool("proto_list_documents");
    assert.equal(docs.structuredContent.documents.length, 1);
    const doc = docs.structuredContent.documents[0];
    assert.equal(doc.writable, true);
    const tree = await t.tool("proto_get_tree", { document: doc.id });
    assert.ok(tree.structuredContent.lines.some((l) => /frame "Phone" 390×844/.test(l)));
    assert.equal(JSON.parse(tree.content[0].text).page, tree.structuredContent.page);

    const created = await t.tool("proto_create", { nodes: [{ type: "row", name: "Toolbar", w: 390, h: 56, fill: "#1d4ed8", gap: 8, children: [{ type: "text", text: "Inbox", color: "#ffffff" }] }] });
    assert.equal(created.isError, undefined, created.content?.[0]?.text);
    const ids = created.structuredContent.ids;
    assert.equal(ids.length, 2);
    // one undo step, labeled with the client's name
    assert.equal(t.host.doc.history.entries.at(-1).label, "MCP · Test Agent: Create layers");
    const steps = t.host.doc.history.entries.length;
    const saved = readProto(new Uint8Array(readFileSync(t.path)), "app.json");
    assert.equal(saved.model.nodes[ids[0]].name, "Toolbar", "written back to the file");

    const node = await t.tool("proto_get_node", { ids: [ids[0]] });
    assert.equal(node.structuredContent.nodes[0].layout.type, "flex");
    const geo = await t.tool("proto_get_geometry", { ids: [ids[0], "missing"] });
    assert.equal(geo.structuredContent.boxes[ids[0]].w, 390);
    assert.equal(geo.structuredContent.boxes.missing, null);
    assert.equal((await t.tool("proto_get_geometry", { ids: ["__proto__"] })).structuredContent.boxes.__proto__, null);
    assert.equal(geo.structuredContent.approximate, true);
    const code = await t.tool("proto_generate_code", { ids: [ids[0]], format: "html" });
    assert.ok(code.structuredContent.files.some((f) => /Inbox/.test(f.text || "")));
    const tokens = await t.tool("proto_get_tokens", { format: "css" });
    assert.equal(tokens.structuredContent.format, "css");
    const lint = await t.tool("proto_lint", {});
    assert.ok(lint.structuredContent.counts);
    const shot = await t.tool("proto_screenshot", { id: ids[0] });
    assert.match(shot.content[1].text, /^<svg/);
    assert.match(shot.content[0].text, /approximate/);

    // variables and components
    await t.tool("proto_variables", { action: "collection", name: "Colors", modes: ["Light", "Dark"] });
    await t.tool("proto_variables", { action: "create", coll: "Colors", items: [{ name: "color/primary", values: { Light: "#1d4ed8", Dark: "#93c5fd" } }] });
    const vars = await t.tool("proto_get_variables", {});
    assert.deepEqual(vars.structuredContent.variables[0].values, { Light: "#1d4ed8", Dark: "#93c5fd" });
    await t.tool("proto_component", { action: "create", ids: [ids[0]] });
    await t.tool("proto_component", { action: "instance", of: ids[0] });
    const comps = await t.tool("proto_get_components", {});
    assert.equal(comps.structuredContent.components[0].instances, 1);

    // SVG and raw operations
    const svg = await t.tool("proto_write_svg", { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#ff0000"/><script>alert(1)</script></svg>' });
    assert.equal(svg.isError, undefined, svg.content?.[0]?.text);
    assert.ok(svg.structuredContent.created >= 1);
    const ap = await t.tool("proto_apply_ops", { ops: [{ op: "node.update", id: ids[1], set: { name: "Title" } }], label: "Rename title" });
    assert.equal(ap.structuredContent.changed, true);
    assert.equal(t.host.doc.history.entries.at(-1).label, "MCP · Test Agent: Rename title");
    assert.ok(t.host.doc.history.entries.length > steps);
    const after = readProto(new Uint8Array(readFileSync(t.path)), "app.json");
    assert.equal(after.model.nodes[ids[1]].name, "Title");
  } finally {
    t.done();
  }
});

test("tool errors are results with isError; nothing changes", async () => {
  const t = await setup();
  try {
    await t.init();
    const before = readFileSync(t.path, "utf8");
    const bad = await t.tool("proto_delete", { ids: ["nope"] });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /no layer/);
    // a field without a meaning is left out and named in the answer; a slip or a value that says something else is an error
    assert.match((await t.tool("proto_get_tree", { bogus: 1 })).content.at(-1).text, /bogus: there is no such field/);
    assert.equal((await t.tool("proto_get_tree", { dpth: 1 })).isError, true);
    assert.equal((await t.tool("proto_get_tree", { depth: "deep" })).isError, true);
    assert.match((await t.tool("proto_get_node", {})).content[0].text, /needs ids/);
    assert.match((await t.tool("proto_get_tree", { document: "other" })).content[0].text, /no design/);
    const op = await t.tool("proto_apply_ops", { ops: [{ op: "node.delete", ids: ["nope"] }] });
    assert.equal(op.isError, true);
    assert.equal(readFileSync(t.path, "utf8"), before, "the file is unchanged");
  } finally {
    t.done();
  }
});

test("limits: layers per create call and writes per minute", async () => {
  const t = await setup();
  try {
    await t.init();
    const many = Array.from({ length: LIMITS.createNodes + 1 }, () => ({ type: "rect" }));
    assert.equal(countNodes([{ children: [{}, { children: [{}] }] }]), 4);
    const big = await t.tool("proto_create", { nodes: many });
    assert.equal(big.isError, true);
    assert.match(big.content[0].text, /2000 layers/);
    let limited = null;
    for (let i = 0; i < LIMITS.writesPerMinute + 1 && !limited; i++) {
      const r = await t.tool("proto_update", { updates: [{ id: "missing" }] });
      if (/Too many changes/.test(r.content[0].text)) limited = i;
    }
    assert.equal(limited, LIMITS.writesPerMinute - 1, "the 61st write call within a minute is refused");
  } finally {
    t.done();
  }
});

test("resources: list, templates, read, subscribe with updates after a write", async () => {
  const t = await setup();
  try {
    await t.init();
    const list = (await t.call("resources/list")).result.resources;
    const uris = list.map((r) => r.uri);
    assert.ok(uris.includes("ofini-proto://app/tree"));
    assert.ok(uris.includes("ofini-proto://app/tokens.json"));
    assert.ok(uris.some((u) => u.startsWith("ofini-proto://app/page/")));
    assert.equal((await t.call("resources/templates/list")).result.resourceTemplates.length, 3);
    const tree = (await t.call("resources/read", { uri: "ofini-proto://app/tree" })).result.contents[0];
    assert.equal(tree.mimeType, "text/plain");
    assert.match(tree.text, /"Phone"/);
    const tokens = JSON.parse((await t.call("resources/read", { uri: "ofini-proto://app/tokens.json" })).result.contents[0].text);
    assert.equal(typeof tokens, "object");
    const frame = Object.values(t.host.target("app", t.s).model().nodes)[0].id;
    const node = JSON.parse((await t.call("resources/read", { uri: `ofini-proto://app/node/${frame}` })).result.contents[0].text);
    assert.equal(node.name, "Phone");
    const code = (await t.call("resources/read", { uri: `ofini-proto://app/code/${frame}/html` })).result.contents;
    assert.ok(code.length >= 1);
    for (const bad of ["ofini-proto://app/node/zzz", "ofini-proto://other/tree", "https://example.com/", "ofini-proto://app/../../etc/passwd", "ofini-proto://app/node/__proto__", "ofini-proto://app/page/constructor"]) assert.equal((await t.call("resources/read", { uri: bad })).error.code, -32002, bad);
    assert.deepEqual(parseUri("ofini-proto://a%20b/tree"), { doc: "a b", path: "tree" });

    assert.deepEqual((await t.call("resources/subscribe", { uri: "ofini-proto://app/tree" })).result, {});
    t.server.tick();
    assert.equal(t.notes.length, 0, "no change, no notification");
    await t.tool("proto_create", { nodes: [{ type: "rect", w: 10, h: 10 }] });
    t.server.tick();
    assert.deepEqual(t.notes, [{ jsonrpc: "2.0", method: "notifications/resources/updated", params: { uri: "ofini-proto://app/tree" } }]);
    await t.call("resources/unsubscribe", { uri: "ofini-proto://app/tree" });
    await t.tool("proto_create", { nodes: [{ type: "rect", w: 10, h: 10 }] });
    t.server.tick();
    assert.equal(t.notes.length, 1);
  } finally {
    t.done();
  }
});

test("prompts", async () => {
  const t = await setup();
  try {
    await t.init();
    const names = (await t.call("prompts/list")).result.prompts.map((p) => p.name);
    assert.deepEqual(names, ["implement_frame", "sync_tokens", "review_design"]);
    const p = (await t.call("prompts/get", { name: "implement_frame", arguments: { frame: "Phone", target: "react" } })).result;
    assert.equal(p.messages[0].role, "user");
    assert.match(p.messages[0].content.text, /proto_generate_code/);
    assert.equal((await t.call("prompts/get", { name: "implement_frame", arguments: {} })).error.code, -32602);
    assert.equal((await t.call("prompts/get", { name: "nope" })).error.code, -32602);
  } finally {
    t.done();
  }
});

test("approval: a denied client gets errors; a pending one gets read tools and list_changed once allowed", async () => {
  let decide;
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-"));
  try {
    const host = await createFileHost({ path: designFile(dir), write: true });
    const server = createMcpServer({ host: { ...host, access: () => new Promise((r) => (decide = r)) } });
    const s = server.session();
    const notes = [];
    s.notify = (m) => notes.push(m);
    await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL, clientInfo: { name: "A" } } }, s);
    // the first list waits for the answer; answer "write" while it waits
    setTimeout(() => decide("write"), 20);
    const list = await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" }, s);
    assert.ok(list.result.tools.some((x) => x.name === "proto_create"));

    const s2 = server.session();
    let deny;
    const server2 = createMcpServer({ host: { ...host, access: () => new Promise((r) => (deny = r)) } });
    await server2.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL, clientInfo: { name: "B" } } }, s2);
    deny("deny");
    const r = await server2.handle({ jsonrpc: "2.0", id: 2, method: "resources/list" }, s2);
    assert.equal(r.error.code, -32001);
    assert.match(r.error.message, /did not allow/);
    assert.equal((await server2.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "proto_get_tree", arguments: {} } }, s2)).error.code, -32001);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the file host refuses designs it cannot write safely and keeps .ofini containers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-"));
  try {
    await assert.rejects(createFileHost({ path: join(dir, "missing.ofini") }), /no such design/);
    // an .ofini container round-trips through a write
    const run = (args, input) => new Promise((res) => {
      const p = spawn(process.execPath, [BIN, ...args], { cwd: dir });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("close", (code) => res({ code, out }));
      p.stdin.end(input || "");
    });
    assert.equal((await run(["new", "proto", "d.ofini", "--template", "phone"])).code, 0);
    const host = await createFileHost({ path: join(dir, "d.ofini"), write: true });
    const server = createMcpServer({ host });
    const s = server.session();
    await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL, clientInfo: { name: "C" } } }, s);
    const r = await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "proto_create", arguments: { nodes: [{ type: "rect", name: "Box" }] } } }, s);
    assert.equal(r.result.isError, undefined);
    const st = readProto(new Uint8Array(readFileSync(join(dir, "d.ofini"))), "d.ofini");
    assert.equal(st.source, "ofini");
    assert.ok(Object.values(st.model.nodes).some((n) => n.name === "Box"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stdio: a real `ofini mcp --file` session (initialize, tools/list, tools/call, resources)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-"));
  try {
    const path = designFile(dir, "s.json");
    const lines = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL, capabilities: {}, clientInfo: { name: "stdio-test", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "proto_create", arguments: { nodes: [{ type: "text", text: "Hello" }] } } },
      { jsonrpc: "2.0", id: 4, method: "resources/read", params: { uri: "ofini-proto://s/tree" } },
      "not json",
    ];
    const out = await new Promise((res, rej) => {
      const p = spawn(process.execPath, [BIN, "mcp", "--file", path, "--write"], { cwd: dir });
      let data = "";
      let err = "";
      p.stdout.on("data", (d) => (data += d));
      p.stderr.on("data", (d) => (err += d));
      p.on("error", rej);
      p.on("close", (code) => res({ code, data, err }));
      p.stdin.end(lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
    });
    assert.equal(out.code, 0, out.err);
    const msgs = out.data.trim().split("\n").map((l) => JSON.parse(l)); // stdout holds only JSON-RPC messages
    assert.equal(msgs.length, 5);
    assert.equal(msgs[0].result.protocolVersion, LATEST_PROTOCOL);
    assert.ok(msgs[1].result.tools.some((x) => x.name === "proto_write_html"));
    assert.equal(msgs[2].result.isError, undefined);
    assert.match(msgs[3].result.contents[0].text, /"Hello"/);
    assert.equal(msgs[4].error.code, -32700);
    assert.match(out.err, /serving s\.json/);
    const saved = readProto(new Uint8Array(readFileSync(path)), "s.json");
    assert.ok(Object.values(saved.model.nodes).some((n) => n.type === "text"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stdio serve and relay in process: the relay speaks Streamable HTTP to the app", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-"));
  try {
    const host = await createFileHost({ path: designFile(dir), write: false });
    const server = createMcpServer({ host });
    // a fake app endpoint: the same session rules as mcp-host.js + mcp_server.rs
    const sessions = new Map();
    const seen = [];
    const fetchImpl = async (url, { method, headers, body }) => {
      seen.push({ method, headers });
      assert.equal(headers.Authorization, `Bearer ${"t".repeat(64)}`);
      if (method === "GET" || method === "DELETE") return new Response("", { status: 200, headers: { "content-type": "text/event-stream" } });
      const msg = JSON.parse(body);
      let s = sessions.get(headers["Mcp-Session-Id"]);
      let created = false;
      if (!s) {
        s = server.session();
        created = true;
      }
      const res = await server.handle(msg, s);
      if (created) sessions.set(s.id, s);
      if (!res) return new Response(null, { status: 202 });
      return new Response(JSON.stringify(res), { status: 200, headers: { "content-type": "application/json", ...(created ? { "mcp-session-id": s.id } : {}) } });
    };
    const input = new PassThrough();
    const output = new PassThrough();
    let text = "";
    output.on("data", (d) => (text += d));
    const done = relayStdio({ url: "http://127.0.0.1:1/mcp", token: "t".repeat(64) }, { input, output, fetchImpl });
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL, clientInfo: { name: "relay" } } })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    input.end(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    await done;
    const msgs = text.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(msgs.length, 2);
    assert.ok(msgs[1].result.tools.length > 5);
    const later = seen.filter((x) => x.method === "POST").slice(1);
    assert.ok(later.every((x) => x.headers["Mcp-Session-Id"] && x.headers["MCP-Protocol-Version"] === LATEST_PROTOCOL));
    assert.ok(seen.some((x) => x.method === "DELETE"), "the session is closed at the end");

    // a session that ended (idle, restart) is renewed, and the agent is told to look again
    const i3 = new PassThrough();
    const o3 = new PassThrough();
    let t3 = "";
    const lines = () => t3.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
    o3.on("data", (d) => (t3 += d));
    let ended = false;
    const d3 = relayStdio({ url: "http://127.0.0.1:1/mcp", token: "t".repeat(64) }, { input: i3, output: o3, fetchImpl: async (url, o) => {
      if (o.method === "POST" && o.headers["Mcp-Session-Id"] && ended) {
        ended = false;
        return new Response("Unknown session", { status: 404 });
      }
      return fetchImpl(url, o);
    } });
    i3.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL, clientInfo: { name: "relay" } } })}\n`);
    while (!lines().length) await new Promise((r) => setTimeout(r, 5));
    ended = true;
    i3.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    i3.end(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" })}\n`);
    await d3;
    assert.match(lines()[1].error.message, /renewed.*get_state/);
    assert.ok(lines()[2].result.tools.length);
    assert.equal(lines().length, 3, "the second greeting is not for the client");

    // serveStdio in process
    const i2 = new PassThrough();
    const o2 = new PassThrough();
    let t2 = "";
    o2.on("data", (d) => (t2 += d));
    const d2 = serveStdio(createMcpServer({ host }), { input: i2, output: o2 });
    i2.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    await d2;
    assert.deepEqual(JSON.parse(t2), { jsonrpc: "2.0", id: 1, result: {} });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("endpoint file: per-platform location and only loopback URLs are trusted", () => {
  assert.match(endpointPath({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32", "C:\\Users\\a"), /Roaming[\\/]io\.github\.philppplik\.openfini[\\/]mcp-endpoint\.json$/);
  assert.match(endpointPath({}, "darwin", "/Users/a"), /Library[\\/]Application Support[\\/]io\.github\.philppplik\.openfini/);
  assert.match(endpointPath({ XDG_DATA_HOME: "/x" }, "linux", "/home/a"), /^[\\/]x[\\/]io\.github/);
  assert.equal(endpointPath({ OFINI_MCP_ENDPOINT: "/e.json" }), "/e.json");
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-"));
  try {
    const f = join(dir, "e.json");
    const tok = "a".repeat(64);
    writeFileSync(f, JSON.stringify({ url: "http://127.0.0.1:4100/mcp", token: tok, pid: process.pid }));
    assert.deepEqual(readEndpoint(f), { url: "http://127.0.0.1:4100/mcp", token: tok, pid: process.pid });
    for (const pid of [0x7ffffff0, "1", -1, 0]) {
      writeFileSync(f, JSON.stringify({ url: "http://127.0.0.1:4100/mcp", token: tok, pid }));
      assert.equal(readEndpoint(f), null, `the app that wrote it does not run any more: ${pid}`);
    }
    for (const url of ["http://evil.example:4100/mcp", "https://127.0.0.1:4100/mcp", "http://127.0.0.1:4100/other", "http://127.0.0.1.evil.example/mcp"]) {
      writeFileSync(f, JSON.stringify({ url, token: tok }));
      assert.equal(readEndpoint(f), null, url);
    }
    writeFileSync(f, JSON.stringify({ url: "http://127.0.0.1:4100/mcp", token: "short" }));
    assert.equal(readEndpoint(f), null);
    assert.equal(readEndpoint(join(dir, "none.json")), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ofini mcp without a running app explains itself on standard error (exit 4)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-"));
  try {
    const r = await new Promise((res) => {
      const p = spawn(process.execPath, [BIN, "mcp"], { cwd: dir, env: { ...process.env, OFINI_MCP_ENDPOINT: join(dir, "none.json") } });
      let out = "";
      let err = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => res({ code, out, err }));
      p.stdin.end();
    });
    assert.equal(r.code, 4);
    assert.equal(r.out, "");
    assert.match(r.err, /not running/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
