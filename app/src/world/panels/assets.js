// The Assets panel of the World Studio (docs/concepts/world-studio.md §6.3), first version: the primitives, lights,
// cameras and empties of the Add menu as buttons (added at the 3D cursor), and the starter materials (for the selected
// objects or faces, or dragged onto an object). HDRIs and models from libraries come with later tasks.
//
//   createAssetsPanel(ws) → { el, render() }
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { PRIM_KINDS } from "../../engine/world/schema.js";
import { createGallery } from "../material/panel.js";
import { PRIM_NAMES, LIGHT_NAMES } from "./properties.js";

export const PRIM_ICONS = { box: "box", "rounded-box": "app", sphere: "circle", icosphere: "diamond", cylinder: "stack", cone: "triangle", torus: "record", plane: "square", grid: "grid-3x3", capsule: "pip", disc: "dot", tube: "back", pyramid: "triangle", prism: "hexagon", stairs: "bar-chart", star: "star", heart: "heart", knot: "link-45deg", mascot: "person" };
const LIGHT_ICONS = { point: "lightbulb", dir: "sun", spot: "highlights", area: "square", hemi: "circle-half" };

export function createAssetsPanel(ws) {
  const card = (icon, label, run) => h("button.of-world-assets__item", { type: "button", title: label, onclick: run, disabled: ws.readOnly }, h("sl-icon", { name: icon }), h("span", label));
  const el = h("div.of-world-assets");
  function render() {
    el.replaceChildren(
      h("h4", t("Meshes")),
      h("div.of-world-assets__grid", ...PRIM_KINDS.map((k) => card(PRIM_ICONS[k] || "box", t(PRIM_NAMES[k] || k), () => ws.addPrimitive(k)))),
      h("h4", t("Lights")),
      h("div.of-world-assets__grid", ...Object.keys(LIGHT_NAMES).map((k) => card(LIGHT_ICONS[k], t(LIGHT_NAMES[k]), () => ws.addLight(k)))),
      h("h4", t("Other")),
      h("div.of-world-assets__grid", card("camera-reels", t("Camera"), () => ws.addCamera()), card("bounding-box-circles", t("Empty"), () => ws.addEmpty())),
      h("h4", t("Materials")),
      createGallery(ws),
    );
  }
  render();
  return { el, render };
}
