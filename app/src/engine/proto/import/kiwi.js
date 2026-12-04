// A reader for Kiwi, the schema-based binary encoding that Figma `.fig` files use (fig.js). Pure: no DOM.
//
//   decodeSchema(bytes) → { definitions: [{ name, kind: "ENUM"|"STRUCT"|"MESSAGE", fields: [...] }], byName }
//   decodeMessage(schema, bytes, rootType = "Message", limits?) → plain object
//
// Written from the public description of the Kiwi format (github.com/evanw/kiwi, MIT): variable-length unsigned
// integers (7 bits per byte, little end first), zigzag signed integers, a 4-byte float with its exponent moved to the
// first byte (0 encodes as one zero byte), null-terminated UTF-8 strings, arrays with a length prefix, structs as
// their fields in order and messages as (field id, value) pairs ending with 0. A `.fig` file carries its own binary
// schema, so this reader needs no knowledge of Figma's field list; fig.js reads the fields it maps by name and
// reports the rest.
//
// Limits: every length is checked against the bytes left, nesting is bounded, and the number of decoded values is
// capped, so a damaged or hostile file fails quickly instead of allocating without bound.

export class KiwiError extends Error {
  constructor(message) {
    super(message);
    this.name = "KiwiError";
  }
}

const BUILTIN = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"];
const KINDS = ["ENUM", "STRUCT", "MESSAGE"];
export const KIWI_LIMITS = Object.freeze({ values: 50_000_000, depth: 128, definitions: 4096, fields: 4096 });

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
const utf8 = new TextDecoder("utf-8", { fatal: false });

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.i = 0;
  }
  left() {
    return this.b.length - this.i;
  }
  byte() {
    if (this.i >= this.b.length) throw new KiwiError("The data ends early.");
    return this.b[this.i++];
  }
  uint() {
    let v = 0;
    let shift = 0;
    for (;;) {
      const c = this.byte();
      v += (c & 127) * 2 ** shift;
      shift += 7;
      if (!(c & 128) || shift >= 35) break;
    }
    return v >>> 0;
  }
  int() {
    const v = this.uint();
    return v & 1 ? ~(v >>> 1) : v >>> 1;
  }
  uint64() {
    let v = 0n;
    let shift = 0n;
    for (;;) {
      const c = this.byte();
      v |= BigInt(c & 127) << shift;
      shift += 7n;
      if (!(c & 128) || shift >= 70n) break;
    }
    return v;
  }
  int64() {
    const v = this.uint64();
    const n = v & 1n ? ~(v >> 1n) : v >> 1n;
    return Number(n);
  }
  float() {
    const first = this.byte();
    if (first === 0) return 0;
    if (this.i + 3 > this.b.length) throw new KiwiError("The data ends early.");
    let bits = first | (this.b[this.i] << 8) | (this.b[this.i + 1] << 16) | (this.b[this.i + 2] << 24);
    this.i += 3;
    bits = (bits << 23) | (bits >>> 9);
    u32[0] = bits >>> 0;
    return f32[0];
  }
  string() {
    const start = this.i;
    const end = this.b.indexOf(0, start);
    if (end < 0) throw new KiwiError("A string is not terminated.");
    this.i = end + 1;
    return utf8.decode(this.b.subarray(start, end));
  }
  bytes(n) {
    if (n > this.left()) throw new KiwiError("A byte array runs past the end of the data.");
    const out = this.b.subarray(this.i, this.i + n);
    this.i += n;
    return out;
  }
}

/**
 * Decodes a binary Kiwi schema.
 * @param {Uint8Array} bytes
 */
export function decodeSchema(bytes, limits = KIWI_LIMITS) {
  const r = new Reader(bytes);
  const count = r.uint();
  if (count > limits.definitions) throw new KiwiError("The schema has too many definitions.");
  const definitions = [];
  for (let d = 0; d < count; d++) {
    const name = r.string();
    const kind = KINDS[r.byte()];
    if (!kind) throw new KiwiError(`The schema definition “${name}” has an unknown kind.`);
    const n = r.uint();
    if (n > limits.fields) throw new KiwiError(`The schema definition “${name}” has too many fields.`);
    const fields = [];
    for (let f = 0; f < n; f++) {
      // never a key that would change an object's prototype
      const fname = r.string().replace(/^(__proto__|constructor|prototype)$/, "$1_");
      const type = r.int();
      const isArray = !!(r.byte() & 1);
      const value = r.uint();
      fields.push({ name: fname, type, isArray, value });
    }
    definitions.push({ name, kind, fields });
  }
  for (const def of definitions)
    for (const f of def.fields) {
      if (f.type < 0) {
        const t = BUILTIN[~f.type];
        if (!t) throw new KiwiError(`The field “${def.name}.${f.name}” has an unknown type.`);
        f.type = t;
      } else {
        const ref = definitions[f.type];
        if (!ref) throw new KiwiError(`The field “${def.name}.${f.name}” refers to a missing type.`);
        f.type = ref.name;
      }
    }
  const byName = new Map(definitions.map((d) => [d.name, d]));
  for (const def of definitions) {
    def.byValue = new Map(def.fields.map((f) => [f.value, f]));
    if (def.kind === "ENUM") def.names = new Map(def.fields.map((f) => [f.value, f.name]));
  }
  return { definitions, byName };
}

/**
 * Decodes a message of `rootType` with a decoded schema.
 * @param {{ byName: Map<string, object> }} schema
 * @param {Uint8Array} bytes
 * @param {string} [rootType]
 */
export function decodeMessage(schema, bytes, rootType = "Message", limits = KIWI_LIMITS) {
  const r = new Reader(bytes);
  let values = 0;
  const tick = () => {
    if (++values > limits.values) throw new KiwiError("The data holds too many values.");
  };
  const one = (type, depth) => {
    tick();
    switch (type) {
      case "bool":
        return !!r.byte();
      case "byte":
        return r.byte();
      case "int":
        return r.int();
      case "uint":
        return r.uint();
      case "float":
        return r.float();
      case "string":
        return r.string();
      case "int64":
        return r.int64();
      case "uint64":
        return Number(r.uint64());
      default: {
        const def = schema.byName.get(type);
        if (!def) throw new KiwiError(`Unknown type “${type}”.`);
        return value(def, depth + 1);
      }
    }
  };
  const field = (f, depth) => {
    if (!f.isArray) return one(f.type, depth);
    const n = r.uint();
    if (f.type === "byte") return r.bytes(n).slice();
    // every element takes at least one byte, except structs without fields
    if (n > r.left() + 1 && !(schema.byName.get(f.type)?.kind === "STRUCT" && !schema.byName.get(f.type).fields.length)) throw new KiwiError("An array is longer than the data.");
    const out = new Array(n);
    for (let k = 0; k < n; k++) out[k] = one(f.type, depth);
    return out;
  };
  const value = (def, depth) => {
    if (depth > limits.depth) throw new KiwiError("The data is nested too deeply.");
    if (def.kind === "ENUM") {
      const v = r.uint();
      return def.names.get(v) ?? v;
    }
    const obj = {};
    if (def.kind === "STRUCT") {
      for (const f of def.fields) obj[f.name] = field(f, depth);
      return obj;
    }
    for (;;) {
      const id = r.uint();
      if (id === 0) return obj;
      const f = def.byValue.get(id);
      if (!f) throw new KiwiError(`The message “${def.name}” has no field ${id}.`);
      obj[f.name] = field(f, depth);
    }
  };
  const root = schema.byName.get(rootType);
  if (!root) throw new KiwiError(`The schema has no type “${rootType}”.`);
  return value(root, 0);
}
