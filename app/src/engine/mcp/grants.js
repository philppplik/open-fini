// Approval of MCP clients per document (docs/mcp-server.md ▸ Permissions): which client may read or change which open
// document, and with which permission profile (policy.js). Pure: the app (src/mcp/host.js) loads and saves the record through the Vibe settings and shows the prompt.
//
// Stored in the Vibe settings as `mcpServer.clients` with `mcpServer.grants: 2`:
//   clients[name] = { at, blocked?: true, paused?: true, profile?: "look" | "docs" | "free", until?: ms,
//                     docs: { [docId]: { scope: "read" | "write" | "deny", title, at } } }
// Without `profile` the default holds ("work"). The two elevated profiles always have an end (`until`); after it, and
// for a connection the person has not confirmed, the default holds again.
// A document is identified by its document id, which is saved in the .ofini file (copies of a file share it). A blocked
// client is refused for every design without asking. Version 1 (1.3.0) kept one { scope, at } per client that held for
// every open design; `migrateClients` turns it into grants for the designs open at that moment (new designs ask).
//
//   migrateClients(raw, { version, openDocs, now }) → { clients, migrated }
//   normalizeClients(raw) → clients                    validated copy (unknown fields and broken entries dropped)
//   docScope(clients, name, docId) → "read" | "write" | "deny" | null   (null: not decided yet)
//   profileOf(clients, name, now) → { id, until }        an expired profile is the default again
//   withProfile(clients, name, profile, { until, now }) → clients
//   withPaused(clients, name, on) → clients
//   maxScope(clients, name) → "deny" | "write" | "read" | null           what the client may do anywhere
//   withDocScope(clients, name, docId, scope | null, { title, now }) → clients   (null forgets: it asks again)
//   withBlocked(clients, name, on, now) → clients      withoutClient(clients, name) → clients
//   createGrantKeeper({ load, save, ask, now }) → keeper    the decisions of one server (see below)

import { DEFAULT_PROFILE, PROFILES } from "./policy.js";

export const GRANTS_VERSION = 2;
/** The longest time an elevated profile can hold. */
export const MAX_ELEVATED_MS = 24 * 3600 * 1000;
const SCOPES = ["read", "write", "deny"];
const MAX_CLIENTS = 200;
const MAX_DOCS = 500;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const cleanName = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, max);
const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** The profile of a stored client, or nothing for the default. An elevated profile without an end does not count. */
function profileFields(c) {
  if (!Object.hasOwn(PROFILES, c.profile || "") || c.profile === DEFAULT_PROFILE) return {};
  if (!PROFILES[c.profile].elevated) return { profile: c.profile };
  return num(c.until) ? { profile: c.profile, until: num(c.until) } : {};
}

/** A validated copy of the version 2 record. */
export function normalizeClients(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const [name, c] of Object.entries(raw).slice(0, MAX_CLIENTS)) {
    if (!isObj(c) || name === "__proto__") continue;
    const docs = {};
    for (const [id, d] of Object.entries(isObj(c.docs) ? c.docs : {}).slice(0, MAX_DOCS)) {
      if (!isObj(d) || !SCOPES.includes(d.scope) || id === "__proto__" || !id || id.length > 128) continue;
      docs[id] = { scope: d.scope, title: cleanName(d.title, 120), at: num(d.at) };
    }
    out[cleanName(name, 80)] = { at: num(c.at), ...(c.blocked === true ? { blocked: true } : {}), ...(c.paused === true ? { paused: true } : {}), ...profileFields(c), docs };
  }
  return out;
}

/**
 * Brings stored clients to version 2. A version 1 "deny" blocks the client; "read" or "write" becomes a grant for each
 * design in `openDocs` ([{ id, title }]); with no design open the client simply asks again.
 */
export function migrateClients(raw, { version = 1, openDocs = [], now = Date.now() } = {}) {
  if (version >= GRANTS_VERSION) return { clients: normalizeClients(raw), migrated: false };
  const out = {};
  for (const [name, c] of Object.entries(isObj(raw) ? raw : {}).slice(0, MAX_CLIENTS)) {
    if (!isObj(c) || name === "__proto__") continue;
    const at = num(c.at) || now;
    if (c.scope === "deny") out[cleanName(name, 80)] = { at, blocked: true, docs: {} };
    else if (c.scope === "read" || c.scope === "write") {
      const docs = {};
      for (const d of openDocs.slice(0, MAX_DOCS)) if (d?.id) docs[d.id] = { scope: c.scope, title: cleanName(d.title, 120), at };
      out[cleanName(name, 80)] = { at, docs };
    }
  }
  return { clients: out, migrated: true };
}

export function docScope(clients, name, docId) {
  const c = clients?.[name];
  if (!c || !Object.hasOwn(clients, name)) return null;
  if (c.blocked) return "deny";
  return cap(c, (Object.hasOwn(c.docs || {}, docId) && c.docs[docId].scope) || null);
}
/** "Look only" makes every grant a reading grant; the grants themselves stay for later. */
const cap = (c, scope) => (c.profile === "look" && scope === "write" ? "read" : scope);

