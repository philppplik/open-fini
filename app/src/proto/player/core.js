// The core of the Proto prototype player (docs/concepts/proto-studio.md §6.2, docs/proto-studio.md ▸ Prototypes): one
// viewport that renders the current frame and the open overlays (player/render.js), maps input to the layers'
// interactions (click, double click, press, hover, mouse enter and leave, drag, keys, after delay, variable change),
// runs them through the pure state machine (player/state.js) and plays the effects with transitions and smart animate
// (player/animate.js). No app dependencies (no toolbar, translations or preferences): the in-app player
// (player/player.js) and the exported prototype file (player/standalone.js, engine/proto/prototype-html.js) both wrap it.
//
//   createPlayerCore(o) → core
//     o: { viewport, hintLayer?, model(), state, mediaUrl?, scale()?, layout()?, changed()?, toast(message)?,
//          openUrl({ url, newTab })?, emptyText?, hints()? }
//     core: { state, base, overlays, size(), showAll(), run(event), setFlow(flow | null), show({ frame, ov }),
//             keyInteraction(event) → handled, flashHints(), close() }
import { isTranslucent, pageColor } from "../../engine/proto/page-bg.js";
import { instanceKeyOf, POINTER_TRIGGERS } from "../../engine/proto/interactions.js";
import { initialState, dispatch, withVariants } from "./state.js";
import { renderScreen } from "./render.js";
import { playScreen, playOverlay } from "./animate.js";

const DRAG_PX = 6;

export const keyMatches = (on, e) => {
  if (typeof on.key !== "string") return false;
  const want = on.key.length === 1 ? on.key.toLowerCase() : on.key;
  const got = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (want !== got && !(want === " " && got === "Spacebar")) return false;
  const mods = new Set(Array.isArray(on.mods) ? on.mods : []);
  if (mods.has("alt") !== e.altKey || mods.has("ctrl") !== e.ctrlKey || mods.has("meta") !== e.metaKey) return false;
  if (mods.has("shift") && !e.shiftKey) return false;
  // Shift is part of a typed character ("?" or "A"); for named keys it must be asked for
  return mods.has("shift") || !e.shiftKey || e.key.length === 1;
};

/** A plain element (the core does not depend on the app's DOM helpers). */
function el(doc, tag, cls, style) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (style) Object.assign(e.style, style);
  return e;
}

/**
 * @param {{ viewport: HTMLElement, hintLayer?: HTMLElement, model: () => object, state: object, mediaUrl?: Function,
 *   scale?: () => number, layout?: Function, changed?: Function, toast?: Function, openUrl?: Function,
 *   emptyText?: string, hints?: () => boolean }} o
 */
