// The Adjust panel of Pixel. First level: the histogram, a search, what is on the picture already, and a short list by
// task (list.js). An entry opens as a page of its own with a graph (ui/graphs/) or sliders (fields.js), its strength,
// and in the header: hold to compare, mask, eye, reset. Opening and leaving: session.js.
import { t, N_ } from "../../i18n/index.js";
import { h, empty, clone, frameScheduler } from "../../core/util.js";
import { listEffects, getEffect, autoLevels, autoContrast, autoColor } from "../../engine/pixel/index.js";
import { mergeDown } from "../../core/raster.js";
import { addLayerMask } from "../../core/pixel.js";
import { reparent } from "../../core/ops.js";
import { button, iconButton, sliderField, switchField } from "../controls.js";
import { ctx2d } from "../../core/doc.js";
import { buildPageDL } from "../../engine/dl.js";
import { renderToCanvas } from "../../engine/backends/canvas.js";
import { getController } from "../histogram/panel.js";
import { drawHistogram, seriesFor, fitCanvas, onResize } from "../histogram/draw.js";
import { createAdjustWidget } from "../histogram/widgets.js";
import { createFields } from "./fields.js";
import { TASKS, iconOf, shortName } from "./list.js";
import { startEffect, closeEffect, keepDraft, isDraft, inUse, watchDraft } from "./session.js";

const active = (app) => (app.doc && app.activeNode?.type === "adjust" ? app.activeNode : null);

/** Adjustments on this page, the topmost first, also those that belong to one layer. */
function used(app) {
  const out = [];
  const walk = (n) => {
    for (const c of [...(n.children || [])].reverse()) {
      if (c.type === "adjust") out.push(c);
      walk(c);
    }
  };
  if (app.page) walk(app.page.root);
  return out;
}

/** Shows the picture without `nodes` while the button is held; not an undo step. */
function holdButton(app, nodes, make) {
  const b = make();
  let off = [];
  const show = () => {
    for (const n of off) (n.visible = true), app.doc?.touch(n);
    if (off.length) app.requestRender();
    off = [];
    b.classList.remove("active");
  };
  const hide = () => {
    if (off.length) return;
    off = nodes().filter((n) => n.visible);
    for (const n of off) (n.visible = false), app.doc.touch(n);
    app.requestRender();
    b.classList.add("active");
  };
  b.addEventListener("pointerdown", (e) => (b.setPointerCapture?.(e.pointerId), hide()));
  b.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), hide()));
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture", "blur", "keyup"]) b.addEventListener(ev, show);
  return b;
}

