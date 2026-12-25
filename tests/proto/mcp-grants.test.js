// Proto MCP follow-ups (docs/mcp-server.md): the comment tools proto_get_comments and proto_reply_comment against the
// headless file host, per-design approval (engine/mcp/grants.js) enforced by the handler, the migration of
// 1.3.0 grants, and the IPv6 loopback address in the endpoint file.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServer, LATEST_PROTOCOL, CATALOG, replyNick } from "../../app/src/engine/mcp/server.js";
import { createGrantKeeper, migrateClients, normalizeClients, docScope, maxScope, withDocScope, withBlocked, withoutClient, addClient, freeName, EARLIER } from "../../app/src/engine/mcp/grants.js";
import { createFileHost, readEndpoint } from "../../cli/lib/mcp.mjs";
import { protoStarter, readProto } from "../../cli/lib/proto-model.mjs";
import { writeOfini } from "../../cli/lib/project.mjs";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { newThread, normalizeThreads } from "../../app/src/collab/comments.js";

const ANA = { id: "A".repeat(22), nick: "Ana", color: "#e5484d" };

/** An .ofini design with one frame and two comment threads (one open on the frame, one resolved on the page). */
function ofiniWithComments(dir) {
  const model = protoStarter({ title: "App", frame: { name: "Phone", w: 390, h: 844 } });
  const doc = new Doc({ name: "App", studio: "proto", width: 1440, height: 1024, pages: 1 });
  doc.office = new OfficeProject(model, "proto");
  const page = Object.keys(model.pages)[0];
  const frame = Object.values(model.nodes).find((n) => n.name === "Phone").id;
  const open = newThread({ id: "c1", anchor: { kind: "proto", page, node: frame, pin: { x: 10, y: 10 }, quote: "Phone" }, author: ANA, text: "Make the header taller", ts: 1000 });
  const done = { ...newThread({ id: "c2", anchor: { kind: "proto", page, pin: { x: 500, y: 40 } }, author: ANA, text: "Typo on the page", ts: 2000 }), resolved: true, resolvedBy: "Ana", resolvedAt: 3000 };
  doc.comments = [open, done];
  const path = join(dir, "app.ofini");
  writeFileSync(path, writeOfini(doc));
  return { path, frame, page };
}

async function session(host, name = "Test Agent") {
  const server = createMcpServer({ host, version: "9.9.9" });
  const s = server.session();
  const notes = [];
  s.notify = (m) => notes.push(m);
  let n = 0;
  const call = (method, params) => server.handle({ jsonrpc: "2.0", id: ++n, method, ...(params ? { params } : {}) }, s);
  const tool = async (tname, args = {}) => {
    const r = await call("tools/call", { name: tname, arguments: args });
    return r.error ? r : r.result;
  };
  await call("initialize", { protocolVersion: LATEST_PROTOCOL, capabilities: {}, clientInfo: { name, version: "1" } });
  return { server, s, notes, call, tool };
}

test("catalog: proto_get_comments reads, proto_reply_comment writes", () => {
  assert.equal(CATALOG.find((e) => e.name === "proto_get_comments").scope, "read");
  assert.equal(CATALOG.find((e) => e.name === "proto_reply_comment").scope, "write");
  assert.equal(replyNick("Claude Code"), "MCP · Claude Code");
  assert.equal(replyNick("x".repeat(80)).length, 32, "nicknames stay within the comment limit");
});

