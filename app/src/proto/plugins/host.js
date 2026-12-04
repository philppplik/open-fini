// Figma plugins in the Proto Studio (docs/figma-plugins.md, ADR 0034 amendment B). Loaded on first use from the
// Plugins menu (commands/proto.js); nothing here is start-up code.
//
//   openPlugins(app, ws)                    the Plugins dialog: installed plugins, run, network access, remove, install
//   installFromFolder(app) / installFromZip(app) / runFromFolder(app, ws)   (development: run without installing)
//   runPlugin(app, ws, plugin, { command, dev }) / runLast(app, ws) / stopPlugin()
//
// Sandbox: the plugin's main code runs in a dedicated worker inside a hidden `sandbox="allow-scripts"` frame (opaque
// origin; the frame's policy allows no network, so the worker has none either; extensions/html.js ▸ MAIN_CSP and its
// relay are reused). The runtime (engine/proto/plugins/runtime.js) removes XMLHttpRequest, WebSocket, importScripts
// and the like before the plugin runs, and replaces fetch with a proxy that the bridge answers only for URLs the
// manifest allows and the user approved. The plugin's UI is a second sandboxed frame in a small floating window with
// its own policy (connect-src only the approved domains). Every batch of writes is one undo step "Plugin: <name>".
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { kvGet, kvSet, kvDelete } from "../../core/storage.js";
import { openDialog, confirmDialog } from "../../ui/dialogs.js";
import { pickFiles } from "../../ui/code/import.js";
import { buildMainDocument, scriptUrl } from "../../extensions/html.js";
import { figmaRuntime } from "../../engine/proto/plugins/runtime.js";
import { createBridge } from "../../engine/proto/plugins/bridge.js";
import { parseManifest, commandsOf, wantsNetwork, uiCsp, ManifestError } from "../../engine/proto/plugins/manifest.js";

const LIST_KEY = "proto.plugins";
const DATA_KEY = (id) => `proto.plugin.data.${id}`;
const LAST_KEY = "proto.plugins.last";
const MAX_FILE = 16 * 1048576;

// The worker's prelude: the runtime, the message wiring and __ofxBoot (called by the relay after the plugin's script
// defined self.__ofpMain). Globals the plugin must not have are removed before it runs.
export const RUNTIME_SRC = `const __ofpInWorker = typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope;
const __ofpPost = (m) => (__ofpInWorker ? self.postMessage(m) : parent.postMessage(m, "*"));
const __ofpRt = (${figmaRuntime.toString()})({ post: __ofpPost, setTimeout: (f, ms) => self.setTimeout(f, ms) });
self.figma = __ofpRt.figma;
self.__html__ = __OFX_CFG.html;
self.__uiFiles__ = __OFX_CFG.uiFiles;
self.addEventListener("message", (e) => { if (__ofpInWorker || e.source === parent) __ofpRt.receive(e.data); });
function __ofxBoot() {
  for (const k of ["XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "Worker", "SharedWorker", "BroadcastChannel", "WebTransport", "Request"]) {
    try { Object.defineProperty(self, k, { value: undefined, configurable: false, writable: false }); } catch (e) {}
  }
  try { Object.defineProperty(self, "fetch", { value: __ofpRt.fetch, configurable: false, writable: false }); } catch (e) { self.fetch = __ofpRt.fetch; }
  if (self.__ofxLoadError) {
    __ofpPost({ ofp: 1, t: "cmd", kind: "error", text: "The plugin's code could not be loaded: " + String(self.__ofxLoadError.message || self.__ofxLoadError) });
    __ofpPost({ ofp: 1, t: "cmd", kind: "close" });
    return;
  }
  __ofpRt.run(() => self.__ofpMain && self.__ofpMain());
}`;

let running = null; // { plugin, bridge, frame, win, off }

// ------------------------------------------------------------------------------------------------ storage

export async function listPlugins() {
  const v = await kvGet(LIST_KEY);
  return Array.isArray(v) ? v : [];
}
async function savePlugins(list) {
  await kvSet(LIST_KEY, list);
}
const storageFor = (id) => ({
  async get(k) {
    return (await kvGet(DATA_KEY(id)))?.[k];
  },
  async set(k, v) {
    const d = (await kvGet(DATA_KEY(id))) || {};
    d[k] = v;
    await kvSet(DATA_KEY(id), d);
  },
  async delete(k) {
    const d = (await kvGet(DATA_KEY(id))) || {};
    delete d[k];
    await kvSet(DATA_KEY(id), d);
  },
  async keys() {
    return Object.keys((await kvGet(DATA_KEY(id))) || {});
  },
});

