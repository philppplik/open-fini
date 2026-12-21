// The shared gradient editor (Vector and Layout fills and strokes in the Appearance panel, Pixel's Gradient tool,
// Proto fills): a stop bar (click to add, drag to move, drag off or Delete to remove, midpoint diamonds between
// stops), the selected stop's color with an eyedropper, position and opacity, the segment's midpoint and easing,
// reverse, distribute evenly, presets (built-in and saved), hard steps, repeat/reflect and the blend space.
// The model is engine/paint/gradient.js; this module loads on demand (docs/studios.md ▸ Gradients).
//
//   gradientEditor({ value, onInput, onChange, types?, type?, onType?, eyedropper?, compact? }) → { el, set(value) }
//     value      a document gradient ({ stops: [{ o, color, alpha, mid?, ease? }], steps?, spread?, space?, ... });
//                every other field (geometry) passes through unchanged
//     onInput    (gradient) while dragging or typing; onChange (gradient) once per finished edit
//     types      optional type picker [{ value, label, icon, lib }] (the mesh type plugs in here) with type/onType
//     selected, onSelect(i)   the initial stop and changes of the selection (hosts that rebuild the editor)
//     eyedropper optional async () → "#rrggbb" | null; default: the browser's EyeDropper where available
import { h, clamp } from "../core/util.js";
import { cssColor, toHex6 } from "../core/color.js";
import { colorField, iconButton, numField, selectField, segmented } from "./controls.js";
import { t, N_ } from "../i18n/index.js";
import { normalizeStops, normalizeGradient, expandStops, addStop, reverseStops, distributeStops, MAX_STEPS } from "../engine/paint/gradient.js";

const PRESET_KEY = "openfini.gradientPresets";
const s2 = (o, color, alpha = 1) => ({ o, color, alpha });

/** Built-in presets: name and stops. */
export const GRADIENT_PRESETS = [
  { name: N_("Black to white"), stops: [s2(0, "#000000"), s2(1, "#ffffff")] },
  { name: N_("Fade out"), stops: [s2(0, "#000000"), s2(1, "#000000", 0)] },
  { name: N_("Sunset"), stops: [s2(0, "#ff5f6d"), s2(0.5, "#ffc371"), s2(1, "#fff1c1")] },
  { name: N_("Ocean"), stops: [s2(0, "#0f2027"), s2(0.5, "#2c5364"), s2(1, "#4fc3f7")] },
  { name: N_("Forest"), stops: [s2(0, "#134e5e"), s2(1, "#71b280")] },
  { name: N_("Peach"), stops: [s2(0, "#ffecd2"), s2(1, "#fcb69f")] },
  { name: N_("Violet"), stops: [s2(0, "#8e2de2"), s2(1, "#4a00e0")] },
  { name: N_("Fire"), stops: [s2(0, "#3a0000"), s2(0.35, "#c62828"), s2(0.7, "#ff9800"), s2(1, "#ffeb3b")] },
  { name: N_("Neon"), stops: [s2(0, "#00f5a0"), s2(1, "#00d9f5")] },
  { name: N_("Rainbow"), stops: [s2(0, "#ff0000"), s2(0.17, "#ff9900"), s2(0.33, "#ffee00"), s2(0.5, "#33cc33"), s2(0.67, "#0099ff"), s2(0.83, "#6633cc"), s2(1, "#cc00cc")] },
  { name: N_("Chrome"), stops: [s2(0, "#e0e0e0"), s2(0.45, "#ffffff"), s2(0.5, "#9e9e9e"), s2(1, "#eeeeee")] },
  { name: N_("Night sky"), stops: [s2(0, "#0b1026"), s2(0.6, "#2b3a67"), s2(1, "#e0a96d")] },
];

function loadSaved() {
  try {
    const v = JSON.parse(localStorage.getItem(PRESET_KEY) || "[]");
    return Array.isArray(v) ? v.filter((p) => p && Array.isArray(p.stops)).slice(0, 40) : [];
  } catch {
    return [];
  }
}
function storeSaved(list) {
  try {
    localStorage.setItem(PRESET_KEY, JSON.stringify(list.slice(0, 40)));
  } catch {
    /* storage unavailable: presets last for this session */
  }
}

/** CSS preview of a gradient's ramp (steps, midpoints and blend space included) for bars and swatches. */
export function rampCss(g, angle = 90) {
  const stops = expandStops(normalizeGradient({ ...g, spread: "pad" }), 0, 1);
  const list = stops.map((s) => `${cssColor(typeof s.color === "string" ? s.color : "#808080", s.alpha ?? 1)} ${((s.o ?? s.at ?? 0) * 100).toFixed(2)}%`);
  return `linear-gradient(${angle}deg, ${list.join(", ")})`;
}
const CHECKER = "repeating-conic-gradient(#808080 0% 25%, #b0b0b0 0% 50%) 0 0 / 10px 10px";

