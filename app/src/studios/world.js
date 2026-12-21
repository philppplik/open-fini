// World Studio: 3D scenes on a pure model rendered through a pinned three.js (docs/world-studio.md,
// docs/concepts/world-studio.md, ADR 0035). Only this definition, the menus and the Labs switch are start-up code; the
// host (world/host.js), the workspace, the renderer (world/render/) and the engine (engine/world/) load on first use.
// World documents are OpenFini documents whose project (doc.office, core/office.js) has kind "world"; the Office Suite
// never mounts them (office/host.js sends them here).
//
// Until the 1.4.x preview ends, the studio exists only with the *Settings ▸ Labs ▸ World Studio* preference
// (`labsWorld`): installWorldLabs registers it at start-up and as soon as the switch is turned on. The registry cannot
// unregister a studio, so turning the switch off takes effect at the next start.
import { N_ } from "../i18n/index.js";

/** The preference behind the Labs switch. */
export const WORLD_LABS_PREF = "labsWorld";

const host = () => import("../world/host.js");

export const WORLD_STUDIO = {
  id: "world",
  label: "World",
  systemIcon: "box",
  blurb: N_("3D scenes: model, light, shade and render (Labs preview)"),
  workspace: true,
  order: 58,
  // File ▸ New: the studio template (ground, camera, three-point lights, HDRI, a rounded box); New Blank: camera and light
  newDocument: (app) => host().then((m) => m.newWorld(app, { starter: "studio" })),
  newBlank: (app) => host().then((m) => m.newWorld(app, { starter: "empty" })),
  tools: [],
  // Assets (left), Outliner (right, top), Properties and Scene (right, bottom; ADR 0033 docking)
  top: ["world-outliner", "world-assets"],
  bottom: ["world-properties", "world-scene"],
  essentials: { left: [["world-assets"]], right: [["world-outliner"], ["world-properties", "world-scene"]], sizes: { left: 216, right: 300 } },
};

/** Menus of the World Studio (merged into ui/menus.js MENUS). The commands register when the studio first shows. */
export const WORLD_MENUS = [
  { label: "Edit", studios: ["world"], items: ["edit.undo", "edit.redo", "-", "world.duplicate", "world.duplicateLinked", "world.delete", "-", "world.selectAll", "world.deselect", "world.selectInvert", "world.selectParent", "world.selectChildren", "-", "world.rename", "-", "edit.preferences"] },
  {
    label: "Add",
    studios: ["world"],
    items: [
      { label: "Mesh", items: ["world.add.box", "world.add.rounded-box", "world.add.sphere", "world.add.icosphere", "world.add.cylinder", "world.add.cone", "world.add.torus", "world.add.plane", "world.add.grid", "world.add.capsule", "world.add.disc", "world.add.tube", "world.add.pyramid", "world.add.prism", "world.add.stairs", "world.add.star", "world.add.heart", "world.add.knot", "world.add.mascot"] },
      { label: "Light", items: ["world.add.light.point", "world.add.light.sun", "world.add.light.spot", "world.add.light.area", "world.add.light.hemi"] },
      "world.add.camera",
      "world.add.empty",
      "-",
      "world.addMenu",
    ],
  },
  {
    label: "Object",
    studios: ["world"],
    items: [
      "world.transform.move", "world.transform.rotate", "world.transform.scale", "-",
      { label: "Apply Transform", items: ["world.apply.location", "world.apply.rotation", "world.apply.scale", "world.apply.all"] },
      { label: "Set Origin", items: ["world.origin.geometry", "world.origin.bottom", "world.origin.cursor"] },
      "-", "world.parent", "world.clearParent", "world.group", "-", "world.hide", "world.unhideAll", "world.toggleLock", "-",
      "world.cursorToSelected", "world.cursorReset",
    ],
  },
  {
    label: "View",
    studios: ["world"],
    items: [
      "world.view.frameAll", "world.view.frameSelected", "-",
      "world.view.front", "world.view.back", "world.view.right", "world.view.left", "world.view.top", "world.view.bottom", "world.view.camera", "world.view.ortho", "world.view.alignCamera", "world.view.fly", "-",
      "world.shading.wireframe", "world.shading.solid", "world.shading.material", "world.shading.rendered", "world.shading.xray", "-",
      "world.tool.select", "world.tool.move", "world.tool.rotate", "world.tool.scale", "world.snap", "world.localSpace", "-",
      { label: "Grid", items: ["world.grid.toggle", "-", "world.grid.square", "world.grid.rect", "world.grid.isometric", "world.grid.dimetric", "world.grid.axonometric", "world.grid.triangular", "world.grid.hex", "world.grid.polar"] },
      { label: "Workplane", items: ["world.workplane.ground", "world.workplane.front", "world.workplane.side", "world.workplane.view"] },
      { label: "Pivot", items: ["world.pivot.median", "world.pivot.individual", "world.pivot.active", "world.pivot.cursor", "world.pivot.bounds"] },
      { label: "Keymap", items: ["world.keymap.blender", "world.keymap.simple"] },
      "-", "view.theme",
    ],
  },
];

/**
 * Registers the World Studio while the Labs switch is on (now, and when it is turned on later).
 * @param {{ prefs: object, on: Function }} app
 * @param {{ registerStudio: Function, hasStudio: Function }} registry
 */
export function installWorldLabs(app, { registerStudio, hasStudio }) {
  const sync = () => {
    if (app.prefs[WORLD_LABS_PREF] && !hasStudio(WORLD_STUDIO.id)) registerStudio(WORLD_STUDIO);
  };
  sync();
  app.on("prefs", (key) => (key === WORLD_LABS_PREF || key === "*") && sync());
}