/** The profile that holds now. Blocked clients have the lowest. */
export function profileOf(clients, name, now = Date.now()) {
  const c = Object.hasOwn(clients || {}, name) ? clients[name] : null;
  if (!c) return { id: DEFAULT_PROFILE, until: 0 };
  if (c.blocked) return { id: "look", until: 0 };
  const f = profileFields(c);
  if (!f.profile || (f.until && f.until <= now)) return { id: DEFAULT_PROFILE, until: 0 };
  return { id: f.profile, until: f.until || 0 };
}

/** Pauses a client (its calls are refused, its grants stay) or lets it continue. */
export function withPaused(clients, name, on, { now = Date.now() } = {}) {
  const next = { ...clients };
  const c = entry(next, name, now);
  if (on) c.paused = true;
  else delete c.paused;
  next[name] = c;
  return next;
}

/** Sets the profile of a client. An elevated one needs an end, at most a day away. */
export function withProfile(clients, name, profile, { until = 0, now = Date.now() } = {}) {
  if (!Object.hasOwn(PROFILES, profile)) throw new Error(`Unknown permission profile “${profile}”.`);
  const next = { ...clients };
  const c = entry(next, name, now);
  delete c.profile;
  delete c.until;
  if (profile !== DEFAULT_PROFILE) c.profile = profile;
  if (PROFILES[profile].elevated) c.until = Math.min(num(until) > now ? num(until) : now + 3600 * 1000, now + MAX_ELEVATED_MS);
  next[name] = c;
  return next;
}

export function maxScope(clients, name) {
  const c = Object.hasOwn(clients || {}, name) ? clients[name] : null;
  if (!c) return null;
  if (c.blocked) return "deny";
  const all = Object.values(c.docs || {}).map((d) => cap(c, d.scope));
  return all.includes("write") ? "write" : all.includes("read") ? "read" : null;
}

const entry = (clients, name, now) => (Object.hasOwn(clients, name) ? { ...clients[name], docs: { ...(clients[name].docs || {}) } } : { at: now, docs: {} });

export function withDocScope(clients, name, docId, scope, { title = "", now = Date.now() } = {}) {
  const next = { ...clients };
  const c = entry(next, name, now);
  if (scope && SCOPES.includes(scope)) c.docs[docId] = { scope, title: cleanName(title || c.docs[docId]?.title, 120), at: now };
  else delete c.docs[docId];
  next[name] = c;
  return next;
}

export function withBlocked(clients, name, on, now = Date.now()) {
  const next = { ...clients };
  const c = entry(next, name, now);
  if (on) c.blocked = true;
  else delete c.blocked;
  c.at = now;
  next[name] = c;
  return next;
}

export function withoutClient(clients, name) {
  const next = { ...clients };
  delete next[name];
  return next;
}

/**
 * The decisions of one running server.
 *   load() → clients (version 2)      save(clients) → Promise       now() → ms      onChange() after a prompt ends
 *   ask({ client, doc: { id, title } }) → Promise<"read" | "write" | "deny">   the user's answer (the app's prompt)
 *
 *   keeper.access(clientName, activeDoc?) → Promise<scope>   the session's scope at initialize: asks for the active
 *        design when it is undecided; "deny" when blocked, else the best grant, or "read" (it sees only what it may)
 *   keeper.docAccess(clientName, doc) → Promise<scope>       one design: decided, or asks (one prompt per client and
 *        design at a time)
 *   keeper.visible(clientName, docs, activeId) → docs with `access`   granted designs plus the active one when it is
 *        undecided (access "ask"); denied designs are left out
 *   keeper.asking() → [{ client, doc }]                       prompts on screen
 */
export function createGrantKeeper({ load, save, ask, now = () => Date.now(), onChange = () => {} }) {
  const pending = new Map(); // "client\u0000doc" → Promise<scope>

  function docAccess(client, doc) {
    const known = docScope(load(), client, doc.id);
    if (known) return Promise.resolve(known);
    const key = `${client}\u0000${doc.id}`;
    if (!pending.has(key)) {
      const p = (async () => {
        let scope;
        try {
          scope = await ask({ client, doc });
        } catch {
          scope = "deny";
        }
        scope = scope === "write" || scope === "read" ? scope : "deny";
        // the user may have decided in Settings meanwhile: that answer wins
        const again = docScope(load(), client, doc.id);
        if (again) return again;
        await save(withDocScope(load(), client, doc.id, scope, { title: doc.title, now: now() }));
        return scope;
      })().finally(() => {
        pending.delete(key);
        onChange();
      });
      p.doc = doc;
      p.client = client;
      pending.set(key, p);
    }
    return pending.get(key);
  }

  async function access(client, activeDoc = null) {
    if (maxScope(load(), client) === "deny") return "deny";
    if (activeDoc && !docScope(load(), client, activeDoc.id)) await docAccess(client, activeDoc);
    const best = maxScope(load(), client);
    return best === "deny" ? "deny" : best || "read";
  }

  function visible(client, docs, activeId = null) {
    const clients = load();
    if (maxScope(clients, client) === "deny") return [];
    const out = [];
    for (const d of docs) {
      const sc = docScope(clients, client, d.id);
      if (sc === "read" || sc === "write") out.push({ ...d, access: sc });
      else if (!sc && d.id === activeId) out.push({ ...d, access: "ask" });
    }
    return out;
  }

  const asking = () => [...pending.values()].map((p) => ({ client: p.client, doc: p.doc }));
  return { access, docAccess, visible, asking };
}
