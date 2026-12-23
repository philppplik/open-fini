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
      "-", "world.parent", "world.clearParent", "world.group", "world.join", "-", "world.material.show", "world.material.nodes", "world.material.bake", "-", "world.hide", "world.unhideAll", "world.toggleLock", "-",
      "world.cursorToSelected", "world.cursorReset",
    ],
  },
  {
    label: "Animate",
    items: [
      "world.anim.play", "world.anim.key", { label: "Set Key For", items: ["world.anim.key.location", "world.anim.key.rotation", "world.anim.key.scale"] }, "world.anim.auto", "world.anim.nextKey", "world.anim.prevKey", "-",
      "world.anim.turntable", "world.anim.orbit", "world.anim.dolly", "world.anim.followPath", "world.anim.lookAt", "-",
      "world.anim.cut", "world.anim.marker", "-", "world.anim.clear", "-", "world.anim.timeline", "-",
      "world.send.scene", { label: "Send To", items: ["world.send.new", "world.send.copy", "world.send.pixel"] }, "world.render.video", "world.render.still",
    ],
  },
  {
    label: "Mesh",
    items: [
      "world.transform.move", "world.transform.rotate", "world.transform.scale", "-",
      "world.mesh.extrude", "world.mesh.inset", "world.mesh.bevel", "world.mesh.loopCut", "world.mesh.knife", "world.mesh.subdivide", "-",
      { label: "Vertices", items: ["world.mesh.mergeCenter", "world.mesh.mergeCursor", "world.mesh.mergeActive", "world.mesh.mergeDistance", "-", "world.mesh.bevelVertices", "world.mesh.smooth", "world.mesh.rip"] },
      { label: "Edges", items: ["world.mesh.fill", "world.mesh.gridFill", "world.mesh.bridge", "world.mesh.edgeSlide", "-", "world.mesh.markSeam", "world.mesh.clearSeam", "world.mesh.markSharp", "world.mesh.clearSharp", "world.mesh.crease"] },
      { label: "Faces", items: ["world.mesh.extrudeNormals", "world.mesh.extrudeIndividual", "world.mesh.poke", "world.mesh.triangulate", "world.mesh.trisToQuads", "-", "world.mesh.duplicate", "world.mesh.split", "-", "world.material.show", "world.material.nodes", "world.material.bake"] },
      { label: "Normals", items: ["world.mesh.recalcNormals", "world.mesh.flipNormals", "-", "world.mesh.shadeSmooth", "world.mesh.shadeFlat"] },
      { label: "Shape", items: ["world.mesh.mirror", "world.mesh.symmetrize", "world.mesh.bisect", "world.mesh.spin", "world.mesh.screw", "world.mesh.solidify", "world.mesh.hull"] },
      { label: "Separate", items: ["world.mesh.separateSelected", "world.mesh.separateMaterial", "world.mesh.separateLoose"] },
      { label: "Dissolve", items: ["world.mesh.dissolveVertices", "world.mesh.dissolveEdges", "world.mesh.dissolveFaces", "world.mesh.dissolveLimited"] },
      { label: "Delete", items: ["world.mesh.deleteVertices", "world.mesh.deleteEdges", "world.mesh.deleteFaces", "world.mesh.deleteOnlyFaces"] },
      "-",
      { label: "Proportional Editing", items: ["world.prop.toggle", "world.prop.connected", "-", "world.prop.smooth", "world.prop.sphere", "world.prop.root", "world.prop.linear", "world.prop.sharp", "world.prop.constant"] },
      "world.mesh.workplane", "world.mesh.adjust",
    ],
  },
  {
    label: "View",
    items: [
      "world.view.frameAll", "world.view.frameSelected", "world.view.local", "world.view.quad", "-",
      { label: "Viewpoint", items: ["world.view.front", "world.view.back", "world.view.right", "world.view.left", "world.view.top", "world.view.bottom", "world.view.opposite"] },
      "world.view.ortho",
      { label: "Camera", items: ["world.view.camera", "world.view.lookThrough", "world.view.alignCamera"] },
      "world.view.fly", "world.anim.timeline", "-",
      { label: "Shading", items: ["world.shading.wireframe", "world.shading.solid", "world.shading.material", "world.shading.rendered", "-", "world.shading.xray"] },
      { label: "Overlays", items: ["world.grid.toggle", "world.overlay.stats", "world.overlay.orientation", "world.overlay.normals", "world.overlay.marks"] },
      { label: "Grid", items: ["world.grid.toggle", "-", "world.grid.square", "world.grid.rect", "world.grid.isometric", "world.grid.dimetric", "world.grid.axonometric", "world.grid.triangular", "world.grid.hex", "world.grid.polar"] },
      { label: "Workplane", items: ["world.workplane.ground", "world.workplane.front", "world.workplane.side", "world.workplane.view"] },
      { label: "Pivot", items: ["world.pivot.median", "world.pivot.individual", "world.pivot.active", "world.pivot.cursor", "world.pivot.bounds"] },
      { label: "Tools", items: ["world.tool.select", "world.tool.move", "world.tool.rotate", "world.tool.scale", "-", "world.localSpace", "world.normalSpace"] },
      { label: "Snapping", items: ["world.snap", "-", "world.snap.grid", "world.snap.vertex", "world.snap.edge", "world.snap.face"] },
      { label: "Keymap", items: ["world.keymap.blender", "world.keymap.simple"] },
      "-", "view.theme",
    ],
  },
];

export function fillWorldMenus(menus) {
  for (const m of WORLD_MENU_ITEMS) menus.find((x) => x.label === m.label).items = m.items;
}
