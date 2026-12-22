// Shape Library of the document studios (Shape ▸ Shape Library…): every preset shape as a picture; choosing one starts
// the Shapes tool with it.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { openDialog } from "./dialogs.js";
import { SHAPE_PRESETS, loadShapes } from "../engine/vector/presets.js";
import { pathToSvgD } from "../engine/vector/path.js";

const NS = "http://www.w3.org/2000/svg";

function preview(p, size = 26) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `-1 -1 ${size + 2} ${size + 2}`);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", pathToSvgD(p.build(size, size, 0.35)));
  path.setAttribute("fill", p.open ? "none" : "currentColor");
  path.setAttribute("fill-rule", p.rule || "nonzero");
  if (p.open) path.setAttribute("stroke", "currentColor");
  svg.append(path);
  return svg;
}

export async function shapeLibraryDialog(app) {
  await loadShapes();
  const grid = h("div.of-proto-shapes.of-shape-library", { role: "group", "aria-label": t("Shape Library") });
  let close = () => {};
  for (const p of SHAPE_PRESETS) {
    const b = h("button.of-proto-shapes__item", { type: "button", "aria-label": t(p.label), "data-tip": t(p.label) }, preview(p));
    b.addEventListener("click", () => {
      close();
      app.setToolOption("shapes", "preset", p.id);
      app.setTool("shapes");
    });
    grid.append(b);
  }
  close = openDialog({ key: "shape-library", title: "Shape Library", body: grid, width: 380, buttons: [{ label: "Cancel", onClick: (c) => c() }] })?.close || close;
}