// ------------------------------------------------------------------------------------------------ reading packages

/** A plugin from { path: bytes } (a folder or a ZIP): manifest.json at the top or in one folder. */
export function pluginFromFiles(files) {
  const names = Object.keys(files);
  const mpath = names.filter((p) => /(^|\/)manifest\.json$/.test(p)).sort((a, b) => a.split("/").length - b.split("/").length)[0];
  if (!mpath) throw new ManifestError(t("No manifest.json was found. Choose the folder (or ZIP) of a Figma plugin."));
  const base = mpath.slice(0, -"manifest.json".length);
  const text = (p) => {
    const b = files[base + p];
    if (!b) throw new ManifestError(t("The plugin file “{path}” is missing.", { path: p }));
    if (b.length > MAX_FILE) throw new ManifestError(t("The plugin file “{path}” is larger than 16 MB.", { path: p }));
    return new TextDecoder().decode(b);
  };
  const { manifest, warnings } = parseManifest(text("manifest.json"));
  const main = text(manifest.main);
  let html = "";
  const uiFiles = {};
  if (typeof manifest.ui === "string") html = text(manifest.ui);
  else if (manifest.ui) for (const [k, p] of Object.entries(manifest.ui)) uiFiles[k] = text(p);
  return { id: manifest.id, manifest, warnings, main, html, uiFiles, network: false, installed: Date.now() };
}

async function readPicked(files, directory) {
  const out = {};
  let total = 0;
  for (const f of files) {
    const path = directory && f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
    if (/(^|\/)(node_modules|\.git)(\/|$)/.test(path) || f.size > MAX_FILE) continue;
    if (!/(manifest\.json|\.js|\.html?|\.css)$/i.test(path)) continue;
    total += f.size;
    if (total > 64 * 1048576) break;
    out[path] = new Uint8Array(await f.arrayBuffer());
  }
  return out;
}

async function pickFolderPlugin() {
  const files = await pickFiles({ directory: true });
  if (!files.length) return null;
  return pluginFromFiles(await readPicked(files, true));
}

