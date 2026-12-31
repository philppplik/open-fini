// Persistence of everything Vibe Studio keeps on this device (IndexedDB through core/storage.js):
// providers and API keys (optionally sealed with a passphrase), settings, chats, skills, custom tools,
// MCP servers, memory notes and the knowledge index. Nothing here is ever written into a document.
import { Emitter, uid } from "../core/util.js";
import { kvGet, kvSet, kvDelete } from "../core/storage.js";

const K = {
  providers: "vibe.providers",
  secrets: "vibe.secrets", // { [providerId]: apiKey } plain, or { sealed: <vault envelope> }
  settings: "vibe.settings",
  chats: "vibe.chats",
  chat: (id) => `vibe.chat.${id}`,
  skills: "vibe.skills",
  tools: "vibe.tools",
  mcp: "vibe.mcp",
  memory: "vibe.memory",
  knowledge: "vibe.knowledge",
  skillStats: "vibe.skillStats",
  prompts: "vibe.prompts", // { recent: [text], saved: [{ name, text }] } (ui/vibe/prompt-store.js)
};

export const DEFAULT_SETTINGS = () => ({
  activeProvider: null,
  model: "",
  imageProvider: null,
  imageModel: "",
  embedProvider: null,
  embedModel: "",
  approval: "balanced", // careful: confirm every change · balanced: confirm costs, deletes and new tools · auto: apply everything except new tools and MCP calls
  reasoning: "off", // off | low | medium | high
  // how much Vibe does by itself, and when a run pauses (vibe/run-control.js, docs/vibe-studio.md)
  autonomy: null, // ask | balanced | through; null follows the approval mode. Never changes what needs approval
  runSteps: null, // limits of one run: null = the default of the level, 0 = none
  runMinutes: null, // working minutes
  runTokens: null,
  runCost: null, // US dollars, for models whose prices the service lists
  limitsVersion: 3, // 1: up to 1.4.0-beta.2, with maxSteps = 24 and small limits for sub-agents; 2: beta.3, with the long tool list
  disabledTools: [],
  terminal: null, // Settings ▸ Artificial intelligence ▸ Terminal; defaults in vibe/terminal-policy.js (off)
  webAccess: null, // Settings ▸ Artificial intelligence ▸ Web access; defaults in vibe/web-access.js (off)
  computerUse: null, // Settings ▸ Artificial intelligence ▸ Computer use; defaults in vibe/computer-policy.js (off, desktop app on Windows and macOS)
  localFiles: null, // Settings ▸ Artificial intelligence ▸ Local files; defaults in vibe/tools/local-files.js (off, desktop only)
  voice: null, // Settings ▸ Artificial intelligence ▸ Voice; defaults in vibe/speech.js (spoken replies off)
  autoAllow: [],
  extraInstructions: "",
  sendScreenshots: true,
  vault: false,
  // engine (hub, sub-agents, skills); see docs/vibe-studio.md
  maxChats: 4, // chats that may run at the same time
  maxAgents: 3, // sub-agents running at once per chat (more are queued)
  agentModel: "", // model id for sub-agents on the chat's provider ("" = same model as the chat)
  agentSteps: 40, // step limit per sub-agent
  agentBudgetSteps: 400, // total sub-agent steps per request
  agentBudgetTokens: 6000000, // total sub-agent tokens per request (when the provider reports usage)
  enforceSkillTools: true, // honor `enforce-tools: true` in skills
  compactTools: true, // list only the tools for what is open; the rest through find_tools + call_tool (saves tokens)
  sendOpen: true, // a small request takes along what is open: the page, the selection, the comments (tools/open-now.js)
  pinnedGroups: [], // names of tool groups (TOOL_GROUPS) that are listed with every request
  suggestSkills: true, // show the "Use skill X?" chip under the composer
  // model routing with fallback (ai/routing.js): routes = [{ id, name, targets:[{providerId, model, label?, enabled?, timeoutMs?}], policy:{...} }]
  routes: [],
  activeRoute: null, // route id; null = the single activeProvider/model pair acts as a one-element route
  // right-click AI and logging (Settings ▸ Artificial intelligence ▸ Logging and actions; docs/ai-logging.md)
  quickActionChat: "new", // new | reuse | inline
  aiLog: true, // record run metadata (model, routing, tools, durations, errors, tokens, approvals)
  aiLogVerbose: false, // also record prompts, tool arguments, results and replies (redacted)
  // cross-chat memory (Settings ▸ Artificial intelligence ▸ Memory; docs/vibe-memory.md)
  memoryEnabled: true, // global switch: off = no memories are sent and the memory tools are removed
  memoryAutoSave: false, // remember saves without asking (a notice with Undo is shown instead)
  planApps: true, // a new app starts with a plan the person approves (vibe/plan.js)
  autoFix: true, // errors of an app go back to the assistant by themselves, within the next two limits (vibe/feedback.js)
  autoFixRounds: 3,
  autoFixTokens: 150000,
  agentDriver: null, // another coding agent (vibe/agent-driver.js); null = the built-in one
  recentPrompts: true, // offer the last messages again in the composer (ui/vibe/prompt-store.js)
  memoryPerRequest: 8, // relevant memories sent per request (pinned ones come on top)
});

