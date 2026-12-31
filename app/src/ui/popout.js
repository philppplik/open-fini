// Pop-out windows runtime (lazy module): opens extra OpenFini windows, hands documents over, returns them, keeps
// shared preferences in sync. The pure parts (envelope, url params, registry) are in platform/popout.js.
//
// Public API
//   installWindowing(app)                      every window, once at boot: channel listener, prefs sync, recovery
//   bootPopout(app, params)                    popout window only: studio, document handoff, autosave namespace, close guard
//   popoutDoc(app, doc, { mode })              "move" (default) or "copy" a document into a new window
//   popoutStudio(app, studioId)                new window showing a studio (hands over the current doc if it belongs there)
//   newWindow(app)                             empty new window on the current studio
//   popoutCollab()                             opens or focuses the one Collaboration window (?popout=collab, ADR 0030)
//   returnToMain(app)                          send every document of this popout back to the main window
//   isPopoutWindow()                           true inside a pop-out
// Invariants: a document is only closed in the source window after the receiving window confirmed ("adopted");
// a failed handoff leaves the source untouched. Handoff envelopes live in IndexedDB under popout:<id> until adopted.
// See docs/multi-window.md.
import { tabStudio, restoreTabStudio } from "../core/tab-studio.js";
import { t } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { windowControls } from "../platform/window-controls.js";
import { CHANNEL, buildPopoutUrl, createPopoutRegistry, handoffKey, isMessage, makeEnvelope, newId, nextWindowLabel, parsePopoutParams, readEnvelope, sessionKey } from "../platform/popout.js";
import { WINDOW_LABEL, WINDOW_SIZE, WINDOW_STATE_KEY, placeWindow, windowFeatures } from "../collab/remote-ui.js";
import { kvDelete, kvGet, kvKeys, kvSet } from "../core/storage.js";
import { saveOfini, loadOfini } from "../core/ofini.js";
import { openEditsTaken } from "../core/open-edit.js";
import { hasStudio } from "../studios/registry.js";
import { confirmDialog } from "./dialogs.js";

const PREF_KEY = "openfini.prefs.v1";
const registry = createPopoutRegistry();
let channel = null;
let me = null; // params of this window when it is a pop-out
const waiters = new Set();

export const isPopoutWindow = () => !!me;
// the studio a document travels with: the one its tab remembers, else its natural one (core/tab-studio.js)
const docStudio = (doc) => tabStudio(doc) || "vector";
const post = (msg) => {
  try {
    channel?.postMessage(msg);
  } catch {
    /* closed */
  }
};
/** Resolves true when `type` for `id` arrives within `ms`. */
function waitFor(type, id, ms) {
  return new Promise((resolve) => {
    const w = { type, id, done: (v) => (waiters.delete(w), clearTimeout(t), resolve(v)) };
    const t = setTimeout(() => w.done(false), ms);
    waiters.add(w);
  });
}

// ------------------------------------------------------------------------------------------ opening windows

/** Opens the window; resolves true when it was created. Must run inside the user gesture for the web fallback. */
async function openWindow({ studio, doc, pid, size = { w: 1280, h: 840, minW: 720, minH: 480 } }) {
  const url = buildPopoutUrl(platform.isDesktop ? "index.html" : location.pathname, { studio, doc, pid });
  if (platform.isDesktop) {
    const W = window.__TAURI__?.webviewWindow?.WebviewWindow;
    if (!W) throw new Error("The Tauri window API is not available (app.withGlobalTauri).");
    // ask the desktop, not only the registry: a main window that was closed and opened again does not know the open ones
    const label = nextWindowLabel([...registry.labels(), ...(await window.__TAURI__.webviewWindow.getAllWebviewWindows()).map((w) => w.label)]);
    const mac = windowControls.mode === "overlay";
    const win = new W(label, { url, title: /* i18n-ignore: name and number */ `OpenFini (${Number(label.split("-")[1]) + 1})`, width: size.w, height: size.h, minWidth: size.minW, minHeight: size.minH, decorations: mac, ...(mac ? { titleBarStyle: "overlay", hiddenTitle: true } : {}) });
    await new Promise((resolve, reject) => {
      win.once("tauri://created", resolve);
      win.once("tauri://error", (e) => reject(new Error(typeof e.payload === "string" ? e.payload : "The window could not be created.")));
    });
    registry.add({ id: pid, label, studio });
    win.once("tauri://destroyed", () => registry.remove(pid));
    return true;
  }
  // Browsers cannot create frameless windows: a popup window with the browser's own chrome is the closest thing.
  const w = window.open(url, `openfini-${pid}`, `popup=yes,width=${size.w},height=${size.h}`);
  if (!w) return false;
  registry.add({ id: pid, label: null, studio });
  const t = setInterval(() => w.closed && (clearInterval(t), registry.remove(pid)), 2000);
  return true;
}

