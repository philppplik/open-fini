// The host side of a running Figma plugin (docs/figma-plugins.md). Pure: everything that touches the app (the design,
// the UI frame, storage, the network) comes in as callbacks, so Node tests run plugins with the same code.
//
//   const b = createBridge({ manifest, post, getState, apply, select, setPage, viewport, notify, ui, storage, fetch, close, log })
//   b.receive(msg)        a message from the plugin runtime (runtime.js); every message is untrusted
//   b.changed(events)     the design, selection or page changed outside the plugin: sends a fresh snapshot
//   b.uiMessage(msg)      a pluginMessage from the plugin's UI frame
//   b.requestClose()      the user closed the plugin
//
// Rules enforced here, whatever the plugin sends:
//   * only the operations in PLUGIN_OPS, at most LIMITS.ops per batch; a batch is ONE undo step ("Plugin: <name>")
//     and the engine validates it (a refused batch changes nothing and the plugin is told why);
//   * network requests only to URLs the manifest allows AND the user approved (allowedUrl), with size limits;
//   * client storage per plugin, LIMITS.storage bytes in all; UI HTML, notifications and messages are size-limited.
import { allowedUrl } from "./manifest.js";

export const PLUGIN_OPS = Object.freeze(["node.create", "node.update", "node.move", "node.delete", "node.wrap", "node.bind", "page.create", "page.update", "page.delete", "instance.create", "instance.set", "instance.swap", "instance.detach", "component.create", "component.combine", "prop.define", "collection.create", "collection.update", "collection.delete", "mode.create", "mode.update", "mode.delete", "var.create", "var.update", "var.delete", "style.create", "style.update", "style.delete", "style.apply", "media.put"]);
export const LIMITS = Object.freeze({ ops: 20000, message: 8 * 1048576, html: 8 * 1048576, storage: 5 * 1048576, fetchBody: 32 * 1048576, notify: 500 });

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Approximate size of a structured-clone value (bytes). */
export function sizeOf(v, budget = Infinity) {
  let n = 0;
  const seen = new Set();
  const walk = (x) => {
    if (n > budget) return;
    if (x == null || typeof x === "boolean" || typeof x === "number") n += 8;
    else if (typeof x === "string") n += x.length * 2;
    else if (x instanceof Uint8Array) n += x.length;
    else if (typeof x === "object") {
      if (seen.has(x)) return;
      seen.add(x);
      for (const [k, v] of Object.entries(x)) {
        n += k.length * 2;
        walk(v);
      }
    }
  };
  walk(v);
  return n;
}

/** The model as the plugin sees it: everything but media bytes. */
export function snapshotOf({ model, page, selection, boxes = {}, viewport = null }) {
  const { media, ...rest } = model;
  return { model: rest, page, selection: [...(selection || [])], boxes, viewport };
}

/**
 * @param {object} o
 * @param {object} o.manifest parsed manifest (manifest.js)
 * @param {(msg: object) => void} o.post to the runtime
 * @param {() => { model, page, selection, boxes?, viewport? }} o.getState
 * @param {(ops: object[], label: string) => void} o.apply applies one batch as one undo step; throws when refused
 */
