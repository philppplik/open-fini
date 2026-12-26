// Scene Studio template library (docs/scene-studio.md ▸ Templates): the Templates panel and the start screen show the
// same cards. A card draws a real frame of the template with the engine and plays it while the pointer or the
// keyboard focus is on it. Loaded on first use; a template's drawing code loads when its card comes into view.
//
//   createTemplateGrid({ format: () => ({ w, h }), onPick(comp, id), drag, assets, look(), onLook(look) }) → { el, refresh(), destroy() }
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { templateLang } from "./template-lang.js";
import { lookOf } from "./templates/use.js";
import { TEMPLATE_LIST, ASSET_LIST, CATEGORIES, ASSET_CATEGORIES, buildTemplate } from "./templates/index.js";
import { createCompositor } from "./render.js";
import * as M from "./model.js";

const CATEGORY_LABEL = { opener: N_("Titles"), type: N_("Moving type"), brand: N_("Logos and end cards"), lower: N_("Lower thirds and overlays"), promo: N_("Promos"), data: N_("Numbers"), finance: N_("Finance and business"), explain: N_("Explainers"), short: N_("Short animations"), loop: N_("Backgrounds and music"), figure: N_("Figures and things"), mark: N_("Marks and highlights"), block: N_("Numbers and building blocks") };
export { templateLang };
export const nameOf = (x) => x.name[templateLang() === "de" ? 1 : 0];
const aboutOf = (x) => x.about[templateLang() === "de" ? 1 : 0];