test("proto_get_comments: threads with their resolved targets, filters by status and layer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-c-"));
  try {
    const { path, frame } = ofiniWithComments(dir);
    const host = await createFileHost({ path, write: false });
    const t = await session(host);
    const names = (await t.call("tools/list")).result.tools.map((x) => x.name);
    assert.ok(names.includes("proto_get_comments"));
    assert.ok(!names.includes("proto_reply_comment"), "a read-only client does not see the reply tool");

    const open = (await t.tool("proto_get_comments")).structuredContent;
    assert.equal(open.count, 1);
    const th = open.threads[0];
    assert.equal(th.id, "c1");
    assert.equal(th.status, "open");
    assert.equal(th.target.type, "layer");
    assert.equal(th.target.exists, true);
    assert.equal(th.target.layerId, frame);
    assert.equal(th.target.name, "Phone");
    assert.ok(JSON.stringify(th).includes("Make the header taller"));

    const all = (await t.tool("proto_get_comments", { status: "all" })).structuredContent;
    assert.equal(all.count, 2);
    assert.deepEqual(all.threads.map((x) => x.id), ["c1", "c2"], "oldest first");
    assert.equal((await t.tool("proto_get_comments", { status: "resolved" })).structuredContent.threads[0].id, "c2");
    assert.equal((await t.tool("proto_get_comments", { status: "all", layer: frame })).structuredContent.count, 1);
    assert.equal((await t.tool("proto_get_comments", { status: "all", layer: "nope" })).structuredContent.count, 0);

    // replying needs write access
    const denied = await t.tool("proto_reply_comment", { thread_id: "c1", text: "Done" });
    assert.equal(denied.error.code, -32001);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("proto_reply_comment: one reply by “MCP · <client>”, saved to the file, one AI log record, no undo step", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-c-"));
  try {
    const { path } = ofiniWithComments(dir);
    const file = await createFileHost({ path, write: true });
    const records = [];
    const host = { ...file, record: (s, call) => records.push(call) };
    const t = await session(host);
    const steps = file.doc.history.entries.length;

    const r = await t.tool("proto_reply_comment", { thread_id: "c1", text: "  Made the header 72 px tall.\u0007 " });
    assert.equal(r.isError, undefined, r.content?.[0]?.text);
    assert.equal(r.structuredContent.thread, "c1");
    assert.equal(r.structuredContent.reopened, undefined);
    assert.equal(records.filter((x) => x.name === "proto_reply_comment" && x.ok && x.scope === "write").length, 1, "one AI log record");
    assert.equal(file.doc.history.entries.length, steps, "comments are not undo steps (like every comment in the app)");

    const saved = readProto(new Uint8Array(readFileSync(path)), "app.ofini");
    const threads = normalizeThreads(saved.doc.comments);
    assert.equal(threads.length, 2, "the saved threads stay valid");
    const msgs = threads.find((x) => x.id === "c1").messages;
    assert.equal(msgs.length, 2);
    const m = msgs[1];
    assert.equal(m.text, "Made the header 72 px tall.", "control characters removed, trimmed");
    assert.equal(m.nick, "MCP · Test Agent");
    assert.equal(m.ai, true);
    assert.match(m.author, /^[A-Za-z0-9_-]{22}$/);

    // a reply reopens a resolved thread
    const re = await t.tool("proto_reply_comment", { thread_id: "c2", text: "Fixed the typo." });
    assert.equal(re.structuredContent.reopened, true);
    assert.equal(normalizeThreads(readProto(new Uint8Array(readFileSync(path)), "app.ofini").doc.comments).find((x) => x.id === "c2").resolved, false);

    // errors are tool results, nothing is written
    assert.match((await t.tool("proto_reply_comment", { thread_id: "c1", text: "   " })).content[0].text, /empty/);
    assert.match((await t.tool("proto_reply_comment", { thread_id: "zz", text: "Hi" })).content[0].text, /no comment thread/);
    assert.match((await t.tool("proto_reply_comment", { thread_id: "c1" })).content[0].text, /needs text/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("proto_reply_comment respects the comment permission; bare JSON designs have no comments", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-c-"));
  try {
    const { path } = ofiniWithComments(dir);
    const file = await createFileHost({ path, write: true });
    const host = { ...file, comments: async (...a) => ({ ...(await file.comments(...a)), blocked: () => "Your role in the room does not allow comments." }) };
    const t = await session(host);
    const r = await t.tool("proto_reply_comment", { thread_id: "c1", text: "Hello" });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /does not allow comments/);
    assert.equal(normalizeThreads(readProto(new Uint8Array(readFileSync(path)), "app.ofini").doc.comments).find((x) => x.id === "c1").messages.length, 1);

    const json = join(dir, "bare.json");
    writeFileSync(json, JSON.stringify(protoStarter({ title: "Bare" })));
    const b = await session(await createFileHost({ path: json, write: true }));
    const list = (await b.tool("proto_get_comments")).structuredContent;
    assert.equal(list.count, 0);
    assert.match(list.note, /no comments/);
    assert.equal((await b.tool("proto_reply_comment", { thread_id: "c1", text: "x" })).isError, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------- per-design approval

test("grants: normalize, scopes, block, forget", () => {
  let c = normalizeClients({ Cursor: { at: 5, docs: { d1: { scope: "write", title: "App", at: 5 }, d2: { scope: "bogus" }, __proto__: { scope: "read" } } }, Bad: 7, __proto__: { docs: {} } });
  assert.deepEqual(Object.keys(c), ["Cursor"]);
  assert.deepEqual(Object.keys(c.Cursor.docs), ["d1"]);
  assert.equal(docScope(c, "Cursor", "d1"), "write");
  assert.equal(docScope(c, "Cursor", "d2"), null);
  assert.equal(docScope(c, "Other", "d1"), null);
  assert.equal(maxScope(c, "Cursor"), "write");
  c = withDocScope(c, "Cursor", "d1", "read", { now: 9 });
  assert.equal(c.Cursor.docs.d1.title, "App", "the title is kept");
  assert.equal(maxScope(c, "Cursor"), "read");
  c = withDocScope(c, "Cursor", "d3", "deny", { title: "Secret", now: 9 });
  assert.equal(docScope(c, "Cursor", "d3"), "deny");
  c = withBlocked(c, "Cursor", true, 10);
  assert.equal(docScope(c, "Cursor", "d1"), "deny");
  assert.equal(maxScope(c, "Cursor"), "deny");
  c = withBlocked(c, "Cursor", false, 11);
  assert.equal(docScope(c, "Cursor", "d1"), "read");
  c = withDocScope(c, "Cursor", "d1", null);
  assert.equal(docScope(c, "Cursor", "d1"), null, "forgotten: it asks again");
  assert.deepEqual(withoutClient(c, "Cursor"), {});
});

test("grants: older records become one connection; only refusals come along", () => {
  const hash = "a".repeat(64);
  const v1 = { "Claude Code": { scope: "write", at: 100 }, Spy: { scope: "deny", at: 300 }, Junk: { scope: "maybe" } };
  let c = migrateClients(v1, { hash, now: 9 });
  assert.deepEqual(c, { [EARLIER]: { name: "Earlier connection", hash, at: 9, docs: {} } });
  assert.equal(docScope(c, EARLIER, "d1"), null, "every document asks again");
  const v2 = { A: { at: 1, blocked: true, docs: {} }, B: { at: 1, blocked: true, docs: { d1: { scope: "deny", title: "App", at: 1 }, d2: { scope: "write", title: "Site", at: 1 } } } };
  c = migrateClients(v2, { hash, now: 9 });
  assert.equal(c[EARLIER].blocked, true, "when every program was blocked");
  assert.deepEqual(Object.keys(c[EARLIER].docs), ["d1"]);
  assert.deepEqual(migrateClients(v2), {}, "no token, no connection");
});

test("connections: names are free of control characters, unique, and never replace another one", () => {
  const add = (c, id, name) => addClient(c, { id, name, hash: "b".repeat(64), now: 1 });
  const one = add({}, "1", " Cur\u0000sor ");
  assert.equal(one["1"].name, "Cursor");
  assert.throws(() => add(one, "2", "cursor"));
  assert.throws(() => add(one, "1", "Other"));
  assert.throws(() => add(one, "2", " "));
  assert.equal(freeName(one, "CURSOR"), "CURSOR 2");
  assert.equal(freeName(one, ""), "Agent");
  assert.deepEqual(normalizeClients({ x: { name: "X", hash: "nope", docs: {} } }).x, { name: "X", at: 0, docs: {} });
});

/** Two designs (A, B; same file underneath) behind the app's approval rules: grants.js + a scripted prompt. */
async function twoDesigns(dir) {
  const path = join(dir, "two.json");
  writeFileSync(path, JSON.stringify(protoStarter({ title: "Two", frame: { name: "Phone", w: 390, h: 844 } })));
  const file = await createFileHost({ path, write: true });
  const base = file.documents()[0];
  const DOCS = { A: { ...base, id: "A", title: "Alpha" }, B: { ...base, id: "B", title: "Beta" }, C: { ...base, id: "C", title: "Gamma" } };
  const env = { clients: {}, active: "A", answers: [], asked: [], sessions: [] };
  const keeper = createGrantKeeper({
    load: () => env.clients,
    async save(c) {
      env.clients = c;
      // like mcp/host.js ▸ saveClients: sessions follow at once
      for (const s of env.sessions) {
        const best = maxScope(c, s.client.name);
        const before = s.scope;
        s.scope = best === "deny" ? "deny" : best || "read";
        s.decided = Promise.resolve(s.scope);
        if (before && before !== s.scope) s.notify?.({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      }
    },
    ask: async ({ client, doc }) => {
      env.asked.push(`${client}:${doc.title}`);
      return env.answers.shift() || "deny";
    },
  });
  const host = {
    ...file,
    documents: (s) => keeper.visible(s?.client?.name ?? "", Object.values(DOCS).map((d) => ({ ...d, active: d.id === env.active })), env.active),
    access: (s) => keeper.access(s.client.name, DOCS[env.active]),
    docAccess: (s, id) => keeper.docAccess(s.client.name, DOCS[id]),
  };
  return { host, env, keeper };
}

test("per-design approval: the prompt names the design, other designs ask again, grants are per design", async () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-g-"));
  try {
    const { host, env, keeper } = await twoDesigns(dir);
    env.answers.push("read");
    const t = await session(host, "Cursor");
    env.sessions.push(t.s);
    await t.call("tools/list");
    assert.deepEqual(env.asked, ["Cursor:Alpha"], "asked once, naming the active design");
    let docs = (await t.tool("proto_list_documents")).structuredContent.documents;
    assert.deepEqual(docs.map((d) => [d.id, d.access, d.writable]), [["A", "read", false]], "only the allowed design");
    assert.equal((await t.call("resources/list")).result.resources.every((r) => r.uri.startsWith("ofini-proto://A/")), true);

    // a write on the read-only grant is refused
    assert.equal((await t.tool("proto_create", { document: "A", nodes: [{ type: "rect" }] })).error.code, -32001);

    // the user switches to another design: it is listed as undecided and using it asks, naming it
    env.active = "B";
    docs = (await t.tool("proto_list_documents")).structuredContent.documents;
    assert.deepEqual(docs.map((d) => [d.id, d.access]), [["A", "read"], ["B", "ask"]]);
    assert.ok(!(await t.call("resources/list")).result.resources.some((r) => r.uri.startsWith("ofini-proto://B/")), "no resources before the answer");
    env.answers.push("write");
    const tree = await t.tool("proto_get_tree", { document: "B" });
    assert.equal(tree.isError, undefined);
    assert.deepEqual(env.asked, ["Cursor:Alpha", "Cursor:Beta"]);
    assert.equal(t.s.scope, "write", "the session may now change something");
    assert.ok(t.notes.some((m) => m.method === "notifications/tools/list_changed"));
    const made = await t.tool("proto_create", { document: "B", nodes: [{ type: "rect", name: "Ok" }] });
    assert.equal(made.isError, undefined, made.content?.[0]?.text);
    const onA = await t.tool("proto_create", { document: "A", nodes: [{ type: "rect" }] });
    assert.equal(onA.error.code, -32001);
    assert.match(onA.error.message, /may only read the design “Alpha”/);

    // a denied design disappears; the session keeps its other grants
    env.active = "C";
    env.answers.push("deny");
    const gamma = await t.tool("proto_get_tree", { document: "C" });
    assert.equal(gamma.error.code, -32001);
    assert.match(gamma.error.message, /did not allow this client to use the design “Gamma”/);
    assert.deepEqual((await t.tool("proto_list_documents")).structuredContent.documents.map((d) => d.id), ["A", "B"]);
    assert.equal((await t.tool("proto_get_tree", { document: "C" })).isError, true, "a hidden design is unknown");
    assert.equal(env.asked.length, 3, "a decided design does not ask again");

    // revoking one design makes it ask again; a second session of the same client shares the answers
    env.clients = withDocScope(env.clients, "Cursor", "A", null);
    env.active = "A";
    env.answers.push("read");
    assert.equal((await t.tool("proto_get_tree", { document: "A" })).isError, undefined);
    assert.equal(env.asked.at(-1), "Cursor:Alpha");
    const t2 = await session(host, "Cursor");
    env.sessions.push(t2.s);
    assert.deepEqual((await t2.tool("proto_list_documents")).structuredContent.documents.map((d) => d.id), ["A", "B"]);
    assert.equal(env.asked.length, 4);

    // a blocked client is refused everywhere without a prompt
    await keeper.access("Cursor"); // no-op for a decided client
    env.clients = withBlocked(env.clients, "Cursor", true);
    const t3 = await session(host, "Cursor");
    assert.equal((await t3.call("tools/list")).error.code, -32001);
    assert.equal(env.asked.length, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("per-design approval: one prompt per client and design at a time; a pending answer times out as waiting", async () => {
  let release;
  const asked = [];
  let clients = {};
  const keeper = createGrantKeeper({
    load: () => clients,
    save: async (c) => void (clients = c),
    ask: ({ client, doc }) => {
      asked.push(`${client}:${doc.id}`);
      return new Promise((r) => (release = r));
    },
  });
  const a = keeper.docAccess("X", { id: "d", title: "D" });
  const b = keeper.docAccess("X", { id: "d", title: "D" });
  assert.equal(a, b);
  assert.deepEqual(keeper.asking().map((p) => `${p.client}:${p.doc.id}`), ["X:d"]);
  release("read");
  assert.equal(await a, "read");
  assert.deepEqual(asked, ["X:d"]);
  assert.deepEqual(keeper.asking(), []);
  assert.equal(clients.X.docs.d.title, "D");
  // an answer given in Settings while the prompt was open wins
  const p = keeper.docAccess("X", { id: "e", title: "E" });
  clients = withDocScope(clients, "X", "e", "write");
  release("deny");
  assert.equal(await p, "write");
});

// ---------------------------------------------------------------------------------------------- loopback

test("the endpoint file may name the IPv6 loopback; other addresses stay refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "of-mcp-e-"));
  try {
    const f = join(dir, "e.json");
    const tok = "b".repeat(64);
    writeFileSync(f, JSON.stringify({ url: "http://[::1]:4100/mcp", token: tok, pid: process.pid }));
    assert.deepEqual(readEndpoint(f), { url: "http://[::1]:4100/mcp", token: tok, pid: process.pid });
    for (const url of ["http://[::2]:4100/mcp", "http://[::]:4100/mcp", "http://[::1]/mcp", "http://[0:0:0:0:0:0:0:1]:4100/mcp", "http://[::ffff:127.0.0.1]:4100/mcp", "http://[::1]:4100/mcp/x"]) {
      writeFileSync(f, JSON.stringify({ url, token: tok }));
      assert.equal(readEndpoint(f), null, url);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
