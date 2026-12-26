// The Proto prototype player (docs/concepts/proto-studio.md §6.2, docs/proto-studio.md ▸ Prototypes, task T9): plays a
// design's interactions in the app (a full-window layer above the studio) or in a window of its own (a native window on
// the desktop, a browser window or tab otherwise, through ui/docking/windows.js: the player stays one object in the
// main window and only its element moves, so it keeps reading the live design).
//
//   openPlayer(ws, { flow?, start?, window?, follow? }) → player     ws: the workspace (proto/workspace.js)
//     player: { el, state, following, restart(), back(), setFlow(id), show({ frame, ov }), toggleDevice(), toggleHints(),
//               popOut(), close() }
//   followPresenter(ws, play | null)   shows what a presenter in a live room shows (null closes a following player)
//
// The rendering, input and effects are player/core.js (shared with the exported prototype file, player/standalone.js);
// this module adds the app's toolbar (flow picker, back, restart, device frame, hotspot hints, open in window, close),
// the device frame and scaling, the player's own keys and the live-room presence (ws.emitPlayer).
// Keys: R restart, ← → previous and next flow, Backspace back, Escape closes the in-app player (after the prototype's
// own key interactions had their turn). A click that hits no interaction flashes the hotspots.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { pageList } from "../../engine/proto/tree.js";
import { field } from "../../engine/proto/schema.js";
import { initialState, canBack } from "./state.js";
import { createPlayerCore } from "./core.js";
import { meshDataUrl } from "../../engine/paint/mesh-image.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const PREF_DEVICE = "protoPlayerDevice";
const PREF_HINTS = "protoPlayerHints";

/** Every flow of the design: [{ id, name, start, page }]. */
export function allFlows(model) {
  const out = [];
  for (const p of pageList(model)) for (const f of Array.isArray(p.flows) ? p.flows : []) if (isObj(f) && model.nodes[f.start]) out.push({ ...f, page: p.id, pageName: p.name });
  return out;
}

/** The kind of device frame for a screen size: phone, tablet, watch or desktop. */
export function deviceOf(w, h) {
  const short = Math.min(w, h);
  if (short <= 220) return "watch";
  if (short <= 500) return "phone";
  if (short <= 1100 && Math.max(w, h) <= 1400) return "tablet";
  return "desktop";
}

/** What a player shows, for the live-room presence: { frame, ov: [{ id, pos, dim? }], flow? }, or null. */
export function playPresence(state) {
  if (!state?.frame) return null;
  const p = { frame: state.frame, ov: state.overlays.slice(-8).map((o) => ({ id: o.id, pos: o.pos || "center", ...(typeof o.dim === "string" ? { dim: o.dim } : {}) })) };
  if (state.flow) p.flow = state.flow;
  return p;
}

function mediaUrls() {
  const urls = new WeakMap();
  const all = [];
  return {
    url(_id, media) {
      const bytes = media?.bytes;
      if (!bytes || typeof Blob === "undefined") return "";
      let u = urls.get(bytes);
      if (!u) {
        u = URL.createObjectURL(new Blob([bytes], { type: media.mime || "application/octet-stream" }));
        urls.set(bytes, u);
        all.push(u);
      }
      return u;
    },
    release: () => all.splice(0).forEach((u) => URL.revokeObjectURL(u)),
  };
}

let current = null;
let dismissed = false; // a following player was closed by its viewer (followPresenter)
let closingForPresenter = false;

/**
 * Opens the player (one at a time; opening again restarts it with the new flow).
 * @param {object} ws the Proto workspace
 * @param {{ flow?: string|null, start?: string|null, window?: boolean, follow?: object }} [o]
 */
