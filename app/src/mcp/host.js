// OpenFini's MCP server inside the desktop app (docs/mcp-server.md, ADR 0045): the document host of
// engine/mcp/server.js for every studio, and the bridge to the native HTTP transport (src-tauri/src/mcp_server.rs).
// Loaded only when the server is turned on (Settings ▸ Artificial intelligence ▸ MCP server) or that page is opened.
//
//   mcpAvailable() → boolean                   the desktop app (a browser page cannot listen on a port)
//   startMcp(app) → Promise<status>            starts (or reconfigures) the server
//   stopMcp(app) → Promise                     stops it and drops every session
//   mcpStatus() → Promise<status | null>       { port, url, sessions, endpointFile }
//   mcpClients() → [{ id, name, earlier, said, blocked, paused, at, connected, asking, profile, until, confirm, docs: [{ id, title, scope, at, open }] }]
//   addConnection(app, name) → Promise<{ id, name, token }>   a connection with a token of its own; the only time the token
//                                              is known: the app keeps its hash
//   renewConnection(app, id) → Promise<{ id, name, token }>   a new token for it; the old one ends at once
//   setDocScope(app, id, docId, scope | null)  "deny" | "read" | "write" for one document; null forgets (it asks again)
//   setProfile(app, id, profile, until)        the permission profile (engine/mcp/policy.js); the elevated ones have an
//                                              end and hold for the sessions that are open now
//   setClientPaused(app, id, on)               its calls are refused until the person continues it
//   setClientBlocked(app, id, on)              a blocked connection is refused for every document without asking
//   forgetClient(app, id)                      ends the connection: its token is invalid at once, its permissions are gone
//   mcpActivity() / undoActivity(id)           what the agents did, newest first; takes one change back
//   clientConfigs(status, token) → { claudeCode, … }   ready-to-copy setups
//   autoStartMcp(app)                          boot.js: starts the server when the preference is on
//   onMcpChange(cb) → unsubscribe              status, sessions, clients or activity changed
//
// Who an agent is, is decided by its token. The native server keeps the hashes of the tokens (SHA-256), finds the
// connection of a request and sends its id along; permissions, documents, log, pause, block and forget hang on that id.
// What a client calls itself (clientInfo) is shown to the person as such and decides nothing.
//
// Approval per document (engine/mcp/grants.js): a connection is asked for once per document (deny, read, or read and
// change); it sees only the documents it was allowed, plus the one in front while that is undecided
// (using it asks). Answers are remembered until revoked. Single steps that leave a document (saving files, internet,
// sending) ask each time (engine/mcp/approvals.js). Nothing here is reachable through the MCP server: only the settings
// page and the prompts call these functions.
//
// A stored elevated profile does not apply to a new session until the person confirms it again.
//
// Before there was a token for each, every program shared one, which is in the key store. It goes on as the connection
// "Earlier connection" until the person forgets it; the endpoint file has it for `ofini mcp` without a token of its own.
//
// Every tool call is recorded in the AI log (source "mcp") and in the activity of the settings page; every write is one
// undo step "MCP · <client>: …" (mcp/runner.js); comment replies are comments by "MCP · <client>"
// (ui/collab/comments-host.js), shared with the room when there is one and the user's role there allows comments.
import { createMcpServer } from "../engine/mcp/server.js";
import { EARLIER, addClient, createGrantKeeper, freeName, migrateClients, normalizeClients, maxScope, docScope, profileOf, withDocScope, withBlocked, withPaused, withProfile, withoutClient, GRANTS_VERSION } from "../engine/mcp/grants.js";
import { createApprovals } from "../engine/mcp/approvals.js";
import { PROFILES } from "../engine/mcp/policy.js";
import { createRunner, kindOf, studioOf } from "./runner.js";
import { canDo } from "../collab/protocol.js";
import { isProto } from "../proto/host.js";
import { protoTarget } from "../proto/ai-runtime.js";
import { protoTools } from "../vibe/tools/proto.js";
import { pageList } from "../engine/proto/tree.js";
import { vibeStore } from "../vibe/store.js";
import { redact } from "../core/log.js";
import { REAL_APP } from "../core/real-app.js";
import { setAgentCheck } from "../core/security.js";
import { plain } from "../engine/mcp/protocol.js";
import { nativeCall } from "../platform/native-door.js";
import { askPerson } from "./prompt.js";
import { t, N_ } from "../i18n/index.js";