export function createAdjustPanel(app) {
  const el = h("div.of-panel.of-adj");
  const effects = listEffects();
  const find = (id) => effects.find((e) => e.id === id);
  const known = new Set(TASKS.flatMap((k) => [...k.show, ...k.more]));
  const extra = effects.filter((e) => !known.has(e.id));
  const opened = new Set(); // tasks that show everything
  let query = "";
  let usedTop = 0; // place in a long "On this picture"
  let page = null; // { node, update }
  let sig = "";
  watchDraft(app);

  // ------------------------------------------------------------------ first level

  const ctl = getController(app);
  const canvas = h("canvas.of-adj__hist", { role: "img", "aria-label": t("Histogram of the picture") });
  const paint = () => {
    const a = ctl.result?.a;
    drawHistogram(canvas, { series: a ? seriesFor(a, "rgb") : [], size: fitCanvas(canvas) });
  };
  ctl.subscribe({ visible: () => canvas.isConnected && canvas.clientWidth > 0, update: paint });
  onResize(canvas, () => (ctl.result ? paint() : ctl.request(true)));

  /** Auto: a Levels or Curves layer with values from the picture. */
  async function auto(fn, name) {
    const s = Math.min(1, 512 / Math.max(app.page.w, app.page.h));
    const width = Math.max(1, Math.round(app.page.w * s)), height = Math.max(1, Math.round(app.page.h * s));
    const img = ctx2d(renderToCanvas(buildPageDL(app.doc, app.page), { scale: s, width, height, bg: app.page.bg })).getImageData(0, 0, width, height);
    const node = await startEffect(app, "adjustment", "levels");
    if (node) app.doc.set(node, { name, params: { ...node.params, ...fn(img) } }, name);
  }

  function autoMenu() {
    const item = (label, fn) => {
      const m = h("sl-menu-item", t(label));
      m.addEventListener("click", () => auto(fn, label));
      return m;
    };
    return h("sl-dropdown", { hoist: true, distance: 4 },
      h("sl-button", { slot: "trigger", size: "small", caret: true, title: t("Set tone and color from the picture") }, t("Auto")),
      h("sl-menu", item(N_("Auto Levels"), autoLevels), item(N_("Auto Contrast"), autoContrast), item(N_("Auto Color"), autoColor)));
  }

  function entry(e) {
    const b = h("button.of-adj__item", { type: "button" }, h("sl-icon", { name: iconOf(e.id) }), h("span", t(shortName(e))));
    b.dataset.effect = e.id;
    b.addEventListener("click", () => startEffect(app, e.kind, e.id));
    return b;
  }

  function usedRow(n) {
    const eff = getEffect(n.effect.group, n.effect.id);
    const open = h("button.of-adj__open", { type: "button", "aria-label": t("Open {name}", { name: n.name }) }, h("sl-icon", { name: iconOf(n.effect.id) }), h("span.of-adj__name", n.name === eff?.label ? t(shortName(eff)) : n.name), n.mask ? h("sl-icon", { name: "mask", title: t("Has a mask") }) : null, h("span.of-adj__pct", `${Math.round(n.opacity * 100)}%`));
    open.addEventListener("click", () => app.select([n]));
    const eye = iconButton({ icon: n.visible ? "eye" : "eye-slash", label: n.visible ? "Hide" : "Show", onClick: () => app.doc.set(n, { visible: !n.visible }, n.visible ? "Hide" : "Show") });
    const del = iconButton({ icon: "trash", label: "Delete", onClick: () => app.doc.tx("Delete", () => app.doc.remove(n)) });
    const r = h("div.of-adj__used", { draggable: true, class: n.visible ? "" : "off", role: "listitem" }, h("sl-icon.of-adj__grip", { name: "grip-vertical" }), open, del, eye);
    r._node = n;
    const move = (to, after) => {
      const list = n._parent.children;
      if (to !== n && to._parent === n._parent) app.doc.tx("Arrange Layers", () => app.doc.move(n, n._parent, list.indexOf(to) + (after ? 0 : 1)));
    };
    r.addEventListener("dragstart", (e) => ((el._drag = { n, move }), e.dataTransfer.setData("text/plain", n.id)));
    r.addEventListener("dragover", (e) => el._drag && el._drag.n !== n && el._drag.n._parent === n._parent && (e.preventDefault(), r.classList.add("drop")));
    r.addEventListener("dragleave", () => r.classList.remove("drop"));
    r.addEventListener("drop", (e) => {
      e.preventDefault();
      const b = r.getBoundingClientRect();
      el._drag?.move(n, e.clientY > b.top + b.height / 2);
      el._drag = null;
    });
    // Alt + arrow keys do the same as dragging
    open.addEventListener("keydown", (e) => {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      const kids = n._parent.children.filter((c) => c.type === "adjust");
      const next = kids[kids.indexOf(n) + (e.key === "ArrowUp" ? 1 : -1)];
      if (next) move(next, e.key === "ArrowDown");
      requestAnimationFrame(() => [...el.querySelectorAll(".of-adj__used")].find((x) => x._node === n)?.querySelector(".of-adj__open").focus());
    });
    return r;
  }

  function home() {
    const list = h("div.of-adj__list");
    const fill = () => {
      empty(list);
      const q = query.trim().toLowerCase();
      if (q) {
        const hits = effects.filter((e) => t(e.label).toLowerCase().includes(q) || e.label.toLowerCase().includes(q));
        return list.append(...(hits.length ? hits.map(entry) : [h("div.of-hint", t("Nothing found."))]));
      }
      const on = used(app);
      if (on.length) {
        const rows = h("div.of-adj__useds", { role: "list" }, on.map(usedRow));
        rows.addEventListener("scroll", () => (usedTop = rows.scrollTop));
        list.append(h("div.of-adj__head", h("span", t("On this picture")), on.length > 4 ? h("span.of-adj__count", String(on.length)) : null), rows);
        rows.scrollTop = usedTop;
        requestAnimationFrame(() => (rows.scrollTop = usedTop));
      }
      for (const k of TASKS) {
        const all = [...k.show, ...k.more].map(find).filter(Boolean).concat(k.id === "effects" ? extra : []);
        const open = opened.has(k.id);
        const more = h("button.of-adj__all", { type: "button", "aria-expanded": String(open) }, open ? t("Fewer") : t("All {n}", { n: all.length }));
        more.setAttribute("aria-label", `${t(k.label)}: ${more.textContent}`);
        more.addEventListener("click", () => (open ? opened.delete(k.id) : opened.add(k.id), fill()));
        list.append(h("div.of-adj__head", h("span", t(k.label)), more), ...(open ? all : k.show.map(find).filter(Boolean)).map(entry));
      }
    };
    const search = h("input.of-adj__search", { type: "search", placeholder: t("Search adjustments and filters"), "aria-label": t("Search adjustments and filters"), value: query });
    search.addEventListener("input", () => ((query = search.value), fill()));
    search.addEventListener("keydown", (e) => e.key === "Enter" && query.trim() && list.querySelector(".of-adj__item")?.click());
    const compare = holdButton(app, () => used(app), () => iconButton({ icon: "layout-split", label: "Hold to see the picture without adjustments" }));
    fill();
    el.append(canvas, h("div.of-row.of-adj__auto", autoMenu(), h("span.grow"), compare), search, list);
    ctl.request(true);
    paint();
  }

  // ------------------------------------------------------------------ one adjustment

  function detail(node) {
    const { doc } = app;
    const eff = getEffect(node.effect.group, node.effect.id);
    let run = null; // the undo step of the change that is going on: a whole drag is one step
    const editStep = (label, patch, final) => {
      const { history } = doc;
      doc.set(node, patch, label);
      const last = history.entries[history.index - 1];
      if (run && history.entries[history.index - 2] === run) history.joinLast();
      else run = last;
      if (final) run = null;
    };
    const set = (patch, final) => editStep(`Edit ${eff.label}`, { params: { ...node.params, ...patch } }, final);
    const params = { ...eff?.defaults, ...node.params };

    const title = h("h2.of-adj__title", { title: node.name === eff?.label ? t(node.name) : node.name }, node.name === eff?.label ? t(shortName(eff)) : node.name);
    const eye = iconButton({ icon: "eye", label: "Show or hide this adjustment", onClick: () => doc.set(node, { visible: !node.visible }, node.visible ? "Hide" : "Show") });
    const mask = iconButton({ icon: "mask", label: "Mask: show the adjustment only in places", onClick: () => {
      if (!node.mask) return addLayerMask(app, node, app.state.pixelMask ? "selection" : "reveal");
      app.state.maskTarget = !app.state.maskTarget;
      app.emit("selection");
    } });
    const compare = holdButton(app, () => [node], () => iconButton({ icon: "layout-split", label: "Hold to see the picture without this adjustment" }));
    const reset = iconButton({ icon: "arrow-counterclockwise", label: "Reset all values", onClick: () => eff && doc.set(node, { params: clone(eff.defaults) }, "Reset Effect") });
    const head = h("div.of-adj__bar", iconButton({ icon: "chevron-left", label: "Back to all adjustments", onClick: () => closeEffect(app, node) }), title, compare, mask, eye, reset);
    if (!eff) return void el.append(head, h("div.of-hint", t("This effect is not available.")));

    const widget = createAdjustWidget(app, node, eff, { params, set });
    const fields = widget?.replacesControls ? null : createFields(eff, params, set);
    const strength = sliderField({ label: "Strength", value: node.opacity * 100, min: 0, max: 100, step: 1, unit: "%", onInput: (v) => editStep("Opacity", { opacity: v / 100 }, false), onChange: (v) => editStep("Opacity", { opacity: v / 100 }, true) });
    const nested = () => node._parent !== app.page.root && node._parent.type !== "group";
    const only = switchField({ label: t("Only the layer below"), value: nested(), onChange: (v) => {
      const kids = node._parent.children;
      const below = kids[kids.indexOf(node) - 1];
      if (v && (!below || below.type === "adjust" || below.type === "group")) {
        app.toast(t("There is no single layer directly below."), "warning");
        return only.set(false);
      }
      const host = node._parent;
      doc.tx("Arrange Layers", () => (v ? reparent(doc, node, below, below.children?.length || 0) : reparent(doc, node, host._parent, host._parent.children.indexOf(host) + 1)));
      if (v) below._open = true;
    } });
    // an effect that shows at once (blur, black and white): it stays only when wanted
    const keep = isDraft(app, node) && inUse(node) ? h("div.of-adj__keep", h("span", t("Preview. Back takes it off again.")), button("Keep", () => (keepDraft(app), keep.remove()), { variant: "primary" })) : null;
    const body = h("div.of-adj__body", keep);
    const graph = widget && h("div.of-adj__widget", widget.el);
    body.append(...[graph, fields?.el, h("div.of-adj__foot", strength.el, only.el, h("div.of-row", button(t("Apply to layer"), () => mergeDown(app, node), { title: t("Bake this effect into the layer below") }), button("Remove", () => {
      doc.tx("Delete", () => doc.remove(node));
      closeEffect(app, node);
    })))].filter(Boolean));
    el.append(head, body);
    const update = () => {
      const p = { ...eff.defaults, ...node.params };
      widget?.update(p);
      fields?.update(p);
      strength.set(Math.round(node.opacity * 100));
      only.set(nested());
      if (keep && !isDraft(app, node)) keep.remove();
      eye.firstChild.name = node.visible ? "eye" : "eye-slash";
      eye.setAttribute("aria-pressed", String(node.visible));
      mask.classList.toggle("active", !!node.mask && !!app.state?.maskTarget);
      mask.setAttribute("aria-pressed", String(!!node.mask));
      head.classList.toggle("off", !node.visible);
    };
    update();
    page = { node, update };
  }

  // ------------------------------------------------------------------

  const listSig = () => (app.doc ? used(app).map((n) => [n.id, n.visible, n.opacity, n.name, !!n.mask].join()).join(";") : "");
  function build() {
    const n = active(app);
    const next = `${app.doc?.id}|${app.page?.id}|${n?.id || listSig()}|${app.studio}`;
    if (next === sig) return page?.update();
    const same = !!n === !!page; // the first level keeps its place while its list changes
    const body = el.closest(".of-dock__body");
    const top = body?.scrollTop || 0;
    sig = next;
    page = null;
    empty(el);
    if (!app.doc) el.append(h("div.of-empty", t("Open a document to add adjustments.")));
    else if (n) detail(n);
    else home();
    if (body) body.scrollTop = same ? top : 0;
  }
  const soon = frameScheduler(build);
  for (const ev of ["selection", "doc", "page", "studio", "docchange"]) app.on(ev, soon);
  build();
  return { el, show: () => ((sig = ""), build()) };
}
