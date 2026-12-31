// Built-in context menu providers. Each one describes a section of the menu for a kind of target; the service joins
// the sections of every matching provider. See docs/context-menus.md for the priority bands.
import { t, t as tr, N_ } from "../../i18n/index.js";
import { registerContextProvider } from "./service.js";
import { pixelItems, pixelState } from "../menubar-select.js";

const CANVAS_KINDS = new Set(["canvas-empty", "canvas-layers", "canvas-text", "table", "table-cell", "chart"]);
export const isCanvasKind = (ctx) => CANVAS_KINDS.has(ctx.kind);

/** Extension menu group for a kind of target (`context:<group>` in an extension manifest). */
export function extensionGroup(kind) {
  if (CANVAS_KINDS.has(kind)) return "canvas";
  if (kind === "code-editor") return "code";
  if (kind === "explorer-file" || kind === "explorer-folder") return "explorer";
  if (kind === "layers-row") return "layers";
  if (kind === "text-field") return "text";
  return null;
}

const copyText = async (app, text, what = "Copied.") => {
  try {
    await navigator.clipboard.writeText(text);
    app.toast?.(what, "success", 1400);
  } catch {
    app.toast?.(t("The browser blocked clipboard access."), "warning", 3000);
  }
};

// ------------------------------------------------------------------------------------------ text fields

function fieldItems(ctx) {
  const { field, readOnly } = ctx.data;
  const sel = ctx.selection || "";
  const isInput = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  const has = sel.length > 0;
  const exec = (cmd) => () => {
    field.focus();
    document.execCommand(cmd);
  };
  const insert = (text) => {
    field.focus();
    if (!document.execCommand("insertText", false, text) && isInput) {
      field.setRangeText(text, field.selectionStart ?? 0, field.selectionEnd ?? 0, "end");
      field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    }
  };
  const replace = (fn) => async () => {
    const out = await fn(sel);
    if (out != null && out !== sel) insert(out);
  };
  const tf = (id) => replace(async (s) => (await import("../../engine/web/texttools.js")).TRANSFORM_BY_ID.get(id).apply(s));
  const items = [
    { label: "Undo", icon: "arrow-counterclockwise", disabled: readOnly, run: exec("undo"), hidden: readOnly },
    { label: "Redo", icon: "arrow-clockwise", disabled: readOnly, run: exec("redo"), hidden: readOnly },
    readOnly ? null : "-",
    { label: "Cut", icon: "scissors", shortcut: "Mod+X", disabled: readOnly || !has, run: exec("cut"), hidden: readOnly },
    { label: "Copy", icon: "clipboard", shortcut: "Mod+C", disabled: !has, run: () => (document.execCommand("copy") || copyText(ctx.app, sel)) },
    {
      label: "Paste", icon: "clipboard-plus", shortcut: "Mod+V", hidden: readOnly, run: async () => {
        try {
          insert(await navigator.clipboard.readText());
        } catch {
          ctx.app.toast?.(t("Allow clipboard access in your browser, or press Ctrl+V."), "warning", 3500);
        }
      },
    },
    { label: "Select all", shortcut: "Mod+A", run: () => (field.focus(), isInput ? field.select() : document.execCommand("selectAll")) },
  ].filter(Boolean);
  if (has && !readOnly) {
    items.push("-", {
      label: "Transform", icon: "type", items: [
        { label: "UPPER CASE", run: tf("upperCase") }, { label: "lower case", run: tf("lowerCase") }, { label: "Title Case", run: tf("titleCase") }, "-",
        { label: "Trim whitespace", run: tf("trimLines") }, { label: "Normalize whitespace", run: tf("normalizeWhitespace") }, "-",
        { label: "Encode as HTML entities", run: tf("encodeEntitiesNamed") }, { label: "Decode HTML entities", run: tf("decodeEntities") },
      ],
    });
  }
  if (isInput && field.type !== "password" && ctx.app.prefs?.spellHint !== false) {
    // Browsers expose their spell-check suggestions only in the native menu; keep it reachable.
    items.push("-", { label: "Hold Shift and right-click for the browser menu", disabled: true, run() {} });
  }
  return items;
}

// ------------------------------------------------------------------------------------------ canvas

