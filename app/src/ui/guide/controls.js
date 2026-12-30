// The controls of the interface by a stable id, and the way to one that is not on screen. Reads the page only: nothing here
// clicks, focuses, scrolls or changes anything (tests/ui/show-me.test.js).
//   ids: cmd:layer.addMask · tool:brush · panel:layers · studio:pixel · field:Corner radius · control:scene.split · area:canvas
//
//   exists(app, id) → boolean                        a real control of this version, on screen or not
//   labelOf(app, id) → string                        its name in the language of the app
//   locate(app, id, inPanel?) → { el, way }          way: null = this is the control; else one sentence that leads closer to
//                                                    it (open this menu, that panel …). el null: there is only the sentence
//   controlAt(x, y) → { id, el } | null              what is under a point of the window
import { t, tm, N_ } from "../../i18n/index.js";
import { prettyShortcut } from "../../core/util.js";
import { MENUS } from "../menus.js";
import { listStudios } from "../../studios/registry.js";
import { PANELS } from "../panels/index.js";
import { visible } from "../coach.js";

export const AREAS = {
  canvas: { label: N_("Canvas"), sel: ".of-sheet__grid, .of-board__stage, .of-canvasarea" },
  timeline: { label: N_("Timeline"), sel: ".of-scene-tl__canvas" },
  objects: { label: N_("3D view"), sel: ".of-world__view, .of-world canvas" },
  keys: { label: N_("Timeline"), sel: ".of-world__timeline" },
  formula: { label: N_("Formula or value"), sel: ".of-tk-formula__input" },
};
const esc = (s) => String(s).replace(/["\\\n]/g, "\\$&");
const all = (sel, root = document) => [...root.querySelectorAll(sel)];
const seen = (sel) => all(sel).find(visible) || null;
const cut = (id) => {
  const i = String(id).indexOf(":");
  return [String(id).slice(0, i), String(id).slice(i + 1)];
};
const studioOf = (id) => listStudios().find((s) => s.id === id);

export function exists(app, id) {
  const [kind, name] = cut(id);
  if (!name) return false;
  if (kind === "cmd") return app.commands.has(name) && !!app.commands.get(name).label;
  if (kind === "tool") return app.toolClasses.has(name);
  if (kind === "panel") return Object.hasOwn(PANELS, name);
  if (kind === "studio") return !!studioOf(name);
  if (kind === "area") return Object.hasOwn(AREAS, name);
  if (kind === "field") return !!document.querySelector(`[data-field="${esc(name)}"]`);
  if (kind === "control") return !!document.querySelector(`[data-control="${esc(name)}"]`);
  return false;
}

export function labelOf(app, id) {
  const [kind, name] = cut(id);
  if (kind === "cmd") return app.commands.get(name)?.label || name;
  if (kind === "tool") return tm(app.toolClasses.get(name)?.label || name);
  if (kind === "panel") return tm(PANELS[name]?.title || PANELS[name]?.label || name);
  if (kind === "studio") return tm(studioOf(name)?.label || name);
  if (kind === "area") return tm(AREAS[name]?.label || name);
  if (kind === "control") return document.querySelector(`[data-control="${esc(name)}"]`)?.getAttribute("aria-label") || name;
  return tm(name);
}

const holds = (items, id) => (items || []).some((x) => x === id || (x?.items && holds(x.items, id)));

/** A command in a menu: the entry, the entry that opens its list, the menu, or "More" in a narrow window. */
function inMenu(app, name) {
  const items = all(`sl-menu-item[data-key="${esc(name)}"]`);
  const entry = items.find(visible);
  if (entry) return { el: entry, way: null };
  for (const x of items) {
    for (let up = x.parentElement?.closest("sl-menu-item"); up; up = up.parentElement?.closest("sl-menu-item")) {
      if (visible(up)) return { el: up, way: t("Go to “{name}”.", { name: textOf(up) }) };
    }
  }
  const dd = all(".of-menubar sl-dropdown[data-menu]").find((d) => !d.classList.contains("hidden") && holds(app.customize ? app.customize.filterMenu(d._entry?.items || []) : MENUS.find((m) => m.label === d.dataset.menu)?.items, name));
  if (!dd) return null;
  const trigger = dd.querySelector("[slot=trigger]");
  if (visible(trigger)) return { el: trigger, way: t("Open the menu “{name}”.", { name: tm(dd.dataset.menu) }) };
  const more = seen(".of-overflow [slot=trigger]");
  return more && { el: more, way: t("Open the menu “{name}”.", { name: t("More") }) };
}
/** The words of an entry without those of the list inside it. */
const textOf = (item) => [...item.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();

function panel(name) {
  const tab = seen(`.of-dock__tab[data-panel="${esc(name)}"]`);
  const title = tm(PANELS[name]?.title || PANELS[name]?.label || name);
  const way = t("Open the panel “{name}”.", { name: title });
  if (tab) return { el: tab, way: tab.getAttribute("aria-selected") === "true" ? null : way };
  const strip = seen(`.of-dkstrip__btn[data-panel="${esc(name)}"]`);
  if (strip) return { el: strip, way };
  // a drawer of a narrow window: its tabs exist, but beside the window
  const far = document.querySelector(`.of-dock__tab[data-panel="${esc(name)}"]`);
  const side = far && (far.closest(".of-dockhost--left") ? "left" : "right");
  const toggle = side && seen(`.of-dktoggle--${side}`);
  return { el: toggle || null, way: toggle ? t("Open the panels here.") : byName(title) };
}
const inWindow = (el) => {
  const r = el.getBoundingClientRect();
  return r.left < innerWidth && r.right > 0 && r.top < innerHeight && r.bottom > 0;
};
const byName = (name) => t("Press {key} and type “{name}”.", { key: prettyShortcut("Mod+K"), name });

export function locate(app, id, inPanel = "") {
  const [kind, name] = cut(id);
  if (kind === "cmd") {
    const button = all(`.of-app [data-cmd="${esc(name)}"], .of-layout [data-cmd="${esc(name)}"]`).find((b) => visible(b) && inWindow(b));
    if (!app.isEnabled(name)) return { el: null, way: t("“{name}” cannot be used at the moment.", { name: labelOf(app, id) }) };
    return (button && { el: button, way: null }) || inMenu(app, name) || { el: null, way: byName(labelOf(app, id)) };
  }
  if (kind === "studio") {
    const b = seen(`.of-studios [data-studio="${esc(name)}"]`);
    if (b) return { el: b, way: null };
    const more = seen(".of-studio--more");
    return { el: more, way: more ? t("Open the menu “{name}”.", { name: t("More studios") }) : byName(labelOf(app, id)) };
  }
  if (kind === "tool") {
    const b = seen(`.of-toolbox [data-tool="${esc(name)}"]`) || seen(`.of-flyout [data-tool="${esc(name)}"]`);
    if (b) return { el: b, way: null };
    const group = seen(`.of-toolbox [data-group~="${esc(name)}"]`);
    return { el: group, way: group ? t("Press and hold here, and choose “{name}”.", { name: labelOf(app, id) }) : byName(labelOf(app, id)) };
  }
  if (kind === "panel") {
    const p = panel(name);
    return p.el && !inWindow(p.el) ? panelOutside(p, name) : p;
  }
  if (kind === "area") return { el: seen(AREAS[name].sel), way: null };
  const el = seen(`[data-${kind === "field" ? "field" : "control"}="${esc(name)}"]`);
  if (el && inWindow(el)) return { el, way: null };
  const p = inPanel && locate(app, `panel:${inPanel}`);
  return p?.way ? p : { el: null, way: t("“{name}” is not on screen at the moment.", { name: labelOf(app, id) }) };
}

function panelOutside(p, name) {
  const side = p.el.closest(".of-dockhost--left") ? "left" : "right";
  const toggle = seen(`.of-dktoggle--${side}`);
  return { el: toggle, way: toggle ? t("Open the panels here.") : byName(labelOf(null, `panel:${name}`)) };
}

const ATTRS = [["cmd", "cmd"], ["tool", "tool"], ["panel", "panel"], ["studio", "studio"], ["field", "field"], ["control", "control"], ["key", "cmd"]];
/** For "make this bigger": the control under a point. An object on the canvas is asked from the studio, not from here. */
export function controlAt(x, y) {
  for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
    const a = ATTRS.find(([k]) => el.dataset?.[k]);
    if (a) return { id: `${a[1]}:${el.dataset[a[0]]}`, el };
  }
  return null;
}
