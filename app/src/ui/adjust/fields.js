// Controls of an adjustment that has no graph: sliders that show their colors and fill from the middle, a way back for
// each, long lists in groups. Built from the control schema of the effect (engine/pixel/effect.js).
import { t } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { buildControls, segmented } from "../controls.js";
import { SWATCH, dress } from "../graphs/sliders.js";

/** Long lists: what most people need comes first, the groups below start closed. */
const MAIN = { develop: ["exposure", "contrast", "highlights", "shadows", "temperature", "vibrance"], "shadows-highlights": ["shadows", "highlights"] };

/** @returns {{el: HTMLElement, update(params: object): void}} */
export function createFields(eff, params, set) {
  const parts = []; // {update}
  const form = (controls) => {
    const f = buildControls(controls.map((c) => ({ ...c, group: undefined })), params, { onInput: (k, v) => set({ [k]: v }, false), onChange: (k, v) => set({ [k]: v }, true) });
    const marks = f.fields.map((x) => [x.c.key, dress(x.el, x.c, (k, v) => set({ [k]: v }, true))]);
    parts.push((p) => {
      f.update(p);
      for (const [k, mark] of marks) mark(p[k]);
      for (const x of f.fields) if (x.c.key === "tintColor" || x.c.key === "tintAmount") x.el.hidden = !p.tint;
      if (eff.id === "photo-filter") for (const x of f.fields) if (x.c.key === "color") x.el.hidden = p.filter !== "custom";
    });
    return f;
  };
  const el = h("div.of-adj__fields");
  const first = eff.controls.filter((c) => MAIN[eff.id]?.includes(c.key));
  if (first.length) el.append(form(first));
  let open = !first.length;
  const groups = new Map();
  for (const c of eff.controls) if (!first.includes(c)) (groups.get(c.group || "") || groups.set(c.group || "", []).get(c.group || "")).push(c);
  const names = [...groups.keys()];
  const colorOf = (n) => SWATCH[n.replace(/^HSL /, "")];
  const colors = names.filter(colorOf);
  /** One color at a time instead of a list of all. */
  const byColor = (list) => {
    const boxes = list.map((n) => form(groups.get(n)));
    const sw = list.map((n, i) => {
      const label = t(n.replace(/^HSL /, ""));
      const b = h("button.of-hue__sw", { type: "button", "aria-label": label, "data-tip": label });
      b.style.setProperty("--of-sw", colorOf(n));
      b.addEventListener("click", () => pick(i));
      return b;
    });
    const pick = (k) => {
      boxes.forEach((b, i) => (b.hidden = i !== k));
      sw.forEach((b, i) => b.setAttribute("aria-pressed", String(i === k)));
    };
    pick(0);
    return h("div.of-form", h("div.of-row.of-hue__sws", sw), boxes);
  };
  const box = (title, content) => {
    el.append(h("details.of-adj__group", { open }, h("summary", title), content));
    open = false;
  };
  for (const n of names) {
    if (colors.length > 3 && colorOf(n)) {
      if (n === colors[0]) names.length === colors.length + 1 && groups.has("") ? el.append(byColor(colors)) : box(t("Single colors"), byColor(colors));
    } else if (!n || names.length === 1) el.append(form(groups.get(n)));
    else if (/ Output$/.test(n)) {
      // the channel mixer: one result at a time
      const list = names.filter((x) => / Output$/.test(x));
      if (n !== list[0]) continue;
      const boxes = list.map((x) => form(groups.get(x)));
      const pick = (v) => boxes.forEach((b, i) => (b.hidden = String(i) !== v));
      const tabs = segmented(list.map((x, i) => ({ value: String(i), label: x.replace(" Output", "") })), "0", pick, { cls: "of-graphtabs of-graphtabs--mix" });
      pick("0");
      el.append(h("div.of-form", tabs.el, boxes));
    } else box(t(n), form(groups.get(n)));
  }
  const update = (p) => parts.forEach((f) => f(p));
  update(params);
  return { el, update };
}