async function pickZipPlugin() {
  const [file] = await pickFiles({ accept: ".zip", multiple: false });
  if (!file) return null;
  const { safeUnzip } = await import("../../engine/proto/import/common.js");
  const files = safeUnzip(new Uint8Array(await file.arrayBuffer()), { want: (n) => /(manifest\.json|\.js|\.html?|\.css)$/i.test(n) && !/(^|\/)node_modules\//.test(n) });
  return pluginFromFiles(files);
}

async function confirmInstall(plugin) {
  const nets = wantsNetwork(plugin.manifest) ? plugin.manifest.networkAccess.allowedDomains.join(", ") : t("none");
  const warn = plugin.warnings.length ? `\n\n${plugin.warnings.join("\n")}` : "";
  return confirmDialog({
    title: N_("Install plugin?"),
    message: `${t("“{name}” is a Figma plugin. It runs in a sandbox and can change the open design; every change can be undone. Network access it asks for: {nets}.", { name: plugin.manifest.name, nets })}${warn}`,
    ok: N_("Install"),
  });
}

async function install(app, plugin) {
  if (!plugin || !(await confirmInstall(plugin))) return null;
  const list = (await listPlugins()).filter((p) => p.id !== plugin.id);
  list.push(plugin);
  await savePlugins(list);
  app.toast(t("Installed “{name}”. Run it from Plugins ▸ Plugins…", { name: plugin.manifest.name }), "success", 5000);
  return plugin;
}

const failed = (app) => (e) => app.toast(t("The plugin could not be read: {reason}", { reason: e.message }), "danger", 8000);
export const installFromFolder = (app) => pickFolderPlugin().then((p) => install(app, p)).catch(failed(app));
export const installFromZip = (app) => pickZipPlugin().then((p) => install(app, p)).catch(failed(app));
export const runFromFolder = (app, ws) =>
  pickFolderPlugin()
    .then((p) => p && runPlugin(app, ws, p, { dev: true }))
    .catch(failed(app));

// ------------------------------------------------------------------------------------------------ running

/** Stops the running plugin (its worker and UI frame are removed). */
export function stopPlugin() {
  if (!running) return;
  const r = running;
  running = null;
  r.off();
  r.frame.remove();
  r.win?.remove();
}
export const isRunning = () => !!running;

async function approveNetwork(app, plugin, dev) {
  if (!wantsNetwork(plugin.manifest)) return false;
  if (plugin.network) return true;
  const domains = [...plugin.manifest.networkAccess.allowedDomains, ...(dev ? plugin.manifest.networkAccess.devAllowedDomains : [])].join(", ");
  const why = plugin.manifest.networkAccess.reasoning ? `\n\n${t("The plugin says:")} ${plugin.manifest.networkAccess.reasoning}` : "";
  const ok = await confirmDialog({ title: N_("Allow network access?"), message: `${t("“{name}” wants to connect to: {domains}. Your design data could be sent there.", { name: plugin.manifest.name, domains })}${why}`, ok: N_("Allow"), cancel: N_("Don't Allow") });
  if (ok && !dev) {
    const list = await listPlugins();
    const p = list.find((x) => x.id === plugin.id);
    if (p) {
      p.network = true;
      await savePlugins(list);
    }
  }
  return !!ok;
}

/** The UI document: the plugin's HTML with its inline scripts as data: URLs (the app's policy blocks inline code). */
export function uiDocument(html, csp) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const body = String(html).replace(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi, (m, attrs, code) => (/\bsrc\s*=/i.test(attrs) ? m : `<script${attrs} src="${scriptUrl(code)}"></script>`));
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${esc(csp)}"></head><body>${body}</body></html>`;
}

function uiWindow(title, onClose) {
  const frame = h("iframe", { sandbox: "allow-scripts allow-forms", title, referrerpolicy: "no-referrer" });
  frame.style.cssText = "border:0;width:100%;height:100%;display:block;background:var(--of-bg-panel,#fff)";
  const close = h("button", { type: "button", "aria-label": t("Close Plugin"), title: t("Close Plugin") }, "×");
  close.style.cssText = "border:0;background:none;font-size:16px;cursor:pointer;color:inherit;padding:0 6px";
  close.addEventListener("click", onClose);
  const bar = h("div", {}, h("span", {}, title), close);
  bar.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:4px 8px;font:12px var(--of-font,system-ui);cursor:move;user-select:none;border-bottom:1px solid var(--of-border,#ddd)";
  const body = h("div", {}, frame);
  const win = h("div", { role: "dialog", "aria-label": title }, bar, body);
  win.style.cssText = "position:fixed;right:24px;top:96px;z-index:2500;display:flex;flex-direction:column;background:var(--of-bg-panel,#fff);color:var(--of-text,#222);border:1px solid var(--of-border,#ccc);border-radius:8px;box-shadow:0 8px 32px #0004;overflow:hidden";
  let drag = null;
  bar.addEventListener("pointerdown", (e) => {
    if (e.target === close) return;
    const r = win.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    bar.setPointerCapture(e.pointerId);
  });
  bar.addEventListener("pointermove", (e) => {
    if (!drag) return;
    win.style.left = `${Math.max(0, e.clientX - drag.dx)}px`;
    win.style.top = `${Math.max(0, e.clientY - drag.dy)}px`;
    win.style.right = "auto";
  });
  bar.addEventListener("pointerup", () => (drag = null));
  return { win, frame, body };
}

/** Runs a plugin on the active design. */
export async function runPlugin(app, ws, plugin, { command = "", dev = false } = {}) {
  if (!ws || ws.readOnly) return app.toast(t("Open an editable Proto design to run plugins."), "warning", 5000);
  stopPlugin();
  const approved = await approveNetwork(app, plugin, dev);
  if (!dev) await kvSet(LAST_KEY, { id: plugin.id, command });
  const name = plugin.manifest.name;
  const mainCode = `self.__ofpMain = function () {\n${plugin.main}\n};`;
  const doc = buildMainDocument({ config: { html: plugin.html || "", uiFiles: plugin.uiFiles || {} }, runtimeSrc: RUNTIME_SRC, mainCode });
  const frame = h("iframe", { sandbox: "allow-scripts", title: t("Plugin: {name}", { name }), "aria-hidden": "true", tabindex: "-1" });
  frame.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;border:0;visibility:hidden";
  let ui = null; // { win, frame }
  let ownChange = false;
  let timer = null;
  const relative = () => {
    const out = {};
    const m = ws.model();
    let n = 0;
    for (const node of Object.values(m.nodes)) {
      if (node.page !== ws.page || ++n > 20000) continue;
      const b = ws.box(node.id);
      if (!b) continue;
      const pb = node.parent ? ws.box(node.parent) : null;
      out[node.id] = { x: pb ? b.x - pb.x : b.x, y: pb ? b.y - pb.y : b.y, w: b.w, h: b.h, ax: b.x, ay: b.y };
    }
    return out;
  };
  const viewportOf = () => {
    const cam = ws.view.camera;
    const size = ws.view.size || { w: 1000, h: 800 };
    return { x: (size.w / 2 - cam.x) / cam.zoom, y: (size.h / 2 - cam.y) / cam.zoom, zoom: cam.zoom, w: size.w, h: size.h };
  };
  const toUi = (msg) => ui?.frame.contentWindow?.postMessage({ pluginMessage: msg, pluginId: plugin.id }, "*");
  const log = (level, text) => {
    if (level === "error") app.toast(t("Plugin “{name}”: {text}", { name, text }), "danger", 8000);
  };
  const bridge = createBridge({
    manifest: plugin.manifest,
    command,
    post: (m) => frame.contentWindow?.postMessage(m, "*"),
    getState: () => ({ model: ws.model(), page: ws.page, selection: ws.selection, boxes: relative(), viewport: viewportOf() }),
    apply: (ops, label) => {
      ownChange = true;
      try {
        ws.run({ op: "batch", ops }, label);
      } finally {
        ownChange = false;
      }
    },
    select: (ids) => ws.select(ids.filter((id) => ws.model().nodes[id])),
    setPage: (id) => ws.model().pages[id] && ws.setPage(id),
    viewport: ({ x, y, zoom }) => {
      const size = ws.view.size || { w: 1000, h: 800 };
      ws.view.setCamera({ x: size.w / 2 - x * zoom, y: size.h / 2 - y * zoom, zoom });
    },
    reveal: (ids) => ids[0] && ws.goTo(ids[0]),
    notify: (text, o) => app.toast(text, o.error ? "danger" : "primary", o.timeout),
    ui: {
      show({ html, width, height, visible, title }) {
        ui?.win.remove();
        ui = uiWindow(title || name, () => bridge.requestClose() || setTimeout(stopPlugin, 300));
        ui.body.style.cssText = `width:${width}px;height:${height}px`;
        ui.frame.srcdoc = uiDocument(html, uiCsp(plugin.manifest, approved));
        ui.win.style.display = visible ? "flex" : "none";
        document.body.append(ui.win);
        if (running) running.win = ui.win;
      },
      post: toUi,
      resize: (w, hh) => ui && (ui.body.style.cssText = `width:${w}px;height:${hh}px`),
      visible: (v) => ui && (ui.win.style.display = v ? "flex" : "none"),
      close: () => (ui?.win.remove(), (ui = null)),
    },
    storage: storageFor(plugin.id),
    fetch: async (url, init) => {
      const r = await fetch(url, { ...init, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
      const buf = new Uint8Array(await r.arrayBuffer());
      if (buf.length > 32 * 1048576) throw new Error("The response is larger than 32 MB.");
      const headers = {};
      r.headers.forEach((v, k) => (headers[k] = v));
      return { status: r.status, statusText: r.statusText, headers, body: buf };
    },
    network: { approved, dev },
    imageBytes: (id) => ws.model().media?.[id]?.bytes || null,
    close: (message) => {
      if (message) app.toast(message, "primary", 4000);
      setTimeout(() => running?.bridge === bridge && stopPlugin(), 50);
    },
    log,
  });
  const onMessage = (e) => {
    if (e.source === frame.contentWindow) {
      const d = e.data;
      if (d?.ofx === 1 && d.t === "log" && d.level === "error") return log("error", d.text);
      return bridge.receive(d);
    }
    if (ui && e.source === ui.frame.contentWindow && e.data && typeof e.data === "object" && "pluginMessage" in e.data) bridge.uiMessage(e.data.pluginMessage, "null");
  };
  window.addEventListener("message", onMessage);
  const offs = [
    ws.on("selection", () => bridge.changed({ selection: true })),
    ws.on("change", () => {
      if (ownChange) return;
      clearTimeout(timer);
      timer = setTimeout(() => bridge.changed({ document: true }), 100);
    }),
  ];
  running = {
    plugin,
    bridge,
    frame,
    win: null,
    off: () => {
      window.removeEventListener("message", onMessage);
      offs.forEach((o) => o?.());
      clearTimeout(timer);
      ui?.win.remove();
    },
  };
  frame.srcdoc = doc;
  document.body.append(frame);
  app.emit?.("commands");
  return bridge;
}

/** Plugins ▸ Run Last Plugin. */
export async function runLast(app, ws) {
  const last = await kvGet(LAST_KEY);
  const p = last && (await listPlugins()).find((x) => x.id === last.id);
  if (!p) return openPlugins(app, ws);
  return runPlugin(app, ws, p, { command: last.command || "" });
}

// ------------------------------------------------------------------------------------------------ the dialog

/** Plugins ▸ Plugins…: installed plugins with their commands, network access and removal; install buttons. */
export async function openPlugins(app, ws) {
  const list = h("div.of-plugins");
  list.style.cssText = "display:flex;flex-direction:column;gap:8px;max-height:50vh;overflow:auto";
  let close = () => {};
  const render = async () => {
    list.replaceChildren();
    const plugins = await listPlugins();
    if (!plugins.length) list.append(h("p.of-dialog__text", t("No plugins are installed. Install a Figma plugin from its folder (with manifest.json) or a ZIP file.")));
    for (const p of plugins) {
      const row = h("div");
      row.style.cssText = "border:1px solid var(--of-border,#ddd);border-radius:6px;padding:8px;display:flex;flex-direction:column;gap:6px";
      const head = h("div", {}, h("strong", {}, p.manifest.name), " ", h("span", {}, wantsNetwork(p.manifest) ? (p.network ? t("Network allowed") : t("Asks for network access")) : t("No network")));
      const cmds = h("div");
      cmds.style.cssText = "display:flex;flex-wrap:wrap;gap:6px";
      for (const c of commandsOf(p.manifest)) {
        const b = h("sl-button", { size: "small", variant: "primary" }, [...c.path, c.name].join(" ▸ ") || t("Run"));
        b.addEventListener("click", () => (close(), runPlugin(app, ws, p, { command: c.command })));
        cmds.append(b);
      }
      const remove = h("sl-button", { size: "small", variant: "default" }, t("Remove"));
      remove.addEventListener("click", async () => {
        if (!(await confirmDialog({ title: N_("Remove plugin?"), message: t("Remove “{name}” and its stored data?", { name: p.manifest.name }), ok: N_("Remove"), danger: true }))) return;
        await savePlugins((await listPlugins()).filter((x) => x.id !== p.id));
        await kvDelete(DATA_KEY(p.id));
        render();
      });
      cmds.append(remove);
      if (p.network) {
        const revoke = h("sl-button", { size: "small", variant: "default" }, t("Revoke Network Access"));
        revoke.addEventListener("click", async () => {
          const all = await listPlugins();
          const x = all.find((y) => y.id === p.id);
          if (x) x.network = false;
          await savePlugins(all);
          render();
        });
        cmds.append(revoke);
      }
      row.append(head, cmds);
      if (p.warnings?.length) row.append(h("small", {}, p.warnings.join(" ")));
      list.append(row);
    }
  };
  await render();
  const note = h("p.of-dialog__text", t("Figma plugins run in a sandbox on the open Proto design, with the part of Figma's plugin API OpenFini supports (Help: Figma plugins). Every change is one undo step."));
  const d = openDialog({
    title: N_("Plugins"),
    body: h("div", {}, note, list),
    width: 560,
    buttons: [
      { label: N_("Run from Folder (Development)…"), onClick: (c) => (c(), runFromFolder(app, ws)) },
      { label: N_("Install from ZIP…"), onClick: () => installFromZip(app).then(render) },
      { label: N_("Install from Folder…"), onClick: () => installFromFolder(app).then(render) },
      { label: N_("Close"), variant: "primary", onClick: (c) => c() },
    ],
  });
  close = d.close;
}
