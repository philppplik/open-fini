// The page New of the welcome window: the sizes of one kind in proportion to each other, the few numbers that matter, and
// own sizes. A click chooses, a double click (or Enter on the chosen one) creates.
import { h, uid } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { STUDIOS } from "../../studios/registry.js";
import { kindById, orderedGroups, sizesOf } from "../../catalog/kinds.js";
import { lastSize } from "../../catalog/start.js";
import { head, icon } from "./parts.js";
import { UNITS, fromPx, toPx } from "../dialogs.js";

const drafts = new Map(); // kind → what was chosen or typed while the window is open
const MM = { px: 25.4 / 96, mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72 };
const round = (v, unit) => (unit === "px" ? Math.round(v) : Math.round(v * 100) / 100);
/** "8,5" and "8.5"; also a small sum such as "210/2". NaN for anything else. */
export function number(text) {
  const s = String(text).trim().replace(",", ".");
  const m = /^(\d*\.?\d+)\s*(?:([-+*/])\s*(\d*\.?\d+))?$/.exec(s);
  if (!m) return NaN;
  const [a, b] = [Number(m[1]), Number(m[3])];
  return !m[2] ? a : m[2] === "+" ? a + b : m[2] === "-" ? a - b : m[2] === "*" ? a * b : a / b;
}

/** Width and height of the little sheet: the square root keeps a card visible beside a poster. */
export function sheetSize(s, longest) {
  const mm = MM[s.unit] || 1;
  const long = Math.max(s.w, s.h);
  const k = Math.max(16, 74 * Math.sqrt((long * mm) / (longest || long * mm))) / long;
  return [Math.max(4, s.w * k), Math.max(4, s.h * k)];
}

