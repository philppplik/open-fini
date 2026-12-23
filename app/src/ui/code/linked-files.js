// A single web page opened as one file, with the files it loads (ADR 0040; docs/code-studio.md ▸ "A single page and its
// linked files"): styles, scripts, images and fonts next to the page, above it, or on the web, and what those load in
// turn. The preview asks for them while it builds the page (engine/web/preview.js, `files.resolve`), they are read once and
// the page is built again. They are shown read-only under the Explorer's tree and are never part of the document.
//
// Public API
//   isSinglePage(ws)              does this workspace show one page opened from a file?
//   new LinkedFiles({ page, project, readLocal, readWeb, onload })   pure logic, tested
//     .source                     file source for buildPreview
//     .list                       [{ key, state: "loading" | "ok" | "failed", web, size, reason }]
//   linkFiles(ws)                 wires it to the workspace: ws.linked
//
// Rules
//   * Local files: only in the desktop app, only through src-tauri/src/linked.rs, which checks that the page (or a
//     stylesheet it loaded) really names the file, and asks before it leaves the folder of the page.
//   * Web files: https only, also after redirects; no cookies, no credentials, no referrer; limits for size and number.
//   * What is loaded runs nowhere but in the sandboxed preview, and scripts only once the person enabled them there.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { mimeOf, resolveRef, isTextPath } from "../../engine/web/index.js";
import { formatBytes } from "../../core/util.js";
import { openDialog } from "../dialogs.js";
import { fileIcon } from "./util.js";

export const WEB_LIMITS = { file: 10 * 1048576, total: 50 * 1048576, files: 200, redirects: 5 };

const isWeb = (key) => key.startsWith("https://");
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export class LinkedFiles {
  constructor({ page, project, readLocal = null, readWeb = null, onload = () => {} }) {
    Object.assign(this, { page, project, readLocal, readWeb, onload });
    this.map = new Map();
    this.running = 0;
    this.source = {
      list: project.list,
      resolve: (from, ref) => this.resolve(from, ref),
      readText: (p) => {
        const f = this.map.get(p);
        return f ? (f.state === "ok" ? (f.text ??= new TextDecoder().decode(f.bytes)) : null) : project.readText(p);
      },
      readBytes: (p) => {
        const f = this.map.get(p);
        return f ? (f.state === "ok" ? f.bytes : null) : project.readBytes(p);
      },
      mimeOf: (p) => this.map.get(p)?.mime || mimeOf(p),
    };
  }

  get list() {
    return [...this.map.values()];
  }

  /**
   * Where a reference in `from` leads: { path, query, hash } like resolveRef; null leaves the reference as it is (another
   * address, or a file that is still on its way).
   */
  resolve(from, ref) {
    const raw = String(ref ?? "").trim();
    if (!raw || raw.startsWith("#")) return null;
    const hash = /#.*$/.exec(raw)?.[0] || "";
    if (isWeb(from) || raw.startsWith("//") || SCHEME.test(raw)) {
      let url;
      try {
        url = new URL(raw, isWeb(from) ? from : "https://x.invalid/");
      } catch {
        return null;
      }
      if (url.protocol !== "https:" || !this.readWeb || url.username || url.password) return null;
      url.hash = "";
      const f = this.#want(url.href, () => this.readWeb(url.href), true);
      return f.state === "ok" ? { path: f.key, query: "", hash } : null;
    }
    const inside = resolveRef(from, raw);
    if (!inside) return null;
    // the page's own file first
    if (!this.map.has(from) && this.project.list().includes(inside.path) && !/^(\.\.\/)/.test(raw)) return inside;
    const key = localKey(from === this.page ? "" : from, raw);
    if (!key || !this.readLocal) return inside;
    const parent = this.map.get(from);
    const f = this.#want(key, () => this.readLocal(from === this.page ? "" : parent?.id || from, raw), false);
    if (f.state === "loading") return null;
    return { path: f.key, query: inside.query, hash: inside.hash };
  }

  #want(key, read, web) {
    let f = this.map.get(key);
    if (f) return f;
    this.map.set(key, (f = { key, web, state: "loading", size: 0, reason: "" }));
    this.running++;
    read()
      .then(({ bytes, mime, id }) => Object.assign(f, { state: "ok", bytes, size: bytes.length, mime, id: id || key }))
      .catch((err) => Object.assign(f, { state: "failed", reason: String(err?.message || err) }))
      .finally(() => {
        this.running--;
        this.onload(f);
      });
    return f;
  }

  /** Tries everything again that failed (the page was saved, or a folder was allowed). */
  retry() {
    for (const f of this.list) if (f.state === "failed") this.map.delete(f.key);
  }
}