const browserDropper = typeof window !== "undefined" && "EyeDropper" in window ? async () => {
  try {
    // eslint-disable-next-line no-undef
    const r = await new EyeDropper().open();
    return r?.sRGBHex || null;
  } catch {
    return null;
  }
} : null;

export function gradientEditor({ value, onInput, onChange, types = null, type = null, onType = null, eyedropper = browserDropper, compact = false, selected = 0, onSelect = null } = {}) {
  let g = normalizeGradient(JSON.parse(JSON.stringify(value || {})));
  let sel = clamp(selected, 0, g.stops.length - 1);
  let dragging = false; // hosts echo live changes through set(); those must not replace the pressed handle
  const emit = (final) => (final ? onChange : onInput)?.(normalizeGradient(g));

  const bar = h("div.of-grad__bar", { role: "slider", tabindex: "0", "aria-label": t("Gradient stops"), title: t("Click to add a color stop") });
  const mids = h("div.of-grad__mids");
  const stopsRow = h("div.of-grad__stops");
  const track = h("div.of-grad__track", bar, mids, stopsRow);

  // ---- selected stop
  const stopColor = colorField({ value: "#000000", alpha: false, label: N_("Color"), onInput: (c) => edit({ color: toHex6(c) }, false), onChange: (c) => edit({ color: toHex6(c) }, true) });
  const dropBtn = eyedropper
    ? iconButton({ icon: "eyedropper", label: "Pick a color from the screen", onClick: async () => {
        const c = await eyedropper();
        if (c) edit({ color: toHex6(c) }, true);
      } })
    : null;
  const stopPos = numField({ label: N_("Pos"), title: t("Stop position"), value: 0, min: 0, max: 100, unit: "%", precision: 1, onInput: (v) => move(v / 100, false), onChange: (v) => move(v / 100, true) });
  const stopAlpha = numField({ label: N_("Op"), title: t("Stop opacity"), value: 100, min: 0, max: 100, unit: "%", precision: 0, onInput: (v) => edit({ alpha: clamp(v, 0, 100) / 100 }, false), onChange: (v) => edit({ alpha: clamp(v, 0, 100) / 100 }, true) });
  const del = iconButton({ icon: "trash3", label: "Delete stop", onClick: () => removeSel() });
  // ---- segment from the selected stop to the next
  const midField = numField({ label: N_("Mid"), title: t("Midpoint between this stop and the next"), value: 50, min: 2, max: 98, unit: "%", precision: 0, onInput: (v) => edit({ mid: clamp(v, 2, 98) / 100 }, false), onChange: (v) => edit({ mid: clamp(v, 2, 98) / 100 }, true) });
  const easeField = selectField({ label: N_("Ease"), value: "linear", options: [{ value: "linear", label: N_("Linear") }, { value: "smooth", label: N_("Smooth") }], onChange: (v) => edit({ ease: v === "smooth" ? "smooth" : undefined }, true) });
  const segRow = h("div.of-row.of-grad__seg", midField.el, easeField.el);

  // ---- whole gradient
  const reverse = iconButton({ icon: "arrow-left-right", label: "Reverse gradient", onClick: () => {
    g.stops = reverseStops(g.stops);
    sel = g.stops.length - 1 - sel;
    render();
    emit(true);
  } });
  const distribute = iconButton({ icon: "distribute-horizontal", label: "Distribute stops evenly", onClick: () => {
    g.stops = distributeStops(g.stops);
    render();
    emit(true);
  } });
  const presetGrid = h("div.of-grad__presets");
  const presetsDd = h("sl-dropdown", { distance: 6, hoist: true, placement: "bottom-end" },
    h("button.of-ibtn", { type: "button", slot: "trigger", "aria-label": t("Gradient presets"), "data-tip": t("Gradient presets") }, h("sl-icon", { name: "palette" })),
    h("div.of-popover.of-grad__presets-pop", presetGrid));
  presetsDd.addEventListener("sl-show", () => fillPresets());
  const stepsField = numField({ label: N_("Steps"), title: t("Hard color steps (0: smooth)"), value: 0, min: 0, max: MAX_STEPS, precision: 0, onInput: (v) => setOpt({ steps: v }, false), onChange: (v) => setOpt({ steps: v }, true) });
  const spreadField = selectField({ label: N_("Repeat"), value: "pad", options: [{ value: "pad", label: N_("None") }, { value: "repeat", label: N_("Repeat") }, { value: "reflect", label: N_("Reflect") }], onChange: (v) => setOpt({ spread: v }, true) });
  const spaceField = selectField({ label: N_("Blend"), value: "srgb", options: [{ value: "srgb", label: "sRGB" }, { value: "linear", label: N_("Linear RGB") }, { value: "oklab", label: "OKLab" }], onChange: (v) => setOpt({ space: v }, true) });

  const typeSeg = types && onType ? segmented(types, type, (v) => onType(v)) : null;

  function fillPresets() {
    const saved = loadSaved();
    const sw = (p, i, own) => {
      const b = h("button.of-grad__preset", { type: "button", "data-tip": own ? t("Saved gradient") : t(p.name), "aria-label": own ? t("Saved gradient") : t(p.name), style: { background: `${rampCss({ stops: p.stops })}, ${CHECKER}` } });
      b.addEventListener("click", () => {
        g.stops = normalizeStops(p.stops);
        sel = 0;
        render();
        emit(true);
        presetsDd.hide?.();
      });
      if (own)
        b.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          const list = loadSaved();
          list.splice(i, 1);
          storeSaved(list);
          fillPresets();
        });
      return b;
    };
    const save = h("button.of-grad__preset.of-grad__preset--add", { type: "button", "data-tip": t("Save the current gradient as a preset"), "aria-label": t("Save the current gradient as a preset") }, h("sl-icon", { name: "plus-lg" }));
    save.addEventListener("click", () => {
      storeSaved([...loadSaved(), { stops: normalizeStops(g.stops).map(({ o, color, alpha, mid, ease }) => ({ o, color, alpha, ...(mid ? { mid } : {}), ...(ease ? { ease } : {}) })) }]);
      fillPresets();
    });
    presetGrid.replaceChildren(
      ...GRADIENT_PRESETS.map((p, i) => sw(p, i, false)),
      ...saved.map((p, i) => sw(p, i, true)),
      save,
      h("div.of-hint.of-grad__presets-hint", t("Right-click a saved gradient to remove it.")),
    );
  }

  function setOpt(patch, final) {
    Object.assign(g, patch);
    g = normalizeGradient(g);
    render();
    emit(final);
  }

  function edit(patch, final) {
    const s = g.stops[sel];
    if (!s) return;
    Object.assign(s, patch);
    for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k];
    render();
    emit(final);
  }

  /** Moves the selected stop (the stops stay sorted; the selection follows it). */
  function move(o, final) {
    const s = g.stops[sel];
    if (!s) return;
    s.o = clamp(o, 0, 1);
    resort(s);
    render();
    emit(final);
  }
  function resort(s) {
    g.stops.sort((a, b) => a.o - b.o);
    sel = g.stops.indexOf(s);
  }

  function removeSel() {
    if (g.stops.length <= 2) return;
    g.stops.splice(sel, 1);
    sel = clamp(sel - 1, 0, g.stops.length - 1);
    render();
    emit(true);
  }

  function addAt(o) {
    const r = addStop(g, o);
    g.stops = r.stops;
    sel = Math.max(0, r.index);
    render();
    emit(true);
  }

  const xOf = (ev) => {
    const r = track.getBoundingClientRect();
    return clamp((ev.clientX - r.left) / (r.width || 1), 0, 1);
  };

  function render() {
    onSelect?.(sel);
    bar.style.background = `${rampCss(g)}, ${CHECKER}`;
    stopsRow.replaceChildren(
      ...g.stops.map((s, i) => {
        const b = h("button.of-grad__stop", { type: "button", style: { left: `${s.o * 100}%`, "--c": cssColor(typeof s.color === "string" ? s.color : "#808080", 1) }, class: i === sel ? "sel" : "", "aria-label": t("Color stop {n}", { n: i + 1 }) });
        b.addEventListener("pointerdown", (e) => dragStop(e, b, s));
        return b;
      }),
    );
    renderMids();
    renderFields();
  }

  function renderMids() {
    mids.replaceChildren(
      ...g.stops.slice(0, -1).map((s, i) => {
        const n = g.stops[i + 1];
        if (n.o - s.o < 0.04) return h("span");
        const m = s.mid ?? 0.5;
        const d = h("button.of-grad__mid", { type: "button", style: { left: `${(s.o + (n.o - s.o) * m) * 100}%` }, class: i === sel ? "sel" : "", "aria-label": t("Midpoint") });
        d.addEventListener("pointerdown", (e) => dragMid(e, d, i));
        return d;
      }),
    );
  }

  /** Selects without rebuilding the stops: a pressed handle has to stay in the page while it is dragged. */
  function mark(row) {
    onSelect?.(sel);
    [...row.children].forEach((c, i) => c.classList.toggle("sel", i === sel));
    renderFields();
  }

  function renderFields() {
    const s = g.stops[sel] || g.stops[0];
    stopColor.set(typeof s.color === "string" ? toHex6(s.color) : "#808080");
    stopPos.set(s.o * 100);
    stopAlpha.set((s.alpha ?? 1) * 100);
    const hasNext = sel < g.stops.length - 1;
    segRow.hidden = !hasNext;
    midField.set((s.mid ?? 0.5) * 100);
    easeField.set(s.ease === "smooth" ? "smooth" : "linear");
    del.disabled = g.stops.length <= 2;
    stepsField.set(g.steps || 0);
    spreadField.set(g.spread || "pad");
    spaceField.set(g.space || "srgb");
  }

  function dragStop(e, b, s) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    sel = g.stops.indexOf(s);
    b.setPointerCapture(e.pointerId);
    dragging = true;
    const y0 = e.clientY;
    let moved = false;
    let off = false;
    const mv = (ev) => {
      moved = true;
      // dragged well below the bar: the stop goes when released (as in most editors)
      off = g.stops.length > 2 && ev.clientY - y0 > 28;
      b.style.opacity = off ? "0.35" : "";
      s.o = xOf(ev);
      resort(s);
      b.style.left = `${s.o * 100}%`;
      onSelect?.(sel);
      renderMids();
      renderFields();
      bar.style.background = `${rampCss(g)}, ${CHECKER}`;
      emit(false);
    };
    const up = () => {
      dragging = false;
      b.removeEventListener("pointermove", mv);
      b.removeEventListener("pointerup", up);
      b.removeEventListener("pointercancel", up);
      if (off) return removeSel();
      render();
      if (moved) emit(true);
    };
    b.addEventListener("pointermove", mv);
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    mark(stopsRow);
    renderMids();
    bar.focus({ preventScroll: true });
  }

  function dragMid(e, d, i) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    sel = i;
    d.setPointerCapture(e.pointerId);
    dragging = true;
    let moved = false;
    const mv = (ev) => {
      moved = true;
      const a = g.stops[i];
      const b = g.stops[i + 1];
      const m = clamp((xOf(ev) - a.o) / (b.o - a.o || 1), 0.02, 0.98);
      if (Math.abs(m - 0.5) < 0.01) delete a.mid;
      else a.mid = Math.round(m * 1000) / 1000;
      d.style.left = `${(a.o + (b.o - a.o) * (a.mid ?? 0.5)) * 100}%`;
      bar.style.background = `${rampCss(g)}, ${CHECKER}`;
      emit(false);
    };
    const up = () => {
      dragging = false;
      d.removeEventListener("pointermove", mv);
      d.removeEventListener("pointerup", up);
      d.removeEventListener("pointercancel", up);
      render();
      if (moved) emit(true);
    };
    d.addEventListener("pointermove", mv);
    d.addEventListener("pointerup", up);
    d.addEventListener("pointercancel", up);
    mark(mids);
  }

  bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    addAt(xOf(e));
  });
  bar.addEventListener("keydown", (e) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      removeSel();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      const d = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01);
      move((g.stops[sel]?.o ?? 0) + d, true);
    } else if (e.key === "Tab" && !e.altKey && g.stops.length) {
      // Tab cycles through the stops while the bar has focus (Shift+Tab backwards); leaves at the ends
      const next = sel + (e.shiftKey ? -1 : 1);
      if (next < 0 || next >= g.stops.length) return;
      e.preventDefault();
      sel = next;
      render();
    }
  });

  const el = h(
    "div.of-grad",
    { class: compact ? "of-grad--compact" : "" },
    typeSeg ? h("div.of-row.of-grad__types", typeSeg.el) : null,
    track,
    h("div.of-row.of-grad__stoprow", stopColor.el, dropBtn, stopPos.el, stopAlpha.el, del),
    segRow,
    h("div.of-row.of-grad__opts", stepsField.el, spreadField.el, spaceField.el),
    h("div.of-row.of-grad__tools", reverse, distribute, presetsDd),
  );
  render();
  return {
    el,
    set(f) {
      if (dragging) return;
      g = normalizeGradient(JSON.parse(JSON.stringify(f || {})));
      sel = clamp(sel, 0, g.stops.length - 1);
      render();
    },
    setType(v) {
      typeSeg?.set(v);
    },
    /** The selected stop index (hosts that draw stops on the canvas highlight it). */
    get selected() {
      return sel;
    },
    select(i) {
      sel = clamp(i, 0, g.stops.length - 1);
      render();
    },
  };
}
