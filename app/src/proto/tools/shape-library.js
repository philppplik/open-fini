// The shape library of the Proto Studio's toolbar: a grid of every parametric shape (engine/vector/shapes.js), drawn
// from the same builders the canvas uses. Choosing one starts the Shape tool with it.
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { shapePath, normShape, isOpenShape } from "../../engine/vector/shapes.js";
import { pathToSvgD } from "../../engine/vector/path.js";

const cut = (type) => Array.from({ length: 4 }, () => ({ t: type, r: 16 }));
/** Entries of the library: a name and the shape's parameters. */
export const LIBRARY = Object.freeze([
  { name: N_("Triangle"), shape: { kind: "polygon", sides: 3 } },
  { name: N_("Pentagon"), shape: { kind: "polygon", sides: 5 } },
  { name: N_("Hexagon"), shape: { kind: "polygon", sides: 6 } },
  { name: N_("Octagon"), shape: { kind: "polygon", sides: 8 } },
  { name: N_("Star"), shape: { kind: "star", points: 5 } },
  { name: N_("Burst"), shape: { kind: "star", points: 16, ratio: 0.8 } },
  { name: N_("Arc"), shape: { kind: "arc", start: -90, sweep: 270, ratio: 0.7 } },
  { name: N_("Pie"), shape: { kind: "arc", start: -90, sweep: 270 } },
  { name: N_("Donut"), shape: { kind: "arc", ratio: 0.6 } },
  { name: N_("Right arrow"), shape: { kind: "arrow", variant: "right" } },
  { name: N_("Left arrow"), shape: { kind: "arrow", variant: "left" } },
  { name: N_("Up arrow"), shape: { kind: "arrow", variant: "up" } },
  { name: N_("Down arrow"), shape: { kind: "arrow", variant: "down" } },
  { name: N_("Double arrow"), shape: { kind: "arrow", variant: "double", head: 0.3 } },
  { name: N_("Chevron"), shape: { kind: "arrow", variant: "chevron" } },
  { name: N_("Pointer"), shape: { kind: "arrow", variant: "pointer" } },
  { name: N_("Curved arrow"), shape: { kind: "arrow", variant: "curved" } },
  { name: N_("Cross"), shape: { kind: "cross" } },
  { name: N_("Heart"), shape: { kind: "heart" } },
  { name: N_("Speech bubble"), shape: { kind: "bubble" } },
  { name: N_("Spiral"), shape: { kind: "spiral" } },
  { name: N_("Chamfered corners"), shape: { kind: "corners", corners: cut("chamfer") } },
  { name: N_("Cut corners"), shape: { kind: "corners", corners: cut("cut") } },
  { name: N_("Notched corners"), shape: { kind: "corners", corners: cut("notch") } },
]);

const SVG_NS = "http://www.w3.org/2000/svg";
/** A small drawing of a shape. */
function preview(shape, size = 22) {
  const small = normShape(shape);
  if (small.corners) small.corners = small.corners.map((c) => ({ ...c, r: 6 }));
  if (small.radius) small.radius = 4;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `-1 -1 ${size + 2} ${size + 2}`);
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", pathToSvgD(shapePath(small, size, size)));
  p.setAttribute("fill", isOpenShape(small) ? "none" : "currentColor");
  if (isOpenShape(small)) p.setAttribute("stroke", "currentColor");
  svg.append(p);
  return svg;
}

/** The dropdown next to the Shape tool. */
export function shapeLibrary(onPick) {
  const trigger = h("button.of-ibtn.of-proto-toolbar__more", { type: "button", slot: "trigger", "aria-label": t("Shape library"), "data-tip": t("Shape library") }, h("sl-icon", { name: "chevron-down" }));
  const grid = h("div.of-proto-shapes", { role: "group", "aria-label": t("Shape library") });
  const drop = h("sl-dropdown", { placement: "top", distance: 6, hoist: true }, trigger, grid);
  // drawn on the first opening
  drop.addEventListener("sl-show", () => {
    if (grid.childElementCount) return;
    for (const e of LIBRARY) {
      const b = h("button.of-proto-shapes__item", { type: "button", "aria-label": t(e.name), "data-tip": t(e.name) }, preview(e.shape));
      b.addEventListener("click", () => {
        drop.hide();
        onPick(structuredClone(e.shape));
      });
      grid.append(b);
    }
  });
  return drop;
}
