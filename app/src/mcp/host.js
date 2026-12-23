// OpenFini's MCP server inside the desktop app (docs/mcp-server.md, ADR 0045): the document host of
// engine/mcp/server.js for every studio, and the bridge to the native HTTP transport (src-tauri/src/mcp_server.rs).
// Loaded only when the server is turned on (Settings ▸ Artificial intelligence ▸ MCP server) or that page is opened.
//
//   mcpAvailable() → boolean                   the desktop app (a browser page cannot listen on a port)
//   startMcp(app) → Promise<status>            starts (or reconfigures) the server; generates the token once
//   stopMcp(app) → Promise                     stops it and drops every session
//   mcpStatus() → Promise<status | null>       { port, url, sessions, endpointFile }
//   mcpClients() → [{ name, blocked, paused, at, connected, asking, profile, until, confirm, docs: [{ id, title, scope, at, open }] }]
//   setDocScope(app, name, docId, scope | null)   "deny" | "read" | "write" for one document; null forgets (it asks again)
//   setProfile(app, name, profile, until)      the permission profile (engine/mcp/policy.js); the elevated ones have an
//                                              end and hold for the connections that are open now
//   setClientPaused(app, name, on)             its calls are refused until the person continues it
//   setClientBlocked(app, name, on)            a blocked client is refused for every document without asking
//   forgetClient(app, name)                    revokes every grant of the client (it asks again next time)
//   mcpActivity() / undoActivity(id)           what the agents did, newest first; takes one change back
//   rotateToken(app) → Promise                 a new token (connected clients must be reconfigured)
//   clientConfigs(status, token) → { claudeCode, claudeCodeStdio, cursor, vscode, codex }   ready-to-copy snippets
//   autoStartMcp(app)                          boot.js: starts the server when the preference is on
//   onMcpChange(cb) → unsubscribe              status, sessions, clients or activity changed
//
// Approval per document (engine/mcp/grants.js): a client (by its clientInfo name) is asked once per document (deny,
// read, or read and change); it sees only the documents it was allowed, plus the one in front while that is undecided
// (using it asks). Answers are remembered until revoked. Single steps that leave a document (saving files, internet,
// sending) ask each time (engine/mcp/approvals.js). Nothing here is reachable through the MCP server: only the settings
// page and the prompts call these functions.
//
// The name of a client is what the client says about itself, and all clients share one token. So a stored elevated
// profile does not apply to a new connection until the person confirms it again.
//
// Every tool call is recorded in the AI log (source "mcp") and in the activity of the settings page; every write is one
// undo step "MCP · <client>: …" (mcp/runner.js); comment replies are comments by "MCP · <client>"
// (ui/collab/comments-host.js), shared with the room when there is one and the user's role there allows comments.
import { createMcpServer } from "../engine/mcp/server.js";
import { createGrantKeeper, migrateClients, normalizeClients, maxScope, docScope, profileOf, withDocScope, withBlocked, withPaused, withProfile, withoutClient, GRANTS_VERSION } from "../engine/mcp/grants.js";
import { createApprovals } from "../engine/mcp/approvals.js";
import { PROFILES } from "../engine/mcp/policy.js";
import { createRunner, kindOf, studioOf } from "./runner.js";
import { canDo } from "../collab/protocol.js";
import { isProto } from "../proto/host.js";
import { protoTarget } from "../proto/ai-runtime.js";
import { protoTools } from "../vibe/tools/proto.js";
import { pageList } from "../engine/proto/tree.js";
import { vibeStore } from "../vibe/store.js";
import { t, N_ } from "../i18n/index.js";

const EVENT = "openfini://mcp";
const tauri = () => (typeof window !== "undefined" ? window.__TAURI__ : null);
const invoke = (cmd, args) => tauri().core.invoke(cmd, args);

