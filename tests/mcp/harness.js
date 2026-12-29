// The MCP server inside the app (src/mcp/host.js) with a stand-in for the native transport, for the tests in this folder.
import { createHash } from "node:crypto";
import { fakeApp } from "../vibe/helpers.js";
import { Doc } from "../../app/src/core/doc.js";
import { WebProject } from "../../app/src/core/web.js";
import { createNode } from "../../app/src/core/nodes.js";

// ------------------------------------------------------------------ the native side
let deliver = null;
export let known = []; // what the native server was told: [{ id, hash }]
export let shared = null;
export const sha = (x) => createHash("sha256").update(x).digest("hex");
const waiting = new Map();
export const pushed = [];
globalThis.window = {
  __TAURI__: {
    core: {
      async invoke(cmd, a) {
        if (cmd === "mcp_server_start") [known, shared] = [a.clients, a.shared];
        if (cmd === "mcp_server_start") return { port: 5000, url: "http://127.0.0.1:5000/mcp", sessions: 0 };
        if (cmd === "mcp_server_status") return { port: 5000, url: "http://127.0.0.1:5000/mcp", sessions: 0 };
        if (cmd === "mcp_server_reply") waiting.get(a.id)?.(a);
        if (cmd === "mcp_server_notify") pushed.push(a);
        return null;
      },
    },
    event: { listen: async (_e, fn) => ((deliver = fn), () => {}) },
  },
};
globalThis.fetch = async () => ({ ok: false });
export const host = await import("../../app/src/mcp/host.js");
export const { vibeStore } = await import("../../app/src/vibe/store.js");

let seq = 0;
export const tokens = {}; // name → token
export const ids = {}; // name → id of the connection
/** An agent with the token of the connection `name`; `says` is what it calls itself. */
export async function client(name, { says = name, token = tokens[name] } = {}) {
  let session = null;
  const rpc = (method, params) => new Promise((resolve) => {
    const id = ++seq;
    const from = known.find((k) => k.hash === sha(token)); // as the native server does it
    if (!from) return resolve({ error: { message: "401" } });
    waiting.set(id, (a) => {
      session = a.session || session;
      resolve(a.body ? JSON.parse(a.body) : null);
    });
    deliver({ payload: { kind: "request", id, client: from.id, session, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) } });
  });
  await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: says, version: "1" } });
  const call = async (tool, args = {}) => {
    const r = await rpc("tools/call", { name: tool, arguments: args });
    if (r.error) return { ok: false, text: r.error.message };
    const text = r.result.content.map((c) => c.text || "").join("\n");
    let value = null;
    try {
      value = JSON.parse(text);
    } catch {
      /* text */
    }
    return { ok: !r.result.isError, text, value, code: r.result.structuredContent?.code };
  };
  const run = (tool, input = {}, more = {}) => call("run_tool", { tool, input, ...more });
  return { rpc, call, run, id: () => session, setSession: (x) => (session = x) };
}

export const RECT = { type: "rect", x: 1, y: 1, w: 5, h: 5 };
export async function connect(app, name) {
  if (host.mcpClients().some((c) => c.name === name)) return;
  const c = await host.addConnection(app, name);
  tokens[name] = c.token;
  ids[name] = c.id;
}
/** A fresh app with documents A (in front), B and a website; `grants` for the client. */
export async function setup(name, grants = {}) {
  const app = Object.assign(fakeApp({ doc: false }), { prefs: { labsProto: true, mcpServer: true, aiEnabled: true }, states: new Map(), setPref(k, v) { this.prefs = { ...this.prefs, [k]: v }; }, status() {} });
  const mk = (id) => {
    const d = new Doc({ name: id, width: 100, height: 100 });
    d.id = `${name}-${id}`;
    d.history.clear();
    app.openDoc(d);
    return d;
  };
  const web = mk("Web");
  web.studio = "code";
  web.web = new WebProject();
  web.web.create("index.html", "<p>x</p>");
  const B = mk("B");
  const A = mk("A");
  await host.stopMcp(app, { keepPref: true });
  await host.startMcp(app);
  await connect(app, name);
  for (const [d, scope] of Object.entries(grants)) await host.setDocScope(app, ids[name], `${name}-${d}`, scope);
  return { app, A, B, web };
}
/** What a person does: a step of the history without a tag. */
export const personEdits = (doc, label = "Move") => doc.tx(label, () => doc.insert(createNode("rect", { w: 1, h: 1 }), doc.pages[0].root));

/** The server over the runner alone, with a stand-in for the person's answers: `answers(question)` → boolean. */
export async function asking(app, documents, answers, { profile = "work", ...more } = {}) {
  const { createRunner } = await import("../../app/src/mcp/runner.js");
  const { createMcpServer } = await import("../../app/src/engine/mcp/server.js");
  const asked = [];
  const r = createRunner({ app, documents });
  const suite = { ...r.suite, profile: () => ({ id: profile }), approve: (_s, q) => (asked.push(q), { answer: Promise.resolve().then(() => answers(q)), take: () => true }) };
  const server = createMcpServer({ host: { kind: "app", documents, definitions: r.protoDefinitions, access: async () => "write", docAccess: async (_s, id) => documents().find((d) => d.id === id)?.access || "deny", revision: () => 0, around: r.around, personActed: r.personActed, suite, ...more } });
  const s = server.session();
  let n = 0;
  const rpc = (method, params) => server.handle({ jsonrpc: "2.0", id: ++n, method, params }, s);
  await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "x" } });
  const call = async (name, args) => {
    const { result, error } = await rpc("tools/call", { name, arguments: args });
    return error ? { ok: false, text: error.message } : { ok: !result.isError, text: result.content.map((c) => c.text || "").join("\n"), code: result.structuredContent?.code };
  };
  return { asked, call, run: (tool, input = {}, o = {}) => call("run_tool", { tool, input, ...o }) };
}

/** The Code studio with this project in front, as far as the tools need it. Returns a function that closes it. */
export function codeUI(app, doc) {
  app.setStudio = () => {};
  app.activateDoc(doc);
  app.codeUI = { built: true, doc, web: doc.web, page: "index.html", showPage() {}, openFile() {}, afterRename() {}, editors: { applyChanges(path, list) {
    let text = doc.web.text(path);
    for (const c of [...list].reverse()) text = text.slice(0, c.from) + c.insert + text.slice(c.to ?? c.from);
    doc.web.setText(path, text);
  } } };
  return () => (app.codeUI = null);
}
/** Makes the project of `doc` a folder on disk, without a disk. */
export const onDisk = (doc) => Object.assign(doc.web, { disk: {}, settle: async () => {}, load: async () => {}, sync: async () => {}, peekAll: async () => new Map(doc.web.paths.map((p) => [p, doc.web.text(p)])), edits: async (fn) => ({ result: await fn(), kept: [] }) });
