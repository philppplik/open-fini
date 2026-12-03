// The Proto Studio's MCP server inside the desktop app (docs/mcp-server.md, concept §8, task T12): the app document
// host of engine/proto/mcp/server.js and the bridge to the native HTTP transport (src-tauri/src/mcp_server.rs).
// Loaded only when the server is turned on (Settings ▸ Artificial intelligence ▸ MCP server) or that page is opened.
//
//   mcpAvailable() → boolean                   the desktop app (a browser page cannot listen on a port)
//   startMcp(app) → Promise<status>            starts (or reconfigures) the server; generates the token once
//   stopMcp(app) → Promise                     stops it and drops every session
//   mcpStatus() → Promise<status | null>       { port, url, sessions, endpointFile }
//   mcpClients() → [{ name, scope, at, connected }]
//   setClientScope(app, name, scope | null)    "deny" | "read" | "write"; null forgets (revokes) the client
//   rotateToken(app) → Promise                 a new token (connected clients must be reconfigured)
//   clientConfigs(status, token) → { claudeCode, claudeCodeStdio, cursor, vscode }   ready-to-copy snippets
//   autoStartMcp(app)                          boot.js: starts the server when the preference is on
//   onMcpChange(cb) → unsubscribe              status, sessions or clients changed
//
// Per-client approval: the first connection of a client (by its clientInfo name) asks the user: deny, read, or read
// and write. The answer is remembered until revoked. Every tool call is recorded in the AI log (source "mcp"); every
// write is one undo step "MCP · <client>: …" of the design (the assistant's tools, vibe/tools/proto.js).
import { createMcpServer } from "../engine/proto/mcp/server.js";
import { isProto } from "./host.js";
import { protoTarget } from "./ai-runtime.js";
import { protoTools } from "../vibe/tools/proto.js";
import { pageList } from "../engine/proto/tree.js";
import { vibeStore } from "../vibe/store.js";
import { t } from "../i18n/index.js";

const EVENT = "openfini://mcp";
const tauri = () => (typeof window !== "undefined" ? window.__TAURI__ : null);
const invoke = (cmd, args) => tauri().core.invoke(cmd, args);

export const mcpAvailable = () => typeof tauri()?.core?.invoke === "function" && typeof tauri()?.event?.listen === "function";

const st = { server: null, app: null, sessions: new Map(), unlisten: null, timer: null, status: null, listeners: new Set(), asking: new Map(), revs: new WeakMap(), rev: 0, indicator: null };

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
  return { port: null, clients: {}, ...(s && typeof s === "object" ? s : {}) };
}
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
  const known = settings().clients;
  const live = new Set([...st.sessions.values()].map((s) => s.client.name));
  return Object.entries(known).map(([name, c]) => ({ name, scope: c.scope, at: c.at, connected: live.has(name) })).concat([...live].filter((n) => !known[n]).map((name) => ({ name, scope: "pending", at: 0, connected: true })));
}

export async function setClientScope(app, name, scope) {
  const clients = { ...settings().clients };
  if (scope) clients[name] = { scope, at: Date.now() };
  else delete clients[name];
  await saveSettings({ clients });
  // sessions of that client follow at once: a revoked client is disconnected, a changed scope applies to new calls
  for (const s of [...st.sessions.values()]) {
    if (s.client.name !== name) continue;
    if (!scope || scope === "deny") await dropSession(s.id);
    else {
      const before = s.scope;
      s.scope = scope;
      s.decided = Promise.resolve(scope);
      if (before !== scope) s.notify?.({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    }
  }
  changed();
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
    vscode: JSON.stringify({ servers: { openfini: { type: "http", url, headers: { Authorization: auth } } } }, null, 2),
  };
}

// ------------------------------------------------------------------------------------------------ document host

function docsOf(app) {
  return (app.docs || []).filter((d) => isProto(d));
}
function docById(app, id) {
  const d = docsOf(app).find((x) => x.id === id);
  if (!d) throw new Error(`There is no design “${id}”.`);
  return d;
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
  return {
    kind: "app",
    documents: () =>
      docsOf(app).map((d) => {
        const m = d.office?.model;
        return { id: d.id, title: d.name || "Design", pages: m?.pages ? pageList(m).map((p) => ({ id: p.id, name: p.name || p.id })) : [], writable: !d.office?.protoInfo?.readOnly, active: d === app.doc };
      }),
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
    access: (s) => approve(app, s),
    revision(id) {
      const m = docById(app, id).office?.model;
      if (!m) return 0;
      if (!st.revs.has(m)) st.revs.set(m, ++st.rev);
      return st.revs.get(m);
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
    record: (s, call) => logCall(s, call),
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

/** The user's decision for a client: remembered, or asked once (one prompt per client name at a time). */
function approve(app, s) {
  const name = s.client.name || "unknown client";
  const known = settings().clients[name];
  if (known?.scope) return Promise.resolve(known.scope);
  if (!st.asking.has(name)) {
    const ask = (async () => {
      const { confirmDialog } = await import("../ui/dialogs.js");
      const res = await confirmDialog({
        title: t("Allow MCP client?"),
        message: t("“{name}” wants to connect to OpenFini's MCP server. It could read every open Proto design (layer names, texts, tokens, screenshots) and, if you allow changes, edit them; each change is one undo step. Only allow programs you started yourself.", { name }),
        cancel: t("Deny"),
        extra: t("Allow reading"),
        ok: t("Allow reading and changes"),
      });
      const scope = res === true ? "write" : res === "extra" ? "read" : "deny";
      await setClientScope(app, name, scope);
      return scope;
    })().finally(() => st.asking.delete(name));
    st.asking.set(name, ask);
    changed();
  }
  return st.asking.get(name);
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
  const { parseMessage } = await import("../engine/proto/mcp/server.js");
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
  st.timer ||= setInterval(() => st.server?.tick(), 500);
  if (!app.prefs.mcpServer) app.setPref("mcpServer", true);
  changed();
  return st.status;
}

export async function stopMcp(app, { keepPref = false } = {}) {
  clearInterval(st.timer);
  st.timer = null;
  for (const s of st.sessions.values()) st.server?.close(s);
  st.sessions.clear();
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