/** The visible screen areas in CSS px (desktop: every monitor; browsers only tell about the current screen). */
async function screenAreas() {
  if (platform.isDesktop) {
    try {
      const list = await window.__TAURI__.window.availableMonitors();
      return list.map((m) => {
        const f = m.scaleFactor || 1;
        return { x: m.position.x / f, y: m.position.y / f, w: m.size.width / f, h: m.size.height / f };
      });
    } catch {
      return [];
    }
  }
  const s = window.screen;
  return [{ x: s.availLeft ?? 0, y: s.availTop ?? 0, w: s.availWidth, h: s.availHeight }];
}

let collabWindow = null; // browsers: the Window of the Collaboration window

/**
 * Opens the Collaboration window (?popout=collab, ADR 0030), or brings the open one to the front: there is only ever
 * one (desktop: the fixed Tauri label "collab"; browsers: a named popup). It opens where it was last time when that
 * place is still on a screen. Resolves "opened", "focused" or null (the browser blocked it). Run it inside a user gesture.
 * `onClosed` runs when a window opened here is gone, also when it could not say goodbye itself.
 */
export async function popoutCollab({ onClosed = () => {} } = {}) {
  const url = buildPopoutUrl(platform.isDesktop ? "index.html" : location.pathname, { studio: "collab", pid: newId() });
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(WINDOW_STATE_KEY) || "null");
  } catch {
    /* storage blocked: default size, the system picks the place */
  }
  if (platform.isDesktop) {
    const W = window.__TAURI__?.webviewWindow?.WebviewWindow;
    if (!W) throw new Error("The Tauri window API is not available (app.withGlobalTauri).");
    const open = await W.getByLabel(WINDOW_LABEL).catch(() => null);
    if (open) {
      for (const step of ["unminimize", "show", "setFocus"]) await open[step]().catch(() => {});
      return "focused";
    }
    const place = placeWindow(stored, await screenAreas());
    const mac = windowControls.mode === "overlay";
    const win = new W(WINDOW_LABEL, { url, title: "OpenFini", width: place.w, height: place.h, ...(place.x !== undefined ? { x: place.x, y: place.y } : {}), minWidth: WINDOW_SIZE.minW, minHeight: WINDOW_SIZE.minH, decorations: mac, ...(mac ? { titleBarStyle: "overlay", hiddenTitle: true } : {}) });
    await new Promise((resolve, reject) => {
      win.once("tauri://created", resolve);
      win.once("tauri://error", (e) => reject(new Error(typeof e.payload === "string" ? e.payload : "The window could not be created.")));
    });
    win.once("tauri://destroyed", () => onClosed());
    return "opened";
  }
  if (collabWindow && !collabWindow.closed) {
    collabWindow.focus();
    return "focused";
  }
  // Browsers cannot create frameless windows: a popup window with the browser's own chrome is the closest thing.
  const w = window.open(url, "openfini-collab", windowFeatures(placeWindow(stored, await screenAreas())));
  collabWindow = w;
  if (!w) return null;
  const timer = setInterval(() => {
    if (!w.closed) return;
    clearInterval(timer);
    if (collabWindow !== w) return; // a newer window took over
    collabWindow = null;
    onClosed();
  }, 1500);
  return "opened";
}