export function createPlayerCore(o) {
  const { viewport, hintLayer = null, model } = o;
  const scaleOf = () => (o.scale ? o.scale() : 1);
  const layout = () => o.layout?.();
  const changed = () => o.changed?.();
  const toast = (m) => o.toast?.(m);
  let state = o.state;
  let base = null; // the screen of the current frame
  let overlays = []; // [{ screen, box, dim, spec }]
  let timers = [];
  let busy = Promise.resolve();
  let hoverChain = [];
  let press = null;
  let closed = false;

  const docOf = () => viewport.ownerDocument;
  const viewOf = () => docOf().defaultView || globalThis;
  const size = () => ({ w: base?.w ?? (base?.root?.offsetWidth || 390), h: base?.h ?? (base?.root?.offsetHeight || 844) });

  // ------------------------------------------------------------------------------------------- rendering
  const renderOf = (id) => renderScreen(docOf(), withVariants(model(), state.variants), id, { vars: state.vars, mediaUrl: o.mediaUrl, meshUrl: o.meshUrl });

  function keepScroll(from, to) {
    if (!from || !to) return;
    for (const [k, a] of from.els) {
      if (!a.scrollTop && !a.scrollLeft) continue;
      const b = to.els.get(k);
      if (b) {
        b.scrollTop = a.scrollTop;
        b.scrollLeft = a.scrollLeft;
      }
    }
  }

  function overlayBox(screen, spec) {
    const { w: W, h: H } = size();
    const w = screen.w ?? screen.root?.offsetWidth ?? 0;
    const hh = screen.h ?? screen.root?.offsetHeight ?? 0;
    const pos = spec.pos || "center";
    const x = pos.includes("Left") || pos === "left" ? 0 : pos.includes("Right") || pos === "right" ? W - w : (W - w) / 2;
    const y = pos.startsWith("top") ? 0 : pos.startsWith("bottom") ? H - hh : (H - hh) / 2;
    const box = el(docOf(), "div", "of-proto-player__overlay", { left: `${Math.round(x)}px`, top: `${Math.round(y)}px`, width: `${w}px`, height: `${hh}px` });
    box.append(screen.host);
    return box;
  }
  function addOverlay(spec) {
    const screen = renderOf(spec.id);
    const dim = el(docOf(), "div", "of-proto-player__dim", { background: spec.dim || "transparent" });
    dim.addEventListener("click", (e) => {
      if (e.target === dim && spec.closeOutside) run({ type: "actions", actions: [{ act: "closeOverlay" }] });
    });
    viewport.append(dim);
    const box = overlayBox(screen, spec);
    viewport.append(box);
    const ov = { screen, box, dim, spec };
    overlays.push(ov);
    return ov;
  }
  const removeOverlay = (ov) => {
    ov.box.remove();
    ov.dim.remove();
    ov.screen.destroy();
  };

  /** Shows the current state without a transition (first render, restart, flows). */
  function showAll() {
    for (const ov of overlays) removeOverlay(ov);
    overlays = [];
    base?.destroy();
    base = state.frame ? renderOf(state.frame) : null;
    viewport.replaceChildren();
    if (base) viewport.append(base.host);
    else {
      const p = el(docOf(), "p", "of-proto-player__empty");
      p.textContent = o.emptyText || "";
      viewport.append(p);
    }
    for (const spec of state.overlays) addOverlay(spec);
    layout();
    afterShow();
  }

  function afterShow() {
    changed();
    schedule();
    hoverChain = [];
  }

  // ------------------------------------------------------------------------------------------- after delay
  function schedule() {
    for (const tm of timers) clearTimeout(tm);
    timers = [];
    const screens = [base, ...overlays.map((x) => x.screen)].filter(Boolean);
    const frame = state.frame;
    const depth = overlays.length;
    for (const sc of screens)
      for (const [key, list] of sc.inter)
        for (const it of list)
          if (it?.on?.type === "afterDelay" && Number.isFinite(it.on.ms)) {
            timers.push(
              setTimeout(() => {
                if (closed || state.frame !== frame || overlays.length !== depth) return;
                run({ type: "actions", actions: it.do, source: key, instance: instanceKeyOf(sc.nodes.get(key)) });
              }, Math.max(0, it.on.ms)),
            );
          }
  }

  // ------------------------------------------------------------------------------------------- state changes
  const listeners = (varId) => {
    const out = [];
    for (const sc of [base, ...overlays.map((x) => x.screen)].filter(Boolean))
      for (const [key, list] of sc.inter) for (const it of list) if (it?.on?.type === "variableChange" && it.on.var === varId) out.push({ actions: it.do, source: key, instance: instanceKeyOf(sc.nodes.get(key)) });
    return out;
  };

  function run(ev) {
    if (closed) return busy;
    busy = busy.then(() => step(ev)).catch((err) => toast(err?.message || String(err)));
    return busy;
  }

  async function step(ev) {
    const res = dispatch(model(), state, ev, { listeners });
    state = res.state;
    for (const fx of res.effects) {
      if (closed) return;
      if (fx.kind === "screen") await showScreen(fx);
      else if (fx.kind === "overlay") await overlayFx(fx);
      else if (fx.kind === "update") await update(fx.tr);
      else if (fx.kind === "scroll") scrollTo(fx);
      else if (fx.kind === "url") o.openUrl?.(fx);
      else if (fx.kind === "error") toast(fx.message);
    }
    changed();
  }

  async function showScreen(fx) {
    for (const ov of overlays) removeOverlay(ov);
    overlays = [];
    const from = base;
    const to = state.frame ? renderOf(state.frame) : null;
    if (!to) return;
    base = to;
    viewport.append(to.host);
    to.host.style.zIndex = "1";
    layout();
    await playScreen({ from, to, tr: fx.tr, reverse: fx.reverse, size: size(), scale: scaleOf() });
    to.host.style.zIndex = "";
    for (const spec of state.overlays) addOverlay(spec);
    afterShow();
  }

  async function overlayFx(fx) {
    if (fx.op === "open") {
      const spec = state.overlays[state.overlays.length - 1];
      if (!spec) return;
      const ov = addOverlay(spec);
      await Promise.all([playOverlay(ov.box, { tr: fx.tr, size: size() }), playOverlay(ov.dim, { tr: fx.tr ? { ...fx.tr, type: "dissolve" } : null, size: size() })]);
    } else if (fx.op === "close") {
      const ov = overlays.pop();
      if (!ov) return;
      await Promise.all([playOverlay(ov.box, { tr: fx.tr, out: true, size: size() }), playOverlay(ov.dim, { tr: fx.tr ? { ...fx.tr, type: "dissolve" } : null, out: true, size: size() })]);
      removeOverlay(ov);
    } else if (fx.op === "swap") {
      const old = overlays.pop();
      const spec = state.overlays[state.overlays.length - 1];
      if (old) removeOverlay(old);
      if (spec) await playOverlay(addOverlay(spec).box, { tr: fx.tr, size: size() });
    }
    schedule();
  }

  /** Variants or variables changed: render again; smart animate (or dissolve) between the two renders. */
  async function update(tr) {
    const from = base;
    const to = state.frame ? renderOf(state.frame) : null;
    if (!to) return;
    base = to;
    viewport.insertBefore(to.host, from?.host?.nextSibling || viewport.firstChild);
    keepScroll(from, to);
    await playScreen({ from, to, tr: tr || null, size: size(), scale: scaleOf() });
    const old = overlays;
    overlays = [];
    for (const ov of old) {
      const spec = ov.spec;
      removeOverlay(ov);
      const n = addOverlay(spec);
      keepScroll(ov.screen, n.screen);
    }
    schedule();
  }

  function scrollTo(fx) {
    const scale = scaleOf();
    for (const sc of [...overlays.map((x) => x.screen).reverse(), base].filter(Boolean)) {
      const target = sc.els.get(fx.to);
      if (!target) continue;
      // scroll the nearest scrolling ancestor inside the screen only (never the player or the app)
      let p = target.parentElement;
      const view = viewOf();
      while (p && p !== sc.root.parentElement) {
        const cs = view.getComputedStyle(p);
        if (/(auto|scroll)/.test(cs.overflowY + cs.overflowX) && (p.scrollHeight > p.clientHeight || p.scrollWidth > p.clientWidth)) {
          const pr = p.getBoundingClientRect();
          const tr = target.getBoundingClientRect();
          p.scrollTo({ top: p.scrollTop + (tr.top - pr.top) / scale, left: p.scrollLeft + (tr.left - pr.left) / scale, behavior: fx.smooth ? "smooth" : "auto" });
          return;
        }
        p = p.parentElement;
      }
      return;
    }
  }

  // ------------------------------------------------------------------------------------------- input
  const screens = () => [...overlays.map((x) => x.screen).reverse(), base].filter(Boolean);
  const screenOf = (e) => {
    const path = e.composedPath?.() || [];
    return screens().find((sc) => path.includes(sc.host)) || null;
  };
  /** The innermost layer under the event with an interaction of one of `types`, and its interactions of that type. */
  function hit(e, types) {
    const sc = screenOf(e);
    if (!sc) return null;
    for (const key of sc.chain(e)) {
      const list = (sc.inter.get(key) || []).filter((it) => types.includes(it?.on?.type));
      if (list.length) return { sc, key, list, instance: instanceKeyOf(sc.nodes.get(key)) };
    }
    return null;
  }
  const fire = (m, type) => {
    const its = m.list.filter((it) => it.on.type === type);
    if (its.length) run({ type: "actions", actions: its.flatMap((it) => it.do || []), source: m.key, instance: m.instance });
  };

  viewport.addEventListener("click", (e) => {
    if (press?.dragged) return;
    const m = hit(e, ["click"]);
    if (m) fire(m, "click");
    else if (!e.target.closest?.(".of-proto-player__dim") && !hit(e, POINTER_TRIGGERS.concat("hover", "mouseEnter"))) flashHints();
  });
  viewport.addEventListener("dblclick", (e) => {
    const m = hit(e, ["doubleClick"]);
    if (m) fire(m, "doubleClick");
  });
  viewport.addEventListener("pointerdown", (e) => {
    viewport.focus({ preventScroll: true });
    const m = hit(e, ["press", "drag"]);
    press = { x: e.clientX, y: e.clientY, m, dragged: false, held: null };
    if (m?.list.some((it) => it.on.type === "press")) {
      const actions = m.list.filter((it) => it.on.type === "press").flatMap((it) => it.do || []);
      press.held = m.key;
      run({ type: "hold", kind: "press", actions, source: m.key, instance: m.instance });
    }
  });
  const endPress = () => {
    if (press?.held) run({ type: "release", source: press.held, kind: "press" });
    // a click event follows pointerup: keep a drag from also counting as a click
    const p = press;
    setTimeout(() => press === p && (press = null), 0);
  };
  viewport.addEventListener("pointerup", endPress);
  viewport.addEventListener("pointercancel", endPress);
  viewport.addEventListener("pointermove", (e) => {
    if (press && !press.dragged && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) {
      press.dragged = true;
      if (press.m?.list.some((it) => it.on.type === "drag")) fire(press.m, "drag");
      else press.dragged = false;
    }
    hoverTo(e);
  });
  viewport.addEventListener("pointerover", hoverTo);
  viewport.addEventListener("pointerleave", () => hoverTo(null));

  /** Hover, mouse enter and mouse leave: the layers under the pointer changed. */
  function hoverTo(e) {
    const sc = e ? screenOf(e) : null;
    const chain = sc ? sc.chain(e).map((k) => ({ sc, key: k })) : [];
    const id = (x) => `${x.sc.id}|${x.key}`;
    const now = new Set(chain.map(id));
    const before = new Set(hoverChain.map(id));
    for (const x of hoverChain) {
      if (now.has(id(x))) continue;
      const list = x.sc.inter.get(x.key) || [];
      if (list.some((it) => it?.on?.type === "hover")) run({ type: "release", source: x.key, kind: "hover" });
      const leave = list.filter((it) => it?.on?.type === "mouseLeave");
      if (leave.length) run({ type: "actions", actions: leave.flatMap((it) => it.do || []), source: x.key, instance: instanceKeyOf(x.sc.nodes.get(x.key)) });
    }
    for (const x of chain.slice().reverse()) {
      if (before.has(id(x))) continue;
      const list = x.sc.inter.get(x.key) || [];
      const inst = instanceKeyOf(x.sc.nodes.get(x.key));
      const enter = list.filter((it) => it?.on?.type === "mouseEnter");
      if (enter.length) run({ type: "actions", actions: enter.flatMap((it) => it.do || []), source: x.key, instance: inst });
      const hov = list.filter((it) => it?.on?.type === "hover");
      if (hov.length) run({ type: "hold", kind: "hover", actions: hov.flatMap((it) => it.do || []), source: x.key, instance: inst });
    }
    hoverChain = chain;
    const pointer = chain.some((x) => (x.sc.inter.get(x.key) || []).some((it) => POINTER_TRIGGERS.includes(it?.on?.type)));
    viewport.style.cursor = pointer ? "pointer" : "";
  }

  /** Runs the first key interaction on screen that matches a keydown; true when one did. */
  function keyInteraction(e) {
    if (closed) return false;
    for (const sc of screens())
      for (const [key, list] of sc.inter)
        for (const it of list)
          if (it?.on?.type === "key" && keyMatches(it.on, e)) {
            run({ type: "actions", actions: it.do, source: key, instance: instanceKeyOf(sc.nodes.get(key)) });
            return true;
          }
    return false;
  }

  /** Flashes the layers that react to the pointer (after a click that hit none). */
  function flashHints() {
    if (!hintLayer || (o.hints && !o.hints())) return;
    hintLayer.replaceChildren();
    Object.assign(hintLayer.style, { left: `${viewport.offsetLeft}px`, top: `${viewport.offsetTop}px`, width: `${viewport.offsetWidth}px`, height: `${viewport.offsetHeight}px` });
    const vr = viewport.getBoundingClientRect();
    const scale = scaleOf();
    for (const sc of screens())
      for (const [key, list] of sc.inter) {
        if (!list.some((it) => POINTER_TRIGGERS.includes(it?.on?.type) || it?.on?.type === "hover")) continue;
        const r = sc.els.get(key)?.getBoundingClientRect();
        if (!r || !r.width || !r.height) continue;
        hintLayer.append(el(docOf(), "div", "of-proto-player__hint", { left: `${(r.left - vr.left) / scale}px`, top: `${(r.top - vr.top) / scale}px`, width: `${r.width / scale}px`, height: `${r.height / scale}px` }));
      }
    hintLayer.classList.remove("is-on");
    void hintLayer.offsetWidth;
    hintLayer.classList.add("is-on");
  }

  /** The canvas color behind the frame when it is (partly) transparent, else null (the player then shows white). */
  const clearColor = () => {
    const c = pageColor(model(), model().nodes[state.frame]?.page);
    return isTranslucent(c) ? c : null;
  };

  return {
    clearColor,
    get state() {
      return state;
    },
    get base() {
      return base;
    },
    get overlays() {
      return overlays;
    },
    get closed() {
      return closed;
    },
    size,
    showAll,
    run,
    keyInteraction,
    flashHints,
    /** Starts a flow (or, with null, keeps the current frame without one); renders without a transition. */
    setFlow(flow) {
      busy = busy.then(() => {
        state = flow ? dispatch(model(), state, { type: "flow", flow }).state : { ...initialState(model(), { start: state.frame }), flow: null };
        showAll();
      });
      return busy;
    },
    /**
     * Shows a frame and overlays without a transition, as someone else sees them (following a presenter in a live
     * room). Unknown ids are ignored; variables and variants of this player are kept.
     * @param {{ frame: string, ov?: ({ id: string, pos?: string, dim?: string } | string)[], flow?: string|null }} at
     */
    show(at) {
      busy = busy.then(() => {
        const m = model();
        if (!at || !m.nodes[at.frame]) return;
        const ov = (Array.isArray(at.ov) ? at.ov : [])
          .map((x) => (typeof x === "string" ? { id: x } : x))
          .filter((x) => x && m.nodes[x.id])
          .map((x) => ({ id: x.id, pos: x.pos || "center", dim: x.dim || null, closeOutside: false, tr: null }));
        const sig = (list) => list.map((x) => `${x.id}@${x.pos}`).join();
        if (state.frame === at.frame && sig(state.overlays) === sig(ov)) return;
        state = { ...state, frame: at.frame, flow: at.flow ?? state.flow, overlays: ov, holds: [] };
        showAll();
      });
      return busy;
    },
    close() {
      if (closed) return;
      closed = true;
      for (const tm of timers) clearTimeout(tm);
      for (const ov of overlays) removeOverlay(ov);
      overlays = [];
      base?.destroy();
      base = null;
    },
  };
}