function canvasEditItems(ctx) {
  const { app } = ctx;
  const empty = ctx.kind === "canvas-empty";
  if (empty) {
    return [
      "edit.paste", "edit.pasteInPlace", "-", "edit.selectAll", "-",
      { label: "View", icon: "zoom-in", items: ["view.fit", "view.fitAll", "view.zoom100", "view.zoomIn", "view.zoomOut", "-", "view.rulers", "view.grid", "view.guides", "view.snapping"] },
      app.doc ? { label: "Add page", icon: "file-earmark-plus", run: () => app.run("doc.addPage") } : null,
    ];
  }
  const items = [
    "edit.cut", "edit.copy", "edit.paste", "edit.pasteInPlace", "edit.duplicate", "edit.delete", "-",
    "arrange.group", "arrange.ungroup", "-",
    { label: "Arrange", items: ["arrange.front", "arrange.forward", "arrange.backward", "arrange.back"] },
    { label: "Align", items: ["align.left", "align.centerH", "align.right", "-", "align.top", "align.centerV", "align.bottom"] },
    "arrange.moveTo",
    "-", "shape.convert", "shape.expandStroke", { label: "Path", items: ["shape.offset", "shape.simplify", "shape.smooth", "shape.reverse", "shape.pixelGrid"] }, "text.outlines", "-", "arrange.lock", "arrange.hide",
  ];
  if (ctx.kind === "layers-row") items.push("-", ...(app.studio === "pixel" ? [] : ["layer.addMask"]), "layer.rasterize", "layer.mergeDown");
  return app.studio === "pixel" ? pixelItems(items, pixelState(app)) : items;
}

/** Pixel: what one does with a selection, an adjustment or a picture layer, above the general entries. */
function pixelLayerItems(ctx) {
  const { app } = ctx;
  const n = app.activeNode;
  const adjust = n?.type === "adjust";
  const area = app.state?.pixelMask
    ? ["select.none", "select.invert", { label: "Refine selection", items: ["select.feather", "select.grow", "select.shrink", "select.border", "select.smooth"] }, "pixel.contentAwareFill", "select.toLayer", "select.toMask", "-"]
    : [];
  const layer = n
    ? [adjust ? { label: "Edit adjustment", icon: "sliders", run: () => app.dock?.reveal("adjustments") } : null, "layer.addMask", { label: "New Adjustment", dynamic: "adjustments" }, { label: "New Live Filter", dynamic: "livefilters" }, "-"]
    : [];
  return [...area, ...layer].filter(Boolean);
}

/** Applies a text transform to the runs of the selected text layers (keeps run formatting). */
async function transformTextLayers(app, fn, label) {
  const doc = app.doc;
  const targets = (app.selection || []).filter((n) => n.type === "text" && n.storyId && doc.stories[n.storyId]);
  if (!targets.length) return;
  doc.tx(label, () => {
    for (const n of targets) {
      const story = doc.stories[n.storyId].story;
      const paragraphs = story.paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r, text: fn(r.text) })) }));
      doc.setStory(n.storyId, { ...story, paragraphs }, label);
    }
  });
}

function textLayerItems(ctx) {
  const { app } = ctx;
  if (!(app.selection || []).some((n) => n.type === "text")) return [];
  const entry = (label, make) => ({ label, run: async () => transformTextLayers(app, await make(), tr("Transform text: {label}", { label })) });
  const tt = async () => await import("../../engine/web/texttools.js");
  return [{
    label: "Transform text", icon: "type", items: [
      entry(N_("UPPER CASE"), async () => (s) => s.toUpperCase()),
      entry(N_("lower case"), async () => (s) => s.toLowerCase()),
      entry(N_("Title Case"), async () => (await tt()).toTitle),
      "-",
      entry(N_("Trim spaces"), async () => (s) => s.replace(/[ \t]+$/gm, "").replace(/^[ \t]+/gm, "")),
      entry(N_("Normalize spaces"), async () => (await tt()).normalizeSpaces),
    ],
  }];
}

// ------------------------------------------------------------------------------------------ registration

