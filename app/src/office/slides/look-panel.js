// Presentation app: the bar at the selected object (the few things people reach for) and the Format panel beside the
// canvas (everything about the look of the selection, or of the slide when nothing is selected). Both only call
// commands and view.format/commit, so every change is one undo step.
//
//   createSelectionBar(view) → { el, update() }
//   createLookPanel(view) → { el, refresh(), focus() }
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { button, colorPicker, officeContextMenu } from "../toolkit/ui.js";
import * as M from "./model.js";
import * as L from "./look.js";
import { COLOR_SETS, FONT_PAIRS, applyColors, applyFonts, suggest } from "./suggest.js";
import { updateSlideNode } from "./slide-dom.js";

export const SHAPE_LABELS = {
  rect: N_("Rectangle"), roundRect: N_("Rounded rectangle"), pill: N_("Pill"), ellipse: N_("Ellipse"), triangle: N_("Triangle"), diamond: N_("Diamond"), pentagon: N_("Pentagon"), hexagon: N_("Hexagon"), octagon: N_("Octagon"), star: N_("Star"), heart: N_("Heart"), cloud: N_("Cloud"), speech: N_("Speech bubble"), parallelogram: N_("Parallelogram"), trapezoid: N_("Trapezoid"), plus: N_("Cross"), ring: N_("Ring"), chevron: N_("Chevron"), arrow: N_("Arrow"), doubleArrow: N_("Double arrow"), line: N_("Line"),
};
export const TRANSITION_LABELS = { none: N_("No transition"), fade: N_("Fade"), slide: N_("Slide in"), wipe: N_("Wipe"), cover: N_("Cover"), zoom: N_("Zoom"), morph: N_("Morph") };
const DIRS = [["left", N_("From the right")], ["right", N_("From the left")], ["up", N_("From below")], ["down", N_("From above")]];
const ALIGNS = [["left", N_("Align left edges"), "align-start"], ["center", N_("Align centers"), "align-center"], ["right", N_("Align right edges"), "align-end"], ["top", N_("Align tops"), "align-top"], ["middle", N_("Align middles"), "align-middle"], ["bottom", N_("Align bottoms"), "align-bottom"]];

/** Theme colors with a lighter and a darker step, offered above the palette of every color picker of a deck. */
export function themeColors(deck) {
  const th = deck.theme;
  const base = [th.text, th.bg, th.accent, th.accent2];
  const steps = (c) => [L.mixColor(c, "#ffffff", 0.7), L.mixColor(c, "#ffffff", 0.35), L.mixColor(c, "#000000", 0.3)];
  return [...new Set([...base, ...steps(th.accent), ...steps(th.accent2)])].slice(0, 10);
}
/** Gradients made from the theme's colors. */
export function themeGradients(deck) {
  const { accent: a, accent2: b, bg, text } = deck.theme;
  const g = (from, to, angle = 45) => ({ type: "linear", angle, stops: [{ at: 0, color: from }, { at: 1, color: to }] });
  return [g(a, b), g(a, L.mixColor(a, "#000000", 0.45), 90), g(b, L.mixColor(b, "#000000", 0.45), 90), g(L.mixColor(a, bg, 0.55), bg, 90), g(L.mixColor(b, bg, 0.75), L.mixColor(a, bg, 0.75)), g(L.mixColor(text, a, 0.3), text, 90), { type: "radial", angle: 0, stops: [{ at: 0, color: L.mixColor(a, "#ffffff", 0.3) }, { at: 1, color: L.mixColor(a, "#000000", 0.45) }] }];
}

