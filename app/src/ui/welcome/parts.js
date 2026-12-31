// Small pieces of the welcome window: pictures, cards, headings, dates, and moving with the arrow keys.
import { h } from "../../core/util.js";
import { t, formatDate, formatRelative } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { markContext } from "../context-menu/index.js";
import { aboutOf, kindOf, nameOf } from "../../catalog/index.js";
import { kindById } from "../../catalog/kinds.js";
import { pictureOf } from "../../catalog/pictures.js";

export const icon = iconEl;
/** A pointer that shows where an empty button goes: name and studio. */
export const btn = (cls, label, onclick, more = {}) => h(`button${cls}`, { type: "button", onclick, ...more }, label);

export const head = (title, sub, more) => h("div.of-wl__head", h("h2", title), sub ? h("p", sub) : null, more || null);
export const moreButton = (label, run) => h("button.of-wl__more", { type: "button", onclick: run }, label, h("sl-icon", { name: "chevron-right" }));

const lang = () => (document.documentElement.lang || "en").split("-")[0];

/** Name and a few lines in the color of the template, for a template without a picture. */
function drawing(entry) {
  return h("span.of-wl__abs", { style: { "--tpl": entry.accent || "var(--of-accent)" } }, h("em", nameOf(entry)), h("i", { style: { width: "70%" } }), h("i", { style: { width: "50%" } }), h("u"));
}

export function templatePicture(entry, lazy = false) {
  const src = pictureOf(entry.id, lang());
  const box = h("span.of-wl__pic", { "aria-hidden": "true" });
  if (!src) box.append(drawing(entry));
  else {
    const img = h("img", { alt: "", loading: lazy ? "lazy" : "eager", decoding: "async", draggable: false });
    img.addEventListener("load", () => box.classList.add("is-there"), { once: true });
    img.addEventListener("error", () => box.replaceChildren(drawing(entry)), { once: true });
    img.src = src;
    box.append(img);
  }
  return box;
}

export function templateCard(wl, entry, lazy) {
  const pic = templatePicture(entry, lazy);
  const film = entry.studio === "scene";
  if (film) pic.append(h("span.of-wl__play", icon("play-btn")));
  const small = [kindOf(entry), entry.extension?.name].filter(Boolean).join(" · ");
  const el = h("button.of-wl__item", { type: "button", title: aboutOf(entry), "data-template": entry.id },
    pic, h("b", nameOf(entry)), h("small", small), entry.online ? h("small.of-wl__net", icon("globe2"), t("Needs the internet")) : null);
  el.addEventListener("click", () => wl.useTemplate(entry, el));
  if (film) wl.playOnHover(el, pic, entry);
  return markContext(el, "welcome-template", { entry, use: (o) => wl.useTemplate(entry, el, o) });
}

export const skeleton = (n) => Array.from({ length: n }, () => h("span.of-wl__item.is-loading", { "aria-hidden": "true" }, h("span.of-wl__pic"), h("i"), h("i")));

// ------------------------------------------------------------------ recent files
const DAY = 86400000;
const midnight = (d) => new Date(d).setHours(0, 0, 0, 0);
const dayBefore = (time, now = Date.now()) => Math.round((midnight(now) - midnight(time)) / DAY);

export function ago(time, now = Date.now()) {
  const min = Math.round((now - time) / 60000);
  if (min < 1) return t("just now");
  if (min < 60) return formatRelative(-min, "minute");
  const days = dayBefore(time, now);
  if (!days) return formatRelative(-Math.round(min / 60), "hour");
  if (days === 1) return formatRelative(-1, "day");
  if (days < 7) return formatDate(time, { weekday: "long" });
  return formatDate(time, new Date(time).getFullYear() === new Date(now).getFullYear() ? { month: "short", day: "numeric" } : { dateStyle: "medium" });
}
export const recentGroup = (r, now = Date.now()) => (r.pin ? "pinned" : dayBefore(r.time, now) < 2 ? "new" : "old");

