// The menus of the World Studio (docs/world-studio.md). The menubar is built once at start-up with their names
// (studios/world.js ▸ WORLD_MENUS) and reads the items when a menu opens, so the items live here and load with the studio
// (world/host.js ▸ fillWorldMenus). The commands register at the same time (commands/world.js).
//
//   WORLD_MENU_ITEMS = [{ label, items }]      fillWorldMenus(menus)
export const WORLD_MENU_ITEMS = [
  { label: "Edit", items: ["edit.undo", "edit.redo", "-", "world.edit.toggle", "-", "world.duplicate", "world.duplicateLinked", "world.delete", "-", "world.rename", "-", "edit.preferences"] },
  {
    label: "Add",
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
    label: "Select",
    items: [
      "world.selectAll", "world.deselect", "world.selectInvert", "world.selectParent", "world.selectChildren", "-",
      "world.edit.vertices", "world.edit.edges", "world.edit.faces", "-",
      "world.edit.loop", "world.edit.ring", "world.edit.linked", "world.edit.more", "world.edit.less", "-",
      { label: "Select by Trait", items: ["world.edit.boundary", "world.edit.sharp", "world.edit.nonManifold", "world.edit.material", "world.edit.normal", "-", "world.edit.checker", "world.edit.random"] },
      "-", "world.shape.box", "world.shape.lasso", "world.shape.circle",
    ],
  },
  {
    label: "Object",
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
    items: [
      "world.view.frameAll", "world.view.frameSelected", "world.view.local", "world.view.quad", "-",
      { label: "Viewpoint", items: ["world.view.front", "world.view.back", "world.view.right", "world.view.left", "world.view.top", "world.view.bottom", "world.view.opposite"] },
      "world.view.ortho",
      { label: "Camera", items: ["world.view.camera", "world.view.lookThrough", "world.view.alignCamera"] },
      "world.view.fly", "-",
      { label: "Shading", items: ["world.shading.wireframe", "world.shading.solid", "world.shading.material", "world.shading.rendered", "-", "world.shading.xray"] },
      { label: "Overlays", items: ["world.grid.toggle", "world.overlay.stats", "world.overlay.orientation", "world.overlay.normals", "world.overlay.marks"] },
      { label: "Grid", items: ["world.grid.toggle", "-", "world.grid.square", "world.grid.rect", "world.grid.isometric", "world.grid.dimetric", "world.grid.axonometric", "world.grid.triangular", "world.grid.hex", "world.grid.polar"] },
      { label: "Workplane", items: ["world.workplane.ground", "world.workplane.front", "world.workplane.side", "world.workplane.view"] },
      { label: "Pivot", items: ["world.pivot.median", "world.pivot.individual", "world.pivot.active", "world.pivot.cursor", "world.pivot.bounds"] },
      { label: "Tools", items: ["world.tool.select", "world.tool.move", "world.tool.rotate", "world.tool.scale", "-", "world.snap", "world.localSpace"] },
      { label: "Keymap", items: ["world.keymap.blender", "world.keymap.simple"] },
      "-", "view.theme",
    ],
  },
];

export function fillWorldMenus(menus) {
  for (const m of WORLD_MENU_ITEMS) menus.find((x) => x.label === m.label).items = m.items;
}
