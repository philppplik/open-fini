// The tools of the Proto Studio (docs/concepts/proto-studio.md §5.2) and the toolbar at the bottom of the canvas.
// The workspace (proto/workspace.js) routes pointer input to the current tool: down({ e, stage, world }) → false lets
// the workspace ignore the press; move / up / hover / key(e) / draw(ctx, overlayState) / deactivate(). Single-key
// shortcuts select tools through commands (commands/proto.js), so they show in menus and are customizable.
//
// The toolbar follows the situation without moving: in the vector edit mode its tools take the place of the drawing
// tools (both sets share one slot, which is as wide as the wider one), and a strip above it holds the few actions that
// fit the selection (tools/context.js).
//
//   createTools(ws) → { el, current, set(id, { leave }), get(id), list, refresh() }
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconButton } from "../../ui/controls.js";
import { createMoveTool } from "./select.js";
import { createShapeTool, createLineTool, createZoomTool } from "./draw.js";
import { createPenTool, createPencilTool } from "./pen.js";
import { createVectorEditTool } from "./vedit.js";
import { shapeLibrary } from "./shape-library.js";
import { createTextTool } from "./text.js";
import { createImageTool } from "./image.js";
import { createConnectTool } from "./connect.js";
import { FRAME_PRESETS } from "./presets.js";
import { createCommentTool } from "../comments.js";
import { VECTOR_TOOLS, contextOf, contextItems } from "./context.js";

/** Tools in toolbar order: id, icon, label, shortcut. */
export const TOOLS = Object.freeze([
  { id: "move", icon: "cursor", label: N_("Move"), key: "V" },
  { id: "frame", icon: "hash", label: N_("Frame"), key: "F" },
  { id: "rect", icon: "square", label: N_("Rectangle"), key: "R" },
  { id: "ellipse", icon: "circle", label: N_("Ellipse"), key: "O" },
  { id: "shape", icon: "pentagon", label: N_("Shape"), key: "Shift+S" },
  { id: "line", icon: "slash-lg", label: N_("Line"), key: "L" },
  { id: "pen", icon: "vector-pen", label: N_("Pen"), key: "P" },
  { id: "pencil", icon: "pencil", label: N_("Pencil"), key: "Shift+P" },
  { id: "text", icon: "fonts", label: N_("Text"), key: "T" },
  { id: "image", icon: "image", label: N_("Image"), key: "Shift+Mod+K" },
  { id: "hand", icon: "hand-index", label: N_("Hand"), key: "H" },
  { id: "zoom", icon: "zoom-in", label: N_("Zoom"), key: "Z" },
  { id: "comment", icon: "chat-quote", label: N_("Comment"), key: "C" },
]);

