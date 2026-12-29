// The effects of a track as a list of devices. Each shows one plain control first, then the most useful six, then
// everything, so nobody has to know what a knee is to make a voice sit in the mix.
//
//   mountDevices(ws) → { el, update(track) }        effectMenu(ws, track, run) → items of a menu with all effects
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconButton } from "../../ui/controls.js";
import { showContextMenu } from "../../ui/menus.js";
import catalog from "../../platform/sound/catalog.js";
import { addEffect } from "../arrange/tracks.js";
import { choiceName, effectHint, effectName, formatParam, paramName } from "./names.js";
import { formatDb, makeKnob } from "./controls.js";

const defOf = (type) => catalog.effects.find((e) => e.id === type);
export const effectMenu = (ws, track) => catalog.effects.map((e) => ({ label: effectName(e.id), title: effectHint(e.id), run: () => addEffect(ws, track, e.id) }));

export function setEffectOn(ws, id, on) {
  ws.run({ op: "effect.update", id, set: { on } }, on ? N_("Switch Effect On") : N_("Switch Effect Off"));
}
export function effectItems(ws, track, id) {
  const fx = ws.model().tracks[track].fx;
  const i = fx.indexOf(id);
  const { on, params } = ws.model().effects[id];
  return [
    { label: on ? N_("Switch Off") : N_("Switch On"), run: () => setEffectOn(ws, id, !on) },
    { label: N_("Earlier in the Chain"), icon: "arrow-up", disabled: i < 1, run: () => ws.run({ op: "effect.move", id, before: fx[i - 1] }, N_("Move Effect")) },
    { label: N_("Later in the Chain"), icon: "arrow-down", disabled: i > fx.length - 2, run: () => ws.run({ op: "effect.move", id, after: fx[i + 1] }, N_("Move Effect")) },
    { label: N_("Back to the Normal Values"), disabled: !Object.keys(params).length, run: () => ws.run({ op: "effect.update", id, set: { params: {} } }, N_("Reset Effect")) },
    "-", { label: N_("Remove Effect"), icon: "trash", run: () => ws.run({ op: "effect.delete", ids: [id] }, N_("Remove Effect")) },
  ];
}

export function mountDevices(ws) {
  const el = h("div.of-devices");
  let shape = "";
  let cards = [];

  function card(track, id, type, depth) {
    const def = defOf(type);
    const first = def ? [def.params.find((p) => p.id === def.main), ...def.params.filter((p) => p.id !== def.main)] : [];
    const shown = first.slice(0, [1, 6, 99][depth - 1]);
    const setters = [];
    const put = (p) => (value) => ws.run({ op: "effect.update", id, set: { [`params.${p.id}`]: value } }, N_("Change Effect"), { coalesce: `${id}.${p.id}` });
    const fields = shown.map((p) => {
      const label = paramName(p.id);
      if (p.type === "range") {
        const knob = makeKnob({ label, value: p.default, min: p.min, max: p.max, reset: p.default, step: p.max - p.min > 50 ? 0.5 : 0.01, log: p.log && p.min > 0, format: (v) => formatParam(p, v), onInput: put(p) });
        const value = h("span.of-device__value", { "aria-hidden": "true" });
        setters.push((v) => (knob.set(v), (value.textContent = formatParam(p, v))));
        return h("div.of-device__field", knob.el, h("span", { "aria-hidden": "true" }, label), value);
      }
      if (p.type === "toggle") {
        const box = h("input", { type: "checkbox", onchange: () => put(p)(box.checked) });
        setters.push((v) => (box.checked = v));
        return h("label.of-device__field.is-wide", box, h("span", label));
      }
      const select = h("select", { "aria-label": label, onchange: () => (put(p)(select.value), select.blur()) }, ...p.options.map((o) => h("option", { value: o }, choiceName(o))));
      setters.push((v) => (select.value = v));
      return h("label.of-device__field.is-wide", h("span", label), select);
    });
    const power = h("button.of-device__power", { type: "button", role: "switch", "aria-label": t("{name} on", { name: effectName(type) }), onclick: () => setEffectOn(ws, id, !ws.model().effects[id].on) });
    const deeper = shown.length < first.length;
    const go = (to) => () => ((ws.session.view.depth = { ...ws.session.view.depth, [id]: to }), (shape = ""), update(track));
    const more = first.length > 1 && h("button.of-device__more", { type: "button", "aria-expanded": String(depth > 1), onclick: go(deeper ? depth + 1 : 1) }, deeper ? (depth === 1 ? t("More controls") : t("All controls")) : t("Fewer controls"));
    const reduction = h("span.of-device__reduction", { "aria-hidden": "true" });
    const menu = iconButton({ icon: "three-dots", label: N_("More for this effect"), onClick: (e, b) => {
      const r = b.getBoundingClientRect();
      showContextMenu(ws.app, r.left, r.bottom, effectItems(ws, track, id), { label: effectName(type) });
    } });
    const box = h("section.of-device", { "aria-label": effectName(type), dataset: { effect: id } }, h("header", power, h("b", effectName(type)), reduction, menu), depth === 1 && effectHint(type) ? h("p", effectHint(type)) : null, h("div.of-device__fields", ...fields), more || null);
    return {
      box,
      reduction: (dB) => (reduction.textContent = dB > 0.1 ? `${formatDb(-dB)} dB` : ""),
      id,
      set(e) {
        box.classList.toggle("is-off", !e.on);
        power.setAttribute("aria-checked", String(e.on));
        shown.forEach((p, i) => setters[i](e.params[p.id] ?? p.default));
      },
    };
  }

  function update(track) {
    const m = ws.model();
    const fx = m.tracks[track].fx;
    const depth = ws.session.view.depth || {};
    const next = `${track}|${fx.map((id) => `${id}:${m.effects[id].type}:${depth[id] || 1}`).join()}`;
    if (next !== shape) {
      const had = el.contains(document.activeElement) && document.activeElement.closest("[data-effect]")?.dataset.effect;
      shape = next;
      cards = fx.map((id) => card(track, id, m.effects[id].type, depth[id] || 1));
      const add = h("button.of-btn", { type: "button" }, h("sl-icon", { name: "plus-lg", "aria-hidden": "true" }), t("Add Effect"));
      add.addEventListener("click", () => {
        const r = add.getBoundingClientRect();
        showContextMenu(ws.app, r.left, r.bottom + 2, effectMenu(ws, track), { label: t("Add Effect") });
      });
      el.replaceChildren(...cards.map((c) => c.box), add);
      if (had) el.querySelector(`[data-effect="${had}"] .of-device__more`)?.focus({ preventScroll: true });
    }
    for (const c of cards) c.set(m.effects[c.id]);
    const open = ws.session.effect;
    if (open && fx.includes(open)) {
      ws.session.effect = null; // once
      requestAnimationFrame(() => el.querySelector(`[data-effect="${open}"]`)?.scrollIntoView({ block: "nearest" }));
    }
  }
  function levels() {
    if (!cards.length || !el.offsetParent) return;
    const { effects } = ws.runtime.meters();
    for (const c of cards) c.reduction(effects[c.id] || 0);
  }
  return { el, update, levels };
}
