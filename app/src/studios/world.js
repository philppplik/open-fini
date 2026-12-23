// World Studio: 3D scenes on a pure model rendered through a pinned three.js (docs/world-studio.md,
// docs/concepts/world-studio.md, ADR 0035). Only this definition, the names of the menus and the Labs switch are start-up code;
// the menus (world/menus.js), the host (world/host.js), the workspace, the renderer (world/render/) and the engine (engine/world/) load on first use.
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

/** Menus of the World Studio (merged into ui/menus.js MENUS). Only their names are start-up code: world/menus.js fills
 *  the items when the studio first shows. `mode`: the menu shows only in that mode (ui/menubar-select.js). */
export const WORLD_MENUS = [["Edit"], ["Add", "object"], ["Select"], ["Object", "object"], ["Mesh", "edit"], ["Animate"], ["View"]].map(([label, mode]) => ({ label, mode, studios: ["world"], items: [] }));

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