export function createTools(ws) {
  /** the shape the Shape tool draws ({ kind, …params }); the library next to the tool changes it */
  let shape = { kind: "polygon" };
  const tools = {
    move: createMoveTool(ws),
    frame: createShapeTool(ws, "frame"),
    rect: createShapeTool(ws, "rect"),
    ellipse: createShapeTool(ws, "ellipse"),
    shape: createShapeTool(ws, "shape", () => shape),
    line: createLineTool(ws),
    pen: createPenTool(ws),
    pencil: createPencilTool(ws),
    "vector-edit": createVectorEditTool(ws),
    text: createTextTool(ws),
    image: createImageTool(ws),
    hand: { id: "hand", cursor: "grab", down: () => false },
    zoom: createZoomTool(ws),
    comment: createCommentTool(ws),
  };
  // Prototype mode (T9): the Move tool with the connection handle (no toolbar button; the mode selects it)
  tools.connect = createConnectTool(ws, tools.move);
  let current = tools.move;
  let switching = false;

  const buttons = new Map();
  const general = h("div.of-proto-toolbar__set");
  for (const d of TOOLS) {
    const b = iconButton({ icon: d.icon, label: d.label, shortcut: d.key, onClick: () => api.set(d.id) });
    b.dataset.control = `proto.${d.id}`;
    b.setAttribute("aria-pressed", String(d.id === "move"));
    buttons.set(d.id, b);
    general.append(b);
    if (d.id === "frame") general.append(presetMenu());
    if (d.id === "shape") general.append(shapeLibrary((s) => api.pickShape(s)));
  }

  // ---- the vector edit mode's set
  const vector = h("div.of-proto-toolbar__set.is-off");
  const edit = tools["vector-edit"];
  const subs = new Map();
  const act = {};
  const sep = () => h("span.of-proto-toolbar__sep", { "aria-hidden": "true" });
  for (const d of VECTOR_TOOLS) {
    const b = iconButton({ icon: d.icon, label: d.label, shortcut: d.key, onClick: () => edit.setSub(d.id) });
    subs.set(d.id, b);
    vector.append(b);
  }
  vector.append(
    sep(),
    (act.join = iconButton({ icon: "link-45deg", label: N_("Join points"), onClick: () => edit.join() })),
    (act.split = iconButton({ icon: "signpost-split", label: N_("Break path at points"), onClick: () => edit.split() })),
    sep(),
    combineMenu(),
    (act.flatten = iconButton({ icon: "layers", label: N_("Flatten"), onClick: () => edit.combine("flatten") })),
    h("span.of-proto-toolbar__gap"),
    h("button.of-btn.of-btn--primary.of-proto-toolbar__done", { type: "button", onclick: () => (edit.done(), ws.view.stage?.focus?.({ preventScroll: true })) }, t("Done")),
  );

  /** Boolean operations on the closed parts of the edited vector. */
  function combineMenu() {
    act.combine = iconButton({ icon: "union", label: N_("Combine closed parts") });
    act.combine.slot = "trigger";
    const menu = h("sl-menu");
    for (const [v, label] of [["union", t("Union")], ["subtract", t("Subtract")], ["intersect", t("Intersect")], ["exclude", t("Exclude")]]) menu.append(h("sl-menu-item", { value: v }, label));
    menu.addEventListener("sl-select", (e) => {
      edit.combine(e.detail.item.value);
      requestAnimationFrame(() => ws.view.stage.focus({ preventScroll: true }));
    });
    return h("sl-dropdown", { placement: "top", distance: 6, hoist: true }, act.combine, menu);
  }

  const strip = h("div.of-proto-context", { role: "toolbar", "aria-label": t("Actions for the selection"), hidden: true });
  const live = h("span.of-sr-only", { "aria-live": "polite" });
  const bar = h("div.of-proto-toolbar", { role: "toolbar", "aria-label": t("Tools") }, general, vector);
  const el = h("div.of-proto-tools", strip, bar, live);

  // a click keeps the keyboard focus on the canvas (arrow keys go on moving points); Tab reaches the buttons
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("keydown", (e) => {
    if (e.target.closest?.("sl-menu, .of-proto-shapes")) return;
    if (e.key === "Enter" || e.key === " ") return e.stopPropagation(); // press the button, not the canvas shortcut
    const dir = { ArrowRight: 1, ArrowLeft: -1, Home: "first", End: "last" }[e.key];
    if (!dir) return;
    const row = e.target.closest('[role="toolbar"]');
    const list = [...(row?.querySelectorAll("button") || [])].filter((b) => !b.disabled && !b.closest(".is-off, sl-menu, .of-proto-shapes"));
    const i = list.indexOf(e.target.closest("button"));
    if (i < 0) return;
    list[dir === "first" ? 0 : dir === "last" ? list.length - 1 : (i + dir + list.length) % list.length].focus();
    e.preventDefault();
    e.stopPropagation();
  });

  let shown = ""; // the strip's current content
  let editing = false;
  function refresh() {
    const on = current.id === "vector-edit" && !!edit.target;
    if (on !== editing) {
      editing = on;
      const had = el.contains(document.activeElement);
      general.classList.toggle("is-off", on);
      vector.classList.toggle("is-off", !on);
      bar.setAttribute("aria-label", on ? t("Vector tools") : t("Tools"));
      live.textContent = on ? t("Editing a vector. Escape goes back, Enter is Done.") : t("Vector editing finished.");
      if (had) ws.view.stage?.focus?.({ preventScroll: true });
    }
    if (on) {
      for (const [k, b] of subs) {
        b.setAttribute("aria-pressed", String(k === edit.sub));
        b.classList.toggle("active", k === edit.sub);
      }
      const can = edit.can;
      for (const k of ["join", "split", "combine", "flatten"]) act[k].disabled = !can[k];
    }
    refreshStrip();
  }

  /** The strip appears for a selection while the Move tool is active. */
  function refreshStrip() {
    const m = ws.model();
    const kind = current.id === "move" && !ws.readOnly ? contextOf(m, ws.selection) : null;
    const items = contextItems(kind).map((g) => g.map((it) => itemState(it, m)).filter(Boolean)).filter((g) => g.length);
    const key = kind ? `${kind}:${items.flat().map((x) => x.id + (x.on ? "+" : "")).join()}` : "";
    if (key === shown) return;
    const focused = strip.contains(document.activeElement) ? document.activeElement.dataset.item : null;
    shown = key;
    strip.hidden = !items.length;
    strip.replaceChildren(
      ...items.flatMap((g, i) => [
        ...(i ? [sep()] : []),
        ...g.map((x) => {
          const b = iconButton({ icon: x.icon, label: x.label, shortcut: x.shortcut, onClick: x.run });
          b.dataset.item = x.id;
          if (x.toggle) b.setAttribute("aria-pressed", String(x.on));
          b.classList.toggle("active", x.on);
          return b;
        }),
      ]),
    );
    if (focused) (strip.querySelector(`[data-item="${CSS.escape(focused)}"]`) || strip.querySelector("button"))?.focus();
  }
  /** An action that works right now, or null. */
  function itemState(it, m) {
    if (typeof it === "string") {
      const c = ws.app.commands.get(it);
      if (!c || !ws.app.isEnabled(it)) return null;
      return { id: it, icon: c.icon, label: c.label, shortcut: typeof c.shortcut === "string" ? c.shortcut : undefined, toggle: !!c.checked, on: !!c.checked?.(ws.app), run: () => ws.app.run(it) };
    }
    return { id: it.id, icon: it.icon, label: it.label, toggle: !!it.on, on: !!it.on?.(m.nodes[ws.selection[0]]), run: () => ws.apply(it.op(ws.model(), ws.selection, ws.box), t(it.label)) };
  }

  /** The frame presets next to the Frame tool (Insert ▸ Frame offers the same). */
  function presetMenu() {
    const trigger = h("button.of-ibtn.of-proto-toolbar__more", { type: "button", slot: "trigger", "aria-label": t("Frame presets"), "data-tip": t("Frame presets") }, h("sl-icon", { name: "chevron-down" }));
    const menu = h("sl-menu");
    for (const [id, p] of Object.entries(FRAME_PRESETS)) menu.append(h("sl-menu-item", { value: id }, `${t(p.name)}  ${p.w} × ${p.h}`));
    menu.addEventListener("sl-select", (e) => ws.addFrame(e.detail.item.value));
    return h("sl-dropdown", { placement: "top", distance: 6, hoist: true }, trigger, menu);
  }

  const api = {
    el,
    refresh,
    list: TOOLS,
    get current() {
      return current;
    },
    get: (id) => tools[id] || null,
    /** Chooses the shape of the Shape tool and starts it. */
    pickShape(s) {
      shape = s;
      api.set("shape");
      ws.requestDraw();
    },
    /** Makes `id` the current tool (the Move tool for unknown ids). */
    set(id, { leave = false } = {}) {
      // inside the vector edit mode, Move and Pen are its own tools; Done and Escape leave it
      if (current === edit && edit.target && !leave && (id === "move" || id === "pen")) return edit.setSub(id);
      if (id === "move" && ws.mode === "prototype") id = "connect";
      if (id === "connect" && ws.mode !== "prototype") id = "move";
      const next = tools[id] || tools.move;
      if (next === current || switching) return;
      switching = true;
      try {
        current.deactivate?.();
        current.cancel?.();
      } finally {
        switching = false;
      }
      current = next;
      for (const [k, b] of buttons) {
        const on = k === next.id || (k === "move" && next.id === "connect");
        b.setAttribute("aria-pressed", String(on));
        b.classList.toggle("active", on);
      }
      ws.setTool(next);
      ws.setHover(null);
      ws.requestDraw();
      ws.emitTool(next.id);
      refresh();
    },
  };
  buttons.get("move").classList.add("active");
  ws.on("selection", refreshStrip);
  ws.on("change", refresh);
  return api;
}