/**
 * The settings were always stored as a whole, the old limits with them. Values the person never changed give way to the
 * new defaults; a step limit of their own stays one.
 */
export function migrateLimits(s) {
  if (!s || s.limitsVersion >= 3) return s || {};
  if (s.compactTools === false) (s = { ...s }), delete s.compactTools;
  if (s.limitsVersion === 2) return { ...s, limitsVersion: 3 };
  const { maxSteps, ...rest } = s;
  for (const [k, old] of [["agentSteps", 12], ["agentBudgetSteps", 80], ["agentBudgetTokens", 400000]]) if (rest[k] === old) delete rest[k];
  return { ...rest, ...(maxSteps && maxSteps !== 24 ? { runSteps: maxSteps } : {}), limitsVersion: 3 };
}

/** The single store instance; emits "change" with the key group that changed. */
class VibeStore extends Emitter {
  settings = DEFAULT_SETTINGS();
  providers = []; // [{ id, preset, label, kind, baseUrl, headers? }]
  secrets = {}; // unlocked API keys in memory only: { [providerId]: key }
  chats = []; // [{ id, title, updated, model }]
  skills = []; // user skills: { name, description, body, enabled }
  customTools = []; // { name, description, inputSchema, code, enabled }
  mcpServers = []; // { id, name, url, headers, enabled }
  memory = []; // records of vibe/memory.js ({ id, text, kind, scope, enabled, pinned, … }); old { id, text, time } rows are migrated on first use
  prompts = { recent: [], saved: [] };
  skillStats = {}; // { [skillName]: { uses, last } }
  loaded = false;
  locked = false; // vault enabled and not yet unlocked this session
  #sealed = null;

  async load() {
    if (this.loaded) return this;
    const [settings, providers, secrets, chats, skills, tools, mcp, memory, skillStats, prompts] = await Promise.all([K.settings, K.providers, K.secrets, K.chats, K.skills, K.tools, K.mcp, K.memory, K.skillStats, K.prompts].map((k) => kvGet(k)));
    this.skillStats = skillStats || {};
    this.prompts = { recent: [], saved: [], ...prompts };
    this.settings = { ...DEFAULT_SETTINGS(), ...migrateLimits(settings) };
    this.providers = providers || [];
    this.chats = chats || [];
    this.skills = skills || [];
    this.customTools = tools || [];
    this.mcpServers = mcp || [];
    this.memory = memory || [];
    if (secrets?.sealed) {
      this.#sealed = secrets.sealed;
      this.locked = true;
    } else this.secrets = secrets || {};
    this.loaded = true;
    return this;
  }