/** The path of a local reference as seen from the page's folder: "css/a.css", "../shared/x.js". `from`: "" for the page. */
export function localKey(from, ref) {
  let path = ref.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep the raw text */
  }
  if (!path || path.endsWith("/")) return null;
  const at = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const p of path.split("/")) {
    if (!p || p === ".") continue;
    if (p !== "..") at.push(p);
    else if (!at.length || at.at(-1) === "..") at.push("..");
    else at.pop();
  }
  return at.join("/") || null;
}

/** A reader for web files: https on every hop, limits, nothing sent but the address. */
export function webReader({ native = null, limits = WEB_LIMITS, fetcher = (...a) => globalThis.fetch(...a) } = {}) {
  let files = 0;
  let total = 0;
  return async (address) => {
    if (++files > limits.files || total > limits.total) throw new Error(t("The page loads more files than OpenFini reads for one page."));
    let url = address;
    let res;
    for (let hop = 0; ; hop++) {
      if (!url.startsWith("https://")) throw new Error(t("The address leads to a page without https."));
      res = native ? await native(url, {}, { maxBytes: limits.file, timeoutMs: 20000 }) : await fetcher(url, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "follow", signal: AbortSignal.timeout(20000) });
      const to = native && res.status >= 300 && res.status < 400 && res.headers.get("location");
      if (!to) break;
      if (hop >= limits.redirects) throw new Error(t("The address redirects too often."));
      url = new URL(to, url).href;
    }
    if (!native && res.url && !res.url.startsWith("https://")) throw new Error(t("The address leads to a page without https."));
    if (!res.ok) throw new Error(t("The server answered with error {status}.", { status: res.status }));
    const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (mime === "text/html") throw new Error(t("The address is a web page, not a file a page loads."));
    const tooLarge = () => new Error(t("The file is larger than {n} MB.", { n: Math.round(limits.file / 1048576) }));
    if (res.truncated || Number(res.headers.get("content-length")) > limits.file) throw tooLarge();
    const bytes = await capped(res, limits.file, tooLarge);
    total += bytes.length;
    return { bytes, mime: mime && mime !== "application/octet-stream" ? mime : mimeOf(new URL(url).pathname) };
  };
}

