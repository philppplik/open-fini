// Preset lists: named settings a capability can use by reference (master page layouts, preflight profiles, swatch books,
// rule sets ...). OpenFini ships entries for everyone; people can add their own next to them, for example data that is
// licensed or too large to bundle. Entries are DATA: JSON values checked against the list's schema, never code, and an
// imported entry cannot replace a built-in one or change what a capability may do.
import { validateSchema } from "../core/json-schema.js";
import { CapabilityError } from "./errors.js";

const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const LIMIT = 5000; // entries per list; one import may be a whole swatch book
/** Fields that only a definition may have. An entry that carries one is refused, so nobody relies on it. */
const RESERVED = ["access", "undo", "run", "surfaces", "headless"];

export class PresetList {
  #entries = new Map();

  /**
   * @param {{ kind: string, label: string, schema: object, builtin?: object[] }} o `schema` describes `entry.data`;
   *   an entry is { id, name, data, source?, license? }
   */
  constructor({ kind, label, schema, builtin = [] }) {
    this.kind = kind;
    this.label = label;
    this.schema = schema;
    for (const e of builtin) this.#put(e, "builtin", e.id);
  }

  #put(entry, origin, id) {
    // the JSON round trip drops functions, getters and prototypes: what is stored is plain data
    const e = JSON.parse(JSON.stringify(entry ?? null));
    const bad = (msg) => {
      throw new CapabilityError("invalid_input", `${this.label}: ${msg}`, { path: "entries" });
    };
    if (!e || typeof e !== "object" || Array.isArray(e)) bad("an entry must be an object.");
    if (!ID.test(String(e.id || ""))) bad(`“${e.id ?? ""}” is not a valid id (lowercase letters, digits, dot, dash).`);
    if (typeof e.name !== "string" || !e.name.trim()) bad(`${e.id} has no name.`);
    const reserved = RESERVED.find((k) => k in e || (e.data && typeof e.data === "object" && k in e.data));
    if (reserved) bad(`${e.id} contains “${reserved}”; entries are data and cannot set it.`);
    const problems = validateSchema(e.data, this.schema, "data");
    if (problems.length) bad(`${e.id}: ${problems.slice(0, 3).join("; ")}.`);
    return this.#entries.set(id, Object.freeze({ id, name: e.name.trim().slice(0, 120), data: e.data, origin, ...(e.source && { source: String(e.source).slice(0, 300) }), ...(e.license && { license: String(e.license).slice(0, 300) }) })).get(id);
  }

  /** Adds imported entries, all or none. Their ids get the prefix "user:", so they never shadow a built-in entry. */
  import(entries) {
    const list = Array.isArray(entries) ? entries : [];
    if (this.#entries.size + list.length > LIMIT) throw new CapabilityError("limit", `${this.label}: at most ${LIMIT} entries.`, { path: "entries" });
    const before = new Map(this.#entries);
    try {
      return list.map((e) => this.#put(e, "user", `user:${e?.id}`));
    } catch (err) {
      this.#entries = before;
      throw err;
    }
  }

  /** Removes an imported entry; built-in ones stay. */
  remove(id) {
    return this.#entries.get(id)?.origin === "user" && this.#entries.delete(id);
  }

  list() {
    return [...this.#entries.values()];
  }

  /** By id, "user:" id without the prefix, or name. */
  get(ref, path = "preset") {
    const s = String(ref);
    const hit = this.#entries.get(s) || this.#entries.get(`user:${s}`) || this.list().find((e) => e.name.toLowerCase() === s.toLowerCase());
    if (hit) return hit;
    throw new CapabilityError("not_found", `${this.label}: there is no “${s}”.`, { path, candidates: this.list().map((e) => ({ ref: e.id, name: e.name })) });
  }
}
