// The "Security check": turns a plain status object (collected by ui/security-center.js) into a list of checks with a
// level and a plain-language explanation. Pure and testable. Also used by the get_security_status Vibe tool.
//
// status = {
//   ai:        { enabled, providers: [{ id, label, local, hasKey }], mcpServers: [{ name, local, enabled }], keysEncrypted, keysLocked, activeProvider },
//   extensions:[{ id, name, version, enabled, permissions: string[] }],
//   network:   { offline, desktop, updateChecks },
//   csp:       { desktop, header },            // header: string|null (null = none detected, undefined = could not check)
//   storage:   { appLock, persisted },
//   programs:  { trust, approval, filterEnv, loopback, log } | null   (desktop app's settings for programs)
//   protectedMode, safeMode, confirmExternal, previewScripts,
// }

/** Permissions that let an extension read or change documents, use the network or reach other data. */
import { t } from "../i18n/index.js";
const SENSITIVE_PERMISSION = /^(net|network|fetch|origin|https?:|document\.write|files|vibe)/i;

/**
 * @param {object} status see above
 * @returns {{id:string, area:string, label:string, level:"ok"|"info"|"warn", detail:string, action?:string}[]}
 */
export function evaluateSecurity(status = {}) {
  const out = [];
  const add = (id, area, label, level, detail, action) => out.push({ id, area, label, level, detail, ...(action ? { action } : {}) });
  const ai = status.ai || {};
  const exts = status.extensions || [];
  const net = status.network || {};
  const providers = (ai.providers || []).filter((p) => p);
  const remote = providers.filter((p) => !p.local);
  const keyed = providers.filter((p) => p.hasKey);

  // AI
  if (!ai.enabled) add("ai", "AI", t("AI features are off"), "ok", t("Nothing is sent to an AI provider. Vibe Studio only offers the offline demo assistant."));
  else if (!providers.length) add("ai", "AI", t("AI features are on, no provider connected"), "info", t("Nothing is sent until you connect a provider in Settings ▸ Artificial intelligence ▸ Models."));
  else add("ai", "AI", t("AI features are on"), remote.length ? "warn" : "info", remote.length ? t("Your messages and what the assistant reads through tools (layer names, screenshots, project files) are sent to: {names}.", { names: remote.map((p) => p.label).join(", ") }) : t("Connected providers run on this device: {names}.", { names: providers.map((p) => p.label).join(", ") }));
  if (ai.keysLocked) add("keys", "AI", t("API keys are locked"), "ok", t("Stored keys are encrypted with a passphrase and not unlocked in this session."));
  else if (keyed.length && ai.keysEncrypted) add("keys", "AI", t("API keys are encrypted"), "ok", t("{n, plural, one {# stored key is} other {# stored keys are}} sealed with a passphrase (AES-GCM).", { n: keyed.length }));
  else if (keyed.length && status.storage?.appLock) add("keys", "AI", t("API keys are encrypted by the app lock"), "ok", t("{n, plural, one {# stored key is} other {# stored keys are}} encrypted at rest with your app-lock passphrase.", { n: keyed.length }));
  else if (keyed.length) add("keys", "AI", t("API keys are stored unencrypted"), "warn", t("{n, plural, one {# key is} other {# keys are}} saved in this browser or app profile without a passphrase. Anyone with access to this profile on this device could read them.", { n: keyed.length }), "set-passphrase");
  else add("keys", "AI", t("No API keys stored"), "ok", t("There is nothing to protect here."));
  const mcp = (ai.mcpServers || []).filter((s) => s.enabled !== false);
  if (mcp.length) add("mcp", "AI", t("{n, plural, one {# MCP server} other {# MCP servers}} connected", { n: mcp.length }), mcp.some((s) => !s.local) ? "warn" : "info", t("Tool calls and their results go to: {names}. Their answers are treated as untrusted data.", { names: mcp.map((s) => s.name).join(", ") }));

  // extensions
  if (!exts.length) add("extensions", "Extensions", t("No extensions installed"), "ok", t("Nothing third-party runs inside OpenFini."));
  else {
    const on = exts.filter((e) => e.enabled !== false);
    const risky = on.filter((e) => (e.permissions || []).some((p) => SENSITIVE_PERMISSION.test(String(p))));
    add("extensions", "Extensions", t("{n} of {n2, plural, one {# extension} other {# extensions}} enabled", { n: on.length, n2: exts.length }), risky.length ? "warn" : "info", risky.length ? t("With sensitive permissions (network, files, document changes): {names}. Review them in Settings ▸ Extensions.", { names: risky.map((e) => e.name || e.id).join(", ") }) : t("None of the enabled extensions asked for network, file or document-changing permissions."));
  }

  // network
  if (net.offline) add("offline", "Network", t("Offline mode is on"), "ok", t("AI, publishing, extension network access, remote content in website previews, update checks and sign-in are blocked. Local models on this device still work."));
  else {
    const features = [];
    if (ai.enabled && remote.length) features.push(t("AI providers"));
    if (mcp.some((s) => !s.local)) features.push(t("MCP servers"));
    if (exts.some((e) => e.enabled !== false && (e.permissions || []).some((p) => /^(net|network|fetch|origin|https?:)/i.test(String(p))))) features.push(t("extensions"));
    if (net.updateChecks) features.push(t("update checks (the offline copy of the app checks for a new version)"));
    features.push(t("publishing and website previews when you use them"));
    add("network", "Network", t("Network-capable features in use"), "info", t("{features}. Turn on offline mode to block all of them at once.", { features: features.join(", ") }), "offline");
  }

  // CSP and sandbox
  const csp = status.csp || {};
  if (csp.desktop) add("csp", "Isolation", t("Content-Security-Policy active"), "ok", t("The desktop app enforces a restrictive policy: no remote application code, no plugins, no form submissions."));
  else if (csp.header) add("csp", "Isolation", t("Content-Security-Policy active"), "ok", t("The server that delivered this page sends a Content-Security-Policy header."));
  else add("csp", "Isolation", csp.header === undefined ? t("Content-Security-Policy could not be checked") : t("No Content-Security-Policy header detected"), "info", t("In the browser the hosting server decides the policy. OpenFini itself loads no remote code; the desktop app enforces a policy of its own."));
  add("sandbox", "Isolation", t("Website previews and custom tools are sandboxed"), "ok", t("Previews run in a frame without access to OpenFini, its storage or your documents. Custom tools run in a frame without network access."));
  if (status.previewScripts === false) add("scripts", "Isolation", t("Scripts in website previews are off"), "ok", t("Pages are shown without running their JavaScript."));

  // programs (desktop app)
  if (status.programs) {
    const p = status.programs;
    const loose = [!p.trust && "programs start in any opened folder", p.approval === "never" && "the assistant runs commands without asking", p.filterEnv === false && "programs see all environment variables", p.loopback === false && "development servers are open to your network", p.log === false && "no log of programs"].filter(Boolean);
    add("programs", "Programs", loose.length ? t("Protection for programs is loosened") : t("Programs run only where you allow them"), loose.length ? "warn" : "ok", loose.length ? t("Changed under Programs and terminal: {loose}.", { loose: loose.join("; ") }) : t("A folder needs your trust before anything in it can start, and commands of the assistant follow your approval setting."));
  }

  // storage
  if (status.storage?.appLock) add("lock", "Storage", t("App lock is on"), "ok", t("The autosaved session, recent files and AI keys are encrypted at rest. This protects stored data on this device, not a compromised operating system."));
  else add("lock", "Storage", t("Stored data is not encrypted"), "info", t("The autosaved session and recent files are saved in plain form in this browser or app profile. Turn on the app lock to encrypt them with a passphrase."), "enable-lock");
  if (status.protectedMode === false) add("protected", "Files", t("Protected mode is off"), "info", t("Website projects you open run their scripts in the sandboxed preview immediately."));
  else if (status.protectedMode) add("protected", "Files", t("Protected mode is on"), "ok", t("Website projects from files and folders open with scripts disabled until you enable them."));
  if (status.confirmExternal === false) add("links", "Files", t("Links open without asking"), "info", t("Links clicked in previews, chats and help open in your browser immediately."));
  if (status.safeMode) add("safe", "App", "Safe mode", "info", t("Session restore, extensions and AI are off and saved settings are not applied in this session."));
  return out;
}

