// Presentation app: the Animations panel beside the canvas (anim.js has the model). The list shows the playing order;
// the fields below belong to the chosen animation. On the canvas, numbers show which click moves an object, and a
// motion path can be bent by its end. Built on first use by view.js ▸ toggleAnimations.
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { button } from "../toolkit/ui.js";
import * as A from "./anim.js";

export const EFFECT_LABELS = {
  in: { appear: N_("Appear"), fade: N_("Fade in"), fly: N_("Fly in"), wipe: N_("Wipe in"), zoom: N_("Zoom in") },
  emphasis: { pulse: N_("Pulse"), grow: N_("Grow or shrink"), spin: N_("Spin"), teeter: N_("Teeter") },
  out: { appear: N_("Disappear"), fade: N_("Fade out"), fly: N_("Fly out"), wipe: N_("Wipe out"), zoom: N_("Zoom out") },
  path: { path: N_("Motion path") },
};
export const KIND_LABELS = { in: N_("Entrance"), emphasis: N_("Emphasis"), out: N_("Exit"), path: N_("Motion path") };
export const PATH_LABELS = { right: N_("Move right"), left: N_("Move left"), up: N_("Move up"), down: N_("Move down"), arc: N_("Arc"), circle: N_("Circle") };
const START_LABELS = { click: N_("On click"), with: N_("With previous"), after: N_("After previous") };
const DIR_LABELS = { left: N_("Left"), right: N_("Right"), top: N_("Top"), bottom: N_("Bottom") };
const KIND_ICON = { in: "box-arrow-in-right", emphasis: "stars", out: "box-arrow-up-right", path: "bezier2" };

export const effectLabel = (a) => t(EFFECT_LABELS[a.kind][a.effect]);

/** The click an animation belongs to: [number, true when it starts that click]; 0 = when the slide appears. */
export function clickNumbers(slide) {
  const out = new Map();
  let n = 0;
  for (const s of A.showSteps(slide)) {
    if (!s.auto) n++;
    s.items.forEach((it, i) => out.set(it.anim.id, [n, i === 0]));
  }
  return out;
}

