// Presentation app: the slide show. A full-screen overlay with the audience view (current slide, transitions, click or
// keys to advance) and an optional presenter view (current slide, next-slide preview, speaker notes, timers, clock, all
// slides at a glance). "Audience window" opens the slides in a window of their own for a second screen or projector;
// this window then is the presenter's. Hidden slides are skipped. Keys: → ↓ Space Enter PageDown next; ← ↑ Backspace
// PageUp previous; Home / End; number + Enter jumps; B / W black or white screen; G all slides; L laser pointer; P (Shift)
// toggles the presenter view; + / - size of the notes; T restarts the timer; Esc ends. A click first plays the slide's
// next animation step (anim-player.js); going back undoes steps before it changes the slide. Transitions (transitions.js)
// and animations respect prefers-reduced-motion.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import * as M from "./model.js";
import { slideNode, scaledSlide } from "./slide-dom.js";
import { createPlayer } from "./anim-player.js";
import { runTransition } from "./transitions.js";

const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const NOTES_KEY = "of-slides-notes-size";

/** One picture of the show (this window's, and the audience window's): the slide on it, its transition and steps. */
function createScreen(el, view, reduce) {
  let player = null, shown = null, node = null, turn = 0;
  const fit = (n) => {
    const { w, h: hh } = view.deck.size;
    const s = Math.min(el.clientWidth / w, el.clientHeight / hh) || 1;
    n.style.transform = `translate(${(el.clientWidth - w * s) / 2}px, ${(el.clientHeight - hh * s) / 2}px) scale(${s})`;
  };
  return {
    el,
    get player() { return player; },
    /** `dir`: 1 forward, -1 back, 0 without a transition; `end`: the slide as it is after its last step. */
    show(slide, dir = 0, end = false) {
      const mine = ++turn;
      const old = node, oldSlide = shown;
      const again = player && oldSlide?.id === slide.id && !dir ? player.done + (player.running ? 1 : 0) : null; // a new window size
      const next = slideNode(view.deck, slide, view.urls, { live: true });
      next.classList.add("of-sl-show__slide");
      player?.destroy();
      for (const c of [...el.children]) if (c !== old) c.remove();
      el.append(next);
      node = next;
      shown = slide;
      fit(next);
      const p = (player = createPlayer(next, slide, view.deck.size, { reduce }));
      p.seek(again ?? (end ? p.total : 0));
      const begin = () => player === p && again === null && !end && p.start();
      const over = () => {
        old?.remove();
        if (mine === turn) begin();
      };
      const type = (dir < 0 ? oldSlide : slide)?.transition.type;
      if (dir && old && !reduce && type && type !== "none" && next.animate) return runTransition({ screen: el, from: old, to: next, deck: view.deck, oldSlide, newSlide: slide, dir }).then(over, over);
      over();
      return Promise.resolve();
    },
    destroy: () => player?.destroy(),
  };
}