/** A small outline of a shape, for menus. */
export function shapeIcon(shape, size = 18) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "-1 -1 18 18", "aria-hidden": "true", class: "of-sl-shape-icon" })) svg.setAttribute(k, v);
  const wide = ["pill", "speech", "parallelogram", "trapezoid", "arrow", "doubleArrow", "cloud"].includes(shape);
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", M.pathToSvg(shape === "line" ? [["M", 1, 15], ["L", 15, 1]] : L.shapePath(shape, 16, wide ? 11 : 16)));
  if (wide) p.setAttribute("transform", "translate(0 2.5)");
  svg.append(p);
  return svg;
}
/** A button that opens a grid of shapes. */
export function shapeMenu({ icon, label, shapes, onPick, extra = [] }) {
  const grid = h("div.of-sl-shapes", { role: "group", "aria-label": t(label) }, ...shapes.map((s) => {
    const b = h("button.of-tk-btn", { type: "button", "aria-label": t(SHAPE_LABELS[s]), "data-tip": t(SHAPE_LABELS[s]), "data-shape": s }, shapeIcon(s));
    b.addEventListener("click", () => (dd.hide(), onPick(s)));
    return b;
  }), ...extra.map(({ label: text, run }) => {
    const b = h("button.of-tk-btn.of-sl-shapes__text", { type: "button" }, t(text));
    b.addEventListener("click", () => (dd.hide(), run()));
    return b;
  }));
  const dd = h("sl-dropdown", { hoist: true }, h("button.of-tk-btn", { slot: "trigger", type: "button", "aria-label": t(label), "data-tip": t(label) }, h("sl-icon", { name: icon, "aria-hidden": "true" }), h("sl-icon.of-sl-caret", { name: "chevron-down", "aria-hidden": "true" })), grid);
  return dd;
}

const isLine = (e) => e.type === "shape" && e.shape === "line";
const isBox = (e) => (e.type === "text" || e.type === "shape") && !isLine(e);