let registered = false;
/** Registers the built-in providers (idempotent). */
export function registerBuiltinProviders() {
  if (registered) return;
  registered = true;

  registerContextProvider({
    id: "core.text-field",
    priority: 50,
    matches: (c) => c.kind === "text-field",
    items: fieldItems,
  });

  // table and chart items from commands/data.js (app.contextItemProviders), shown first on the canvas
  registerContextProvider({
    id: "core.canvas.legacy",
    priority: 100,
    matches: isCanvasKind,
    items: (c) => {
      const out = [];
      for (const p of c.app.contextItemProviders || []) {
        const extra = p(c.app, c.data?.canvasEvent);
        if (extra?.length) out.unshift(...extra, "-");
      }
      return out;
    },
  });

  registerContextProvider({
    id: "core.canvas",
    priority: 50,
    matches: (c) => isCanvasKind(c) || c.kind === "layers-row",
    items: canvasEditItems,
  });

  registerContextProvider({
    id: "core.pixel",
    priority: 70,
    matches: (c) => c.app.studio === "pixel" && (isCanvasKind(c) || c.kind === "layers-row"),
    items: pixelLayerItems,
  });

  registerContextProvider({
    id: "core.layers-row",
    priority: 60,
    matches: (c) => c.kind === "layers-row",
    items: (c) => [
      { label: "Rename", icon: "pencil", shortcut: "F2", run: () => c.data.rename?.() },
      { label: "Copy layer name", icon: "clipboard", run: () => copyText(c.app, c.data.node?.name || c.data.node?.type || "", tr("Layer name copied.")) },
    ],
  });

  registerContextProvider({
    id: "core.text-layer",
    priority: 40,
    matches: (c) => c.kind === "canvas-text" || c.kind === "layers-row",
    items: textLayerItems,
  });

  registerContextProvider({
    id: "core.doc-tab",
    priority: 50,
    matches: (c) => c.kind === "doc-tab",
    items: (c) => {
      const { app } = c;
      const doc = c.data.doc;
      const others = app.docs.filter((d) => d !== doc);
      const closeAll = async (list) => {
        for (const d of list) await app.run("file.close", d);
      };
      return [
        { label: "Save", icon: "save", disabled: doc.saved, run: () => (app.activateDoc(doc), app.run("file.save")) },
        { label: "Save as…", icon: "save2", run: () => (app.activateDoc(doc), app.run("file.saveAs")) },
        { label: "Export…", icon: "box-arrow-up", run: () => (app.activateDoc(doc), app.run("file.export")) },
        "-",
        { label: "Move to new window", icon: "box-arrow-up-right", run: () => app.run("window.popout", { doc, mode: "move" }) },
        { label: "Open copy in new window", icon: "files", run: () => app.run("window.popout", { doc, mode: "copy" }) },
        "-",
        { label: "Close", icon: "x-lg", shortcut: "Mod+W", run: () => app.run("file.close", doc) },
        { label: "Close others", disabled: !others.length, run: () => closeAll(others) },
        { label: "Close all", run: () => app.run("file.closeAll") },
        "-",
        { label: "Copy name", icon: "clipboard", run: () => copyText(app, doc.name, "Name copied.") },
      ];
    },
  });

  registerContextProvider({
    id: "core.history-item",
    priority: 50,
    matches: (c) => c.kind === "history-item",
    items: (c) => [
      { label: "Go back to this step", icon: "arrow-counterclockwise", run: () => c.data.go?.() },
      { label: "Copy step name", icon: "clipboard", run: () => copyText(c.app, c.data.label || "", tr("Step name copied.")) },
      "-",
      { label: "Clear history", icon: "trash3", disabled: !c.app.doc?.history.entries.length, run: () => c.app.doc?.history.clear() },
    ],
  });

  registerContextProvider({
    id: "core.navigator",
    priority: 50,
    matches: (c) => c.kind === "navigator",
    items: () => ["view.fit", "view.fitAll", "view.zoom100", "view.zoomIn", "view.zoomOut", "-", "view.rulers", "view.grid"],
  });

  registerContextProvider({
    id: "core.asset-item",
    priority: 10,
    matches: (c) => c.kind === "asset-item" && c.data.path,
    items: (c) => ["-", { label: "Copy file name", icon: "clipboard", run: () => copyText(c.app, c.data.path.split("/").pop(), tr("File name copied.")) }],
  });

  registerContextProvider({
    id: "core.panel-header",
    priority: 50,
    matches: (c) => c.kind === "panel-header",
    items: (c) => c.app.dock?.panelMenu?.(c.data.id) || [], // dock, float, close, maximize ... (ui/docking/view.js)
  });

  registerContextProvider({
    id: "core.status-bar",
    priority: 50,
    matches: (c) => c.kind === "status-bar",
    items: () => ["view.fit", "view.fitAll", "view.zoom100", "view.zoomIn", "view.zoomOut", "-", "view.lowPower", "view.theme"],
  });

  registerContextProvider({
    id: "core.ruler",
    priority: 50,
    matches: (c) => c.kind === "ruler" && c.data.cv,
    items: (c) => {
      const { cv, axis } = c.data;
      const { app } = c;
      const page = app.page;
      const e = c.event ? cv.makeEvent(c.event) : null;
      const pos = e ? Math.round((axis === "v" ? e.x : e.y) * 100) / 100 : 0;
      const guides = page?.guides || { h: [], v: [] };
      const set = (g, label) => app.doc.set(page, { guides: g }, label);
      return [
        { label: axis === "v" ? t("Add vertical guide here ({pos} px)", { pos: Math.round(pos) }) : t("Add horizontal guide here ({pos} px)", { pos: Math.round(pos) }), icon: "plus-lg", disabled: !page || !e, run: () => set({ ...guides, [axis]: [...guides[axis], pos] }, "Guide") },
        { label: axis === "v" ? t("Clear vertical guides") : t("Clear horizontal guides"), disabled: !guides[axis]?.length, run: () => set({ ...guides, [axis]: [] }, "Clear Guides") },
        { label: "Add angled guide here…", disabled: !page || !e, run: () => import("../grid-dialog.js").then((m) => m.angledGuideDialog(app, e)) },
        { label: "Clear all guides", disabled: !guides.h?.length && !guides.v?.length && !guides.a?.length, run: () => set({ h: [], v: [], a: [] }, "Clear Guides") },
        "-", "view.guides", "view.gridSettings", "view.snapping", "view.rulers",
      ];
    },
  });

  registerContextProvider({
    id: "core.studio-button",
    priority: 50,
    matches: (c) => c.kind === "studio-button",
    items: (c) => [
      { label: "Open studio", icon: "box-arrow-in-right", run: () => c.app.setStudio(c.data.studio, { user: true }) },
      { label: "Open studio in new window", icon: "box-arrow-up-right", run: () => c.app.run("window.popoutStudio", { studio: c.data.studio }) },
    ],
  });

  registerContextProvider({
    id: "core.welcome-recent",
    priority: 50,
    matches: (c) => c.kind === "welcome-recent",
    items: (c) => [
      { label: "Open", icon: "folder2-open", run: () => c.app.run("file.openRecent", c.data.recent) },
      { label: c.data.recent.pin ? t("Unpin") : t("Pin to the top"), icon: "pin-angle", run: async () => c.app.emit("recents", await (await import("../../core/storage.js")).setRecentPin(c.data.recent.id, !c.data.recent.pin)) },
      { label: "Copy name", icon: "clipboard", run: () => copyText(c.app, c.data.recent.name, "Name copied.") },
      "-",
      { label: "Remove from recent files", icon: "x-circle", run: async () => c.app.emit("recents", await (await import("../../core/storage.js")).removeRecent(c.data.recent.id)) },
    ],
  });

  registerContextProvider({
    id: "core.welcome-template",
    priority: 50,
    matches: (c) => c.kind === "welcome-template",
    items: (c) => [
      { label: "Open", icon: "plus-lg", run: () => c.data.use() },
      ...(c.data.entry.studio === "scene" ? ["-", ...[["vertical", "Vertical 9:16"], ["square", "Square 1:1"], ["portrait", "Portrait 4:5"]].map(([format, label]) => ({ label, icon: format === "square" ? "square" : "phone", run: () => c.data.use({ format }) }))] : []),
    ],
  });

  // Extensions: `contributes.menus` entries for context:<group> (see docs/extensions.md)
  registerContextProvider({
    id: "core.extensions",
    priority: -10,
    matches: (c) => !!extensionGroup(c.kind) && !!c.app.extMenuItems,
    items: (c) => c.app.extMenuItems(`context:${extensionGroup(c.kind)}`, c.studio) || [],
  });

  // AI quick actions: gated by Settings > Artificial intelligence (the helpers return nothing while it is off)
  registerContextProvider({
    id: "core.ai.canvas",
    priority: -20,
    matches: (c) => (isCanvasKind(c) || c.kind === "layers-row") && !!c.app.prefs.aiEnabled,
    items: (c) => {
      const ai = c.app.aiQuick?.canvasAiItems(c.app) || [];
      return ai.length ? [{ label: "AI", icon: "stars", items: ai }] : [];
    },
  });
}