const EVENT = "openfini://mcp";
const tauri = () => (typeof window !== "undefined" ? window.__TAURI__ : null);
const invoke = (cmd, args) => nativeCall(cmd, args);

export const mcpAvailable = () => typeof tauri()?.core?.invoke === "function" && typeof tauri()?.event?.listen === "function";

const MAX_SESSIONS = 8; // per connection
const IDLE_MS = 8 * 3600 * 1000;

const st = { server: null, app: null, sessions: new Map(), unlisten: null, timer: null, status: null, listeners: new Set(), keeper: null, runner: null, approvals: null, confirmed: new Map(), revs: new WeakMap(), rev: 0, indicator: null };

const changed = () => {
  for (const cb of st.listeners) {
    try {
      cb();
    } catch {
      /* a listener's problem */
    }
  }
  paintIndicator();
};
export function onMcpChange(cb) {
  st.listeners.add(cb);
  return () => st.listeners.delete(cb);
}

// ------------------------------------------------------------------------------------------------ settings

function settings() {
  const s = vibeStore.settings.mcpServer;
  return { port: null, clients: {}, grants: 1, ...(s && typeof s === "object" ? s : {}) };
}
// older records are read by migrate() at the start of the server
const clientsNow = () => (settings().grants >= GRANTS_VERSION ? normalizeClients(settings().clients) : {});
async function saveSettings(patch) {
  await vibeStore.saveSettings({ mcpServer: { ...settings(), ...patch } });
}
const TOKEN_KEY = "mcp-server-token"; // the shared token of earlier versions, sealed with the API keys when they have a passphrase
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32))); // 256 bits
const hashOf = async (token) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
/** The name the person gave the connection. */
const labelOf = (id) => clientsNow()[id]?.name || "";
const shownName = (id) => (id === EARLIER ? t("Earlier connection") : labelOf(id));

export function mcpClients() {
  const known = clientsNow();
  const open = new Set(st.app ? st.app.docs.map((d) => d.id) : []);
  const asking = new Set([...(st.keeper?.asking() || []), ...(st.approvals?.waiting() || [])].map((a) => a.client));
  return Object.entries(known).map(([id, c]) => {
    const live = [...st.sessions.values()].filter((s) => s.agent.id === id);
    const p = profileOf(known, id);
    return {
      id, name: c.name, earlier: id === EARLIER, said: [...new Set(live.map((s) => s.said).filter(Boolean))].join(", "), blocked: !!c.blocked, paused: !!c.paused, at: c.at,
      profile: p.id, until: p.until, confirm: !!PROFILES[p.id].elevated && live.some((s) => !isConfirmed(s, p.id)), connected: live.length > 0, asking: asking.has(id),
      docs: Object.entries(c.docs).map(([doc, d]) => ({ id: doc, title: d.title || doc, scope: d.scope, at: d.at, open: open.has(doc) })),
    };
  });
}

const idOf = (s) => s.agent.id;
const isConfirmed = (s, id) => st.confirmed.get(s.id) === id;
// a link that an agent made between a design and a website works only while the agent may change both (proto/code-link.js)
setAgentCheck((id, docId) => {
  const clients = clientsNow();
  const c = Object.hasOwn(clients, id) ? clients[id] : null;
  const scope = c && docScope(clients, id, docId);
  const profile = profileOf(clients, id).id;
  if (!c || c.blocked || c.paused || profile === "look" || scope === "deny") return false;
  return scope === "write" || (profile === "free" && [...st.sessions.values()].some((s) => idOf(s) === id && isConfirmed(s, "free")));
});
/** The profile a connection really has: a stored elevated one only where the person confirmed it. */
function profileFor(s) {
  const p = profileOf(clientsNow(), idOf(s));
  return PROFILES[p.id].elevated && !isConfirmed(s, p.id) ? { id: "work", until: 0 } : p;
}
/** The best access of a connection over all documents. */
function bestScope(s, clients = clientsNow()) {
  const best = maxScope(clients, idOf(s));
  return best !== "deny" && profileFor(s).id === "free" ? "write" : best;
}