/** `assets`: also offer single assets, as a second tab; a search looks through both. */
export function createTemplateGrid({ format, onPick, drag = false, assets = false, look = null, onLook = null }) {
  const compositor = createCompositor({ provider: { source: () => null } });
  const search = h("input.of-scene-insp__text.of-scene-tpl__search", { type: "search", placeholder: t("Search templates"), "aria-label": t("Search templates") });
  const list = h("div.of-scene-tpl__list");
  let kind = "templates";
  const tabs = assets && h("div.of-scene-tpl__tabs", { role: "group", "aria-label": t("Kind") }, ...[["templates", N_("Templates")], ["assets", N_("Single assets")]].map(([id, label]) => {
    const b = h("button", { type: "button", "aria-pressed": String(id === kind) }, t(label));
    b.addEventListener("click", () => {
      kind = id;
      for (const x of tabs.children) x.setAttribute("aria-pressed", String(x === b));
      render();
      list.scrollTop = 0;
    });
    return b;
  }));
  const el = h("div.of-scene-tpl", tabs || null, search, list);
  let lookRow = null;
  if (onLook)
    import("./look-ui.js").then((m) => {
      lookRow = m.createLookRow({ look, onLook: async (l) => (await onLook(l), api.refresh()) });
      search.before(lookRow.el);
    });
  const built = new Map(); // "id|w|h|lang" → Promise<model>
  
  const shapeCards = () => {
    const { w, h: hh } = format();
    el.style.setProperty("--of-tpl-ar", String(Math.max(0.5625, Math.min(1.7778, w / hh))));
    el.classList.toggle("is-tall", w / hh < 0.9);
  };

  const lookKey = () => JSON.stringify(look?.() || null);
  const modelOf = (x) => {
    const { w, h: hh } = format();
    const key = `${x.id}|${w}|${hh}|${templateLang()}${x.category === "finance" ? lookKey() : ""}`;
    if (!built.has(key))
      built.set(key, buildTemplate(x.id, { w, h: hh, lang: templateLang(), ...lookOf({ look: look?.() }) }).then((comp) => ({ comp, model: M.normalizeScene({ width: comp.width, height: comp.height, fps: 30, background: x.asset ? "#66758a" : x.overlay ? "#3a4150" : "#000000", tracks: comp.tracks, clips: comp.clips }) })));
    return built.get(key);
  };

  function card(x) {
    const cv = h("canvas", { "aria-hidden": "true" });
    const add = h(`button.of-scene-tpl__card${x.asset ? ".is-asset" : ""}`, { type: "button", title: aboutOf(x), draggable: drag ? "true" : undefined }, h("span.of-scene-tpl__pic", cv), h("b", nameOf(x)), h("span", aboutOf(x)));
    let got = null;
    let shown = "";
    let token = 0;
    const draw = (time) => {
      const { model } = got;
      const wide = Math.max(1, Math.round((cv.parentElement.clientWidth || 200) * Math.min(2, devicePixelRatio || 1)));
      const k = Math.min(1, wide / model.width);
      const cw = Math.max(1, Math.round(model.width * k));
      const ch = Math.max(1, Math.round(model.height * k));
      if (cv.width !== cw || cv.height !== ch) Object.assign(cv, { width: cw, height: ch });
      compositor.render(cv.getContext("2d"), model, time, { scale: k, frame: Math.round(time * 30) });
    };
    const still = async () => {
      const f = format();
      const key = `${f.w}x${f.h}${templateLang()}${x.category === "finance" ? lookKey() : ""}`;
      if (shown === key) return;
      shown = key;
      try {
        got = await modelOf(x);
        await document.fonts?.load?.("800 40px Inter");
        draw(x.still ?? M.duration(got.model) * 0.6);
      } catch (err) {
        cv.replaceWith(h("span.of-scene-tpl__err", err.message));
      }
    };
    const play = () => {
      if (!got || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const my = ++token;
      const t0 = performance.now();
      const dur = M.duration(got.model);
      const step = () => {
        if (my !== token || !cv.isConnected) return;
        draw(((performance.now() - t0) / 1000) % (dur + 0.4));
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const stop = () => {
      if (!got) return;
      token++;
      draw(x.still ?? M.duration(got.model) * 0.6);
    };
    add.addEventListener("pointerenter", play);
    add.addEventListener("pointerleave", stop);
    add.addEventListener("focus", () => add.matches(":focus-visible") && play());
    add.addEventListener("blur", stop);
    add.addEventListener("click", async () => {
      if (add.disabled) return;
      add.disabled = true;
      try {
        await onPick((await modelOf(x)).comp, x.id);
      } finally {
        add.disabled = false;
      }
    });
    if (drag)
      add.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("application/x-ofini-scene-template", x.id);
        e.dataTransfer.effectAllowed = "copy";
      });
    add.still = still;
    return add;
  }

  const seen = typeof IntersectionObserver === "function" ? new IntersectionObserver((all) => all.forEach((e) => e.isIntersecting && e.target.still()), { rootMargin: "200px" }) : null;

  function render() {
    const q = search.value.trim().toLowerCase();
    const all = !assets ? TEMPLATE_LIST : q ? [...TEMPLATE_LIST, ...ASSET_LIST] : kind === "assets" ? ASSET_LIST : TEMPLATE_LIST;
    const hits = all.filter((x) => !q || [...x.name, ...x.about, t(CATEGORY_LABEL[x.category])].join(" ").toLowerCase().includes(q));
    seen?.disconnect();
    list.replaceChildren(
      ...(hits.length
        ? Object.keys({ ...CATEGORIES, ...ASSET_CATEGORIES }).flatMap((cat) => {
            const xs = hits.filter((x) => x.category === cat);
            if (!xs.length) return [];
            const cards = xs.map(card);
            for (const c of cards) seen ? seen.observe(c) : c.still();
            return [h("section", h("h3", t(CATEGORY_LABEL[cat])), h("div.of-scene-tpl__grid", ...cards))];
          })
        : [h("p.of-scene-bin__empty", t("Nothing matches “{q}”.", { q: search.value }))]),
    );
  }
  search.addEventListener("input", render);
  shapeCards();
  render();
  const api = {
    el,
    focusSearch: () => search.focus(),
    /** The frame format or the language may have changed: cards in view draw again. */
    refresh() {
      lookRow?.refresh();
      shapeCards();
      for (const c of list.querySelectorAll(".of-scene-tpl__card")) {
        const r = c.getBoundingClientRect();
        if (r.width && r.bottom > -200 && r.top < innerHeight + 200) c.still();
      }
    },
    destroy: () => seen?.disconnect(),
  };
  return api;
}
