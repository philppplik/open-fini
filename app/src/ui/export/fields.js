// The rows of the options column, made from the option schema (engine/export/options.js). Knows no studio.
//   fieldRow(def, { st, env, schema, set, fact, labelOf }) -> element with data-key
//     set(key, value, final)   `final` is false while a slider is dragged or text is typed
//     fact                     { textContent } line below the field, filled by the frame
//   formatTiles({ formats, value, sizes, onChange }) -> { el, sizes(map) }
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { numField, sliderField, selectField, colorField } from "../controls.js";
import { fileSize } from "./text.js";

/** Choices whose words need more room than the right half of the column. */
const LONG = 17;

function control(def, { st, env, schema, set, labelOf }) {
  const { key } = def;
  const value = st[key];
  if (def.type === "enum") {
    const options = schema.choices(def, st, env).map((c) => ({ value: c.value, label: labelOf?.(def, c.value) || t(c.label) }));
    return { wide: options.some((o) => o.label.length > LONG), el: selectField({ name: def.label, value, options, onChange: (v) => set(key, v, true) }).el };
  }
  if (def.type === "bool") {
    const sw = h("sl-switch", { size: "small", "aria-label": t(def.label) });
    sw.checked = !!value;
    sw.addEventListener("sl-change", () => set(key, sw.checked, true));
    return { el: sw };
  }
  if (def.type === "number") {
    const span = def.max - def.min;
    if (def.precision === 0 && span >= 9 && span <= 100) {
      return { wide: true, el: sliderField({ name: def.label, value, min: def.min, max: def.max, unit: def.unit || "", onInput: (v) => set(key, v, false), onChange: (v) => set(key, v, true) }).el };
    }
    return { el: numField({ name: def.label, value, min: def.min, max: def.max, step: def.step || 1, unit: def.unit || "", precision: def.precision ?? 0, onChange: (v) => set(key, v, true) }).el };
  }
  if (def.type === "color") return { el: colorField({ value, alpha: false, onChange: (v) => set(key, String(v).slice(0, 7), true) }).el };
  const input = h("sl-input", { size: "small", value, placeholder: def.placeholder ? t(def.placeholder) : "", "aria-label": t(def.label), clearable: true, spellcheck: "false" });
  input.addEventListener("keydown", (e) => !(e.ctrlKey || e.metaKey) && e.key !== "Escape" && e.stopPropagation()); // typing must not trigger tool shortcuts
  input.addEventListener("sl-input", () => set(key, input.value, false));
  input.addEventListener("sl-change", () => set(key, input.value, true));
  return { wide: true, el: input };
}

export function fieldRow(def, o) {
  const c = control(def, o);
  return h("div.of-exp__row", { class: c.wide ? "wide" : "", "data-key": def.key }, h("span", { "aria-hidden": "true" }, t(def.label)), c.el, def.hint ? h("small", t(def.hint)) : null, o.fact);
}

export function formatTiles({ formats, value, sizes = {}, onChange }) {
  const cells = new Map();
  const box = h("div.of-exp__formats", { role: "radiogroup", "aria-label": t("Format") });
  const paint = (id, bytes) => (cells.get(id).textContent = bytes ? fileSize(bytes) : t(formats.find((f) => f.id === id).note));
  for (const f of formats) {
    const small = h("small");
    cells.set(f.id, small);
    const on = f.id === value;
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1", title: t(f.label), "data-format": f.id }, f.name, small);
    b.addEventListener("click", () => onChange(f.id));
    paint(f.id, sizes[f.id]);
    box.append(b);
  }
  box.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const i = formats.findIndex((f) => f.id === value);
    onChange(formats[(i + d + formats.length) % formats.length].id);
  });
  return { el: h("div.of-exp__row.wide", { "data-key": "format" }, h("span", { "aria-hidden": "true" }, t("Format")), box), sizes: (map) => formats.forEach((f) => paint(f.id, map[f.id])) };
}