/** Saves the connections and brings the sessions of `id` (or every one) up to date at once. */
async function saveClients(next, id = null) {
  // an answer that comes after "Forget" must not bring a connection back
  const clients = Object.fromEntries(Object.entries(next).filter(([, c]) => c.hash));
  await saveSettings({ clients, grants: GRANTS_VERSION });
  for (const s of [...st.sessions.values()]) {
    if (id !== null && idOf(s) !== id) continue;
    const best = Object.hasOwn(clients, idOf(s)) ? bestScope(s, clients) : "deny";
    if (best === "deny") {
      await dropSession(s.id); // a blocked or forgotten connection ends
      continue;
    }
    const scope = best || "read";
    const before = s.scope;
    s.scope = scope;
    s.decided = Promise.resolve(scope);
    if (before && before !== scope) s.notify?.({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
  }
  changed();
}

/** Tells the native server which tokens count; it ends the sessions of all others. */
async function syncNative() {
  const clients = clientsNow();
  const shared = clients[EARLIER] ? vibeStore.getKey(TOKEN_KEY) || null : null;
  return invoke("mcp_server_start", { clients: Object.entries(clients).map(([id, c]) => ({ id, hash: c.hash })), shared, port: settings().port || null });
}

export async function addConnection(app, name) {
  const token = newToken();
  const id = hex(crypto.getRandomValues(new Uint8Array(8)));
  const hash = await hashOf(token);
  await saveClients(addClient(clientsNow(), { id, name: freeName(clientsNow(), name), hash }), id);
  if (st.server) await syncNative();
  return { id, name: labelOf(id), token };
}
export async function renewConnection(app, id) {
  const token = newToken();
  const hash = await hashOf(token);
  const clients = clientsNow();
  if (!clients[id] || id === EARLIER) throw new Error("There is no such connection.");
  await endSessions(id);
  await saveClients({ ...clients, [id]: { ...clients[id], hash } }, id);
  if (st.server) await syncNative();
  return { id, name: labelOf(id), token };
}
/** Ends the sessions of a connection: here at once, then in the native server. */
async function endSessions(id) {
  const mine = [...st.sessions.values()].filter((s) => idOf(s) === id);
  for (const s of mine) st.server?.close(s);
  for (const s of mine) await dropSession(s.id);
}

export async function setDocScope(app, id, docId, scope) {
  const title = app.docs.find((d) => d.id === docId)?.name || clientsNow()[id]?.docs?.[docId]?.title || "";
  await saveClients(withDocScope(clientsNow(), id, docId, scope || null, { title }), id);
}
export async function setProfile(app, id, profile, until = 0) {
  const clients = withProfile(clientsNow(), id, profile, { until });
  for (const s of st.sessions.values()) {
    if (idOf(s) !== id) continue;
    if (PROFILES[profile].elevated) st.confirmed.set(s.id, profile);
    else st.confirmed.delete(s.id);
  }
  await saveClients(clients, id);
}
export async function setClientPaused(app, id, on) {
  await saveClients(withPaused(clientsNow(), id, on), id);
}
export const mcpActivity = () => st.runner?.activity() || [];
export async function undoActivity(id) {
  const r = (await st.runner?.undoEntry(id)) || { undone: 0 };
  changed();
  return r;
}
export async function setClientBlocked(app, id, on) {
  st.approvals?.clear(id);
  await saveClients(withBlocked(clientsNow(), id, on), id);
}
export async function forgetClient(app, id) {
  st.approvals?.clear(id);
  await endSessions(id);
  try {
    await saveClients(withoutClient(clientsNow(), id), id);
  } finally {
    if (st.server) await syncNative();
  }
  if (id === EARLIER) await vibeStore.setKey(TOKEN_KEY, "");
}

/** Versions before 3 had one token: it becomes the connection "Earlier connection". */
async function migrate() {
  if (settings().grants >= GRANTS_VERSION) return;
  const shared = vibeStore.getKey(TOKEN_KEY);
  await saveSettings({ clients: migrateClients(settings().clients, { hash: shared ? await hashOf(shared) : "" }), grants: GRANTS_VERSION });
}

/** Ready-to-copy setups for one connection. */
export function clientConfigs(status, token) {
  const url = status?.url || "http://127.0.0.1:<port>/mcp";
  const auth = `Bearer ${token}`;
  const json = (v) => JSON.stringify(v, null, 2);
  return {
    claudeCode: `claude mcp add openfini --env OFINI_MCP_TOKEN=${token} -- ofini mcp`,
    claudeCodeHttp: `claude mcp add --transport http openfini ${url} --header "Authorization: ${auth}"`,
    codex: `[mcp_servers.openfini]\ncommand = "ofini"\nargs = ["mcp"]\nenv = { OFINI_MCP_TOKEN = "${token}" }`,
    cursor: json({ mcpServers: { openfini: { command: "ofini", args: ["mcp"], env: { OFINI_MCP_TOKEN: token } } } }),
    // VS Code asks for the token once and keeps it with its secrets: its settings may be synchronized
    vscode: json({ inputs: [{ type: "promptString", id: "openfini-token", description: "OpenFini token", password: true }], servers: { openfini: { type: "stdio", command: "ofini", args: ["mcp"], env: { OFINI_MCP_TOKEN: "${input:openfini-token}" } } } }),
    token,
    other: `${url}\nAuthorization: ${auth}`,
    bash: `export OFINI_MCP_TOKEN=${token}`,
    powershell: `$env:OFINI_MCP_TOKEN = "${token}"`,
  };
}

// ------------------------------------------------------------------------------------------------ document host

const protoDocs = (app) => (app.docs || []).filter((d) => isProto(d));
function docById(app, id) {
  const d = app.docs.find((x) => x.id === id);
  if (!d) throw new Error(`There is no document “${id}”.`);
  return d;
}
const brief = (d) => ({ id: d.id, title: d.name || (isProto(d) ? "Design" : "Document"), ...(isProto(d) ? {} : { kind: kindOf(d) }) });
function describe(app, d) {
  const m = d.office?.model;
  const pages = isProto(d) ? (m?.pages ? pageList(m) : []) : d.office || d.web ? [] : d.pages;
  return { ...brief(d), kind: kindOf(d), studio: studioOf(d), pages: pages.map((p) => ({ id: p.id, name: p.name || p.id })), writable: !(d.office?.protoInfo?.readOnly || d.office?.worldInfo?.readOnly), active: d === app.doc };
}
/** The app as the assistant's tools see it, with `doc` set to one design (it need not be the active one). */
function appFor(app, doc) {
  return Object.create(app, {
    doc: { value: doc },
    [REAL_APP]: { value: app },
    protoUI: { get: () => (app.protoUI && app.protoUI.doc === doc ? app.protoUI : null) },
  });
}
const prefixOf = (s) => `MCP · ${s.client.name || "client"}`;

function createAppHost(app) {
  const toolsets = new Map(); // doc → Map(prefix → toolset)
  /** The documents a connection may see; "Free" adds the undecided ones, never a denied one. */
  function documents(s) {
    const all = app.docs.map((d) => describe(app, d));
    const seen = st.keeper.visible(idOf(s), all, app.doc?.id || null)
      // before the person said yes the agent does not even learn the name; the question to the person has it
      .map((d) => (d.access === "ask" ? { ...d, title: "Document in front", pages: [] } : d));
    if (profileFor(s).id !== "free" || maxScope(clientsNow(), idOf(s)) === "deny") return seen;
    return all.filter((d) => docScope(clientsNow(), idOf(s), d.id) !== "deny").map((d) => ({ ...d, access: "write" }));
  }
  const runner = (st.runner = createRunner({
    app,
    documents,
    // the agent opened it, so it may work in it
    onOpen: (s, d) => saveClients(withDocScope(clientsNow(), idOf(s), d.id, "write", { title: d.name || "" }), idOf(s)),
    saveVersion: async (doc, agent) => {
      const c = (await import("../ui/collab/runtime.js")).getCollab(app);
      await c.ready;
      await c.saveVersion(doc, { auto: true, reason: "agent", agent, name: t("Before changes by {name}", { name: agent.name }) });
    },
  }));
  return {
    kind: "app",
    documents,
    definitions: () => protoTools(app),
    toolset(id, s) {
      const doc = docById(app, id);
      let byPrefix = toolsets.get(doc);
      if (!byPrefix) toolsets.set(doc, (byPrefix = new Map()));
      const key = prefixOf(s);
      if (!byPrefix.has(key)) byPrefix.set(key, new Map(protoTools(appFor(app, doc), { labelPrefix: key }).map((x) => [x.name, x])));
      return byPrefix.get(key);
    },
    target: (id, s) => protoTarget(appFor(app, docById(app, id)), { labelPrefix: prefixOf(s) }),
    access: async (s) => (profileFor(s).id === "free" ? bestScope(s) : st.keeper.access(idOf(s), app.doc ? brief(app.doc) : null)),
    async docAccess(s, id) {
      const d = docById(app, id);
      if (profileFor(s).id === "free" && maxScope(clientsNow(), idOf(s)) !== "deny") return docScope(clientsNow(), idOf(s), id) === "deny" ? "deny" : "write";
      return st.keeper.docAccess(idOf(s), brief(d));
    },
    paused: (s) => !!clientsNow()[idOf(s)]?.paused,
    around: runner.around,
    personActed: runner.personActed,
    async comments(id) {
      const doc = docById(app, id);
      const c = (await import("../ui/collab/comments-host.js")).getComments(app);
      const room = () => (c.session?.state === "open" ? c.session : null);
      return {
        threads: () => c.threads(doc),
        authorId: c.myId,
        env: { protoModel: () => doc.office?.model },
        blocked: () => (room() && !canDo(room().myRole, "comment") ? "The OpenFini user's role in the shared room does not allow comments, so the reply was not sent." : null),
        commit: (op) => c.commentOp(doc, op),
        shared: !!room(),
      };
    },
    revision(id) {
      const m = docById(app, id).office?.model;
      if (m && !st.revs.has(m)) st.revs.set(m, ++st.rev);
      return `${runner.suite.version(id)}:${m ? st.revs.get(m) : 0}`;
    },
    geometry(id, ids) {
      const doc = docById(app, id);
      const ws = app.protoUI && app.protoUI.doc === doc ? app.protoUI : null;
      if (!ws?.box) return null;
      const out = ids.slice(0, 500).map(String).map((x) => {
        const b = Object.hasOwn(doc.office.model.nodes, x) ? ws.box(x) : null;
        return [x, b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null];
      });
      return out.some(([, b]) => b) ? Object.fromEntries(out) : null;
    },
    record(s, raw) {
      // an agent may have put a token into its input
      const call = { ...raw, argKeys: raw.argKeys.map(redact), ...(raw.error ? { error: redact(raw.error) } : {}) };
      runner.record(s, call);
      changed();
      logCall(s, call).catch(() => {});
    },
    suite: {
      ...runner.suite,
      profile: profileFor,
      sets: () => (app.doc && isProto(app.doc) ? ["proto"] : []), // as before, for a design in front
      show(id) {
        app.activateDoc(docById(app, id));
      },
      approve(s, q) {
        const a = st.approvals.approve(idOf(s), q);
        return { ...a, answer: a.answer.then((yes) => yes && !s.closed) }; // forgotten while the question was open
      },
    },
  };
}

/** One AI log record per tool call (vibe/ai-log.js; metadata only unless verbose logging is on). */
async function logCall(s, call) {
  if (vibeStore.settings.aiLog === false) return;
  const { createRunLog, recordRun } = await import("../vibe/ai-log.js");
  const log = createRunLog({ verbose: false });
  log.start({ chat: `mcp:${s.id.slice(0, 8)}`, model: s.client.name, provider: "mcp", source: "mcp", mode: s.scope || "" });
  log.event({ type: "tool_start", id: "1", name: call.name, input: Object.fromEntries(call.argKeys.map((k) => [k, null])) });
  log.event({ type: "tool_end", id: "1", ms: call.ms, isError: !call.ok, result: call.error || "" });
  await recordRun(log.finish({ stopReason: call.ok ? "end" : "tool_error" }));
}

/** Asks the user whether a client may use one document (grants.js calls this once per client and document at a time). */
async function askUser({ client, doc }) {
  changed(); // the Settings page shows "waiting for your answer"
  const folder = st.app?.docs.find((d) => d.id === doc.id)?.web?.disk;
  const res = await askPerson({
    still: () => Object.hasOwn(clientsNow(), client),
    title: t("Let {name} work with you?", { name: shownName(client) }),
    lines: [t("“{name}” wants to use “{document}”. If you allow it, the program can read the document, take pictures of it and, if you choose so, change it. Each change is one undo step. Other documents ask separately. Only allow programs you started yourself.", { name: shownName(client), document: plain(doc.title) }), ...(folder ? [t("This project is a folder on your computer. Changes are written into its files at once.")] : [])],
    deny: t("Deny"),
    extra: t("Allow reading"),
    allow: t("Allow reading and changes"),
  });
  return res === true ? "write" : res === "extra" ? "read" : "deny";
}

const REASONS = {
  create: N_("It opens a new document in your window."),
  export: N_("It saves a file on this computer."),
  history: N_("It cannot be undone with Edit ▸ Undo."),
  network: N_("It uses the internet."),
  send: N_("Other people will see it."),
  publish: N_("It publishes on the internet."),
  programs: N_("Other programs on your computer run this file or follow what it says."),
  logs: N_("It reads OpenFini's own log, which can contain file names."),
};
/** Asks the user about one step of an agent (approvals.js). What the agent wrote is shown field by field, as data. */
async function askStep({ client, title, asks, kind, doc, fields, still }) {
  changed();
  const lines = [t("“{name}” wants to do this once: {step}.", { name: shownName(client), step: title }), t(REASONS[kind])];
  if (doc) lines.push(t("Document: “{document}”", { document: doc.title }));
  if (asks) lines.push(asks); // the tool's own question names the real destination
  return (await askPerson({ still, title: t("Allow this step?"), lines, fields, deny: t("No"), allow: t("Allow once") })) === true;
}

// ------------------------------------------------------------------------------------------------ bridge

async function onRequest(ev) {
  const p = ev?.payload || {};
  if (p.kind === "close") {
    const s = st.sessions.get(p.session);
    if (s) {
      st.server.close(s);
      st.sessions.delete(p.session);
      changed();
    }
    return;
  }
  if (p.kind !== "request") return;
  const reply = (status, body, session) => invoke("mcp_server_reply", { id: p.id, status, body: body ? JSON.stringify(body) : "", session: session || null }).catch(() => {});
  const { parseMessage } = await import("../engine/mcp/server.js");
  const parsed = parseMessage(p.body);
  if (parsed.error) return reply(400, parsed.error);
  const msg = parsed.message;
  const agent = Object.hasOwn(clientsNow(), p.client ?? "") ? { id: p.client, name: labelOf(p.client) } : null;
  if (!agent) return reply(401, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32001, message: "This connection is not known." } });
  let s = p.session ? st.sessions.get(p.session) : null;
  if (s && idOf(s) !== agent.id) s = null; // a session belongs to the token that opened it
  let created = null;
  if (!s) {
    if (p.session) return reply(404, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32001, message: "Unknown session." } });
    if (msg?.method !== "initialize") return reply(400, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Send initialize first (no Mcp-Session-Id)." } });
    if (!(await makeRoom(agent.id))) return reply(503, { jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32001, message: `This connection has ${MAX_SESSIONS} busy sessions. Close one first.` } });
    s = created = st.server.session({ agent, running: 0 });
    s.notify = (m) => invoke("mcp_server_notify", { session: s.id, body: JSON.stringify(m) }).catch(() => {});
  }
  if (created) st.sessions.set(s.id, s); // before the first question, so that “Forget” finds it
  s.running++;
  const res = await st.server?.handle(msg, s).finally(() => {
    s.running--;
    s.usedAt = Date.now();
  });
  if (s.closed) return reply(404, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32001, message: "The OpenFini user ended this connection." } });
  if (created) {
    if (res?.error) {
      st.server.close(s);
      st.sessions.delete(s.id);
      return reply(200, res);
    }
    changed();
  }
  return reply(res ? 200 : 202, res, created ? s.id : null);
}

