// Commands of the World Studio (docs/world-studio.md): menus (studios/world.js ▸ WORLD_MENUS), the viewport's context
// menu and the command palette. Registered lazily by world/host.js the first time the studio shows, so nothing here is
// start-up code. The viewport's own keys come from world/keymap.js and act only while it has focus, so the commands
// carry no shortcuts: tooltips and docs/world-studio.md list the keys of each keymap.
const registered = new WeakSet(); // apps

export function registerWorldCommands(app) {
  if (registered.has(app)) return;
  registered.add(app);
  const on = (a) => a.studio === "world" && !!a.worldUI;
  const ws = () => app.worldUI;
  const editable = (a) => on(a) && !a.worldUI.readOnly;
  const hasSel = (a) => editable(a) && a.worldUI.selection.length > 0;
  const anySel = (a) => on(a) && a.worldUI.selection.length > 0;
  const multi = (a) => editable(a) && a.worldUI.selection.length > 1;
  const gpu = (a) => on(a) && a.worldUI.view.mode !== "software";
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, studios: ["world"], enabled: on, ...extra });
  const act = (name) => () => ws().action(name);

  // edit and selection
  def("world.duplicate", "Duplicate", act("object.duplicate"), { icon: "copy", enabled: hasSel });
  def("world.duplicateLinked", "Linked Duplicate", act("object.duplicateLinked"), { icon: "files", enabled: hasSel });
  def("world.delete", "Delete", act("object.delete"), { icon: "trash", enabled: hasSel });
  def("world.selectAll", "Select All", act("select.all"));
  def("world.deselect", "Deselect", act("select.none"), { enabled: anySel });
  def("world.selectInvert", "Invert Selection", act("select.invert"));
  def("world.selectParent", "Select Parent", act("select.parent"), { enabled: anySel });
  def("world.selectChildren", "Select Children", act("select.children"), { enabled: anySel });
  def("world.rename", "Rename", act("object.rename"), { icon: "input-cursor-text", enabled: hasSel });

  // add (at the 3D cursor)
  def("world.addMenu", "Add…", () => ws().addMenu(), { icon: "plus-square", enabled: editable });
  def("world.add.box", "Box", () => ws().addPrimitive("box"), { icon: "box", enabled: editable });
  def("world.add.rounded-box", "Rounded Box", () => ws().addPrimitive("rounded-box"), { icon: "app", enabled: editable });
  def("world.add.sphere", "UV Sphere", () => ws().addPrimitive("sphere"), { icon: "circle", enabled: editable });
  def("world.add.icosphere", "Icosphere", () => ws().addPrimitive("icosphere"), { icon: "diamond", enabled: editable });
  def("world.add.cylinder", "Cylinder", () => ws().addPrimitive("cylinder"), { icon: "stack", enabled: editable });
  def("world.add.cone", "Cone", () => ws().addPrimitive("cone"), { icon: "triangle", enabled: editable });
  def("world.add.torus", "Torus", () => ws().addPrimitive("torus"), { icon: "record", enabled: editable });
  def("world.add.plane", "Plane", () => ws().addPrimitive("plane"), { icon: "square", enabled: editable });
  def("world.add.grid", "Grid", () => ws().addPrimitive("grid"), { icon: "grid-3x3", enabled: editable });
  def("world.add.capsule", "Capsule", () => ws().addPrimitive("capsule"), { icon: "pip", enabled: editable });
  def("world.add.disc", "Disc", () => ws().addPrimitive("disc"), { icon: "dot", enabled: editable });
  def("world.add.tube", "Tube", () => ws().addPrimitive("tube"), { icon: "back", enabled: editable });
  def("world.add.pyramid", "Pyramid", () => ws().addPrimitive("pyramid"), { icon: "triangle", enabled: editable });
  def("world.add.prism", "Prism", () => ws().addPrimitive("prism"), { icon: "hexagon", enabled: editable });
  def("world.add.stairs", "Stairs", () => ws().addPrimitive("stairs"), { icon: "bar-chart", enabled: editable });
  def("world.add.star", "Star", () => ws().addPrimitive("star"), { icon: "star", enabled: editable });
  def("world.add.heart", "Heart", () => ws().addPrimitive("heart"), { icon: "heart", enabled: editable });
  def("world.add.knot", "Torus Knot", () => ws().addPrimitive("knot"), { icon: "link-45deg", enabled: editable });
  def("world.add.mascot", "Mascot", () => ws().addPrimitive("mascot"), { icon: "person", enabled: editable });
  def("world.add.light.point", "Point Light", () => ws().addLight("point"), { icon: "lightbulb", enabled: editable });
  def("world.add.light.sun", "Sun", () => ws().addLight("dir"), { icon: "sun", enabled: editable });
  def("world.add.light.spot", "Spot Light", () => ws().addLight("spot"), { icon: "highlights", enabled: editable });
  def("world.add.light.area", "Area Light", () => ws().addLight("area"), { icon: "square", enabled: editable });
  def("world.add.light.hemi", "Hemisphere Light", () => ws().addLight("hemi"), { icon: "circle-half", enabled: editable });
  def("world.add.camera", "Camera", () => ws().addCamera(), { icon: "camera-reels", enabled: editable });
  def("world.add.empty", "Empty", () => ws().addEmpty(), { icon: "bounding-box-circles", enabled: editable });

  // files (world/files.js)
  const files = () => import("../world/files.js");
  def("world.import", "Import into World…", () => files().then((F) => F.chooseAndImport(app, ws())), { icon: "box-arrow-in-down", enabled: editable, hideOutside: true });
  const exp = (format) => () => files().then((F) => F.exportScene(app, ws(), format));
  def("world.export.glb", "Export as GLB…", exp("glb"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.gltf", "Export as glTF…", exp("gltf"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.obj", "Export as OBJ…", exp("obj"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.stl", "Export as STL…", exp("stl"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.ply", "Export as PLY…", exp("ply"), { icon: "box-arrow-up", hideOutside: true });

  // transform (modal: move the pointer or type a value; X, Y, Z constrain)
  def("world.transform.move", "Move", act("transform.move"), { icon: "crosshair", enabled: hasSel });
  def("world.transform.rotate", "Rotate", act("transform.rotate"), { icon: "arrow-repeat", enabled: hasSel });
  def("world.transform.scale", "Scale", act("transform.scale"), { icon: "arrows-expand", enabled: hasSel });
  def("world.apply.location", "Apply Location", () => ws().applyTransform("location"), { enabled: hasSel });
  def("world.apply.rotation", "Apply Rotation", () => ws().applyTransform("rotation"), { enabled: hasSel });
  def("world.apply.scale", "Apply Scale", () => ws().applyTransform("scale"), { enabled: hasSel });
  def("world.apply.all", "Apply All Transforms", () => ws().applyTransform("all"), { enabled: hasSel });
  def("world.origin.geometry", "Origin to Geometry", () => ws().setOrigin("geometry"), { enabled: hasSel });
  def("world.origin.bottom", "Origin to Bottom Center", () => ws().setOrigin("bottom"), { enabled: hasSel });
  def("world.origin.cursor", "Origin to 3D Cursor", () => ws().setOrigin("cursor"), { enabled: hasSel });

  // object
  def("world.parent", "Set Parent", act("object.parent"), { enabled: multi });
  def("world.clearParent", "Clear Parent", act("object.clearParent"), { enabled: hasSel });
  def("world.group", "Group", act("object.group"), { icon: "bounding-box-circles", enabled: hasSel });
  def("world.hide", "Hide", act("object.hide"), { icon: "eye-slash", enabled: hasSel });
  def("world.unhideAll", "Show All Hidden", act("object.unhideAll"), { icon: "eye", enabled: editable });
  def("world.toggleLock", "Lock or Unlock", () => ws().setLocked(ws().selection, !ws().model().nodes[ws().active]?.locked), { icon: "lock", enabled: hasSel });
  def("world.cursorToSelected", "3D Cursor to Selected", () => ws().cursorToSelected(), { enabled: anySel });
  def("world.cursorReset", "3D Cursor to World Origin", act("cursor.reset"));

  // view
  def("world.view.frameAll", "Frame All", act("view.frameAll"), { icon: "aspect-ratio" });
  def("world.view.frameSelected", "Frame Selected", act("view.frameSelected"), { enabled: anySel });
  def("world.view.front", "Front View", act("view.front"));
  def("world.view.back", "Back View", act("view.back"));
  def("world.view.right", "Right View", act("view.right"));
  def("world.view.left", "Left View", act("view.left"));
  def("world.view.top", "Top View", act("view.top"));
  def("world.view.bottom", "Bottom View", act("view.bottom"));
  def("world.view.camera", "Camera View", act("view.camera"), { icon: "camera-reels", enabled: gpu, checked: (a) => on(a) && a.worldUI.cameraView });
  def("world.view.ortho", "Orthographic View", act("view.ortho"), { checked: (a) => on(a) && !!a.worldUI.camera?.ortho });
  def("world.view.alignCamera", "Align Camera to View", act("view.alignCamera"), { enabled: (a) => editable(a) && gpu(a) });
  def("world.view.fly", "Fly Mode", act("view.fly"), { enabled: gpu });
  const shade = (m) => ({ checked: (a) => on(a) && a.worldUI.shading === m, enabled: m === "solid" || m === "wireframe" ? on : gpu });
  def("world.shading.wireframe", "Wireframe Shading", () => ws().setShading("wireframe"), shade("wireframe"));
  def("world.shading.solid", "Solid Shading", () => ws().setShading("solid"), shade("solid"));
  def("world.shading.material", "Material Preview", () => ws().setShading("material"), shade("material"));
  def("world.shading.rendered", "Rendered Shading", () => ws().setShading("rendered"), shade("rendered"));
  def("world.shading.xray", "X-Ray", act("shading.xray"), { icon: "transparency", checked: (a) => on(a) && a.worldUI.xray });

  // tools and transform options
  const tool = (id) => ({ checked: (a) => on(a) && a.worldUI.tool === id, enabled: id === "select" ? on : editable });
  def("world.tool.select", "Select Tool", act("tool.select"), { icon: "cursor", ...tool("select") });
  def("world.tool.move", "Move Tool", act("tool.move"), { icon: "crosshair", ...tool("move") });
  def("world.tool.rotate", "Rotate Tool", act("tool.rotate"), { icon: "arrow-repeat", ...tool("rotate") });
  def("world.tool.scale", "Scale Tool", act("tool.scale"), { icon: "arrows-expand", ...tool("scale") });
  def("world.snap", "Snapping", act("snap.toggle"), { icon: "magnet", checked: (a) => on(a) && a.worldUI.snap.on });
  def("world.localSpace", "Local Orientation", () => ws().setSpace(ws().space === "local" ? "global" : "local"), { checked: (a) => on(a) && a.worldUI.space === "local" });
  const pivot = (p) => ({ checked: (a) => on(a) && a.worldUI.pivot === p });
  def("world.pivot.median", "Pivot: Median Point", () => ws().setPivot("median"), pivot("median"));
  def("world.pivot.individual", "Pivot: Individual Origins", () => ws().setPivot("individual"), pivot("individual"));
  def("world.pivot.active", "Pivot: Active Object", () => ws().setPivot("active"), pivot("active"));
  def("world.pivot.cursor", "Pivot: 3D Cursor", () => ws().setPivot("cursor"), pivot("cursor"));
  def("world.pivot.bounds", "Pivot: Bounding Box Center", () => ws().setPivot("bounds"), pivot("bounds"));

  // ground grid and workplanes (world/grid.js)
  const grid = (type) => ({ checked: (a) => on(a) && a.worldUI.grid.spec.type === type });
  def("world.grid.toggle", "Show Grid", () => ws().setGrid({ visible: !ws().grid.visible }), { icon: "grid-3x3", checked: (a) => on(a) && a.worldUI.grid.visible });
  def("world.grid.square", "Square Grid", () => ws().setGrid({ type: "square" }), grid("square"));
  def("world.grid.rect", "Rectangular Grid", () => ws().setGrid({ type: "rect" }), grid("rect"));
  def("world.grid.isometric", "Isometric Grid", () => ws().setGrid({ type: "isometric" }), grid("isometric"));
  def("world.grid.dimetric", "Dimetric Grid", () => ws().setGrid({ type: "dimetric" }), grid("dimetric"));
  def("world.grid.axonometric", "Axonometric Grid", () => ws().setGrid({ type: "axonometric" }), grid("axonometric"));
  def("world.grid.triangular", "Triangular Grid", () => ws().setGrid({ type: "triangular" }), grid("triangular"));
  def("world.grid.hex", "Hexagonal Grid", () => ws().setGrid({ type: "hex" }), grid("hex"));
  def("world.grid.polar", "Polar Grid", () => ws().setGrid({ type: "polar" }), grid("polar"));
  def("world.workplane.view", "Workplane from View", () => ws().workplaneFromView());
  def("world.workplane.ground", "Workplane: Ground (XZ)", () => ws().workplaneAligned("xz"));
  def("world.workplane.front", "Workplane: Front (XY)", () => ws().workplaneAligned("xy"));
  def("world.workplane.side", "Workplane: Side (YZ)", () => ws().workplaneAligned("yz"));

  // keymaps
  const keymap = (k) => ({ enabled: () => true, checked: (a) => (a.prefs.worldKeymap || "blender") === k });
  def("world.keymap.blender", "Blender-like Keys", () => app.setPref("worldKeymap", "blender"), keymap("blender"));
  def("world.keymap.simple", "Simple Keys", () => app.setPref("worldKeymap", "simple"), keymap("simple"));
  app.emit?.("commands");
}
