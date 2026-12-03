// Runs a Figma plugin in Node the way the app does, minus the browser: the runtime (engine/proto/plugins/runtime.js)
// and the plugin code run in a separate vm context without network globals; messages pass through structured
// clones and a task boundary to the bridge (bridge.js), which applies batches to an in-memory design.
import vm from "node:vm";
import { figmaRuntime } from "../../../app/src/engine/proto/plugins/runtime.js";
import { createBridge } from "../../../app/src/engine/proto/plugins/bridge.js";
import { parseManifest } from "../../../app/src/engine/proto/plugins/manifest.js";
import { applyAll } from "../../../app/src/engine/proto/ops.js";

/**
 * @param {string} code plugin main code
 * @param {{ model: object, page?: string, selection?: string[], manifest?: object, html?: string, fetch?: Function, network?: object, storage?: Map }} o
 */
export function startPlugin(code, { model, page = Object.keys(model.pages)[0], selection = [], manifest = { name: "Test", id: "test", api: "1.0.0", main: "code.js" }, html = "", fetch = null, network = { approved: false }, storage = new Map(), command = "" } = {}) {
  const { manifest: mf } = parseManifest(manifest);
  const state = { model, page, selection, steps: [], notes: [], errors: [], ui: { shown: null, posted: [], closed: false }, closed: null };
  let rt;
  let resolveClose;
  const done = new Promise((r) => (resolveClose = r));
  const toRuntime = (m) => setImmediate(() => rt.receive(structuredClone(m)));
  const bridge = createBridge({
    manifest: mf,
    command,
    post: toRuntime,
    getState: () => ({ model: state.model, page: state.page, selection: state.selection }),
    apply: (ops, label) => {
      state.model = applyAll(state.model, ops).model;
      state.steps.push({ label, ops });
    },
    select: (ids) => (state.selection = ids),
    setPage: (id) => (state.page = id),
    notify: (text, o) => state.notes.push({ text, ...o }),
    ui: {
      show: (o) => (state.ui.shown = o),
      post: (msg) => state.ui.posted.push(msg),
      close: () => (state.ui.closed = true),
    },
    storage: {
      get: async (k) => storage.get(k),
      set: async (k, v) => void storage.set(k, v),
      delete: async (k) => void storage.delete(k),
      keys: async () => [...storage.keys()],
    },
    fetch,
    network,
    close: (message) => {
      state.closed = message;
      resolveClose(state);
    },
    log: (level, text) => state.errors.push(text),
  });
  // the sandbox: a fresh realm with timers and text codecs, no fetch, XHR, WebSocket, require or process
  const ctx = vm.createContext({ setTimeout, clearTimeout, TextEncoder, TextDecoder, btoa, atob, console: { log() {}, warn() {}, error: (e) => state.errors.push(String(e?.message || e)) } });
  const make = vm.runInContext(`(${figmaRuntime.toString()})`, ctx);
  rt = make({ post: (m) => setImmediate(() => bridge.receive(structuredClone(m))), setTimeout, console: ctx.console });
  ctx.figma = rt.figma;
  ctx.__html__ = html;
  ctx.fetch = rt.fetch;
  const main = vm.runInContext(`(function () {\n${code}\n})`, ctx);
  rt.run(() => main());
  return { state, done, bridge, rt, ctx };
}

/** Runs a plugin until it closes (or fails the test after `ms`). */
export async function runPlugin(code, o) {
  const p = startPlugin(code, o);
  let timer;
  const timeout = new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(`the plugin did not close; errors: ${p.state.errors.join("; ")}`)), o?.ms || 3000)));
  try {
    return await Promise.race([p.done, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export const tick = (n = 5) => new Promise((r) => {
  let k = 0;
  const step = () => (++k >= n ? r() : setTimeout(step, 0));
  setTimeout(step, 0);
});
