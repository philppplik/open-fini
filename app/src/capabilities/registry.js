// The set of capabilities a surface works with. Definitions live in defs/<studio>/ and load when a studio's
// capabilities are first used; nothing here is part of the start-up code.
import { ACCESS, defineCapability, strictest } from "./define.js";

/**
 * The least strict access class a definition of each origin can have. Extensions are third-party code, so whatever they
 * declare, a person is asked. Document content (files, imported data, skills, model output) can never define one.
 */
const FLOOR = Object.freeze({ builtin: "read", extension: "external" });

export class CapabilityRegistry {
  #caps = new Map();
  #names = new Map(); // tool name → capability id that owns it

  /** @param {object[]} [defs] built-in definitions */
  constructor(defs = []) {
    for (const d of defs) this.add(d);
  }

  /**
   * Adds a definition. The access class is fixed here: it can be stricter than declared, never looser, and an existing
   * id or tool name cannot be replaced, so nothing added later changes the permission of something that exists.
   */
  add(def, { source = "builtin" } = {}) {
    if (!Object.hasOwn(FLOOR, source)) throw new Error(`Capabilities cannot come from ${source}.`);
    let cap = defineCapability(def);
    if (this.#caps.has(cap.id)) throw new Error(`Capability ${cap.id} exists already.`);
    const access = strictest(cap.access, FLOOR[source]);
    if (source !== "builtin") {
      if (cap.surfaces.command || cap.surfaces.aliases) throw new Error(`Capability ${cap.id}: only built-in capabilities have command ids and aliases.`);
      if (cap.surfaces.tool && !cap.surfaces.tool.startsWith("ext_")) throw new Error(`Capability ${cap.id}: tool names of extensions start with ext_.`);
    }
    cap = Object.freeze({ ...cap, access, source });
    const tool = cap.surfaces.tool;
    const mate = tool && [...this.#caps.values()].find((c) => c.surfaces.tool === tool);
    if (mate && mate.access !== access) throw new Error(`Tool ${tool} would mix ${mate.access} and ${access}; a permission covers a whole tool.`);
    for (const name of [...(tool && !mate ? [tool] : []), ...(cap.surfaces.aliases || []).map((a) => a.name)]) {
      if (this.#names.has(name)) throw new Error(`Tool name ${name} is taken by ${this.#names.get(name)}.`);
      this.#names.set(name, cap.id);
    }
    this.#caps.set(cap.id, cap);
    return cap;
  }

  get(id) {
    return this.#caps.get(id) || null;
  }

  /** @param {{studio?:string, surface?:"command"|"tool"|"mcp"|"cli", access?:string}} [f] `access`: at most this class */
  list({ studio, surface, access } = {}) {
    return [...this.#caps.values()].filter((c) => (!studio || c.studio === studio) && (!surface || c.surfaces[surface]) && (!access || ACCESS.indexOf(c.access) <= ACCESS.indexOf(access)));
  }

  /** Tool name → its capabilities (several when operations are grouped into one tool). */
  tools(filter) {
    const out = new Map();
    for (const c of this.list({ ...filter, surface: "tool" })) out.set(c.surfaces.tool, [...(out.get(c.surfaces.tool) || []), c]);
    return out;
  }
}

const LOADERS = { board: () => import("./defs/board/index.js"), layout: () => import("./defs/layout/index.js"), world: () => import("./defs/world/index.js"), sound: () => import("./defs/sound/index.js") };
export const STUDIOS_WITH_CAPABILITIES = Object.freeze(Object.keys(LOADERS));

/** The registry of one studio's built-in capabilities (loaded once). */
const loaded = new Map();
export function loadCapabilities(studio) {
  if (!LOADERS[studio]) return Promise.reject(new Error(`There are no capabilities for ${studio}.`));
  if (!loaded.has(studio)) loaded.set(studio, LOADERS[studio]().then((m) => new CapabilityRegistry(m.default)));
  return loaded.get(studio);
}
