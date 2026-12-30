// Small labeled form controls for the World Studio panels (Properties, Scene). Plain inputs (keyboard and screen
// reader friendly, typed values for every drag, §18); a value is committed on Enter, on blur or on a step with the
// arrow keys (the `change` event), never on every keystroke, so each edit is one undo step.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";

const FOCUSABLE = "input, select, button, textarea";

/**
 * Re-renders a panel body without getting in the way: `refresh(build)` waits while a value is being typed (until its
 * change event) and gives the focus back to the same control afterwards.
 */
export function keepFocus(el) {
  let typing = false;
  el.addEventListener("input", (e) => (typing = e.target.tagName === "INPUT" && e.target.type !== "checkbox" && e.target.type !== "color"));
  el.addEventListener("change", () => (typing = false), true);
  el.addEventListener("focusout", () => (typing = false));
  return function refresh(build) {
    if (typing) return false;
    const a = document.activeElement;
    const i = a && a !== el && el.contains(a) ? [...el.querySelectorAll(FOCUSABLE)].indexOf(a) : -1;
    build();
    if (i >= 0) {
      const next = el.querySelectorAll(FOCUSABLE)[i];
      next?.focus({ preventScroll: true });
      if (next?.tagName === "INPUT" && (next.type === "number" || next.type === "text")) next.select();
    }
    return true;
  };
}

let seq = 0;
const uid = () => `of-wf-${++seq}`;
const round = (v) => (Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0);

export function section(title, ...rows) {
  return h("section.of-world-form__section", h("h4", title), ...rows);
}

export function row(label, control, id) {
  return h("div.of-world-form__row", h("label", { htmlFor: id }, label), control);
}

/** A number field; `onCommit(value)` runs with a finite number. */
export function numField(label, value, onCommit, { step = 0.1, min, max, unit = "", disabled = false } = {}) {
  const id = uid();
  const input = h("input.of-world-form__num", { id, type: "number", step: String(step), value: String(round(value)), disabled, ...(min !== undefined ? { min: String(min) } : {}), ...(max !== undefined ? { max: String(max) } : {}) });
  input.addEventListener("change", () => {
    const v = Number(input.value);
    if (Number.isFinite(v)) onCommit(min !== undefined ? Math.max(min, max !== undefined ? Math.min(max, v) : v) : v);
  });
  input.addEventListener("keydown", (e) => e.stopPropagation());
  return row(label, unit ? h("span.of-world-form__unit", input, h("span", unit)) : input, id);
}

/** Two or three number fields (X, Y, Z); `onCommit(array)`. */
export function vecField(label, values, onCommit, { step = 0.1, names = ["X", "Y", "Z"], unit = "", disabled = false } = {}) {
  const arr = values.slice();
  const inputs = arr.map((v, i) => {
    const input = h("input.of-world-form__num", { type: "number", step: String(step), value: String(round(v)), disabled, "aria-label": `${label} ${names[i]}`, title: names[i] });
    input.addEventListener("change", () => {
      const n = Number(input.value);
      if (!Number.isFinite(n)) return;
      arr[i] = n;
      onCommit(arr.slice());
    });
    input.addEventListener("keydown", (e) => e.stopPropagation());
    return h("span.of-world-form__axis", h("span", { "aria-hidden": "true", class: `is-${names[i].toLowerCase()}` }, names[i]), input);
  });
  return h("div.of-world-form__row", { role: "group", "aria-label": label }, h("span.of-world-form__label", label, unit ? ` (${unit})` : ""), h("div.of-world-form__vec", ...inputs));
}

export function checkField(label, value, onChange, { disabled = false } = {}) {
  const id = uid();
  const input = h("input", { id, type: "checkbox", checked: !!value, disabled });
  input.addEventListener("change", () => onChange(input.checked));
  return h("div.of-world-form__row.is-check", input, h("label", { htmlFor: id }, label));
}

/** `options`: [{ value, label }] (labels already translated). */
export function selectField(label, value, options, onChange, { disabled = false } = {}) {
  const id = uid();
  const sel = h("select.of-world-form__select", { id, disabled }, ...options.map((o) => h("option", { value: o.value, selected: o.value === value }, o.label)));
  sel.addEventListener("change", () => onChange(sel.value));
  sel.addEventListener("keydown", (e) => e.stopPropagation());
  return row(label, sel, id);
}

export function colorField(label, value, onChange, { disabled = false } = {}) {
  const id = uid();
  const input = h("input.of-world-form__color", { id, type: "color", value: /^#[0-9a-f]{6}$/i.test(value || "") ? value : "#cccccc", disabled });
  input.addEventListener("change", () => onChange(input.value));
  return row(label, input, id);
}

export function textField(label, value, onCommit, { disabled = false } = {}) {
  const id = uid();
  const input = h("input.of-world-form__text", { id, type: "text", value: value || "", disabled, spellcheck: false });
  input.addEventListener("change", () => onCommit(input.value));
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") input.blur();
  });
  return row(label, input, id);
}

export function button(label, icon, onClick, { disabled = false } = {}) {
  return h("button.of-world-form__button", { type: "button", disabled, onclick: onClick }, icon ? h("sl-icon", { name: icon }) : null, label);
}

export const note = (text) => h("p.of-world-form__note", text);
export const empty = (text) => h("div.of-empty", text || t("Nothing to show here yet."));

/**
 * The key button beside a property: hollow without animation, yellow with one, filled with a key at the playhead.
 * `paths` are the animation paths of the row (engine/world/evaluate.js); all of them are keyed together.
 */
export function keyed(ws, rowEl, kind, entry, paths) {
  if (!rowEl || ws.readOnly || !ws.animation) return rowEl;
  const state = ws.animation.keyState(kind, entry, paths);
  const name = (rowEl.querySelector("label, .of-world-form__label, .of-world-slot__label")?.textContent || "").replace(/ \([^)]*\)$/, "");
  const label = state === "key" ? t("Remove key: {name}", { name }) : t("Set key: {name}", { name });
  const b = h("button.of-scene-insp__key", { type: "button", title: label, "aria-label": label, "aria-pressed": String(state === "key"), dataset: { state, control: `world.key.${paths[0]}` }, onclick: () => ws.animation.toggleKey(kind, entry.id, paths) }, h("span"));
  rowEl.classList.add("is-keyed");
  rowEl.append(b);
  return rowEl;
}