/** Keeps the sessions of one connection few: the one that rested longest ends. @returns false when all are busy */
async function makeRoom(agent) {
  const mine = [...st.sessions.values()].filter((s) => idOf(s) === agent);
  if (mine.length < MAX_SESSIONS) return true;
  const idle = mine.filter((s) => !s.running).sort((a, b) => (a.usedAt || 0) - (b.usedAt || 0));
  if (!idle.length) return false;
  await dropSession(idle[0].id);
  return true;
}
/** Sessions that nobody used for hours end; a program that comes back starts a new one. */
export function endIdleSessions(now = Date.now()) {
  for (const s of [...st.sessions.values()]) if (!s.running && now - (s.usedAt || now) > IDLE_MS) dropSession(s.id).then(changed);
}

async function dropSession(id) {
  const s = st.sessions.get(id);
  if (!s) return;
  st.server?.close(s);
  st.sessions.delete(id);
  await invoke("mcp_server_close_session", { session: id }).catch(() => {});
}

export async function mcpStatus() {
  if (!mcpAvailable()) return null;
  try {
    st.status = await invoke("mcp_server_status");
  } catch {
    st.status = null;
  }
  return st.status;
}

/** For the check of the settings: a running server says where; otherwise one starts for a moment, without connections. */
export async function testMcp() {
  await vibeStore.load();
  const now = await invoke("mcp_server_status");
  if (now) return { running: true, url: now.url };
  await invoke("mcp_server_start", { clients: [], shared: null, port: settings().port || null });
  await invoke("mcp_server_stop");
  return { running: false };
}