/** Hands one document to a new window. mode "move" closes it here once the new window has it. */
export async function popoutDoc(app, doc, { mode = "move", studio } = {}) {
  if (!doc) return false;
  if (mode === "move" && !doc.saved && !(await confirmDialog({ title: "Move to new window", message: t("“{name}” has unsaved changes. They move with the document: the whole current state is handed over.", { name: doc.name }), ok: "Move" }))) return false;
  const id = newId();
  const pid = newId();
  const target = studio || docStudio(doc);
  let opened = false;
  try {
    opened = await openWindow({ studio: target, doc: id, pid }); // first: the web fallback needs the click's user gesture
  } catch (err) {
    app.toast(err.message, "danger", 6000);
    return false;
  }
  if (!opened) {
    app.toast(t("Your browser blocked the new window. Allow pop-ups for this site and try again."), "warning", 6000);
    return false;
  }
  try {
    await openEditsTaken(doc, { leaving: true });
    const bytes = await saveOfini(doc, { session: true }); // a folder on disk stays one in the other window
    await kvSet(handoffKey(id), makeEnvelope({ id, name: doc.name, studio: target, saved: doc.saved, path: doc.path, untrusted: !!doc.untrusted && !doc.scriptsOk, bytes, mode }));
    registry.attachDoc(pid, id);
  } catch (err) {
    app.toast(t("The document could not be handed over: {message}", { message: err.message }), "danger", 6000);
    return false;
  }
  if (!(await waitFor("adopted", id, 12000))) {
    await kvDelete(handoffKey(id));
    app.toast(t("The new window did not take the document. It stays here."), "warning", 5000);
    return false;
  }
  if (mode === "move") {
    app.closeDoc(doc);
    await saveSessionNow(app); // or this window, closed at once, would bring the document back a second time
  }
  return true;
}

export async function popoutStudio(app, studioId = app.studio) {
  if (!hasStudio(studioId)) return false;
  const doc = app.doc && (app.doc.studio === studioId || (studioId === "vector" && docStudio(app.doc) === "vector")) ? app.doc : null;
  if (doc) return popoutDoc(app, doc, { mode: "move", studio: studioId });
  return openEmpty(app, studioId);
}
export const newWindow = (app) => openEmpty(app, app.studio);

async function openEmpty(app, studio) {
  try {
    if (!(await openWindow({ studio, pid: newId() }))) app.toast(t("Your browser blocked the new window. Allow pop-ups for this site and try again."), "warning", 6000);
  } catch (err) {
    app.toast(err.message, "danger", 6000);
  }
}

// ------------------------------------------------------------------------------------------ receiving

async function readHandoff(id, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const env = readEnvelope(await kvGet(handoffKey(id)));
    if (env || Date.now() > end) return env;
    await new Promise((r) => setTimeout(r, 150));
  }
}

const reconnectFolder = async (app, doc) => doc.web?.settings.disk && (await import("./code/disk-folder.js")).reconnect(app, doc);

/** Writes the session of this window without waiting for the autosave timer. */
const saveSessionNow = (app) => app.prefs.autosave && app.autosaveNow?.();

/** Opens the document of handoff `id` in this window; confirms to the sender. */
async function adopt(app, id) {
  const env = await readHandoff(id);
  if (!env) return false;
  const doc = await loadOfini(env.bytes, { session: true });
  doc.name = env.name || doc.name;
  doc.path = env.path;
  doc.saved = env.saved;
  if (env.untrusted) doc.untrusted = true;
  await reconnectFolder(app, doc);
  restoreTabStudio(doc, env.studio); // the tab keeps the studio it was used in
  app.openDoc(doc);
  app.setStudio(docStudio(doc));
  requestAnimationFrame(() => app.cv?.fitPage());
  await saveSessionNow(app); // before the sender lets go
  await kvDelete(handoffKey(id));
  post({ type: "adopted", id });
  return true;
}

export async function bootPopout(app, params) {
  me = params;
  app.popout = params;
  app.sessionKey = sessionKey(params.id);
  document.documentElement.classList.add("is-popout");
  navigator.locks?.request(sessionKey(params.id), () => new Promise(() => {})).catch(() => {}); // held as long as the window lives
  if (params.studio && hasStudio(params.studio)) app.setStudio(params.studio);
  if (params.doc && !(await adopt(app, params.doc))) app.toast(t("The document for this window could not be found."), "warning", 6000);
  // closing: offer to return the documents to the main window; unsaved ones are also autosaved for recovery
  const normal = app.confirmQuit;
  app.confirmQuit = async () => {
    if (app.docs.length) {
      const r = await confirmDialog({ title: "Close window", message: "Send this window’s documents back to the main window?", ok: "Send back", extra: "Close without sending", cancel: "Cancel" });
      if (r === false) return false;
      if (r === true) {
        await returnToMain(app, { keepOpen: true });
        if (app.docs.length) return false; // nobody took them
      }
    }
    if (!(await normal?.())) return false;
    // nothing is unsaved here: a storage that does not answer must not keep the window open
    await Promise.race([kvDelete(app.sessionKey), new Promise((r) => setTimeout(r, 1500))]);
    return true;
  };
  window.addEventListener("beforeunload", (e) => {
    if (!platform.isDesktop && app.docs.some((d) => !d.saved)) e.preventDefault();
  });
  window.addEventListener("pagehide", () => post({ type: "closed", id: params.id }));
}