export function newPage(wl) {
  const { app, state } = wl;
  const kind = kindById(state.kind);
  const studio = t(STUDIOS[kind.studio]?.label || kind.studio);
  const pick = wl.pick(t("Another kind"), wl.kinds.map((k) => ({ id: k.id, label: t(k.label) })), kind.id, (v) => ({ page: "new", kind: v }));
  const title = head(t(kind.label), t("Opens in {studio}", { studio }), pick);
  if (kind.ai) return [vibeForm(wl, title)];

  let cur = drafts.get(kind.id) || { ...lastSize(app.prefs, kind), pages: 1, bleed: 0 };
  drafts.set(kind.id, cur);
  const mine = (app.prefs.mySizes || []).filter((s) => s.kind === kind.id);
  const groups = [...(mine.length ? [{ label: "My sizes", sizes: mine, own: true }] : []), ...orderedGroups(kind)];
  const longest = Math.max(...groups.flatMap((g) => g.sizes).filter((s) => s.w).map((s) => Math.max(s.w, s.h) * (MM[s.unit] || 1)), 1);
  const same = (s) => (kind.canvas ? s.w === cur.w && s.h === cur.h && s.unit === cur.unit && (!cur.id || cur.id === s.id) : s.id === cur.id);

  const create = (el) => wl.useEmpty(kind.id, { ...cur }, el);
  const tiles = [];
  const tile = (s, own) => {
    const [w, hh] = s.w ? sheetSize(s, longest) : [54, 68];
    const b = h("button.of-wl__size", { type: "button", "data-size": s.id }, h("span", { style: { width: `${w}px`, height: `${hh}px` } }), h("b", s.name ? (own ? s.name : t(s.name)) : t("Empty")), h("small", s.w ? `${s.w} × ${s.h}${s.unit ? ` ${s.unit}` : ""}` : ""));
    b.addEventListener("click", (e) => {
      if (e.detail === 0 && b.classList.contains("is-on")) return create(b); // Enter a second time
      cur = { bleed: 0, pages: 1, ...(own ? {} : { bg: cur.bg, transparent: cur.transparent }), ...s };
      drafts.set(kind.id, cur);
      paint();
    });
    b.addEventListener("dblclick", () => create(b));
    tiles.push([b, s]);
    if (!own) return b;
    const x = h("button.of-wl__drop", { type: "button", "aria-label": t("Delete the size “{name}”", { name: s.name }), title: t("Delete") }, icon("x-lg"));
    x.addEventListener("click", () => (app.setPref("mySizes", app.prefs.mySizes.filter((m) => m.id !== s.id)), wl.draw()));
    return h("div.of-wl__own", b, x);
  };
  const sizes = h("div.of-wl__sizes", title, groups.map((g) => [h("h3", g.own ? t("My sizes") : t(g.label)), h("div.of-wl__sizegrid", { "data-keys": ".of-wl__size" }, g.sizes.map((s) => tile(s, g.own)))]));

  const form = h("form.of-wl__form", { "aria-label": t("Size") });
  form.addEventListener("submit", (e) => (e.preventDefault(), create(form.querySelector(".of-wl__cta"))));
  function paint() {
    for (const [b, s] of tiles) {
      b.classList.toggle("is-on", same(s));
      b.setAttribute("aria-pressed", String(same(s)));
    }
    const shown = tiles.find(([, s]) => same(s))?.[1];
    const name = shown ? (shown.kind ? shown.name : t(shown.name || "Empty")) : t("Own size");
    form.replaceChildren(h("h2", name), ...(kind.canvas ? canvasFields() : []), h("div.end", kind.canvas ? h("button.of-wl__btn", { type: "button", onclick: save }, t("Save as my size")) : null, h("button.of-wl__cta", { type: "submit" }, t("Create"))));
  }
  const set = (patch) => {
    cur = { ...cur, ...patch };
    drafts.set(kind.id, cur);
    paint();
  };
  const field = (label, value, unit, use, min = 0.01) => {
    const i = h("input", { type: "text", inputMode: "decimal", value: String(value), autocomplete: "off" });
    i.addEventListener("focus", () => i.select());
    i.addEventListener("change", () => {
      const v = number(i.value);
      if (!(v >= min) || v > 100000) return void (i.value = String(value));
      const next = document.activeElement?.dataset?.f;
      use(v);
      if (next) form.querySelector(`[data-f="${next}"]`)?.focus();
    });
    i.dataset.f = label;
    return h("label", label, h("span.f", i, unit ? h("em", unit) : null));
  };
  const choice = (label, value, options, use) => {
    const s = h("select", { "data-f": label }, options.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    s.addEventListener("change", () => (use(s.value), form.querySelector(`[data-f="${label}"]`)?.focus()));
    return h("label", label, h("span.f", s, icon("chevron-down")));
  };
  const tick = (label, on, use) => {
    const c = h("input", { type: "checkbox", checked: !!on, "data-f": label });
    c.addEventListener("change", () => (use(c.checked), form.querySelector(`[data-f="${label}"]`)?.focus()));
    return h("label.of-wl__tick", c, label);
  };
  function canvasFields() {
    const u = cur.unit;
    const unit = (to) => {
      const conv = (v) => round(fromPx(toPx(v, u, cur.dpi), to, cur.dpi), to);
      set({ id: "", unit: to, w: conv(cur.w), h: conv(cur.h) });
    };
    const upright = cur.h >= cur.w;
    const paged = kind.id !== "photo";
    const more = h("details.of-wl__details", { open: !!state.details }, h("summary", icon("chevron-right"), kind.id === "page" ? t("Resolution, color, facing pages") : t("Resolution and color")),
      field(t("Resolution"), cur.dpi, "dpi", (v) => set({ dpi: Math.round(v) }), 1),
      h("label", t("Background"), h("span.f", h("input", { type: "color", value: cur.bg || "#ffffff", disabled: !!cur.transparent, onchange: (e) => set({ bg: e.target.value }) }))),
      tick(t("Transparent background"), cur.transparent, (v) => set({ transparent: v })),
      kind.id === "page" ? tick(t("Facing pages"), cur.facing, (v) => set({ facing: v })) : null);
    more.addEventListener("toggle", () => (state.details = more.open));
    return [
      h("div.of-wl__two", field(t("Width"), cur.w, u, (v) => set({ id: "", w: round(v, u) })), field(t("Height"), cur.h, u, (v) => set({ id: "", h: round(v, u) }))),
      h("div.of-wl__two", choice(t("Unit"), u, UNITS.map((x) => [x.value, x.label]), unit), choice(t("Direction"), upright ? "up" : "wide", [["up", t("Upright")], ["wide", t("Sideways")]], (v) => (v === "up") !== upright && set({ id: "", w: cur.h, h: cur.w }))),
      paged ? h("div.of-wl__two", field(t("Pages"), cur.pages || 1, "", (v) => set({ pages: Math.min(200, Math.round(v)) }), 1), field(t("Bleed"), cur.bleed || 0, "mm", (v) => set({ bleed: Math.min(100, v) }), 0)) : null,
      more,
    ];
  }
  async function save() {
    const { promptDialog } = await import("../dialogs.js");
    const name = (await promptDialog({ title: t("Save as my size"), label: t("Name"), value: `${cur.w} × ${cur.h} ${cur.unit}`, ok: t("Save") }))?.trim();
    if (!name) return;
    const own = { w: cur.w, h: cur.h, unit: cur.unit, dpi: cur.dpi, pages: cur.pages || 1, bleed: cur.bleed || 0, facing: !!cur.facing, bg: cur.bg, transparent: !!cur.transparent, id: `my-${uid()}`, kind: kind.id, name: name.slice(0, 60) };
    drafts.set(kind.id, own);
    app.setPref("mySizes", [own, ...(app.prefs.mySizes || [])].slice(0, 60));
    wl.draw();
  }
  paint();
  // no size to choose: one sheet and the button
  return [h("div.of-wl__new", { class: sizesOf(kind).length < 2 && !mine.length ? "is-single" : "" }, sizes, form)];
}

function vibeForm(wl, title) {
  const text = h("textarea", { rows: 5, placeholder: t("For example: a flyer for our summer party, with a map and a list of what to bring"), "aria-label": t("What should Vibe make?") });
  const send = () => wl.askVibe(text.value.trim());
  text.addEventListener("keydown", (e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && (e.preventDefault(), e.stopPropagation(), send()));
  return h("div.of-wl__say", title, h("p", t("Say it in your own words. The assistant builds it while you watch.")), text, h("button.of-wl__cta", { type: "button", onclick: send }, t("Ask Vibe")));
}