export async function startMcp(app, { restart = false } = {}) {
  if (!mcpAvailable()) throw new Error(t("The MCP server needs the OpenFini desktop app: a web page cannot open a port."));
  await vibeStore.load();
  // only the shared token of earlier versions is kept with the keys
  if (vibeStore.locked && (settings().grants < GRANTS_VERSION || clientsNow()[EARLIER])) throw new Error(t("Unlock your API keys first: the MCP server's token is stored with them."));
  const { port } = settings();
  if (restart) await stopMcp(app, { keepPref: true });
  st.app = app;
  await migrate();
  st.keeper ||= createGrantKeeper({ load: clientsNow, save: (clients) => saveClients(clients), ask: askUser, onChange: changed });
  st.approvals ||= createApprovals({ ask: askStep, onChange: changed });
  if (!st.server) {
    let version = "0.0.0";
    try {
      const res = await fetch("./build-info.json");
      if (res.ok) version = String((await res.json()).version || version);
    } catch {
      /* development server without a build */
    }
    st.server = createMcpServer({ host: createAppHost(app), version });
  }
  if (!st.unlisten) st.unlisten = await tauri().event.listen(EVENT, (e) => onRequest(e).catch(() => {}));
  st.status = await syncNative();
  if (!port) await saveSettings({ port: st.status.port }); // the first random port stays, so client configs keep working
  st.timer ||= setInterval(() => {
    st.server?.tick();
    endIdleSessions();
    expire();
  }, 500);
  if (!app.prefs.mcpServer) app.setPref("mcpServer", true);
  changed();
  return st.status;
}