async function capped(res, max, error) {
  if (!res.body?.getReader) {
    const all = new Uint8Array(await res.arrayBuffer());
    if (all.length > max) throw error();
    return all;
  }
  const reader = res.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((n += value.length) > max) {
      reader.cancel().catch(() => {});
      throw error();
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
}

// ------------------------------------------------------------------ in the studio

export const isSinglePage = (ws) => ws.web.settings.kind === "site" && ws.doc?.source?.kind === "text";

/** Reads local files for a page through the desktop app; the native side asks and checks. Null in browsers. */
async function localReader(path) {
  const { programsAvailable, call } = await import("../../platform/programs.js");
  if (!path || !programsAvailable()) return null;
  const { unframe } = await import("../../platform/disk-native.js");
  let id = null;
  const locale = document.documentElement.lang || "en";
  const say = (err) => {
    throw new Error(String(err?.message ?? err).replace(/^outside: /, ""));
  };
  return {
    close: () => id?.then((x) => call("linked_close", { id: x })).catch(() => {}),
    again: () => (id = null),
    read: async (from, reference) => {
      id ||= call("linked_open", { path });
      const { header, bytes } = unframe(await call("linked_read", { id: await id.catch(say), from, reference, locale }).catch(say));
      return { bytes, id: header.key };
    },
  };
}

export async function linkFiles(ws) {
  const { app, web } = ws;
  if (app.prefs.codeLinkedFiles === false) return;
  const local = await localReader(ws.doc.source.path || web.settings.sourcePath);
  const { nativeWebAvailable, nativeFetch } = await import("../../vibe/native-web.js");
  const online = app.prefs.codeLinkedWeb !== false && !app.network?.offline;
  let timer = 0;
  const linked = new LinkedFiles({
    page: web.entry,
    project: web.source,
    readLocal: local?.read,
    readWeb: online ? webReader({ native: nativeWebAvailable() ? nativeFetch : null }) : null,
    onload: () => {
      clearTimeout(timer);
      timer = setTimeout(() => (ws.preview.rebuild(), ws.explorer.render()), linked.running ? 250 : 40);
    },
  });
  ws.linked = linked;
  linked.render = (list) => renderList(ws, linked, list, !!local);
  linked.dispose = () => (clearTimeout(timer), local?.close(), offSaved?.());
  // a reference typed into the page counts once it is in the file
  const offSaved = app.on("saved", () => {
    if (app.doc !== ws.doc || !linked.list.some((f) => f.state === "failed" && !f.web)) return;
    local?.again();
    linked.retry();
    ws.preview.rebuild();
  });
  ws.preview.rebuild();
}

let closed = false; // the list folds together for the session

function renderList(ws, linked, el, hasLocal) {
  // files next to the page that a browser cannot read
  const missing = hasLocal ? [] : (ws.preview?.last?.diagnostics || []).filter((d) => d.code === "preview/missing-file");
  const files = linked.list.sort((a, b) => a.web - b.web || (a.key < b.key ? -1 : 1));
  if (!files.length && !missing.length) return;
  const head = h("button.of-linked__head", { type: "button", "aria-expanded": String(!closed), title: t("The page loads these files. They are shown in the preview and cannot be edited here.") }, h("sl-icon", { name: closed ? "chevron-right" : "chevron-down", "aria-hidden": "true" }), t("Linked files"), h("span.of-badge", String(files.length)));
  head.addEventListener("click", () => ((closed = !closed), ws.explorer.render()));
  el.append(head);
  if (closed) return;
  for (const f of files) {
    const name = f.web ? decodeURI(new URL(f.key).pathname.split("/").pop() || new URL(f.key).host) : f.key;
    const row = h("button.of-tree__row.of-linked", { type: "button", class: f.state === "failed" ? "failed" : "", title: f.reason ? `${f.key}\n${f.reason}` : f.key }, h("span.of-tree__chev"), fileIcon(f.web ? new URL(f.key).pathname : f.key), h("span.of-tree__name", name), h("small", f.state === "loading" ? "…" : f.state === "failed" ? t("not loaded") : f.web ? new URL(f.key).host : ""));
    row.addEventListener("click", () => view(ws, f, name));
    el.append(row);
  }
  if (missing.length) {
    const open = h("button.of-btn.of-btn--sm", { type: "button" }, t("Open the folder…"));
    open.addEventListener("click", async () => (await import("../open-folder.js")).openFolderDialog(ws.app));
    el.append(h("div.of-linked__note", h("span", t("{n, plural, one {# file next to this page is not loaded: OpenFini only knows the page here, not its folder.} other {# files next to this page are not loaded: OpenFini only knows the page here, not its folder.}}", { n: new Set(missing.map((d) => d.message)).size })), open));
  }
}

function view(ws, f, name) {
  if (f.state === "loading") return;
  let body;
  let url = null;
  if (f.state === "failed") body = h("p", f.reason);
  else if (/^image\//.test(f.mime || mimeOf(f.key))) {
    url = URL.createObjectURL(new Blob([f.bytes], { type: f.mime || mimeOf(f.key) }));
    body = h("img", { src: url, alt: name, style: { maxWidth: "100%" } });
  } else if (isTextPath(f.web ? new URL(f.key).pathname : f.key) || /^text\/|javascript|json/.test(f.mime || "")) body = h("pre.of-linked__text", new TextDecoder().decode(f.bytes.subarray(0, 500000)));
  else body = h("p.of-hint", t("No preview for this file type."));
  openDialog({
    title: name,
    body: h("div", h("p.of-hint", { style: { overflowWrap: "anywhere" } }, `${f.key}${f.size ? ` · ${formatBytes(f.size)}` : ""} · ${t("read-only")}`), body),
    width: 760,
    onClose: () => url && URL.revokeObjectURL(url),
    buttons: [
      ...(f.web ? [] : [{ label: t("Open the folder…"), onClick: async (close) => (close(), (await import("../open-folder.js")).openFolderDialog(ws.app)) }]),
      { label: "Close", variant: "primary", onClick: (close) => close() },
    ],
  });
}