export function createSelectionBar(view) {
  const el = h("div.of-sl-bar", { role: "toolbar", "aria-label": t("Selected object"), hidden: true });
  el.addEventListener("pointerdown", (e) => e.stopPropagation());
  let key = "";
  let sync = () => {};
  const cmd = (icon, label, id, args) => button({ icon, label, onClick: () => view.run(id, args) });
  const color = (label, icon, onPick, allowNone = true) => colorPicker({ label, icon, value: null, allowNone, theme: () => themeColors(view.deck), onPick });

  function build(els) {
    const items = [];
    const syncs = [];
    const one = els.length === 1 ? els[0] : null;
    if (view.cropping) {
      items.push(button({ icon: "bounding-box", label: N_("Show the whole picture"), onClick: () => view.setCrop(null) }), button({ icon: "check-lg", label: N_("Done"), text: t("Done"), onClick: () => view.run("slides.crop") }));
    } else {
      if (els.some(isBox)) {
        const p = color(N_("Fill color"), "paint-bucket", (fill) => view.run("slides.format", { fill, gradient: null }));
        syncs.push((now) => p.set(now.find(isBox)?.fill || null));
        items.push(p.el);
      }
      if (els.some(isLine) || els.some((e) => e.type === "image")) {
        const p = color(N_("Outline color"), "border-style", (stroke) => view.run("slides.format", { stroke, ...(stroke ? { strokeWidth: Math.max(1, view.selected[0]?.strokeWidth || 2) } : {}) }));
        syncs.push((now) => p.set(now[0].stroke || null));
        items.push(p.el);
      }
      if (els.some((e) => e.style && !isLine(e))) {
        const p = color(N_("Text color"), "fonts", (c) => view.run("slides.format", { style: { color: c } }), false);
        syncs.push((now) => p.set(M.textLook(view.deck, now.find((e) => e.style)).color));
        items.push(p.el);
      }
      if (one?.type === "image") items.push(cmd("crop", N_("Crop"), "slides.crop"), shapeMenu({ icon: "mask", label: N_("Cut out in a shape"), shapes: L.MASKS, onPick: (mask) => view.run("slides.format", { mask }), extra: [{ label: N_("No shape"), run: () => view.run("slides.format", { mask: null }) }] }));
      if (els.length > 1) {
        const grid = h("div.of-sl-shapes", { role: "group", "aria-label": t("Align") }, ...ALIGNS.map(([how, label, icon]) => cmd(icon, label, "slides.align", { how })), cmd("distribute-horizontal", N_("Distribute horizontally"), "slides.distributeH"), cmd("distribute-vertical", N_("Distribute vertically"), "slides.distributeV"));
        items.push(h("sl-dropdown", { hoist: true }, h("button.of-tk-btn", { slot: "trigger", type: "button", "aria-label": t("Align and distribute"), "data-tip": t("Align and distribute") }, h("sl-icon", { name: "align-center", "aria-hidden": "true" }), h("sl-icon.of-sl-caret", { name: "chevron-down", "aria-hidden": "true" })), grid));
        items.push(els.every((e) => e.group && e.group === els[0].group) ? cmd("union", N_("Ungroup"), "slides.ungroup") : cmd("intersect", N_("Group"), "slides.group"));
      }
      const paint = button({ icon: "brush", label: N_("Copy format to another object"), toggle: true, onClick: () => view.run("slides.formatPainter") });
      syncs.push(() => paint.setAttribute("aria-pressed", String(!!view.painter)));
      items.push(paint, cmd("sliders", N_("Format panel"), "slides.formatPanel"));
    }
    const more = button({ icon: "three-dots", label: N_("More"), onClick: (e) => officeContextMenu(view.app, e, "office-slides", { view, target: "element" }) });
    if (!view.cropping) items.push(more);
    el.replaceChildren(...items);
    sync = (now) => syncs.forEach((f) => f(now));
  }

  return {
    el,
    /** Shows, fills and places the bar for the current selection. */
    update() {
      const els = view.selected;
      const show = els.length > 0 && !view.editing && !view.busy && view.mode === "normal" && !view.animPlayer;
      el.hidden = !show;
      if (!show) return;
      const k = [view.cropping || "", els.length > 1, ...new Set(els.map((e) => (isLine(e) ? "line" : e.type))), els.length > 1 && els.every((e) => e.group && e.group === els[0].group)].join();
      if (k !== key || !el.childElementCount) build(els);
      key = k;
      sync(els);
      const host = view.main.getBoundingClientRect(), stage = view.stage.getBoundingClientRect();
      const boxes = [...view.overlay.querySelectorAll(".of-sl-sel, .of-sl-handle.is-rot")].map((n) => n.getBoundingClientRect());
      const top = Math.min(...boxes.map((b) => b.top)), bottom = Math.max(...boxes.map((b) => b.bottom));
      const left = Math.min(...boxes.map((b) => b.left)), right = Math.max(...boxes.map((b) => b.right));
      const w = el.offsetWidth, hh = el.offsetHeight;
      const above = top - hh - 8, below = bottom + 12;
      const y = above >= stage.top + 4 ? above : below + hh <= stage.bottom - 4 ? below : stage.top + 4;
      const x = Math.max(stage.left + 4, Math.min(stage.right - w - 4, (left + right) / 2 - w / 2));
      el.style.left = `${Math.round(x - host.left)}px`;
      el.style.top = `${Math.round(y - host.top)}px`;
    },
  };
}