export async function returnToMain(app, { keepOpen = false } = {}) {
  if (!me) return app.toast(t("This is the main window."), "primary", 2000);
  for (const doc of [...app.docs]) {
    const id = newId();
    await openEditsTaken(doc, { leaving: true });
    await kvSet(handoffKey(id), makeEnvelope({ id, name: doc.name, studio: docStudio(doc), saved: doc.saved, path: doc.path, bytes: await saveOfini(doc, { session: true }), mode: "move" }));
    post({ type: "return", id });
    if (!(await waitFor("adopted", id, 4000))) {
      await kvDelete(handoffKey(id));
      app.toast(t("The main window did not answer. Keep this window open, or save the document."), "warning", 6000);
      return false;
    }
    app.closeDoc(doc);
  }
  if (!keepOpen) {
    await kvDelete(app.sessionKey);
    if (platform.isDesktop) windowControls.close();
    else window.close();
  }
  return true;
}

// ------------------------------------------------------------------------------------------ recovery

/** Main window: unsaved documents of pop-outs that vanished (crash, browser window closed) come back as tabs. */
export async function recoverPopouts(app, onlyId) {
  const keys = (await kvKeys()).filter((k) => k.startsWith("popout-session:") && (!onlyId || k === sessionKey(onlyId)));
  if (!keys.length) return 0;
  const live = new Set();
  const listen = (ev) => ev.data?.type === "pong" && live.add(ev.data.id);
  channel?.addEventListener("message", listen);
  post({ type: "ping" });
  await new Promise((r) => setTimeout(r, 500));
  channel?.removeEventListener("message", listen);
  // a window that is too busy to answer still holds its lock
  for (const l of (await navigator.locks?.query().catch(() => null))?.held || []) if (l.name.startsWith("popout-session:")) live.add(l.name.slice("popout-session:".length));
  let n = 0;
  for (const key of keys) {
    if (live.has(key.slice("popout-session:".length))) continue;
    const s = await kvGet(key);
    for (const e of s?.docs || []) {
      if (e.saved) continue; // already on disk or in the file the user saved
      try {
        const doc = await loadOfini(e.bytes, { session: true });
        doc.path = e.path;
        doc.saved = false;
        await reconnectFolder(app, doc);
        app.openDoc(doc, { activate: false });
        n++;
      } catch {
        /* corrupt entry */
      }
    }
    await kvDelete(key);
  }
  if (n) app.toast(t("Recovered {n, plural, one {# unsaved document} other {# unsaved documents}} from a closed window.", { n }), "success", 4000);
  return n;
}

// ------------------------------------------------------------------------------------------ shared preferences

/** localStorage is shared per origin: a change in one window updates the others (no write back, so no loops). */
function installPrefSync(app) {
  window.addEventListener("storage", (e) => {
    if (e.key !== PREF_KEY || app.safeMode || !e.newValue) return;
    let next;
    try {
      next = JSON.parse(e.newValue);
    } catch {
      return;
    }
    for (const k of Object.keys(next)) {
      if (JSON.stringify(next[k]) === JSON.stringify(app.prefs[k])) continue;
      app.prefs[k] = next[k];
      app.emit("prefs", k);
    }
    app.emit("render");
  });
}

export function installWindowing(app) {
  installPrefSync(app);
  // other windows ask this one for what only the main window may do (platform/native-door.js)
  if (platform.isDesktop && new URLSearchParams(location.search).get("popout") === null) import("../platform/native-door.js").then((m) => m.serveDoor(app));
  if (typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (ev) => {
    const m = ev.data;
    if (!isMessage(m)) return;
    for (const w of [...waiters]) if (w.type === m.type && w.id === m.id) w.done(true);
    if (m.type === "ping" && me) post({ type: "pong", id: me.id });
    if (m.type === "return" && !me) adopt(app, m.id).catch((err) => app.toast(t("A returned document could not be opened: {message}", { message: err.message }), "danger", 5000));
    if (m.type === "closed" && !me) setTimeout(() => recoverPopouts(app, m.id), 800);
  };
}

export { parsePopoutParams };