  async #save(key, value, group) {
    await kvSet(key, value);
    this.emit("change", group);
  }

  saveSettings(patch = {}) {
    Object.assign(this.settings, patch);
    return this.#save(K.settings, this.settings, "settings");
  }

  // ---- providers and keys
  async saveProvider(p) {
    const i = this.providers.findIndex((x) => x.id === p.id);
    const rec = { id: p.id || uid("prov"), preset: p.preset, label: p.label, kind: p.kind, baseUrl: p.baseUrl, headers: p.headers || {} };
    if (i >= 0) this.providers[i] = rec;
    else this.providers.push(rec);
    if (p.apiKey !== undefined) await this.setKey(rec.id, p.apiKey);
    if (!this.settings.activeProvider) this.settings.activeProvider = rec.id;
    await this.#save(K.providers, this.providers, "providers");
    await this.saveSettings();
    return rec;
  }
  async removeProvider(id) {
    this.providers = this.providers.filter((p) => p.id !== id);
    delete this.secrets[id];
    await this.#persistSecrets();
    for (const k of ["activeProvider", "imageProvider", "embedProvider"]) if (this.settings[k] === id) this.settings[k] = null;
    await this.#save(K.providers, this.providers, "providers");
    await this.saveSettings();
  }
  getKey(id) {
    return this.secrets[id] || "";
  }
  async setKey(id, key) {
    if (key) this.secrets[id] = key;
    else delete this.secrets[id];
    await this.#persistSecrets();
    this.emit("change", "providers");
  }
  async #persistSecrets() {
    if (this.settings.vault && this.passphrase) {
      const { encryptJson } = await import("../ai/index.js");
      this.#sealed = await encryptJson(this.secrets, this.passphrase);
      await kvSet(K.secrets, { sealed: this.#sealed });
    } else if (!this.settings.vault) await kvSet(K.secrets, this.secrets);
  }
  /** Seals the keys with a passphrase (or removes the seal when `passphrase` is empty). */
  async setVault(passphrase) {
    if (passphrase) {
      this.passphrase = passphrase;
      this.settings.vault = true;
      this.locked = false;
      await this.#persistSecrets();
    } else {
      this.passphrase = null;
      this.settings.vault = false;
      this.locked = false;
      await kvSet(K.secrets, this.secrets);
    }
    await this.saveSettings();
  }
  async unlock(passphrase) {
    const { decryptJson } = await import("../ai/index.js");
    this.secrets = await decryptJson(this.#sealed, passphrase); // throws on a wrong passphrase
    this.passphrase = passphrase;
    this.locked = false;
    this.emit("change", "providers");
  }

  provider(id = this.settings.activeProvider) {
    return this.providers.find((p) => p.id === id) || null;
  }

  // ---- collections
  savePrompts(patch) {
    Object.assign(this.prompts, patch);
    return this.#save(K.prompts, this.prompts, "prompts");
  }
  saveSkills(list) {
    this.skills = list;
    return this.#save(K.skills, list, "skills");
  }
  saveCustomTools(list) {
    this.customTools = list;
    return this.#save(K.tools, list, "tools");
  }
  saveMcp(list) {
    this.mcpServers = list;
    return this.#save(K.mcp, list, "mcp");
  }
  /**
   * Saves a memory, or updates the existing one that says (nearly) the same thing.
   * @param {string} text
   * @param {{kind?:string, scope?:string, pinned?:boolean, source?:{chat:string,title:string}|null}} [o]
   * @returns {Promise<{id:string, updated:boolean, previous?:object}>}
   */
  async addMemory(text, o = {}) {
    const M = await import("./memory.js");
    this.memory = this.memory.map((m) => M.normalizeMemory(m));
    const now = Date.now();
    const dup = M.findDuplicate(this.memory, text);
    if (dup) {
      const previous = { ...dup };
      Object.assign(dup, M.normalizeMemory({ ...dup, ...o, text, updated: now, source: o.source || dup.source }));
      await this.#save(K.memory, this.memory, "memory");
      return { id: dup.id, updated: true, previous };
    }
    const rec = M.normalizeMemory({ ...o, id: uid("m"), text, created: now });
    if (!rec.text) throw new Error("A memory needs some text.");
    this.memory.push(rec);
    // over the cap: drop the oldest unpinned memories first
    while (this.memory.length > M.MAX_MEMORIES) {
      const i = this.memory.findIndex((m) => !m.pinned);
      this.memory.splice(i < 0 ? 0 : i, 1);
    }
    await this.#save(K.memory, this.memory, "memory");
    return { id: rec.id, updated: false };
  }
  /** Changes one memory (text, kind, scope, enabled, pinned). */
  async updateMemory(id, patch) {
    const M = await import("./memory.js");
    const i = this.memory.findIndex((m) => m.id === id);
    if (i < 0) throw new Error("This memory no longer exists.");
    this.memory[i] = M.normalizeMemory({ ...M.normalizeMemory(this.memory[i]), ...patch, id, updated: Date.now() });
    await this.#save(K.memory, this.memory, "memory");
    return this.memory[i];
  }
  deleteMemory(id) {
    return this.saveMemory(this.memory.filter((m) => m.id !== id));
  }
  /** Counts that memories went into a request (shown as "used N times" in the Memory panel). Local only. */
  noteMemoryUse(ids) {
    if (!ids?.length) return Promise.resolve();
    const now = Date.now();
    for (const m of this.memory) if (ids.includes(m.id)) Object.assign(m, { uses: (m.uses || 0) + 1, lastUsed: now });
    return this.#save(K.memory, this.memory, "memory-use");
  }
  saveMemory(list) {
    this.memory = list;
    return this.#save(K.memory, list, "memory");
  }
  /** Counts a use of a skill (Skills panel shows "used N times, last …"). Local only. */
  noteSkillUse(name) {
    const s = (this.skillStats[name] ||= { uses: 0, last: 0 });
    s.uses++;
    s.last = Date.now();
    return this.#save(K.skillStats, this.skillStats, "skillStats");
  }

  // ---- chats
  async loadChat(id) {
    return (await kvGet(K.chat(id))) || null;
  }
  /**
   * Changes the stored list of chats, not this window's copy of it: another window may have added some meanwhile.
   * One change at a time, several chats can finish together.
   */
  #updateChats(fn) {
    const run = async () => {
      this.chats = fn(((await kvGet(K.chats)) || this.chats).slice());
      await this.#save(K.chats, this.chats, "chats");
    };
    return (this.#chatsQueue = this.#chatsQueue.then(run, run));
  }
  #chatsQueue = Promise.resolve();

  async saveChat(chat) {
    const meta = { id: chat.id, title: chat.title, updated: Date.now(), model: chat.model || "", ...(chat.parent?.id ? { parent: chat.parent.id } : {}), ...(chat.run?.state === "running" ? { openRun: chat.run.at } : {}) };
    await kvSet(K.chat(chat.id), chat);
    await this.#updateChats((list) => [meta, ...list.filter((c) => c.id !== chat.id)].sort((a, b) => b.updated - a.updated));
  }
  async deleteChat(id) {
    await kvDelete(K.chat(id));
    await this.#updateChats((list) => list.filter((c) => c.id !== id));
  }

  // ---- knowledge index (serialized by the RAG engine)
  loadKnowledge() {
    return kvGet(K.knowledge);
  }
  saveKnowledge(json) {
    return kvSet(K.knowledge, json);
  }

  /** Forgets everything (Settings ▸ Security ▸ clear AI data). */
  async clearAll() {
    for (const k of Object.values(K)) if (typeof k === "string") await kvDelete(k);
    for (const c of this.chats) await kvDelete(K.chat(c.id));
    for (const k of ["recent", "saved"]) globalThis.localStorage?.removeItem(`of-vibe-${k}-prompts`); // up to 1.4.0-beta.5
    Object.assign(this, { settings: DEFAULT_SETTINGS(), providers: [], secrets: {}, chats: [], skills: [], customTools: [], mcpServers: [], memory: [], skillStats: {}, prompts: { recent: [], saved: [] }, locked: false, passphrase: null });
    this.emit("change", "all");
  }
}

export const vibeStore = new VibeStore();
