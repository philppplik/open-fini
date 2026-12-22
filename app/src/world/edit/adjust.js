// "Adjust last step": the options of the mesh tool that just ran, in a corner of the viewport (docs/world-studio.md ▸
// Edit mode). It shows only for tools with options and goes away with the next change, another selection, undo or
// Escape (made: the tool changed something, so there is a step to take back). A changed option runs the tool again on the mesh from before: still one undo step.
//
//   createAdjust(ws, edit, host) → { show({ id, ctx, params, entry, made }), hide(), focus() → shown?, check(), el }
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { numField, vecField, checkField, selectField, keepFocus } from "../panels/form.js";
import { MESH_TOOLS, runTool } from "./ops.js";

export function createAdjust(ws, edit, host) {
  const body = h("div");
  const title = h("strong");
  const el = h("div.of-world__adjust", { role: "group", hidden: true }, h("header", title, h("button.of-world__btn", { type: "button", title: t("Close"), "aria-label": t("Close"), onclick: () => close() }, h("sl-icon", { name: "x-lg" }))), body);
  host.append(el);
  const refresh = keepFocus(body);
  let step = null;

  const history = () => ws.doc.history;
  /** The step is still the last one of the document. */
  const current = () => !!step && history().entries[history().index - 1] === step.entry;

  function close() {
    api.hide();
    host.focus({ preventScroll: true });
  }
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }, true); // before the fields keep it to themselves
  // presses in the panel are not clicks in the viewport
  for (const type of ["pointerdown", "pointerup", "wheel", "dblclick", "contextmenu"]) el.addEventListener(type, (e) => e.stopPropagation());

  function change(name, value) {
    if (!current()) return api.hide();
    const params = { ...step.params, [name]: value };
    let r;
    try {
      r = runTool(step.id, step.ctx, params);
    } catch (err) {
      ws.app.toast(t(err.message), "warning", 5000);
      return render();
    }
    edit.redo(step, params, r);
  }

  function field(name, p, value) {
    const set = (v) => change(name, v);
    const label = t(p.label);
    if (p.kind === "bool") return checkField(label, value, set);
    if (p.kind === "vec") return vecField(label, value, set, { step: 0.1, unit: "m" });
    if (p.kind === "choice") return selectField(label, value, p.options.map(([v, l]) => ({ value: v, label: t(l) })), set);
    return numField(label, value, (v) => set(p.kind === "count" ? Math.round(v) : v), { step: p.step, min: p.min, max: p.max, unit: p.kind === "length" ? "m" : p.kind === "angle" ? "°" : "" });
  }

  function render() {
    const tool = MESH_TOOLS[step.id];
    title.textContent = t(tool.label);
    el.setAttribute("aria-label", t("Adjust last step: {tool}", { tool: t(tool.label) }));
    refresh(() => body.replaceChildren(...Object.entries(tool.params).filter(([, p]) => p.kind !== "hidden").map(([k, p]) => field(k, p, step.params[k]))));
  }

  const api = {
    el,
    show(next) {
      if (!Object.values(MESH_TOOLS[next.id].params).some((p) => p.kind !== "hidden")) return api.hide();
      step = next;
      el.hidden = false;
      render();
    },
    hide() {
      step = null;
      el.hidden = true;
    },
    /** After a change of the document or the selection. */
    check() {
      if (step && !current()) api.hide();
    },
    focus() {
      if (!current()) return false;
      body.querySelector("input, select")?.focus();
      return true;
    },
  };
  return api;
}