export function createBridge({ manifest, post, getState, apply, select = () => {}, setPage = () => {}, viewport = () => {}, reveal = () => {}, notify = () => {}, ui = {}, storage = null, fetch: doFetch = null, network = { approved: false, dev: false }, close = () => {}, log = () => {}, command = "", imageBytes = () => null } = {}) {
  let closed = false;
  const label = `Plugin: ${manifest.name}`;
  const snap = () => snapshotOf(getState());
  const send = (m) => !closed && post({ ofp: 1, ...m });
  const reply = (id, ok, value, error) => send({ t: "reply", id, ok, ...(ok ? { value } : { error: String(error?.message || error || "Failed.") }) });

  function runAfter(cmds) {
    for (const c of Array.isArray(cmds) ? cmds.slice(0, 100) : []) {
      if (!isObj(c)) continue;
      if (c.kind === "select" && Array.isArray(c.ids)) select(c.ids.filter((x) => typeof x === "string").slice(0, 50000));
      else if (c.kind === "page" && typeof c.id === "string") setPage(c.id);
      else if (c.kind === "viewport") viewport({ x: +c.x || 0, y: +c.y || 0, zoom: +c.zoom || 1 });
      else if (c.kind === "reveal" && Array.isArray(c.ids)) reveal(c.ids.filter((x) => typeof x === "string").slice(0, 1000));
    }
  }

  function onOps(m) {
    const ops = Array.isArray(m.ops) ? m.ops : [];
    let error = null;
    if (ops.length > LIMITS.ops) error = `A plugin batch may hold at most ${LIMITS.ops} changes.`;
    else if (ops.some((o) => !isObj(o) || !PLUGIN_OPS.includes(o.op))) error = `Plugins cannot run “${ops.find((o) => !isObj(o) || !PLUGIN_OPS.includes(o.op))?.op}”.`;
    if (!error && ops.length) {
      try {
        apply(ops, label);
      } catch (e) {
        error = e?.message || String(e);
      }
    }
    if (error) log("error", error);
    if (!error || ops.length) runAfter(m.after);
    send({ t: "ack", seq: m.seq, ok: !error, ...(error ? { error } : {}), snapshot: snap() });
  }

  async function onReq(m) {
    const id = m.id;
    try {
      switch (m.kind) {
        case "storage.get":
          return reply(id, true, storage ? await storage.get(String(m.key)) : undefined);
        case "storage.set": {
          if (!storage) throw new Error("Client storage is not available.");
          const keys = await storage.keys();
          let total = sizeOf(m.value);
          for (const k of keys) if (k !== m.key) total += sizeOf(await storage.get(k));
          if (total > LIMITS.storage) throw new Error("Client storage is limited to 5 MB per plugin.");
          await storage.set(String(m.key), m.value);
          return reply(id, true, undefined);
        }
        case "storage.delete":
          if (storage) await storage.delete(String(m.key));
          return reply(id, true, undefined);
        case "storage.keys":
          return reply(id, true, storage ? await storage.keys() : []);
        case "fetch": {
          if (!doFetch) throw new Error("Network access is not available.");
          if (!allowedUrl(m.url, manifest, network)) throw new Error(network.approved ? `The plugin's manifest does not allow ${safeOrigin(m.url)}.` : "Network access was not allowed for this plugin.");
          if (m.body != null && sizeOf(m.body) > LIMITS.fetchBody) throw new Error("The request body is too large.");
          const r = await doFetch(String(m.url), { method: /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(m.method) ? m.method : "GET", headers: isObj(m.headers) ? m.headers : {}, body: m.body ?? undefined });
          return reply(id, true, r);
        }
        case "image.bytes":
          return reply(id, true, imageBytes(String(m.id)));
        default:
          throw new Error(`Unknown request “${String(m.kind).slice(0, 40)}”.`);
      }
    } catch (e) {
      return reply(id, false, null, e);
    }
  }

  function onCmd(m) {
    switch (m.kind) {
      case "notify":
        return notify(String(m.text || "").slice(0, LIMITS.notify), { error: !!m.error, timeout: Math.max(500, Math.min(60000, +m.timeout || 3000)) });
      case "ui.show":
        if (String(m.html || "").length > LIMITS.html) return log("error", "The plugin's UI is larger than 8 MB.");
        return ui.show?.({ html: String(m.html || ""), width: clampSize(m.width, 300), height: clampSize(m.height, 200), visible: m.visible !== false, title: String(m.title || "").slice(0, 100) });
      case "ui.post":
        return ui.post?.(m.msg);
      case "ui.resize":
        return ui.resize?.(clampSize(m.width, 300), clampSize(m.height, 200));
      case "ui.visible":
        return ui.visible?.(!!m.visible);
      case "ui.close":
        return ui.close?.();
      case "error":
        return log("error", String(m.text || "").slice(0, 1000));
      case "close":
        return finish(String(m.message || ""));
      default:
        return undefined;
    }
  }

  function finish(message) {
    if (closed) return;
    closed = true;
    ui.close?.();
    close(message);
  }

  return {
    label,
    get closed() {
      return closed;
    },
    start() {
      send({ t: "init", snapshot: snap(), command, pluginId: manifest.id });
    },
    receive(m) {
      if (closed || !isObj(m) || m.ofp !== 1) return;
      if (sizeOf(m, LIMITS.message + 1) > LIMITS.message && m.t !== "ops") return log("error", "A plugin message was too large and was ignored.");
      if (m.t === "hello") return send({ t: "init", snapshot: snap(), command, pluginId: manifest.id });
      if (m.t === "ops") return onOps(m);
      if (m.t === "req") return void onReq(m);
      if (m.t === "cmd") return onCmd(m);
      return undefined;
    },
    changed({ selection = false, page = false, document = false } = {}) {
      if (closed) return;
      send({ t: "snapshot", snapshot: snap(), changed: !!document, ...(selection ? { selection: true } : {}), ...(page ? { page: true } : {}) });
    },
    uiMessage(msg, origin = "null") {
      if (closed) return;
      if (sizeOf(msg, LIMITS.message + 1) > LIMITS.message) return log("error", "A UI message was too large and was ignored.");
      send({ t: "ui", msg, origin });
    },
    requestClose() {
      if (closed) return;
      send({ t: "close" });
    },
    /** Ends the plugin now (the host terminates the worker). */
    kill(message = "") {
      finish(message);
    },
  };
}

const clampSize = (v, d) => Math.max(50, Math.min(4000, Math.round(+v || d)));
function safeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "this address";
  }
}