export function startShow(view, { start, presenter = false }) {
  const deck = () => view.deck;
  const list = () => deck().slides.filter((s) => !s.hidden);
  let idx = Math.max(0, list().findIndex((s) => s.id === start));
  let blank = null;
  let typed = "";
  let t0 = Date.now(), t1 = t0;
  let win = null; // the audience window
  let auto = 0;
  const reduce = !!matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const screenEl = h("div.of-sl-show__screen");
  const laser = h("div.of-sl-show__laser", { hidden: true });
  const audience = h("div.of-sl-show__audience", screenEl, laser);
  const screens = [createScreen(screenEl, view, reduce)];
  const nextBox = h("div.of-sl-show__next");
  const notes = h("div.of-sl-show__notes", { "aria-label": t("Speaker notes"), tabindex: "0" });
  const timer = h("span.of-sl-show__timer", { role: "timer" });
  const onSlide = h("span.of-sl-show__clock", { "data-tip": t("Time on this slide") });
  const clock = h("span.of-sl-show__clock");
  const counter = h("span.of-sl-show__counter", { "aria-live": "polite" });
  const progress = h("div.of-sl-show__progress", { "aria-hidden": "true" }, h("i"));
  const grid = h("div.of-sl-show__grid", { hidden: true, role: "listbox", "aria-label": t("All slides") });
  const btn = (icon, label, fn, text) => h("button.of-tk-btn", { type: "button", "aria-label": t(label), title: t(label), onclick: fn }, h("sl-icon", { name: icon }), text ? h("span", t(label)) : null);
  const bar = h("div.of-sl-show__bar", btn("chevron-left", "Previous slide", () => go(idx - 1)), counter, btn("chevron-right", "Next slide", () => go(idx + 1)), btn("grid-3x3-gap", "All slides", () => overview()), btn("display", "Audience window", () => openWindow(), true), timer, onSlide, btn("arrow-counterclockwise", "Restart timer", () => (t0 = t1 = Date.now())), clock, btn("layout-sidebar-reverse", "Toggle presenter view", () => toggle()), btn("x-lg", "End show", () => end()));
  const size = (d) => {
    const v = Math.max(12, Math.min(48, (Number(localStorage.getItem(NOTES_KEY)) || 20) + d));
    if (d) localStorage.setItem(NOTES_KEY, String(v));
    notes.style.fontSize = `${v}px`;
  };
  const side = h("div.of-sl-show__side", h("div.of-sl-show__label", t("Next slide")), nextBox, h("div.of-sl-show__label", h("span", t("Speaker notes")), btn("dash-lg", "Smaller notes", () => size(-2)), btn("plus-lg", "Larger notes", () => size(2))), notes);
  const root = h("div.of-sl-show", { tabindex: "0", role: "dialog", "aria-modal": "true", "aria-label": t("Slide show") }, progress, audience, side, bar, grid);
  root.classList.toggle("is-presenter", presenter);
  size(0);

  // `end`: the slide appears as it is after its last step (going back)
  const render = (dir = 0, end = false) => {
    const slides = list();
    idx = Math.max(0, Math.min(slides.length - 1, idx));
    const s = slides[idx];
    clearTimeout(auto);
    const ready = screens.map((x) => x.show(s, dir, end))[0];
    if (dir) t1 = Date.now();
    if (s.transition.after != null && !end) ready.then(() => {
      if (!ended && list()[idx]?.id === s.id) auto = setTimeout(forward, s.transition.after * 1000);
    });
    counter.textContent = t("Slide {n} of {total}", { n: idx + 1, total: slides.length });
    progress.firstChild.style.width = `${((idx + 1) / slides.length) * 100}%`;
    const nx = slides[idx + 1];
    nextBox.replaceChildren(nx ? scaledSlide(deck(), nx, view.urls, Math.max(120, nextBox.clientWidth || 280)) : h("div.of-sl-show__end", t("End of the show")));
    notes.textContent = s.notes || t("No speaker notes for this slide.");
    notes.scrollTop = 0;
    view.goTo(s.id);
  };

  const go = (i, end_ = false) => {
    setBlank(null);
    const n = list().length;
    if (i >= n) return end();
    if (i < 0 || i === idx) return;
    const dir = i > idx ? 1 : -1;
    idx = i;
    render(dir, end_);
  };
  const step = (name) => screens.map((s) => s.player?.[name]())[0];
  const forward = () => {
    if (step("next")) return;
    go(idx + 1);
  };
  const backward = () => step("back") || go(idx - 1, true);
  const toggle = () => {
    root.classList.toggle("is-presenter");
    requestAnimationFrame(() => render(0));
  };
  const setBlank = (c) => {
    blank = c;
    for (const el of [root, win?.document.body]) {
      el?.classList.remove("is-black", "is-white");
      if (c) el?.classList.add(c);
    }
  };
  const overview = (on = grid.hidden) => {
    grid.hidden = !on;
    if (!on) return root.focus();
    grid.replaceChildren(...list().map((s, i) => h(`button.of-sl-show__cell${i === idx ? ".is-current" : ""}`, { type: "button", role: "option", "aria-selected": String(i === idx), "aria-label": `${t("Slide {n}", { n: i + 1 })}: ${M.slideTitle(s)}`, onclick: () => (overview(false), go(i)) }, scaledSlide(deck(), s, view.urls, 200), h("span", String(i + 1)))));
    grid.querySelector(".is-current")?.focus();
  };

  // ---------------------------------------------------------------- pointer
  let pointing = false;
  const point = (e) => {
    if (!pointing) return;
    const r = audience.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    for (const el of [laser, win?.document.querySelector(".of-sl-show__laser")]) if (el) Object.assign(el.style, { left: `${x * 100}%`, top: `${y * 100}%` });
  };
  const setLaser = (on) => {
    pointing = on;
    audience.classList.toggle("is-pointing", on);
    for (const el of [laser, win?.document.querySelector(".of-sl-show__laser")]) if (el) el.hidden = !on;
  };

  // ---------------------------------------------------------------- the audience window
  function openWindow() {
    if (win && !win.closed) return win.focus();
    let w = null;
    try {
      // the address by which the desktop app opens a window of ours (src-tauri/src/lib.rs, ui/docking/windows.js)
      w = window.open("about:blank#openfini-panel", "openfini-audience", "popup,width=960,height=560");
    } catch {
      /* reported below */
    }
    if (!w?.document?.body) return view.app.toast(t("The audience window could not be opened. Allow pop-up windows, or mirror your screen."), "warning", 7000);
    win = w;
    const doc = w.document;
    doc.title = t("Slide show");
    doc.head.replaceChildren(...[...document.querySelectorAll('link[rel="stylesheet"], style')].map((n) => {
      const c = doc.importNode(n, true);
      if (c.href) c.href = n.href;
      return c;
    }));
    for (const f of document.fonts || []) {
      try {
        doc.fonts.add(f);
      } catch {
        /* a face of a style sheet comes with the style sheet */
      }
    }
    doc.body.className = "of-sl-audience";
    const el = doc.createElement("div");
    el.className = "of-sl-show__screen";
    const dot = doc.createElement("div");
    dot.className = "of-sl-show__laser";
    dot.hidden = !pointing;
    doc.body.replaceChildren(el, dot);
    doc.addEventListener("keydown", onKey);
    doc.addEventListener("click", () => forward());
    doc.addEventListener("dblclick", () => doc.documentElement.requestFullscreen?.().catch(() => {}));
    w.addEventListener("resize", () => second.show(list()[idx], 0));
    w.addEventListener("pagehide", () => {
      win = null;
      const i = screens.indexOf(second);
      if (i > 0) screens.splice(i, 1)[0].destroy();
    });
    const second = createScreen(el, view, reduce);
    screens.push(second);
    second.show(list()[idx], 0);
    setBlank(blank);
    if (!root.classList.contains("is-presenter")) toggle();
    view.app.toast(t("Drag the new window to the other screen and double-click it for full screen."), "primary", 6000);
  }

  const onKey = (e) => {
    const k = e.key;
    e.stopPropagation();
    if (!grid.hidden) {
      const cells = [...grid.children];
      const cols = Math.max(1, Math.round(grid.clientWidth / 224));
      const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[k];
      if (d) (e.preventDefault(), cells[Math.max(0, Math.min(cells.length - 1, cells.indexOf(document.activeElement) + d))].focus());
      else if (k === "Escape" || k === "g" || k === "G") (e.preventDefault(), overview(false));
      return;
    }
    if (e.target.closest?.("button") && (k === "Enter" || k === " ")) return; // the button in focus
    if (/^[0-9]$/.test(k)) return void (typed += k);
    if (k === "Enter" && typed) {
      go(Number(typed) - 1);
      typed = "";
    } else if (["ArrowRight", "ArrowDown", " ", "Enter", "PageDown", "n", "N"].includes(k)) forward();
    else if (["ArrowLeft", "ArrowUp", "Backspace", "PageUp", "p"].includes(k)) backward();
    else if (k === "Home") go(0);
    else if (k === "End") go(list().length - 1);
    else if (k === "b" || k === "B" || k === "." || k === "w" || k === "W") {
      const c = k === "w" || k === "W" ? "is-white" : "is-black";
      setBlank(blank === c ? null : c);
    } else if (k === "P") toggle();
    else if (k === "g" || k === "G") overview();
    else if (k === "l" || k === "L") setLaser(!pointing);
    else if (k === "+" || k === "=") size(2);
    else if (k === "-") size(-2);
    else if (k === "t" || k === "T") t0 = t1 = Date.now();
    else if (k === "Escape") end();
    else return;
    typed = "";
    e.preventDefault();
  };
  root.addEventListener("keydown", onKey);
  audience.addEventListener("click", (e) => !e.target.closest("button") && forward());
  audience.addEventListener("pointermove", point);
  audience.addEventListener("contextmenu", (e) => (e.preventDefault(), backward()));
  const tick = () => {
    timer.textContent = fmt(Date.now() - t0);
    onSlide.textContent = fmt(Date.now() - t1);
    clock.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  const iv = setInterval(tick, 1000);
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => render(0)) : null;
  let ended = false;
  // a second window takes the full screen away: the show goes on
  const onFs = () => !document.fullscreenElement && !win && end();
  function end() {
    if (ended) return;
    ended = true;
    clearTimeout(auto);
    for (const s of screens) s.destroy();
    win?.close();
    clearInterval(iv);
    ro?.disconnect();
    document.removeEventListener("fullscreenchange", onFs);
    if (document.fullscreenElement === root) document.exitFullscreen?.().catch(() => {});
    root.remove();
    view.stage.focus();
  }

  document.body.append(root);
  tick();
  render(0);
  ro?.observe(root);
  root.focus();
  root.requestFullscreen?.().then(() => document.addEventListener("fullscreenchange", onFs)).catch(() => {});
  return { end, go: (i) => go(i), get index() { return idx; } };
}
