// WebAssembly for the two libraries of the modifier stack (manifold and meshoptimizer), run by the host's interpreter
// (cli/native/src/wasm.rs). Covers what their loaders use: Module, Instance, instantiate, exported functions, Memory
// and Table; not the text format, streaming or shared memory.
import { N, toBytes } from "./native.mjs";

class RuntimeError extends Error {
  name = "RuntimeError";
}
class CompileError extends Error {
  name = "CompileError";
}
class LinkError extends Error {
  name = "LinkError";
}

const functions = new Map();
/** The JavaScript function of a host function id; the same id is always the same function. */
function fn(id) {
  if (id < 0) return null;
  let f = functions.get(id);
  if (!f) {
    f = (...args) => {
      const r = N.wasmCall(id, args);
      if (r?.trap !== undefined) throw new RuntimeError(r.trap);
      return r;
    };
    f._id = id;
    functions.set(id, f);
  }
  return f;
}

class Module {
  constructor(bytes) {
    try {
      this._id = N.wasmModule(toBytes(bytes));
    } catch (e) {
      throw new CompileError(e.message);
    }
  }
}

class Memory {
  constructor(id) {
    this._id = id;
  }
  /** The live bytes; a new object after the memory grew, as in browsers. */
  get buffer() {
    return N.wasmMemory(this._id);
  }
  grow(pages) {
    return N.wasmMemoryGrow(this._id, pages);
  }
}

class Table {
  constructor(id) {
    this._id = id;
  }
  get length() {
    return N.wasmTableSize(this._id);
  }
  get(i) {
    return fn(N.wasmTableGet(this._id, i));
  }
  set(i, f) {
    // emscripten relies on this TypeError to wrap a plain function in a small module first
    if (f && f._id === undefined) throw new TypeError("Table.set() needs an exported WebAssembly function.");
    N.wasmTableSet(this._id, i, f ? f._id : -1);
  }
  grow(n) {
    return N.wasmTableGrow(this._id, n);
  }
}

class Global {
  constructor(id) {
    this._id = id;
  }
  get value() {
    return N.wasmGlobal(this._id);
  }
}

class Instance {
  constructor(module, imports = {}) {
    const list = N.wasmImports(module._id).map(([mod, name]) => {
      const f = imports[mod]?.[name];
      if (typeof f !== "function") throw new LinkError(`Import ${mod}.${name} is missing or not a function.`);
      return f._id !== undefined ? f._id : f;
    });
    const out = {};
    for (const [name, kind, id] of N.wasmInstance(module._id, list)) out[name] = kind === "func" ? fn(id) : new { memory: Memory, table: Table, global: Global }[kind](id);
    this.exports = Object.freeze(out);
  }
}

export const WebAssembly = {
  Module,
  Instance,
  Memory,
  Table,
  Global,
  RuntimeError,
  CompileError,
  LinkError,
  async instantiate(source, imports) {
    if (source instanceof Module) return new Instance(source, imports);
    const module = new Module(source);
    return { module, instance: new Instance(module, imports) };
  },
  validate(bytes) {
    try {
      return !!new Module(bytes);
    } catch {
      return false;
    }
  },
};
