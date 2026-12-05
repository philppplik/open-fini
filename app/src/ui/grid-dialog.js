// View ▸ Grid Settings… and View ▸ New Angled Guide… for the Vector, Pixel and Layout studios (docs/grids.md). The grid
// lives in doc.settings.grid (core/doc.js ▸ defaultGrid) and changes apply live; angled guides are page.guides.a.
// Loaded on demand (commands/edit.js).
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { defaultGrid } from "../core/doc.js";
import { normalizeGrid, normalizeGuide } from "../engine/grid/grid.js";
import { openDialog } from "./dialogs.js";
import { loadGridEngine } from "../core/snap.js";
import { numField, selectField, colorField, switchField } from "./controls.js";

export const GRID_TYPE_OPTIONS = [
  { value: "square", label: N_("Square") },
  { value: "rect", label: N_("Rectangular") },
  { value: "isometric", label: N_("Isometric (30°)") },
  { value: "dimetric", label: N_("Dimetric") },
  { value: "axonometric", label: N_("Axonometric (two angles)") },
  { value: "triangular", label: N_("Triangular") },
  { value: "hex", label: N_("Hexagonal") },
  { value: "polar", label: N_("Polar (rings and spokes)") },
];

/** Which fields a grid type uses. */
const USES = {
  sizeY: (ty) => ty === "rect",
  subdivisions: (ty) => ty !== "hex",
  angleA: (ty) => ty === "dimetric" || ty === "axonometric",
  angleB: (ty) => ty === "axonometric",
  spokes: (ty) => ty === "polar",
};

export function gridSettingsDialog(app) {
  const doc = app.doc;
  if (!doc) return;
  loadGridEngine(); // the snapping of the next drag needs it ready
  const g = (doc.settings.grid = { ...defaultGrid(), ...normalizeGrid(doc.settings.grid) });
  const apply = () => {
    doc.settings.grid = { ...g };
    app.requestRender?.();
    app.cv?.invalidateOverlay?.();
    app.emit("docchange", {});
  };
  const set = (k) => (v) => ((g[k] = v), apply());
  const fields = {
    sizeY: numField({ label: N_("Cell height"), value: g.sizeY, min: 0.5, max: 10000, precision: 2, unit: "px", wide: true, onChange: set("sizeY") }),
    subdivisions: numField({ label: N_("Subdivisions"), value: g.subdivisions, min: 1, max: 64, precision: 0, wide: true, onChange: (v) => set("subdivisions")(Math.round(v)) }),
    angleA: numField({ label: N_("Angle A"), value: g.angleA, min: 5, max: 85, precision: 2, unit: "°", wide: true, onChange: set("angleA") }),
    angleB: numField({ label: N_("Angle B"), value: g.angleB, min: 5, max: 85, precision: 2, unit: "°", wide: true, onChange: set("angleB") }),
    spokes: numField({ label: N_("Spokes"), value: g.spokes, min: 1, max: 360, precision: 0, wide: true, onChange: (v) => set("spokes")(Math.round(v)) }),
  };
  const size = numField({ label: N_("Size"), value: g.size, min: 0.5, max: 10000, precision: 2, unit: "px", wide: true, onChange: set("size") });
  const rotation = numField({ label: N_("Rotation"), value: g.rotation, min: -360, max: 360, precision: 2, unit: "°", wide: true, onChange: set("rotation") });
  const ox = numField({ label: N_("Origin X"), value: g.originX, precision: 2, unit: "px", onChange: set("originX") });
  const oy = numField({ label: N_("Origin Y"), value: g.originY, precision: 2, unit: "px", onChange: set("originY") });
  const opacity = numField({ label: N_("Opacity"), value: Math.round((g.opacity ?? 1) * 100), min: 0, max: 100, precision: 0, unit: "%", wide: true, onChange: (v) => set("opacity")(v / 100) });
  const color = colorField({ label: N_("Color"), value: g.color || "#8b7cf6", alpha: false, onChange: (c) => ((g.color = c), (custom.set(true)), apply()) });
  const custom = switchField({ label: N_("Custom color"), value: !!g.color, onChange: (on) => ((g.color = on ? color.picker.value || "#8b7cf6" : null), apply()) });
  const show = switchField({ label: N_("Show grid"), value: !!g.visible, onChange: set("visible") });
  const snap = switchField({ label: N_("Snap to grid"), value: !!doc.settings.snapGrid, onChange: (v) => ((doc.settings.snapGrid = v), app.emit("docchange", {})) });
  const sync = () => {
    // style.display: the field classes set their own display, which beats the hidden attribute
    for (const [k, f] of Object.entries(fields)) f.el.style.display = USES[k](g.type) ? "" : "none";
  };
  const type = selectField({ label: N_("Grid type"), value: g.type, options: GRID_TYPE_OPTIONS, onChange: (v) => ((g.type = v), sync(), apply()) });
  sync();
  const body = h(
    "div.of-form",
    type.el,
    h("div.of-row", size.el, fields.sizeY.el),
    h("div.of-row", fields.subdivisions.el, fields.spokes.el),
    h("div.of-row", fields.angleA.el, fields.angleB.el),
    rotation.el,
    h("div.of-row", ox.el, oy.el),
    h("div.of-row", custom.el, color.el),
    opacity.el,
    h("div.of-row", show.el, snap.el),
  );
  openDialog({
    key: "grid-settings",
    title: N_("Grid Settings"),
    body,
    width: 440,
    buttons: [{ label: N_("Done"), variant: "primary", onClick: (close) => close() }],
  });
}

/** Adds an angled guide { x, y, angle } to the active page (page coordinates). */
export function angledGuideDialog(app, at = null) {
  const page = app.page;
  if (!app.doc || !page) return;
  const st = { x: Math.round(at?.x ?? page.w / 2), y: Math.round(at?.y ?? page.h / 2), angle: 45 };
  const fx = numField({ label: N_("Through X"), value: st.x, precision: 2, unit: "px", onChange: (v) => (st.x = v) });
  const fy = numField({ label: N_("Through Y"), value: st.y, precision: 2, unit: "px", onChange: (v) => (st.y = v) });
  const fa = numField({ label: N_("Angle"), value: st.angle, min: -360, max: 360, precision: 2, unit: "°", wide: true, onChange: (v) => (st.angle = v) });
  openDialog({
    key: "angled-guide",
    title: N_("New Angled Guide"),
    body: h("div.of-form", h("div.of-row", fx.el, fy.el), fa.el, h("p.of-form__hint", t("Tip: Alt-drag from a ruler to draw an angled guide (Shift: 15° steps)."))),
    width: 400,
    buttons: [
      { label: N_("Cancel"), onClick: (close) => close() },
      {
        label: N_("Add"),
        variant: "primary",
        onClick: (close) => {
          const g = normalizeGuide(st);
          app.doc.set(page, { guides: { ...page.guides, a: [...(page.guides.a || []), g] } }, "Guide");
          if (app.doc.settings.guidesVisible === false) app.doc.settings.guidesVisible = true;
          app.cv?.invalidateOverlay?.();
          close();
        },
      },
    ],
  });
}