/** Counts of checks per level, e.g. `{ ok: 6, info: 2, warn: 1 }`. */
export function securityCounts(checks) {
  const c = { ok: 0, info: 0, warn: 0 };
  for (const x of checks) c[x.level] = (c[x.level] || 0) + 1;
  return c;
}

// ------------------------------------------------------------------ protected mode

/**
 * Scripts of a website preview are off when the user turned them off, or when protected mode is on and the project came
 * from outside (a file or folder opened by the user) and the user has not clicked "Enable scripts" for it yet.
 * @param {{previewScripts?: boolean, protectedMode?: boolean}} prefs
 * @param {{untrusted?: boolean, scriptsOk?: boolean}|null} [doc]
 */
export function scriptsBlocked(prefs, doc) {
  if (prefs.previewScripts === false) return true;
  return !!(prefs.protectedMode && doc && doc.untrusted && !doc.scriptsOk);
}

/** True when scripts are blocked only because of protected mode (the preview then offers "Enable scripts"). */
export function blockedByProtection(prefs, doc) {
  return prefs.previewScripts !== false && scriptsBlocked(prefs, doc);
}

/** True for a website that an external agent changed, until the person allows its preview the internet again. */
export const internetBlocked = (doc) => !!(doc?.web?.settings?.agentChanged && !doc.web.internetOk);

/** An agent changes the website: what the person allowed was for the pages as they were. */
export function markByAgent(web) {
  web.settings.agentChanged = true;
  web.internetOk = false;
}

/** Files get back what they once held (undo, redo, an old commit): perhaps pages of an agent that the person never saw. */
export function contentRestored(web) {
  if (web?.settings?.agentChanged) web.internetOk = false;
}

/** May this agent (id of its connection) change that document now? src/mcp/host.js knows; without it nobody may. */
let mayChange = () => false;
export const setAgentCheck = (fn) => (mayChange = fn);
export const agentMayChange = (agent, docId) => !!mayChange(agent, docId);

/** Flags a website project that came from a file or folder; other documents are left alone. */
export function markUntrusted(prefs, doc) {
  if (prefs.protectedMode && doc?.web) doc.untrusted = true;
  return doc;
}