const BY_NAME = [[/\.(docx?|odt|rtf|dot[xm])$/i, "document"], [/\.(xlsx?|xlsm|ods|csv|tsv)$/i, "sheet"], [/\.(pptx?|odp|pot[xm])$/i, "slides"], [/\.(excalidraw|tldraw)$/i, "board"], [/\.(psd|png|jpe?g|webp|tiff?)$/i, "photo"], [/\.svg$/i, "drawing"], [/\.(html?|css|js|md|json)$/i, "code"]];
export const kindOfRecent = (r) => kindById(r.kind || (r.isDir ? "code" : BY_NAME.find(([re]) => re.test(r.name))?.[1]));
export const nameOfRecent = (r) => r.name.replace(/\.ofini$/i, "");
/** The folder of a file, the last two parts: "Documents › Club". */
export const placeOf = (r) => (r.path ? r.path.split(/[\\/]/).filter(Boolean).slice(0, -1).slice(-2).join(" › ") : t("In this browser"));

/** The picture of a recent file: made on this device (core/recent-pictures.js), else the sign of its kind. */
export function recentPicture(wl, r) {
  const box = h("span.of-wl__pic.is-sign", { "aria-hidden": "true" }, icon(r.isDir ? "folder2-open" : kindOfRecent(r)?.icon || "file-earmark"));
  wl.recentPicture(r.id).then((url) => {
    if (!url) return;
    box.classList.remove("is-sign");
    box.replaceChildren(h("img", { alt: "", src: url, draggable: false }));
  });
  return box;
}

// ------------------------------------------------------------------ keys
/**
 * One stop for Tab per group ([data-keys]); the arrow keys go to the nearest item in that direction, Home and End to the
 * ends. Works for rows, lists and grids alike because it looks at where the items really are.
 */
export function arrowKeys(root) {
  const items = (g) => [...g.querySelectorAll(g.dataset.keys)].filter((x) => x.offsetParent && !x.disabled);
  const only = (list, el) => list.forEach((x) => (x.tabIndex = x === el ? 0 : -1));
  root.addEventListener("focusin", (e) => {
    const g = e.target.closest?.("[data-keys]");
    if (g && e.target.matches(g.dataset.keys)) only(items(g), e.target);
  });
  root.addEventListener("keydown", (e) => {
    const g = e.target.closest?.("[data-keys]");
    if (!g || !e.target.matches(g.dataset.keys) || e.ctrlKey || e.metaKey || e.altKey) return;
    const list = items(g);
    const next = nearest(list.map((x) => x.getBoundingClientRect()), list.indexOf(e.target), e.key);
    if (next == null) return;
    e.preventDefault();
    list[next]?.focus();
  });
  return () => {
    for (const g of root.querySelectorAll("[data-keys]")) {
      const list = items(g);
      only(list, list.find((x) => x.matches("[aria-current], .is-on")) || list[0]);
    }
  };
}

/** Index of the box to go to from box `i`, or null for other keys; stays when there is nothing in that direction. */
export function nearest(boxes, i, key) {
  if (key === "Home") return 0;
  if (key === "End") return boxes.length - 1;
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (!dir) return null;
  const mid = (b) => [b.left + b.width / 2, b.top + b.height / 2];
  const [x, y] = mid(boxes[i]);
  let best = i;
  let cost = Infinity;
  for (const [k, b] of boxes.entries()) {
    const [bx, by] = mid(b);
    const along = dir[0] ? (bx - x) * dir[0] : (by - y) * dir[1];
    const aside = Math.abs(dir[0] ? by - y : bx - x);
    if (k === i || along <= 1 || (dir[0] && aside > boxes[i].height / 2)) continue;
    const c = along + aside * 2;
    if (c < cost) [best, cost] = [k, c];
  }
  if (best === i && dir[0]) return Math.min(boxes.length - 1, Math.max(0, i + dir[0])); // on to the next line
  return best;
}