export function createAnimPanel(view) {
  const list = h("div.of-sl-anims__list", { role: "listbox", "aria-label": t("Animations in playing order"), tabindex: "0" });
  const form = h("div.of-sl-anims__form");
  const play = h("button.of-sl-anims__play", { type: "button" }, h("sl-icon", { name: "play-circle", "aria-hidden": "true" }), h("span", t("Preview")));
  play.addEventListener("click", () => view.previewAnims());
  const el = h("aside.of-sl-anims", { "aria-label": t("Animations") },
    h("header", h("strong", t("Animations")), play, button({ icon: "x-lg", label: N_("Close"), onClick: () => view.run("slides.animations") })), list, form);
  let current = null;

  const anims = () => A.animsOf(view.slide);
  const commit = (label, next, opts) => view.setAnims(label, next, opts);
  const patch = (p, key) => commit(N_("Animation"), A.patchAnim(view.slide.anims, current, p), key ? { coalesce: `anim:${current}:${key}` } : undefined);
  const nameOf = (a) => {
    const e = view.slide.elements.find((x) => x.id === a.el);
    const text = (a.para === undefined ? e.text : e.text.split("\n")[a.para])?.trim().split("\n")[0].slice(0, 40);
    return text || t({ text: N_("Text box"), shape: N_("Shape"), image: N_("Picture"), table: N_("Table"), chart: N_("Chart") }[e.type]);
  };

  const choose = (id) => {
    const a = anims().find((x) => x.id === id);
    current = a?.id || null;
    if (a) view.select([a.el]);
    refresh();
  };
  const move = (d) => {
    const all = view.slide.anims;
    const i = all.findIndex((a) => a.id === current);
    if (i >= 0 && all[i + d]) commit(N_("Reorder Animations"), A.moveAnim(all, current, i + d));
  };
  const remove = () => {
    if (!current) return;
    const shown = anims();
    const i = shown.findIndex((a) => a.id === current);
    const id = current;
    current = (shown[i + 1] || shown[i - 1])?.id || null;
    commit(N_("Remove Animation"), A.removeAnims(view.slide.anims, [id]));
  };

  list.addEventListener("click", (e) => {
    const row = e.target.closest("[data-anim]");
    if (row) choose(row.dataset.anim);
  });
  list.addEventListener("keydown", (e) => {
    const shown = anims();
    const i = shown.findIndex((a) => a.id === current);
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (d && e.altKey) move(d);
    else if (d) choose(shown[Math.max(0, Math.min(shown.length - 1, i + d))]?.id);
    else if (e.key === "Delete" || e.key === "Backspace") remove();
    else if (e.key === "Enter" || e.key === " ") view.previewAnims();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  let drag = null;
  list.addEventListener("dragstart", (e) => {
    drag = e.target.closest("[data-anim]")?.dataset.anim || null;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", "");
  });
  list.addEventListener("dragover", (e) => drag && e.preventDefault());
  list.addEventListener("drop", (e) => {
    if (!drag) return;
    e.preventDefault();
    const over = e.target.closest("[data-anim]");
    const rest = view.slide.anims.filter((a) => a.id !== drag);
    let to = over ? rest.findIndex((a) => a.id === over.dataset.anim) : rest.length;
    if (over && to >= 0) {
      const r = over.getBoundingClientRect();
      if (e.clientY > r.top + r.height / 2) to++;
      current = drag;
    }
    if (to >= 0) commit(N_("Reorder Animations"), A.moveAnim(view.slide.anims, drag, to));
    drag = null;
  });

  // ---- fields of the chosen animation
  const select = (label, value, options, onPick) => {
    const s = h("select.of-tk-input", options.map(([v, text]) => h("option", { value: v }, t(text))));
    s.value = value;
    s.addEventListener("change", () => onPick(s.value));
    return h("label", h("span", t(label)), s);
  };
  const number = (label, value, { min, max, step, unit }, onSet) => {
    const s = h("input.of-tk-input", { type: "number", min, max, step, value: String(value), "aria-label": `${t(label)} (${unit})` });
    s.addEventListener("change", () => (s.value !== "" && Number.isFinite(+s.value) ? onSet(+s.value) : (s.value = String(value))));
    return h("label", h("span", t(label)), h("span.of-sl-anims__num", s, unit));
  };
  function fields(a) {
    const e = view.slide.elements.find((x) => x.id === a.el);
    const effects = Object.entries(EFFECT_LABELS[a.kind]);
    const kids = [];
    if (effects.length > 1) kids.push(select(N_("Effect"), a.effect, effects.map(([v, l]) => [v, t(l)]), (effect) => patch({ effect, dur: undefined, amount: undefined, dir: undefined })));
    kids.push(select(N_("Start"), a.start, A.STARTS.map((v) => [v, t(START_LABELS[v])]), (start) => patch({ start })));
    if (A.hasDir(a)) kids.push(select(a.kind === "out" && a.effect === "fly" ? N_("Towards") : N_("From"), a.dir, A.DIRS.map((v) => [v, t(DIR_LABELS[v])]), (dir) => patch({ dir })));
    if (a.effect !== "appear") kids.push(number(N_("Duration"), a.dur, { min: 0.1, max: 60, step: 0.1, unit: "s" }, (dur) => patch({ dur }, "dur")));
    kids.push(number(N_("Delay"), a.delay, { min: 0, max: 60, step: 0.1, unit: "s" }, (delay) => patch({ delay }, "delay")));
    if (a.effect === "grow") kids.push(number(N_("Size"), Math.round(a.amount * 100), { min: 5, max: 2000, step: 5, unit: "%" }, (v) => patch({ amount: v / 100 }, "amount")));
    if (a.effect === "spin") kids.push(number(N_("Angle"), a.amount, { min: -3600, max: 3600, step: 15, unit: "°" }, (amount) => patch({ amount }, "amount")));
    const actions = h("div.of-sl-anims__actions", button({ icon: "arrow-up", label: N_("Earlier"), onClick: () => move(-1) }), button({ icon: "arrow-down", label: N_("Later"), onClick: () => move(1) }), button({ icon: "trash", label: N_("Remove animation"), onClick: remove }));
    if (a.para === undefined && a.kind !== "path" && (e.text || "").split("\n").filter((s) => s.trim()).length > 1) {
      actions.prepend(button({ icon: "list-ul", label: N_("Paragraph by paragraph"), text: t("Paragraph by paragraph"), onClick: () => commit(N_("Animation"), A.splitParagraphs(view.slide.anims, a.id, e)) }));
    }
    return [...kids, actions];
  }

  function refresh() {
    const shown = anims();
    if (!shown.some((a) => a.id === current)) current = shown.find((a) => view.sel.has(a.el))?.id || null;
    const n = clickNumbers(view.slide);
    list.replaceChildren(...shown.map((a) => {
      const [click, leads] = n.get(a.id);
      const id = `of-anim-${a.id}`;
      return h("div.of-sl-anims__row", { role: "option", id, draggable: "true", "data-anim": a.id, "aria-selected": String(a.id === current), "aria-label": `${click ? t("Click {n}", { n: click }) : t("With the slide")}: ${effectLabel(a)}, ${nameOf(a)}, ${t(START_LABELS[a.start])}` },
        h("span.of-sl-anims__click", leads ? String(click || "▸") : ""), h("sl-icon", { name: KIND_ICON[a.kind], "aria-hidden": "true" }), h("span.of-sl-anims__text", h("span", effectLabel(a)), h("small", nameOf(a))));
    }));
    if (current) list.setAttribute("aria-activedescendant", `of-anim-${current}`);
    else list.removeAttribute("aria-activedescendant");
    list.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
    play.disabled = !shown.length;
    const a = shown.find((x) => x.id === current);
    const focus = form.contains(document.activeElement) ? [...form.querySelectorAll("select, input, button")].indexOf(document.activeElement) : -1;
    form.replaceChildren(...(a ? fields(a) : [h("p.of-sl-anims__hint", shown.length ? t("Choose an animation to change it.") : t("Select an object and choose Animate in the toolbar."))]));
    if (focus >= 0) [...form.querySelectorAll("select, input, button")][focus]?.focus();
  }

  return {
    el,
    refresh,
    /** The canvas selection changed: show the animation of that object, unless the chosen one already is. */
    follow() {
      const a = anims().find((x) => x.id === current);
      if (!a || !view.sel.has(a.el)) refresh((current = null));
    },
    choose,
    get current() { return anims().find((a) => a.id === current) || null; },
    focus: () => list.focus(),
  };
}

/** Marks on the canvas while the panel is open: click numbers, and the chosen motion path with its handle. */
export function drawAnimMarks(view, overlay, chosen) {
  const n = clickNumbers(view.slide);
  const byEl = new Map();
  for (const a of A.animsOf(view.slide)) byEl.set(a.el, [...new Set([...(byEl.get(a.el) || []), n.get(a.id)[0] || "▸"])]);
  for (const [id, nums] of byEl) {
    const e = view.slide.elements.find((x) => x.id === id);
    overlay.append(h("div.of-sl-anim-mark", { "aria-hidden": "true", style: { left: `${e.x}px`, top: `${e.y}px` } }, nums.slice(0, 4).join(" · ") + (nums.length > 4 ? " …" : "")));
  }
  if (chosen?.kind !== "path") return;
  const e = view.slide.elements.find((x) => x.id === chosen.el);
  const [cx, cy] = [e.x + e.w / 2, e.y + e.h / 2];
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "of-sl-anim-path");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", chosen.path);
  p.setAttribute("transform", `translate(${cx} ${cy})`);
  svg.append(p);
  const [x, y] = A.pathHandle(chosen.path);
  const handle = h("div.of-sl-anim-end", { style: { left: `${cx + x}px`, top: `${cy + y}px` }, title: t("Drag to change the motion path") });
  handle.addEventListener("pointerdown", (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    handle.setPointerCapture(ev.pointerId);
    let path = chosen.path;
    const drag = (m) => {
      const q = view.toSlide(m);
      let [dx, dy] = [q.x - cx, q.y - cy];
      if (m.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      path = A.bendPath(chosen.path, dx, dy);
      p.setAttribute("d", path);
      const [hx, hy] = A.pathHandle(path);
      Object.assign(handle.style, { left: `${cx + hx}px`, top: `${cy + hy}px` });
    };
    handle.addEventListener("pointermove", drag);
    handle.addEventListener("pointerup", () => path !== chosen.path && view.setAnims(N_("Motion Path"), A.patchAnim(view.slide.anims, chosen.id, { path })), { once: true });
  });
  overlay.append(svg, handle);
}