export function openPlayer(ws, o = {}) {
  current?.close();
  const app = ws.app;
  const model = () => ws.model();
  const media = mediaUrls();
  const flows = () => allFlows(model());
  const flowById = (id) => flows().find((f) => f.id === id) || null;
  let flow = o.flow ? flowById(o.flow) : null;
  if (o.follow?.frame) o = { ...o, start: o.follow.frame };
  if (!flow && !o.start) {
    // the selection's frame, else the current page's first flow, else the page's first frame
    const sel = ws.selection?.[0];
    const top = sel ? topFrame(model(), sel) : null;
    if (top) o = { ...o, start: top };
    else flow = flows().find((f) => f.page === ws.page) || null;
  }
  let device = app.prefs?.[PREF_DEVICE] !== false;
  let hints = app.prefs?.[PREF_HINTS] !== false;
  let win = null;
  let closed = false;
  let scale = 1;
  let following = !!o.follow;

  // ------------------------------------------------------------------------------------------- DOM
  const flowSel = h("select.of-proto-player__flows", { "aria-label": t("proto.flow", "Flow") });
  flowSel.addEventListener("change", () => setFlow(flowSel.value || null));
  const btn = (icon, label, fn, key) => {
    const b = h("button.of-ibtn", { type: "button", "aria-label": key ? `${label} (${key})` : label, "data-tip": key ? `${label} (${key})` : label }, h("sl-icon", { name: icon }));
    b.addEventListener("click", fn);
    return b;
  };
  const backBtn = btn("arrow-left", t("Back"), () => api.back(), "Backspace");
  const restartBtn = btn("arrow-counterclockwise", t("Restart"), () => api.restart(), "R");
  const deviceBtn = btn("phone", t("Device frame"), () => api.toggleDevice());
  const hintsBtn = btn("hand-index", t("Hotspot hints"), () => api.toggleHints());
  const windowBtn = btn("box-arrow-up-right", t("Open in window"), () => api.popOut());
  const closeBtn = btn("x-lg", t("Close preview"), () => api.close(), "Esc");
  const title = h("span.of-proto-player__title");
  const followTag = h("span.of-proto-player__follow", { hidden: true }, t("Following the presenter"));
  const bar = h("div.of-proto-player__bar", { role: "toolbar", "aria-label": t("Preview") }, flowSel, backBtn, restartBtn, h("span.of-proto-player__sep"), title, followTag, h("span.of-proto-player__sep"), deviceBtn, hintsBtn, windowBtn, closeBtn);
  const viewport = h("div.of-proto-player__viewport", { tabIndex: 0, role: "application", "aria-roledescription": t("Prototype"), "aria-label": t("Prototype") });
  const hintLayer = h("div.of-proto-player__hints", { "aria-hidden": "true" });
  const device_ = h("div.of-proto-player__device", viewport, hintLayer);
  const fit = h("div.of-proto-player__fit", device_);
  const stage = h("div.of-proto-player__stage", fit);
  const live = h("div.of-proto-player__live", { "aria-live": "polite" });
  const el = h("div.of-proto-player", { role: "dialog", "aria-label": t("Prototype preview"), tabIndex: -1 }, bar, stage, live);
  document.body.append(el);

  const core = createPlayerCore({
    viewport,
    hintLayer,
    model,
    state: initialState(model(), { flow, start: o.start || null, page: ws.page }),
    mediaUrl: media.url,
    meshUrl: meshDataUrl,
    scale: () => scale,
    layout: () => layout(),
    changed: () => syncBar(),
    toast: (m) => app.toast?.(m, "warning", 4000),
    openUrl: (fx) => openUrl(fx),
    emptyText: t("There is no frame to play. Add a frame, or a flow in the Pages panel."),
    hints: () => hints,
  });

  function layout() {
    if (!core.base) return;
    const { w, h: hh } = core.size();
    viewport.style.width = `${w}px`;
    viewport.style.height = `${hh}px`;
    const kind = deviceOf(w, hh);
    device_.className = `of-proto-player__device${device ? ` is-${kind}` : ""}`;
    const pad = device ? (kind === "desktop" ? 40 : kind === "watch" ? 28 : 24) : 0;
    const top = device && kind === "desktop" ? 28 : 0;
    const r = stage.getBoundingClientRect();
    const availW = Math.max(50, r.width - 32);
    const availH = Math.max(50, r.height - 32);
    scale = Math.min(1, availW / (w + pad * 2), availH / (hh + pad * 2 + top));
    if (!Number.isFinite(scale) || scale <= 0) scale = 1;
    device_.style.transform = `scale(${scale})`;
    fit.style.width = `${(w + pad * 2) * scale}px`;
    fit.style.height = `${(hh + pad * 2 + top) * scale}px`;
    device_.style.padding = device ? `${pad + top}px ${pad}px ${pad}px` : "0";
  }
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => layout()) : null;
  ro?.observe(stage);

  let lastPresence = "";
  function syncBar() {
    const state = core.state;
    const clear = core.clearColor();
    viewport.classList.toggle("is-clear", !!clear); // a checkerboard behind a transparent canvas, on screen only
    viewport.style.setProperty("--of-proto-page", clear || "");
    const fl = flows();
    flowSel.replaceChildren(h("option", { value: "", selected: !state.flow }, t("Current frame")), ...fl.map((f) => h("option", { value: f.id, selected: f.id === state.flow }, pageList(model()).length > 1 ? `${f.pageName} ▸ ${f.name}` : f.name)));
    backBtn.disabled = !canBack(state);
    deviceBtn.setAttribute("aria-pressed", String(device));
    hintsBtn.setAttribute("aria-pressed", String(hints));
    windowBtn.hidden = !!win;
    followTag.hidden = !following;
    const n = model().nodes[state.frame];
    title.textContent = n?.name || "";
    live.textContent = n?.name || "";
    if (win) win.setTitle(`${t("Preview")}: ${n?.name || ""}`);
    // a live room shows the others what this player shows (ui/collab/runtime.js ▸ presencePayload)
    const p = closed ? null : playPresence(state);
    const key = JSON.stringify(p);
    if (key !== lastPresence) {
      lastPresence = key;
      ws.playing = p;
      ws.emitPlayer?.(p);
    }
  }

  async function openUrl(fx) {
    try {
      const { openLink } = await import("../../ui/links.js");
      await openLink(fx.url, { app });
    } catch {
      /* refused or no platform */
    }
  }

  // ------------------------------------------------------------------------------------------- keys
  function onKey(e) {
    if (closed) return;
    const tgt = e.target;
    if (tgt?.closest?.(".of-proto-player__bar") && (e.key === "Enter" || e.key === " ")) return;
    if (core.keyInteraction(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let handled = true;
    if (k === "r") api.restart();
    else if (k === "Backspace") api.back();
    else if (k === "ArrowRight" || k === "ArrowLeft") stepFlow(k === "ArrowRight" ? 1 : -1);
    else if (k === "Escape" && !win) api.close();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
  let keyDoc = document;
  keyDoc.addEventListener("keydown", onKey, true);

  function stepFlow(dir) {
    const fl = flows();
    if (!fl.length) return;
    const i = fl.findIndex((f) => f.id === core.state.flow);
    const next = fl[(i + dir + fl.length + (i < 0 && dir < 0 ? 1 : 0)) % fl.length];
    setFlow(next.id);
  }
  function setFlow(id) {
    return core.setFlow(id ? flowById(id) : null);
  }

  // ------------------------------------------------------------------------------------------- API
  const offChange = ws.on?.("change", () => syncBar());
  const api = {
    el,
    get state() {
      return core.state;
    },
    /** True while the player shows what a presenter shows (a live room's "follow"). */
    get following() {
      return following;
    },
    restart: () => core.run({ type: "restart" }),
    back: () => core.run({ type: "back" }),
    setFlow,
    run: (ev) => core.run(ev),
    /** Shows a frame (and overlays) as a presenter does; keeps the player in "following" mode. */
    show(at) {
      following = true;
      return core.show(at);
    },
    toggleDevice() {
      device = !device;
      app.setPref?.(PREF_DEVICE, device);
      layout();
      syncBar();
    },
    toggleHints() {
      hints = !hints;
      app.setPref?.(PREF_HINTS, hints);
      syncBar();
      if (hints) core.flashHints();
    },
    /** Moves the player into a window of its own (desktop window, browser popup); falls back to staying in the app. */
    async popOut() {
      if (win) return win.focus();
      const W = await import("../../ui/docking/windows.js");
      const { w, h: hh } = core.size();
      const rect = { x: Math.round(window.screenX + 80), y: Math.round(window.screenY + 60), w: Math.round(Math.min(window.screen.availWidth || 1600, Math.max(420, w * Math.min(1, scale) + 120))), h: Math.round(Math.min(window.screen.availHeight || 1000, Math.max(480, hh * Math.min(1, scale) + 160))) };
      const handle = W.openPanelWindow({ name: "openfini-proto-player", rect, title: t("Preview"), onClose: () => api.close(), onRect: () => {} });
      if (!handle) {
        app.toast?.(t("The preview window could not be opened. Allow pop-ups for OpenFini and try again."), "warning", 5000);
        return;
      }
      win = handle;
      keyDoc.removeEventListener("keydown", onKey, true);
      el.classList.add("is-window");
      handle.body.append(el);
      keyDoc = handle.doc;
      keyDoc.addEventListener("keydown", onKey, true);
      ro?.disconnect();
      ro?.observe(stage);
      handle.win.addEventListener("resize", () => layout());
      core.showAll();
      viewport.focus({ preventScroll: true });
    },
    close() {
      if (closed) return;
      closed = true;
      if (following && !closingForPresenter) dismissed = true;
      core.close();
      keyDoc.removeEventListener("keydown", onKey, true);
      ro?.disconnect();
      offChange?.();
      el.remove();
      win?.close();
      media.release();
      if (current === api) current = null;
      ws.playing = null;
      ws.emitPlayer?.(null);
      ws.view?.stage?.focus?.({ preventScroll: true });
    },
  };
  current = api;
  core.showAll();
  if (o.follow) core.show(o.follow);
  requestAnimationFrame(() => {
    layout();
    viewport.focus({ preventScroll: true });
  });
  if (o.window) api.popOut();
  return api;
}

/**
 * Follows a presenter's preview in a live room: opens the player at their frame (or moves the open one there); `null`
 * (the presenter closed the preview) closes a player that was following.
 * @param {object} ws the Proto workspace
 * @param {{ frame: string, ov?: object[], flow?: string }|null} play
 */
export function followPresenter(ws, play) {
  if (!play) {
    dismissed = false;
    if (current?.following) {
      closingForPresenter = true;
      current.close();
      closingForPresenter = false;
    }
    return current;
  }
  // closing a following player stops showing the presenter's preview until they start a new one
  if (dismissed || !ws.model().nodes[play.frame]) return current;
  if (current) {
    // the viewer's own preview stays theirs
    if (current.following) current.show(play);
    return current;
  }
  return openPlayer(ws, { follow: play });
}

/** The top-level frame that contains a layer. */
function topFrame(model, id) {
  let n = model.nodes[id];
  let guard = 0;
  while (n && n.parent != null && guard++ < 256) n = model.nodes[n.parent];
  return n && field(n, "visible") !== false ? n.id : null;
}

/** The open player, if any. */
export const currentPlayer = () => current;