/** An elevated profile whose time is over ends for the open connections too. */
function expire() {
  let ended = false;
  for (const [id, profile] of st.confirmed) {
    const s = st.sessions.get(id);
    if (s && profileOf(clientsNow(), idOf(s)).id === profile) continue;
    st.confirmed.delete(id);
    if (!s) continue;
    ended = true;
    s.scope = bestScope(s) || "read";
    s.decided = Promise.resolve(s.scope);
    s.notify?.({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
  }
  if (ended) changed();
}

export async function stopMcp(app, { keepPref = false } = {}) {
  clearInterval(st.timer);
  st.timer = null;
  for (const s of st.sessions.values()) st.server?.close(s);
  st.sessions.clear();
  st.confirmed.clear();
  st.server = null;
  if (mcpAvailable()) await invoke("mcp_server_stop").catch(() => {});
  st.unlisten?.();
  st.unlisten = null;
  st.status = null;
  if (!keepPref && app?.prefs?.mcpServer) app.setPref("mcpServer", false);
  changed();
}

export async function setPort(app, port) {
  await saveSettings({ port: port || null });
  if (st.server) await startMcp(app, { restart: true });
}

export const mcpRunning = () => !!st.server && !!st.status;
export const mcpSessions = () => [...st.sessions.values()].map((s) => ({ id: s.id, client: idOf(s), scope: s.scope }));

export function autoStartMcp(app) {
  if (!mcpAvailable() || !app.prefs.mcpServer || app.safeMode) return;
  startMcp(app).catch((err) => app.toast?.(t("The MCP server could not start: {error}", { error: err?.message || String(err) }), "danger", 6000));
}

// ------------------------------------------------------------------------------------------------ indicator

/** A status bar button while the server runs: shows the connected clients; a click opens the settings page. */
function paintIndicator() {
  const bar = typeof document !== "undefined" ? document.querySelector(".of-status__right") : null;
  if (!bar) return;
  if (!mcpRunning()) {
    st.indicator?.remove();
    st.indicator = null;
    return;
  }
  if (!st.indicator) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "of-mcpdot";
    b.addEventListener("click", () => st.app?.emit("dialog", { id: "preferences", section: "ai", tab: "mcp" }));
    bar.prepend(b);
    st.indicator = b;
  }
  const n = st.sessions.size;
  st.indicator.textContent = n ? t("MCP · {n, plural, one {# client} other {# clients}}", { n }) : t("MCP");
  const tip = t("The MCP server is running at {url}. Click to manage it.", { url: st.status?.url || "" });
  st.indicator.title = tip;
  st.indicator.setAttribute("aria-label", tip);
}
