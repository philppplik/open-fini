// Commands of the World Studio (docs/world-studio.md): menus (world/menus.js), the viewport's context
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
  const adding = (a) => editable(a) && object(a);
  const hasSel = (a) => editable(a) && object(a) && a.worldUI.selection.length > 0;
  const anySel = (a) => on(a) && (editing(a) ? !a.worldUI.edit.session.empty : a.worldUI.selection.length > 0);
  const movable = (a) => editable(a) && anySel(a);
  const multi = (a) => editable(a) && object(a) && a.worldUI.selection.length > 1;
  const gpu = (a) => on(a) && a.worldUI.view.mode !== "software";
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, studios: ["world"], enabled: on, ...extra });
  const editing = (a) => on(a) && a.worldUI.mode === "edit";
  const object = (a) => on(a) && a.worldUI.mode !== "edit";
  const canEdit = (a) => editing(a) || (editable(a) && a.worldUI.canEdit());
  const act = (name) => () => ws().action(name);

  // edit and selection
  def("world.duplicate", "Duplicate", act("object.duplicate"), { icon: "copy", enabled: hasSel });
  def("world.duplicateLinked", "Linked Duplicate", act("object.duplicateLinked"), { icon: "files", enabled: hasSel });
  def("world.delete", "Delete", act("object.delete"), { icon: "trash", enabled: hasSel });
  def("world.selectAll", "Select All", act("select.all"));
  def("world.deselect", "Deselect", act("select.none"), { enabled: anySel });
  def("world.selectInvert", "Invert Selection", act("select.invert"));
  def("world.selectParent", "Select Parent", act("select.parent"), { enabled: hasSel });
  def("world.selectChildren", "Select Children", act("select.children"), { enabled: hasSel });
  def("world.rename", "Rename", act("object.rename"), { icon: "input-cursor-text", enabled: hasSel });

  def("world.material.show", "Material…", () => ws().showMaterial(), { icon: "circle-half", enabled: hasSel });
  def("world.material.nodes", "Edit Material as Nodes", () => (ws().nodes ? ws().closeNodes() : ws().openNodes()), { icon: "diagram-3", enabled: (a) => !!ws()?.nodes || hasSel(a), checked: () => !!ws()?.nodes });

  // edit mode (world/edit/mode.js): the element mode and the selection of vertices, edges and faces
  def("world.edit.toggle", "Edit Mesh", act("mode.edit"), { icon: "of:mesh-vertex", enabled: canEdit, checked: editing });
  def("world.edit.done", "Leave Edit Mode", act("mode.object"), { icon: "check-lg", enabled: editing });
  const element = (m) => ({ icon: `of:mesh-${{ v: "vertex", e: "edge", f: "face" }[m]}`, enabled: canEdit, checked: (a) => editing(a) && a.worldUI.edit.session.mode === m });
  def("world.edit.vertices", "Vertex Mode", () => ws().editElements("v"), element("v"));
  def("world.edit.edges", "Edge Mode", () => ws().editElements("e"), element("e"));
  def("world.edit.faces", "Face Mode", () => ws().editElements("f"), element("f"));
  const some = { enabled: (a) => editing(a) && anySel(a) };
  def("world.edit.loop", "Select Edge Loops", act("edit.loop"), some);
  def("world.edit.ring", "Select Edge Rings", act("edit.ring"), some);
  def("world.edit.linked", "Select Linked", act("edit.linked"), some);
  def("world.edit.more", "Grow Selection", act("edit.more"), some);
  def("world.edit.less", "Shrink Selection", act("edit.less"), some);
  def("world.edit.boundary", "Select Open Edges", act("edit.boundary"), { enabled: editing });
  def("world.edit.sharp", "Select Sharp Edges", act("edit.sharp"), { enabled: editing });
  def("world.edit.nonManifold", "Select Non-Manifold", act("edit.nonManifold"), { enabled: editing });
  def("world.material.bake", "Bake Material…", () => ws().bakeMaterial(), { icon: "images", enabled: (a) => !!ws()?.nodes || hasSel(a) });
  def("world.edit.material", "Select Same Material", act("edit.material"), some);
  def("world.edit.normal", "Select Same Direction", act("edit.normal"), some);
  def("world.edit.checker", "Checker Deselect", act("edit.checker"), some);
  def("world.edit.random", "Select Random", act("edit.random"), { enabled: editing });
  const shape = (s) => ({ checked: (a) => on(a) && a.worldUI.shape === s });
  def("world.shape.box", "Box Select", act("select.box"), { icon: "bounding-box", ...shape("box") });
  def("world.shape.lasso", "Lasso Select", act("select.lasso"), { icon: "of:lasso", ...shape("lasso") });
  def("world.shape.circle", "Circle Select", act("select.circle"), { icon: "circle", ...shape("circle") });

  // mesh tools (world/edit/ops.js); `can` follows the selection
  const mesh = (id, icon) => ({ enabled: (a) => editing(a) && a.worldUI.edit.can(id), ...(icon ? { icon } : {}) });
  def("world.mesh.extrude", "Extrude", act("edit.tool.extrude"), mesh("extrude", "of:mesh-extrude"));
  def("world.mesh.extrudeNormals", "Extrude Along Normals", act("edit.tool.extrudeNormals"), mesh("extrudeNormals"));
  def("world.mesh.extrudeIndividual", "Extrude Individual Faces", act("edit.tool.extrudeIndividual"), mesh("extrudeIndividual"));
  def("world.mesh.inset", "Inset Faces", act("edit.tool.inset"), mesh("inset", "of:mesh-inset"));
  def("world.mesh.bevel", "Bevel Edges", act("edit.tool.bevel"), mesh("bevel", "of:mesh-bevel"));
  def("world.mesh.bevelVertices", "Bevel Vertices", act("edit.tool.bevelVertices"), mesh("bevelVertices"));
  def("world.mesh.loopCut", "Loop Cut", act("edit.tool.loopCut"), mesh("loopCut", "of:mesh-loopcut"));
  def("world.mesh.edgeSlide", "Slide Edges", act("edit.tool.edgeSlide"), mesh("edgeSlide"));
  def("world.mesh.subdivide", "Subdivide", act("edit.tool.subdivide"), mesh("subdivide"));
  def("world.mesh.smooth", "Smooth Vertices", act("edit.tool.smooth"), mesh("smooth"));
  def("world.mesh.mergeCenter", "Merge at Center", act("edit.tool.mergeCenter"), mesh("mergeCenter"));
  def("world.mesh.mergeCursor", "Merge at 3D Cursor", act("edit.tool.mergeCursor"), mesh("mergeCursor"));
  def("world.mesh.mergeActive", "Merge at Active Vertex", act("edit.tool.mergeActive"), mesh("mergeActive"));
  def("world.mesh.mergeDistance", "Merge by Distance", act("edit.tool.mergeDistance"), mesh("mergeDistance"));
  def("world.mesh.dissolveVertices", "Dissolve Vertices", act("edit.tool.dissolveVertices"), mesh("dissolveVertices"));
  def("world.mesh.dissolveEdges", "Dissolve Edges", act("edit.tool.dissolveEdges"), mesh("dissolveEdges"));
  def("world.mesh.dissolveFaces", "Dissolve Faces", act("edit.tool.dissolveFaces"), mesh("dissolveFaces"));
  def("world.mesh.dissolveLimited", "Limited Dissolve", act("edit.tool.dissolveLimited"), mesh("dissolveLimited"));
  def("world.mesh.deleteVertices", "Delete Vertices", act("edit.tool.deleteVertices"), mesh("deleteVertices", "trash"));
  def("world.mesh.deleteEdges", "Delete Edges", act("edit.tool.deleteEdges"), mesh("deleteEdges", "trash"));
  def("world.mesh.deleteFaces", "Delete Faces", act("edit.tool.deleteFaces"), mesh("deleteFaces", "trash"));
  def("world.mesh.deleteOnlyFaces", "Delete Only Faces", act("edit.tool.deleteOnlyFaces"), mesh("deleteOnlyFaces"));
  def("world.mesh.fill", "Fill", act("edit.tool.fill"), mesh("fill"));
  def("world.mesh.gridFill", "Grid Fill", act("edit.tool.gridFill"), mesh("gridFill"));
  def("world.mesh.bridge", "Bridge Edge Loops", act("edit.tool.bridge"), mesh("bridge"));
  def("world.mesh.triangulate", "Triangulate Faces", act("edit.tool.triangulate"), mesh("triangulate"));
  def("world.mesh.trisToQuads", "Triangles to Quads", act("edit.tool.trisToQuads"), mesh("trisToQuads"));
  def("world.mesh.poke", "Poke Faces", act("edit.tool.poke"), mesh("poke"));
  def("world.mesh.split", "Split", act("edit.tool.split"), mesh("split"));
  def("world.mesh.rip", "Rip", act("edit.tool.rip"), mesh("rip"));
  def("world.mesh.duplicate", "Duplicate Faces", act("edit.tool.duplicate"), mesh("duplicate", "copy"));
  def("world.mesh.flipNormals", "Flip Normals", act("edit.tool.flipNormals"), mesh("flipNormals"));
  def("world.mesh.recalcNormals", "Recalculate Normals", act("edit.tool.recalcNormals"), mesh("recalcNormals"));
  def("world.mesh.shadeSmooth", "Shade Smooth", act("edit.tool.shadeSmooth"), mesh("shadeSmooth"));
  def("world.mesh.shadeFlat", "Shade Flat", act("edit.tool.shadeFlat"), mesh("shadeFlat"));
  def("world.mesh.markSeam", "Mark Seam", act("edit.tool.markSeam"), mesh("markSeam"));
  def("world.mesh.clearSeam", "Clear Seam", act("edit.tool.clearSeam"), mesh("clearSeam"));
  def("world.mesh.markSharp", "Mark Sharp", act("edit.tool.markSharp"), mesh("markSharp"));
  def("world.mesh.clearSharp", "Clear Sharp", act("edit.tool.clearSharp"), mesh("clearSharp"));
  def("world.mesh.crease", "Edge Crease", act("edit.tool.crease"), mesh("crease"));
  def("world.mesh.mirror", "Mirror", act("edit.tool.mirror"), mesh("mirror"));
  def("world.mesh.symmetrize", "Symmetrize", act("edit.tool.symmetrize"), mesh("symmetrize"));
  def("world.mesh.spin", "Spin", act("edit.tool.spin"), mesh("spin"));
  def("world.mesh.screw", "Screw", act("edit.tool.screw"), mesh("screw"));
  def("world.mesh.bisect", "Bisect", act("edit.tool.bisect"), mesh("bisect"));
  def("world.mesh.solidify", "Solidify", act("edit.tool.solidify"), mesh("solidify"));
  def("world.mesh.hull", "Convex Hull", act("edit.tool.hull"), mesh("hull"));
  def("world.mesh.knife", "Knife", act("edit.tool.knife"), { icon: "of:mesh-knife", enabled: editing });
  def("world.mesh.separateSelected", "Separate Selection", act("edit.separate.selected"), mesh("split"));
  def("world.mesh.separateMaterial", "Separate by Material", act("edit.separate.material"), { enabled: editing });
  def("world.mesh.separateLoose", "Separate Loose Parts", act("edit.separate.loose"), { enabled: editing });
  def("world.mesh.workplane", "Workplane on Selection", act("edit.workplane"), some);
  def("world.mesh.adjust", "Adjust Last Step", act("edit.adjust"), { enabled: editing });
  def("world.join", "Join", act("object.join"), { enabled: multi });
  const prop = (is) => ({ enabled: editing, checked: (a) => on(a) && is(a.worldUI.prop) });
  const falloff = (f) => prop((p) => p.falloff === f);
  def("world.prop.toggle", "Proportional Editing", act("edit.proportional"), { icon: "radar", ...prop((p) => p.on) });
  def("world.prop.connected", "Connected Only", () => ws().setProp({ connected: !ws().prop.connected }), prop((p) => p.connected));
  def("world.prop.smooth", "Falloff: Smooth", () => ws().setProp({ falloff: "smooth", on: true }), falloff("smooth"));
  def("world.prop.sphere", "Falloff: Sphere", () => ws().setProp({ falloff: "sphere", on: true }), falloff("sphere"));
  def("world.prop.root", "Falloff: Root", () => ws().setProp({ falloff: "root", on: true }), falloff("root"));
  def("world.prop.linear", "Falloff: Linear", () => ws().setProp({ falloff: "linear", on: true }), falloff("linear"));
  def("world.prop.sharp", "Falloff: Sharp", () => ws().setProp({ falloff: "sharp", on: true }), falloff("sharp"));
  def("world.prop.constant", "Falloff: Constant", () => ws().setProp({ falloff: "constant", on: true }), falloff("constant"));

  // add (at the 3D cursor)
  def("world.addMenu", "Add…", () => ws().addMenu(), { icon: "plus-square", enabled: adding });
  def("world.add.box", "Box", () => ws().addPrimitive("box"), { icon: "box", enabled: adding });
  def("world.add.rounded-box", "Rounded Box", () => ws().addPrimitive("rounded-box"), { icon: "app", enabled: adding });
  def("world.add.sphere", "UV Sphere", () => ws().addPrimitive("sphere"), { icon: "circle", enabled: adding });
  def("world.add.icosphere", "Icosphere", () => ws().addPrimitive("icosphere"), { icon: "diamond", enabled: adding });
  def("world.add.cylinder", "Cylinder", () => ws().addPrimitive("cylinder"), { icon: "stack", enabled: adding });
  def("world.add.cone", "Cone", () => ws().addPrimitive("cone"), { icon: "triangle", enabled: adding });
  def("world.add.torus", "Torus", () => ws().addPrimitive("torus"), { icon: "record", enabled: adding });
  def("world.add.plane", "Plane", () => ws().addPrimitive("plane"), { icon: "square", enabled: adding });
  def("world.add.grid", "Grid", () => ws().addPrimitive("grid"), { icon: "grid-3x3", enabled: adding });
  def("world.add.capsule", "Capsule", () => ws().addPrimitive("capsule"), { icon: "pip", enabled: adding });
  def("world.add.disc", "Disc", () => ws().addPrimitive("disc"), { icon: "dot", enabled: adding });
  def("world.add.tube", "Tube", () => ws().addPrimitive("tube"), { icon: "back", enabled: adding });
  def("world.add.pyramid", "Pyramid", () => ws().addPrimitive("pyramid"), { icon: "triangle", enabled: adding });
  def("world.add.prism", "Prism", () => ws().addPrimitive("prism"), { icon: "hexagon", enabled: adding });
  def("world.add.stairs", "Stairs", () => ws().addPrimitive("stairs"), { icon: "bar-chart", enabled: adding });
  def("world.add.star", "Star", () => ws().addPrimitive("star"), { icon: "star", enabled: adding });
  def("world.add.heart", "Heart", () => ws().addPrimitive("heart"), { icon: "heart", enabled: adding });
  def("world.add.knot", "Torus Knot", () => ws().addPrimitive("knot"), { icon: "link-45deg", enabled: adding });
  def("world.add.mascot", "Mascot", () => ws().addPrimitive("mascot"), { icon: "person", enabled: adding });
  def("world.add.light.point", "Point Light", () => ws().addLight("point"), { icon: "lightbulb", enabled: adding });
  def("world.add.light.sun", "Sun", () => ws().addLight("dir"), { icon: "sun", enabled: adding });
  def("world.add.light.spot", "Spot Light", () => ws().addLight("spot"), { icon: "highlights", enabled: adding });
  def("world.add.light.area", "Area Light", () => ws().addLight("area"), { icon: "square", enabled: adding });
  def("world.add.light.hemi", "Hemisphere Light", () => ws().addLight("hemi"), { icon: "circle-half", enabled: adding });
  def("world.add.camera", "Camera", () => ws().addCamera(), { icon: "camera-reels", enabled: adding });
  def("world.add.empty", "Empty", () => ws().addEmpty(), { icon: "bounding-box-circles", enabled: adding });

  // files (world/files.js)
  const files = () => import("../world/files.js");
  def("world.import", "Import into World…", () => files().then((F) => F.chooseAndImport(app, ws())), { icon: "box-arrow-in-down", enabled: adding, hideOutside: true });
  const exp = (format) => () => import("../world/export-dialog.js").then((m) => m.worldExportDialog(app, ws(), format));
  def("world.export", "Export…", exp(), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.glb", "Export as GLB…", exp("glb"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.gltf", "Export as glTF…", exp("gltf"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.obj", "Export as OBJ…", exp("obj"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.stl", "Export as STL…", exp("stl"), { icon: "box-arrow-up", hideOutside: true });
  def("world.export.ply", "Export as PLY…", exp("ply"), { icon: "box-arrow-up", hideOutside: true });

  // renders and other studios (world/render-dialog.js, world/render-out.js)
  const out = () => import("../world/render-dialog.js");
  const send = (o) => () => out().then((R) => R.sendWithToast(app, { doc: ws().doc, model: ws().project.model, view: { scene: ws().scene }, ...o }));
  def("world.send.scene", "Send to Scene", send({}), { icon: "of:scene", hideOutside: true });
  def("world.send.new", "Send to a New Film", send({ film: "new" }), { icon: "of:scene", hideOutside: true });
  def("world.send.copy", "Send an Unlinked Copy to Scene", send({ linked: false }), { icon: "copy", hideOutside: true });
  def("world.send.pixel", "Picture of This Moment to Pixel", () => out().then((R) => R.startRender(app, { doc: ws().doc, model: ws().project.model, what: "pixel", options: { scene: ws().scene, time: ws().animation?.time, preference: app.prefs.worldRenderer } })), { icon: "image", enabled: gpu, hideOutside: true });
  def("world.render.video", "Render Animation…", () => out().then((R) => R.renderDialog(app, ws(), { what: "video" })), { icon: "film", enabled: gpu, hideOutside: true });
  def("world.render.still", "Render Picture…", () => out().then((R) => R.renderDialog(app, ws(), { what: "still" })), { icon: "camera", enabled: gpu, hideOutside: true });

  // transform (modal: move the pointer or type a value; X, Y, Z constrain)
  def("world.transform.move", "Move", act("transform.move"), { icon: "crosshair", enabled: movable });
  def("world.transform.rotate", "Rotate", act("transform.rotate"), { icon: "arrow-repeat", enabled: movable });
  def("world.transform.scale", "Scale", act("transform.scale"), { icon: "arrows-expand", enabled: movable });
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
  def("world.view.opposite", "Opposite Side", act("view.opposite"));
  def("world.view.local", "Local View", act("view.local"), { enabled: (a) => on(a) && (a.worldUI.localView || a.worldUI.selection.length > 0) && gpu(a), checked: (a) => on(a) && a.worldUI.localView });
  def("world.view.quad", "Four Views", act("view.quad"), { icon: "grid", enabled: gpu, checked: (a) => on(a) && a.worldUI.quad });
  def("world.view.lookThrough", "Look Through Selected Camera", act("view.lookThrough"), { enabled: gpu });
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

  const overlay = (k) => ({ checked: (a) => on(a) && a.worldUI.overlays[k], enabled: gpu });
  def("world.overlay.stats", "Statistics", () => ws().setOverlay("stats"), overlay("stats"));
  def("world.overlay.orientation", "Face Orientation", () => ws().setOverlay("orientation"), overlay("orientation"));
  def("world.overlay.normals", "Face Normals in Edit Mode", () => ws().setOverlay("normals"), overlay("normals"));
  def("world.overlay.marks", "Seams, Sharp Edges and Creases", () => ws().setOverlay("marks"), overlay("marks"));

  // tools and transform options
  const tool = (id) => ({ checked: (a) => on(a) && a.worldUI.tool === id, enabled: id === "select" ? on : editable });
  def("world.tool.select", "Select Tool", act("tool.select"), { icon: "cursor", ...tool("select") });
  def("world.tool.move", "Move Tool", act("tool.move"), { icon: "crosshair", ...tool("move") });
  def("world.tool.rotate", "Rotate Tool", act("tool.rotate"), { icon: "arrow-repeat", ...tool("rotate") });
  def("world.tool.scale", "Scale Tool", act("tool.scale"), { icon: "arrows-expand", ...tool("scale") });
  def("world.snap", "Snapping", act("snap.toggle"), { icon: "magnet", checked: (a) => on(a) && a.worldUI.snap.on });
  const target = (id) => ({ checked: (a) => on(a) && a.worldUI.snap.to.includes(id) });
  def("world.snap.grid", "Snap to Grid", () => ws().toggleSnapTarget("grid"), target("grid"));
  def("world.snap.vertex", "Snap to Vertices", () => ws().toggleSnapTarget("vertex"), target("vertex"));
  def("world.snap.edge", "Snap to Edges", () => ws().toggleSnapTarget("edge"), target("edge"));
  def("world.snap.face", "Snap to Faces", () => ws().toggleSnapTarget("face"), target("face"));
  def("world.normalSpace", "Normal Orientation", () => ws().setSpace(ws().space === "normal" ? "global" : "normal"), { enabled: editing, checked: (a) => on(a) && a.worldUI.space === "normal" });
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

  // animation (world/animation.js)
  const an = () => ws().animation;
  const live = (a) => (object(a) || editing(a));
  def("world.anim.play", "Play or Pause", act("anim.play"), { icon: "of:anim-play", enabled: live });
  def("world.anim.key", "Set Key", act("anim.key"), { icon: "diamond", enabled: hasSel });
  def("world.anim.key.location", "Set Location Key", () => an().keySelection("xf.p"), { enabled: hasSel });
  def("world.anim.key.rotation", "Set Rotation Key", () => an().keySelection("xf.r"), { enabled: hasSel });
  def("world.anim.key.scale", "Set Scale Key", () => an().keySelection("xf.s"), { enabled: hasSel });
  def("world.anim.auto", "Auto-Key", () => an().setAuto(!an().auto), { icon: "of:anim-auto", enabled: editable, checked: (a) => on(a) && !!a.worldUI.animation?.auto });
  def("world.anim.nextKey", "Next Key", act("anim.nextKey"));
  def("world.anim.prevKey", "Previous Key", act("anim.prevKey"));
  def("world.anim.turntable", "Turntable", () => an().turntable(), { icon: "arrow-repeat", enabled: hasSel });
  def("world.anim.orbit", "Orbit Camera", () => an().orbit(), { icon: "camera-reels", enabled: adding });
  def("world.anim.dolly", "Dolly Camera", () => an().dolly(), { enabled: adding });
  def("world.anim.followPath", "Follow Path", () => an().followPath(), { enabled: hasSel });
  def("world.anim.lookAt", "Look at Active Object", () => an().lookAt(), { icon: "eye", enabled: multi });
  def("world.anim.cut", "Cut to Camera", () => an().cut(), { icon: "scissors", enabled: adding });
  def("world.anim.marker", "Add Timeline Marker", () => an().addMarker(), { icon: "bookmark", enabled: editable });
  def("world.anim.clear", "Remove Animation", () => an().clear(), { icon: "x-circle", enabled: hasSel });
  def("world.anim.timeline", "Timeline", () => an().setOpen(!an().open), { icon: "film", checked: (a) => on(a) && !!a.worldUI.animation?.open });

  // keymaps
  const keymap = (k) => ({ enabled: () => true, checked: (a) => (a.prefs.worldKeymap || "blender") === k });
  def("world.keymap.blender", "Blender-like Keys", () => app.setPref("worldKeymap", "blender"), keymap("blender"));
  def("world.keymap.simple", "Simple Keys", () => app.setPref("worldKeymap", "simple"), keymap("simple"));
  app.emit?.("commands");
}