export const mcpAvailable = () => typeof tauri()?.core?.invoke === "function" && typeof tauri()?.event?.listen === "function";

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
// before the first start of this version the 1.3.0 record is shown as migrated without open designs (migrate() saves it)
const clientsNow = () => (settings().grants >= GRANTS_VERSION ? normalizeClients(settings().clients) : migrateClients(settings().clients, { version: settings().grants || 1 }).clients);
async function saveSettings(patch) {
  await vibeStore.saveSettings({ mcpServer: { ...settings(), ...patch } });
}
// the token is a secret of the key store (sealed with the API keys when they have a passphrase), never a setting
const TOKEN_KEY = "mcp-server-token";
const getToken = () => vibeStore.getKey(TOKEN_KEY);
const setToken = (v) => vibeStore.setKey(TOKEN_KEY, v);
function newToken() {
  const b = new Uint8Array(32); // 256 bits
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function mcpClients() {
  const known = clientsNow();
  const live = new Set([...st.sessions.values()].map((s) => s.client.name));
  const open = new Set(st.app ? st.app.docs.map((d) => d.id) : []);
  const asking = new Set((st.keeper?.asking() || []).map((a) => a.client));
  for (const a of st.approvals?.waiting() || []) asking.add(a.client);
  const profile = (name) => {
    const { id, until } = profileOf(known, name);
    return { profile: id, until, confirm: !!PROFILES[id].elevated && [...st.sessions.values()].some((s) => s.client.name === name && !isConfirmed(s, id)) };
  };
  const docs = (c) => Object.entries(c.docs || {}).map(([id, d]) => ({ id, title: d.title || id, scope: d.scope, at: d.at, open: open.has(id) }));
  return Object.entries(known)
    .map(([name, c]) => ({ name, blocked: !!c.blocked, paused: !!c.paused, at: c.at, ...profile(name), connected: live.has(name), asking: asking.has(name), docs: docs(c) }))
    .concat([...new Set([...live, ...asking])].filter((n) => !Object.hasOwn(known, n)).map((name) => ({ name, blocked: false, paused: false, at: 0, ...profile(name), connected: live.has(name), asking: asking.has(name), docs: [] })));
}

const nameOf = (s) => s.client.name || "unknown client";
const isConfirmed = (s, id) => st.confirmed.get(s.id) === id;
/** The profile a connection really has: a stored elevated one only where the person confirmed it. */
function profileFor(s) {
  const p = profileOf(clientsNow(), nameOf(s));
  return PROFILES[p.id].elevated && !isConfirmed(s, p.id) ? { id: "work", until: 0 } : p;
}
/** The best access of a connection over all documents. */
function bestScope(s, clients = clientsNow()) {
  const best = maxScope(clients, nameOf(s));
  return best !== "deny" && profileFor(s).id === "free" ? "write" : best;
}

/** Saves the clients and brings the sessions of `name` (or every client) up to date at once. */
async function saveClients(clients, name = null) {
  await saveSettings({ clients, grants: GRANTS_VERSION });
  for (const s of [...st.sessions.values()]) {
    if (name !== null && s.client.name !== name) continue;
    const best = bestScope(s, clients);
    if (best === "deny") {
      await dropSession(s.id); // a blocked client is disconnected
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

export async function setDocScope(app, name, docId, scope) {
  await migrate(app);
  const title = app.docs.find((d) => d.id === docId)?.name || clientsNow()[name]?.docs?.[docId]?.title || "";
  await saveClients(withDocScope(clientsNow(), name, docId, scope || null, { title }), name);
}
export async function setProfile(app, name, profile, until = 0) {
  await migrate(app);
  const clients = withProfile(clientsNow(), name, profile, { until });
  for (const s of st.sessions.values()) {
    if (nameOf(s) !== name) continue;
    if (PROFILES[profile].elevated) st.confirmed.set(s.id, profile);
    else st.confirmed.delete(s.id);
  }
  await saveClients(clients, name);
}
export async function setClientPaused(app, name, on) {
  await migrate(app);
  await saveClients(withPaused(clientsNow(), name, on), name);
}
export const mcpActivity = () => st.runner?.activity() || [];
export async function undoActivity(id) {
  const r = (await st.runner?.undoEntry(id)) || { undone: 0 };
  changed();
  return r;
}
export async function setClientBlocked(app, name, on) {
  await migrate(app);
  st.approvals?.clear(name);
  await saveClients(withBlocked(clientsNow(), name, on), name);
}
export async function forgetClient(app, name) {
  await migrate(app);
  st.approvals?.clear(name);
  await saveClients(withoutClient(clientsNow(), name), name);
  for (const s of [...st.sessions.values()]) if (s.client.name === name) await dropSession(s.id); // asks again on its next connection
  changed();
}

/** 1.3.0 kept one decision per client for every design: it becomes grants for the designs open now (others ask). */
async function migrate(app) {
  const cur = settings();
  if (cur.grants >= GRANTS_VERSION) return;
  const { clients } = migrateClients(cur.clients, { version: cur.grants || 1, openDocs: protoDocs(app).map((d) => ({ id: d.id, title: d.name || "" })) });
  await saveSettings({ clients, grants: GRANTS_VERSION });
}

export async function rotateToken(app) {
  await setToken(newToken());
  if (st.server) await startMcp(app, { restart: true });
}

/** Ready-to-copy client configurations for the running server. */
export function clientConfigs(status, token) {
  const url = status?.url || "http://127.0.0.1:<port>/mcp";
  const auth = `Bearer ${token}`;
  return {
    claudeCode: `claude mcp add --transport http openfini ${url} --header "Authorization: ${auth}"`,
    claudeCodeStdio: "claude mcp add openfini -- ofini mcp",
    cursor: JSON.stringify({ mcpServers: { openfini: { url, headers: { Authorization: auth } } } }, null, 2),
    codex: '[mcp_servers.openfini]\ncommand = "ofini"\nargs = ["mcp"]',
    vscode: JSON.stringify({ servers: { openfini: { type: "http", url, headers: { Authorization: auth } } } }, null, 2),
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
    protoUI: { get: () => (app.protoUI && app.protoUI.doc === doc ? app.protoUI : null) },
  });
}
const prefixOf = (s) => `MCP · ${s.client.name || "client"}`;

function createAppHost(app) {
  const toolsets = new Map(); // doc → Map(prefix → toolset)
  /** The documents a connection may see; "Free" adds the undecided ones, never a denied one. */
  function documents(s) {
    const all = app.docs.map((d) => describe(app, d));
    const seen = st.keeper.visible(nameOf(s), all, app.doc?.id || null);
    if (profileFor(s).id !== "free" || maxScope(clientsNow(), nameOf(s)) === "deny") return seen;
    return all.filter((d) => docScope(clientsNow(), nameOf(s), d.id) !== "deny").map((d) => ({ ...d, access: "write" }));
  }
  const runner = (st.runner = createRunner({
    app,
    documents,
    // the agent opened it, so it may work in it
    onOpen: (s, d) => saveClients(withDocScope(clientsNow(), nameOf(s), d.id, "write", { title: d.name || "" }), nameOf(s)),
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
    access: async (s) => (profileFor(s).id === "free" ? bestScope(s) : st.keeper.access(nameOf(s), app.doc ? brief(app.doc) : null)),
    async docAccess(s, id) {
      const d = docById(app, id);
      if (profileFor(s).id === "free" && maxScope(clientsNow(), nameOf(s)) !== "deny") return docScope(clientsNow(), nameOf(s), id) === "deny" ? "deny" : "write";
      return st.keeper.docAccess(nameOf(s), brief(d));
    },
    paused: (s) => !!clientsNow()[nameOf(s)]?.paused,
    around: runner.around,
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
    record(s, call) {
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
      approve: (s, q) => st.approvals.approve(nameOf(s), q),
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
  const { confirmDialog } = await import("../ui/dialogs.js");
  changed(); // the Settings page shows "waiting for your answer"
  const folder = st.app?.docs.find((d) => d.id === doc.id)?.web?.disk;
  const res = await confirmDialog({
    title: t("Let {name} work with you?", { name: client }),
    message: t("“{name}” wants to use “{document}”. If you allow it, the program can read the document, take pictures of it and, if you choose so, change it. Each change is one undo step. Other documents ask separately. Only allow programs you started yourself.", { name: client, document: doc.title }) + (folder ? `\n\n${t("This project is a folder on your computer. Changes are written into its files at once.")}` : ""),
    cancel: t("Deny"),
    extra: t("Allow reading"),
    ok: t("Allow reading and changes"),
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
  logs: N_("It reads OpenFini's own log, which can contain file names."),
};
/** Asks the user about one step of an agent (approvals.js). What the agent wrote is shown in quotation marks, as data. */
async function askStep({ client, title, kind, doc, details }) {
  const { confirmDialog } = await import("../ui/dialogs.js");
  changed();
  const lines = [t("“{name}” wants to do this once: {step}.", { name: client, step: title }), t(REASONS[kind])];
  if (doc) lines.push(t("Document: “{document}”", { document: doc.title }));
  if (details && details !== "{}") lines.push(t("Details from the agent: {details}", { details }));
  return (await confirmDialog({ title: t("Allow this step?"), message: lines.join("\n"), cancel: t("No"), ok: t("Allow once") })) === true;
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
  let s = p.session ? st.sessions.get(p.session) : null;
  let created = null;
  if (!s) {
    if (p.session) return reply(404, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32001, message: "Unknown session." } });
    if (msg?.method !== "initialize") return reply(400, { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Send initialize first (no Mcp-Session-Id)." } });
    s = created = st.server.session();
    s.notify = (m) => invoke("mcp_server_notify", { session: s.id, body: JSON.stringify(m) }).catch(() => {});
  }
  const res = await st.server.handle(msg, s);
  if (created) {
    if (res?.error) {
      st.server.close(s);
      return reply(200, res);
    }
    st.sessions.set(s.id, s);
    changed();
  }
  return reply(res ? 200 : 202, res, created ? s.id : null);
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

export async function startMcp(app, { restart = false } = {}) {
  if (!mcpAvailable()) throw new Error(t("The MCP server needs the OpenFini desktop app: a web page cannot open a port."));
  await vibeStore.load();
  if (vibeStore.locked) throw new Error(t("Unlock your API keys first: the MCP server's token is stored with them."));
  const { port } = settings();
  let token = getToken();
  if (!token) await setToken((token = newToken()));
  if (restart) await stopMcp(app, { keepPref: true });
  st.app = app;
  await migrate(app);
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
  st.status = await invoke("mcp_server_start", { token, port: port || null });
  if (!port) await saveSettings({ port: st.status.port }); // the first random port stays, so client configs keep working
  st.timer ||= setInterval(() => {
    st.server?.tick();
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
    if (s && profileOf(clientsNow(), nameOf(s)).id === profile) continue;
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

export const mcpToken = () => getToken();
export const mcpRunning = () => !!st.server && !!st.status;
export const mcpSessions = () => [...st.sessions.values()].map((s) => ({ id: s.id, client: s.client.name, scope: s.scope }));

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