export function createLookPanel(view) {
  const body = h("div.of-sl-look__body");
  const title = h("strong");
  const el = h("aside.of-sl-anims.of-sl-look", { "aria-label": t("Format") }, h("header", title, button({ icon: "x-lg", label: N_("Close"), onClick: () => view.run("slides.formatPanel") })), body);
  let held = false; // a slider is being dragged: rebuilding would take it out of the hand
  const deck = () => view.deck;
  const fmt = (patch, key) => view.format(patch, N_("Format"), key ? { coalesce: `look:${[...view.sel].join()}:${key}` } : undefined);

  const row = (label, ...kids) => h("label.of-sl-look__row", h("span", t(label)), ...kids);
  const group = (label, ...kids) => h("div.of-sl-look__row", { role: "group", "aria-label": t(label) }, h("span", t(label)), h("span.of-sl-look__set", ...kids));
  const section = (label, ...kids) => h("section", h("h3", t(label)), ...kids.filter(Boolean));
  const num = (label, value, { min = -9999, max = 9999, step = 1, unit = "px" }, onSet) => {
    const i = h("input.of-tk-input", { type: "number", min, max, step, value: String(value), "aria-label": `${t(label)} (${unit})` });
    i.addEventListener("change", () => (i.value !== "" && Number.isFinite(+i.value) ? onSet(Math.max(min, Math.min(max, +i.value))) : (i.value = String(value))));
    i.addEventListener("keydown", (e) => e.stopPropagation());
    return i;
  };
  const range = (label, value, { min = 0, max = 100, unit = "%" }, onSet) => {
    const out = h("output", `${value} ${unit}`);
    const i = h("input", { type: "range", min, max, value: String(value), "aria-label": t(label) });
    i.addEventListener("pointerdown", () => (held = true));
    i.addEventListener("input", () => {
      out.textContent = `${i.value} ${unit}`;
      onSet(+i.value);
    });
    i.addEventListener("change", () => ((held = false), (shown = ""), refresh()));
    return row(label, i, out);
  };
  const select = (label, value, options, onPick) => {
    const s = h("select.of-tk-input", options.map(([v, text]) => h("option", { value: v }, t(text))));
    s.value = value;
    s.addEventListener("change", () => onPick(s.value));
    return row(label, s);
  };
  const swatch = (label, value, onPick, allowNone = false) => colorPicker({ label, icon: "palette", value, allowNone, theme: () => themeColors(deck()), onPick }).el;

  /** Fill fields shared by objects and the slide background: `set({ color } | { gradient })`. */
  function fill(color, gradient, set, allowNone) {
    const mode = gradient ? "gradient" : color ? "color" : "none";
    const first = themeGradients(deck())[0];
    const kids = [select(N_("Fill"), mode, [["none", allowNone], ["color", N_("Color")], ["gradient", N_("Gradient")]], (m) => set(m === "none" ? { color: null } : m === "color" ? { color: color || gradient?.stops[0].color || deck().theme.accent } : { gradient: gradient || first }))];
    if (mode === "color") kids.push(group(N_("Color"), swatch(N_("Color"), color, (c) => set({ color: c }))));
    if (mode === "gradient") {
      const stop = (i) => swatch(i ? N_("Second color") : N_("First color"), gradient.stops.at(i ? -1 : 0).color, (c) => set({ gradient: { ...gradient, stops: gradient.stops.map((s, k) => (k === (i ? gradient.stops.length - 1 : 0) ? { ...s, color: c } : s)) } }));
      kids.push(
        h("div.of-sl-look__grads", { role: "group", "aria-label": t("Gradients in the theme’s colors") }, ...themeGradients(deck()).map((g, i) => h("button", { type: "button", "aria-label": t("Gradient {n}", { n: i + 1 }), "aria-pressed": String(JSON.stringify(g) === JSON.stringify(gradient)), style: { background: L.gradientCss(g) }, onclick: () => set({ gradient: g }) }))),
        group(N_("Colors"), stop(0), button({ icon: "arrow-left-right", label: N_("Swap colors"), onClick: () => set({ gradient: { ...gradient, stops: gradient.stops.map((s) => ({ ...s, at: 1 - s.at })) } }) }), stop(1)),
        select(N_("Style"), gradient.type, [["linear", N_("Linear")], ["radial", N_("Radial")]], (type) => set({ gradient: { ...gradient, type } })),
      );
      if (gradient.type === "linear") kids.push(range(N_("Angle"), gradient.angle, { max: 359, unit: "°" }, (angle) => set({ gradient: { ...gradient, angle } }, "angle")));
    }
    return kids;
  }

  function objectFields(els) {
    const e = els[0];
    const boxes = els.filter(isBox);
    const out = [];
    if (boxes.length) out.push(section(N_("Fill"), ...fill(boxes[0].fill, boxes[0].gradient, (p, key) => fmt("gradient" in p ? { gradient: p.gradient } : { fill: p.color, gradient: null }, key), N_("None"))));
    if (els.some((x) => x.type !== "chart")) out.push(section(N_("Stroke"),
      group(N_("Color"), swatch(N_("Outline color"), e.stroke || null, (stroke) => fmt({ stroke, ...(stroke && !e.strokeWidth ? { strokeWidth: 2 } : {}) }), !isLine(e))),
      e.stroke && e.type !== "table" ? row(N_("Width"), num(N_("Width"), e.strokeWidth || 0, { min: 0, max: 100 }, (strokeWidth) => fmt({ strokeWidth }))) : null,
      e.stroke && e.type !== "table" ? select(N_("Line style"), e.dash || "", [["", N_("Solid")], ["dash", N_("Dashed")], ["dot", N_("Dotted")]], (dash) => fmt({ dash: dash || null })) : null,
      e.type === "table" ? select(N_("Table lines"), e.grid || "", [["", N_("All")], ["rows", N_("Between rows")], ["none", N_("None")]], (grid) => fmt({ grid: grid || null })) : null,
      e.shape === "roundRect" || e.mask === "roundRect" ? range(N_("Corner radius"), Math.round((e.radius ?? L.ROUND) * 200), {}, (v) => fmt({ radius: v / 200 }, "radius")) : null,
      isLine(e) ? select(N_("Arrowheads"), e.ends || "", [["", N_("None")], ["end", N_("At the end")], ["start", N_("At the start")], ["both", N_("At both ends")]], (ends) => fmt({ ends: ends || null })) : null));
    const s = e.shadow;
    out.push(section(N_("Effects"),
      range(N_("Opacity"), Math.round((e.opacity ?? 1) * 100), {}, (v) => fmt({ opacity: v / 100 }, "opacity")),
      select(N_("Shadow"), !s ? "none" : s.blur <= 10 ? "small" : s.blur <= 24 ? "medium" : "large", [["none", N_("None")], ["small", N_("Small")], ["medium", N_("Medium")], ["large", N_("Large")]], (v) => fmt({ shadow: { none: null, small: { x: 0, y: 2, blur: 6, alpha: 0.25 }, medium: { x: 0, y: 6, blur: 18, alpha: 0.28 }, large: { x: 0, y: 16, blur: 40, alpha: 0.32 } }[v] })),
      s ? range(N_("Strength"), Math.round(s.alpha * 100), { min: 1 }, (v) => fmt({ shadow: { ...s, alpha: v / 100 } }, "shadow")) : null));
    if (e.type === "image") out.push(section(N_("Picture"), h("div.of-sl-look__buttons",
      button({ icon: "crop", label: N_("Crop"), text: t("Crop"), onClick: () => view.run("slides.crop") }),
      shapeMenu({ icon: "mask", label: N_("Cut out in a shape"), shapes: L.MASKS, onPick: (mask) => fmt({ mask }), extra: [{ label: N_("No shape"), run: () => fmt({ mask: null }) }] }),
      button({ icon: "aspect-ratio", label: N_("Fill the slide"), onClick: () => view.run("slides.fillSlide") }),
      button({ icon: "arrow-repeat", label: N_("Replace picture…"), onClick: () => view.run("slides.replaceImage") }))));
    if (els.length === 1) {
      const pos = (k) => num({ x: "X", y: "Y", w: N_("Width"), h: N_("Height") }[k], e[k], k === "w" || k === "h" ? { min: 1 } : {}, (v) => fmt({ [k]: v }));
      out.push(section(N_("Size and position"),
        group(N_("Position"), pos("x"), pos("y")), group(N_("Size"), pos("w"), pos("h")),
        row(N_("Rotation"), num(N_("Rotation"), e.rot || 0, { min: -360, max: 360, unit: "°" }, (rot) => fmt({ rot: ((rot % 360) + 360) % 360 })))));
    }
    out.push(h("div.of-sl-look__buttons", button({ icon: "symmetry-vertical", label: N_("Flip horizontally"), onClick: () => view.run("slides.flipH") }), button({ icon: "symmetry-horizontal", label: N_("Flip vertically"), onClick: () => view.run("slides.flipV") })), h("div.of-sl-look__buttons", ...ALIGNS.map(([how, label, icon]) => button({ icon, label, onClick: () => view.run("slides.align", { how }) }))));
    return out;
  }

  function transition(s) {
    const tr = s.transition;
    const set = (patch) => {
      view.run("slides.transition", patch);
      view.previewTransition();
    };
    const i = M.slideIndex(deck(), s.id);
    return section(N_("Transition into this slide"),
      select(N_("Effect"), tr.type, Object.entries(TRANSITION_LABELS), (type) => set({ type })),
      ["slide", "wipe", "cover"].includes(tr.type) ? select(N_("Direction"), tr.dir || "left", DIRS, (dir) => set({ dir })) : null,
      tr.type === "none" ? null : row(N_("Duration"), num(N_("Duration"), tr.duration, { min: 0.1, max: 5, step: 0.1, unit: "s" }, (duration) => set({ duration }))),
      tr.type === "morph" ? h("p.of-sl-anims__hint", i ? t("Objects that are on both slides move from one place to the other. Duplicate a slide and change the copy.") : t("Morph needs a slide before this one.")) : null,
      row(N_("Go on after"), num(N_("Go on after"), tr.after ?? "", { min: 0, max: 3600, step: 1, unit: "s" }, (after) => view.run("slides.transition", { after }))),
      h("div.of-sl-look__buttons",
        tr.type === "none" ? null : button({ icon: "play-circle", label: N_("Preview"), text: t("Preview"), onClick: () => view.previewTransition() }),
        tr.after == null ? null : button({ icon: "x-lg", label: N_("Only on click"), text: t("Only on click"), onClick: () => view.run("slides.transition", { after: null }) }),
        button({ icon: "files", label: N_("Use on all slides"), text: t("Use on all slides"), onClick: () => view.run("slides.transitionAll") })));
  }

  function slideFields() {
    const s = view.slide;
    const pseudo = M.isPseudo(s.id);
    if (pseudo && s.id !== M.MASTER_ID) return [h("p.of-sl-anims__hint", t("Select an object to change its look."))];
    const pickRow = (cls, label, list, current, draw, run) => h(`div.${cls}`, { role: "group", "aria-label": t(label) }, ...list.map((x) => {
      const b = draw(x);
      b.setAttribute("aria-pressed", String(!!current(x)));
      b.addEventListener("click", () => run(x));
      return b;
    }));
    const th = deck().theme;
    const themes = section(N_("Colors of the presentation"),
      pickRow("of-sl-look__colors", N_("Colors of the presentation"), COLOR_SETS, (c) => ["bg", "text", "accent", "accent2"].every((k) => c[k] === th[k]),
        (c) => h("button", { type: "button", "aria-label": t(c.name), "data-tip": t(c.name), style: { background: c.bg, color: c.text } }, h("i", { style: { background: c.accent } }), h("i", { style: { background: c.accent2 } })),
        (c) => view.commit(N_("Theme Colors"), applyColors(deck(), c.id))));
    const fonts = section(N_("Fonts of the presentation"),
      pickRow("of-sl-look__fonts", N_("Fonts of the presentation"), FONT_PAIRS, (f) => f.heading === th.heading && f.body === th.body,
        (f) => h("button", { type: "button", "aria-label": `${f.heading}, ${f.body}` }, h("b", { style: { fontFamily: `"${f.heading}", sans-serif` } }, f.heading), h("span", { style: { fontFamily: `"${f.body}", sans-serif` } }, f.body)),
        (f) => view.commit(N_("Theme Fonts"), applyFonts(deck(), f.id))),
      h("div.of-sl-look__buttons", button({ icon: "palette", label: N_("Themes…"), text: t("Themes…"), onClick: () => view.run("slides.themeDialog") })));
    const layouts = pseudo ? null : (drawIdeas(), ideaSection);
    const bg = s.background;
    const set = (background, key) => view.commit(N_("Background"), M.updateSlide(deck(), s.id, { background }), key ? { coalesce: `bg:${s.id}:${key}` } : undefined);
    return [
      layouts,
      section(N_("Background"), ...fill(bg?.color, bg?.gradient, (p, key) => set("gradient" in p ? { gradient: p.gradient } : p.color ? { color: p.color } : null, key), N_("From the theme")),
        h("div.of-sl-look__buttons", button({ icon: "image", label: N_("Picture…"), text: t("Picture…"), onClick: () => view.run("slides.backgroundImage") }), button({ icon: "film", label: N_("Video…"), text: t("Video…"), onClick: () => view.run("slides.backgroundVideo") })),
        pseudo ? null : h("div.of-sl-look__buttons", button({ icon: "files", label: N_("Use on all slides"), text: t("Use on all slides"), onClick: () => view.run("slides.backgroundAll") }))),
      pseudo ? null : transition(s),
      themes, fonts,
    ].filter(Boolean);
  }

  // The suggestions follow the slide a moment later, one after another; a button takes the slide as it is when clicked.
  const ideaRow = h("div.of-sl-look__ideas", { role: "group", "aria-label": t("Layout suggestions") });
  const ideaSection = section(N_("Layout suggestions"), ideaRow);
  const ideaButtons = new Map(); // id → { button, box, node }
  let ideaTimer = 0, ideaOf = null, shown = "";
  const useIdea = (id) => {
    const o = suggest(deck(), view.slide.id).find((x) => x.id === id);
    if (o) view.commit(N_("Layout"), M.updateSlide(deck(), view.slide.id, o.slide));
  };
  function drawIdeas() {
    if (M.isPseudo(view.cur)) return;
    const s = view.slide, of = [s, deck().theme, deck().media, deck().master];
    if (ideaOf?.every((x, i) => x === of[i])) return;
    const first = !ideaOf || ideaOf[0].id !== s.id;
    ideaOf = of;
    clearTimeout(ideaTimer);
    if (first) showIdeas(suggest(deck(), s.id));
    ideaTimer = setTimeout(() => {
      const list = suggest(deck(), view.slide.id);
      showIdeas(list);
      const next = () => {
        const o = list.shift();
        if (!o || !el.isConnected) return;
        const b = ideaButtons.get(o.id), { w, h: hh } = deck().size;
        updateSlideNode(b.node, deck(), o.slide, view.urls.thumbs);
        Object.assign(b.box.style, { width: "104px", height: `${Math.round((hh * 104) / w)}px` });
        Object.assign(b.node.style, { transform: `scale(${104 / w})`, transformOrigin: "0 0" });
        ideaTimer = setTimeout(next);
      };
      next();
    }, first ? 60 : 300);
  }
  function showIdeas(list) {
    ideaSection.hidden = list.length < 2;
    const nodes = list.map((o) => {
      let b = ideaButtons.get(o.id);
      if (!b) {
        const node = h("div.of-sl-slide"), box = h("div.of-sl-scaled", node);
        ideaButtons.set(o.id, (b = { node, box, button: h("button", { type: "button", "aria-label": t(o.name), "data-tip": t(o.name), "data-idea": o.id, onclick: () => useIdea(o.id) }, box) }));
      }
      return b.button;
    });
    if (nodes.length !== ideaRow.children.length || nodes.some((n, i) => n !== ideaRow.children[i])) ideaRow.replaceChildren(...nodes);
  }

  function refresh() {
    if (held) return;
    const els = view.selected;
    // moving an object or writing does not change what the panel shows about the slide
    const s = view.slide, { theme, size } = deck();
    const now = JSON.stringify([els, theme, size, view.cropping, ...(els.length ? [] : [s.id, s.background, s.transition])]);
    if (now === shown) return els.length ? undefined : drawIdeas();
    shown = now;
    title.textContent = els.length > 1 ? t("{n} objects", { n: els.length }) : els.length ? t("Format") : t("Slide");
    const focusable = () => [...body.querySelectorAll("select, input, button")];
    const focus = body.contains(document.activeElement) ? focusable().indexOf(document.activeElement) : -1;
    const top = body.scrollTop;
    body.replaceChildren(...(els.length ? objectFields(els) : slideFields()));
    body.scrollTop = top;
    if (focus >= 0) focusable()[focus]?.focus();
  }

  return { el, refresh, follow: refresh, focus: () => body.querySelector("select, input, button")?.focus(), current: null };
}
