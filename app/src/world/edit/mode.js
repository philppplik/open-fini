// Edit mode of the World Studio (docs/world-studio.md ▸ Edit mode): the mesh of one object with its element selection,
// wired to the viewport (view.js ▸ setEdit) and the document. Loaded the first time someone edits a mesh.
//
//   createEditMode(ws, { elements, onChange, onExit }) → edit
//     enter(id) → ok / exit() / id / session (edit/session.js)
//     changed()                         after every change of the document: undo, redo and collaboration restore the
//                                       mesh and, where this session made the step, its selection
//     assignMaterial(id, label, ops?) → ok      a material for the selected faces
//     commit(mesh, sel, label) → ok     a new mesh body as ONE undo step for every object that shares the mesh
//     screen(pane?) → edit/screen.js    the projected mesh of a pane, reused until view or mesh change
//     click(p, e) / double(p, e) / loopAt(p, { add, ring }) / region(shape, { add, remove })      pointer selection
//     action(name) → handled?           keymap and command actions ("edit.…" and the select actions)
//     matrix() / bounds() / through()   world matrix, world bounds of the selection, selecting through the surface
//     describe() / statusText() / menu()
//   Tools (edit/ops.js, edit/tools.js, edit/transform.js, edit/objects.js):
//     start(tool) / can(tool)                   runs a mesh tool: at once, or with the pointer and a live preview
//     handles(mode) / elements(mode) → session  move / rotate / scale of the selection (world/tools.js ▸ sessions)
//     context() / center()                      input of the tools; the middle of the selection (world)
//     preview(mesh, sel) / restore()            another mesh on screen until commitTool(id, ctx, params, result),
//                                               commitMesh(mesh, sel, label) or restore()
//     separate(by) / workplane() / adjust       parts to objects; the grid on the selection; the last step's options
// Selection is view state: it is not an undo step and is never saved.
import { t } from "../../i18n/index.js";
import { worldMatrix } from "../../engine/world/tree.js";
import { runOp } from "../../engine/world/mesh/ops/index.js";
import { toMeshData } from "../../engine/world/mesh/ofwm.js";
import { faceCenter, faceCount, meshHash, withPositions } from "../../engine/world/mesh/mesh.js";
import { topology, edgeFaces } from "../../engine/world/mesh/halfedge.js";
import { bsHas } from "../../engine/world/mesh/select.js";
import { assignFaces } from "../../engine/world/material/edit.js";
import { kernelMesh } from "../geometry.js";
import { transformPoint, sub, len } from "../math.js";
import { createSession } from "./session.js";
import { createScreen, triangles } from "./screen.js";
import { MESH_TOOLS, createContext, canRun, runTool, defaults } from "./ops.js";
import { createDriver } from "./tools.js";
import { beginElements, activePoint, normalAxes } from "./transform.js";
import { meshCreate, replaceMesh, separateOps } from "./objects.js";
import { createAdjust } from "./adjust.js";

/** Tools that make new geometry in place and then move it with the pointer. */
const GRAB = ["extrude", "duplicate", "rip"];
const TOOL_MENUS = {
  "edit.extrudeMenu": ["world.mesh.extrude", "world.mesh.extrudeNormals", "world.mesh.extrudeIndividual"],
  "edit.mergeMenu": ["world.mesh.mergeCenter", "world.mesh.mergeCursor", "world.mesh.mergeActive", "world.mesh.mergeDistance"],
  "edit.deleteMenu": ["world.mesh.deleteVertices", "world.mesh.deleteEdges", "world.mesh.deleteFaces", "world.mesh.deleteOnlyFaces", "-", "world.mesh.dissolveVertices", "world.mesh.dissolveEdges", "world.mesh.dissolveFaces", "world.mesh.dissolveLimited"],
  "edit.separateMenu": ["world.mesh.separateSelected", "world.mesh.separateMaterial", "world.mesh.separateLoose"],
  "edit.normalsMenu": ["world.mesh.recalcNormals", "world.mesh.flipNormals", "-", "world.mesh.shadeSmooth", "world.mesh.shadeFlat"],
  "edit.vertexMenu": ["world.mesh.extrude", "world.mesh.bevelVertices", "world.mesh.smooth", "world.mesh.rip", "-", "world.mesh.mergeCenter", "world.mesh.mergeDistance"],
  "edit.edgeMenu": ["world.mesh.extrude", "world.mesh.bevel", "world.mesh.loopCut", "world.mesh.edgeSlide", "world.mesh.subdivide", "world.mesh.bridge", "world.mesh.fill", "-", "world.mesh.markSeam", "world.mesh.clearSeam", "world.mesh.markSharp", "world.mesh.clearSharp", "world.mesh.crease"],
  "edit.faceMenu": ["world.mesh.extrude", "world.mesh.extrudeNormals", "world.mesh.extrudeIndividual", "world.mesh.inset", "world.mesh.poke", "world.mesh.triangulate", "world.mesh.trisToQuads", "world.mesh.solidify", "world.mesh.gridFill"],
  "edit.selectMenu": ["world.edit.boundary", "world.edit.sharp", "world.edit.nonManifold", "world.edit.material", "world.edit.normal", "-", "world.edit.checker", "world.edit.random"],
  "edit.falloffMenu": ["world.prop.toggle", "world.prop.connected", "-", "world.prop.smooth", "world.prop.sphere", "world.prop.root", "world.prop.linear", "world.prop.sharp", "world.prop.constant"],
};
const same = (a, b) => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));
const unchanged = (a, b) => a === b || (a.corners.length === b.corners.length && a.positions.length === b.positions.length && meshHash(a) === meshHash(b));
const sameShape = (a, b) => a.corners.length === b.corners.length && a.positions.length === b.positions.length && same(a.faceStart, b.faceStart) && same(a.corners, b.corners);

const fmt = (v) => (Math.round(v * 1000) / 1000).toString();
const sourceOf = (node, model) => (typeof node?.mesh === "string" ? model.meshes?.[node.mesh]?.body : node?.prim) || null;

export function createEditMode(ws, { elements = "v", onChange = () => {}, onExit = () => {} } = {}) {
  let id = null;
  let ids = [];
  let source = null; // the body (or primitive) the session shows
  let session = null;
  const known = new WeakMap(); // body or primitive → { mesh, sel, mode }
  const screens = new Map(); // pane index → { key parts, screen }

  let shown = null; // { mesh, exact }: what the viewport has; exact: built from this mesh, not moved into place
  let gizmo = null; // the transform session of the handles, kept while nothing changes
  let able = null; // which tools can run on the selection
  let adjust = null;
  const told = new Set(); // objects whose turn into a free mesh was announced
  let busy = false; // a step is being made again

  const lastStep = () => ws.doc.history.entries[ws.doc.history.index - 1];
  const node = () => ws.model().nodes[id] || null;
  const matrix = () => worldMatrix(ws.model(), id);
  const through = () => ws.xray || ws.shading === "wireframe";
  const remember = () => source && session && known.set(source, { mesh: session.mesh, sel: session.sel, mode: session.mode });

  /** Hands the mesh to the viewport: it stands for the stored one until the session ends. */
  function show(m = session.mesh, sel = null) {
    if (shown?.exact && shown.mesh === m && !sel) return ws.view.editSelected();
    shown = { mesh: m, exact: true };
    ws.view.setEdit({
      ids,
      mesh: m,
      data: toMeshData(m),
      tris: triangles(m),
      modified: !!node()?.mods?.length,
      matrix,
      through,
      selection: () => ({ sel: sel && shown?.mesh !== session.mesh ? sel : session.sel, mode: session.mode, active: shown?.mesh === session.mesh ? session.active : null, marks: ws.overlays.marks, normals: ws.overlays.normals ? normalLength() : 0 }),
    });
  }
  function normalLength() {
    const p = session.mesh.positions;
    let r = 0;
    for (let i = 0; i < p.length; i += 3) r = Math.max(r, Math.abs(p[i]), Math.abs(p[i + 1]), Math.abs(p[i + 2]));
    return Math.max(1e-3, r * 0.12);
  }

  function changedSelection(what) {
    if (what !== "mesh") {
      ws.view.editSelected();
      if (!busy) adjust?.hide();
    }
    onChange(what);
  }

  /** Extrude, duplicate, rip: the new geometry follows the pointer; one step at the end. */
  function grab(tool) {
    const ctx = edit.context();
    const params = defaults(tool);
    const r = runTool(tool, ctx, params);
    if (r.mesh === session.mesh) return ws.app.toast(t("{tool}: there was nothing to change in this selection.", { tool: t(MESH_TOOLS[tool].label) }), "primary", 3000);
    const s = createSession(r.mesh, { mode: session.mode, sel: r.selection });
    const st = edit.elements("move", s, { id: tool, ctx, params });
    if (!st) return edit.restore();
    const faces = tool === "extrude" && ctx.sel.f.some(Boolean);
    show(r.mesh, s.sel);
    ws.startTool({ session: st, mode: "move", label: t(MESH_TOOLS[tool].label), constraint: faces ? { axis: "z", space: "normal", plane: false, start: true } : null });
  }

  const edit = {
    get id() {
      return id;
    },
    get session() {
      return session;
    },
    matrix,
    through,
    enter(target) {
      const model = ws.model();
      const n = model.nodes[target];
      const mesh = n?.type === "mesh" && kernelMesh(n, model);
      if (!mesh) return false;
      id = target;
      load(n, model, mesh);
      session = createSession(mesh, { mode: elements, onChange: changedSelection });
      adjust ||= createAdjust(ws, edit, ws.stage);
      show();
      return true;
    },
    exit() {
      if (!id) return;
      remember();
      elements = session.mode;
      id = null;
      ids = [];
      source = null;
      session = null;
      screens.clear();
      shown = gizmo = able = null;
      adjust.hide();
      ws.view.setEdit(null);
    },
    changed() {
      if (!id) return;
      const model = ws.model();
      const n = model.nodes[id];
      if (!n || n.type !== "mesh" || n.visible === false || !sourceOf(n, model)) return onExit();
      if (!busy) queueMicrotask(() => adjust.check()); // the step is in the history after this
      if (sourceOf(n, model) === source) return ws.view.render();
      const k = known.get(sourceOf(n, model));
      const mesh = k?.mesh || kernelMesh(n, model);
      if (!mesh) return onExit();
      load(n, model, mesh);
      session.setMesh(mesh, k?.sel || null);
      show();
    },
    commit(mesh, sel, label, { quiet = false, ops = [] } = {}) {
      const model = ws.model();
      const n = node();
      if (!n || ws.readOnly || mesh === session.mesh) return false;
      remember();
      const taken = new Set([...Object.keys(model.nodes), ...Object.keys(model.meshes || {}), ...Object.keys(model.materials || {})]);
      const create = meshCreate(mesh, n.name || "Mesh", taken);
      known.set(create.fields.body, { mesh, sel, mode: session.mode });
      const wasPrim = !!n.prim && !n.mesh;
      const ok = !!ws.apply({ op: "batch", ops: [...replaceMesh(model, ids, create), ...ops] }, label);
      if (ok && wasPrim && !quiet && !told.has(id)) told.add(id), ws.app.toast(t("“{name}” is now a free mesh: its size parameters are gone. Undo brings them back.", { name: n.name || t("Object") }), "primary", 5000);
      return ok;
    },
    /** Gives the selected faces a material (of the model, or one that `extra` operations create); one undo step. */
    assignMaterial(materialId, label, extra = []) {
      const faces = session.faces();
      if (!faces.length) return ws.app.toast(t("Select one or more faces first."), "primary", 3000), false;
      const r = assignFaces(ws.model(), [id, ...ids.filter((x) => x !== id)], session.mesh, faces, materialId);
      if (!edit.commit(r.mesh, session.sel, label, { ops: [...extra, ...r.ops] })) return false;
      adjust.hide();
      return true;
    },
    commitMesh(mesh, sel, label) {
      if (!edit.commit(mesh, sel, label)) return edit.restore(), false;
      adjust.hide();
      ws.announce(`${label}. ${edit.announceSelection()}`);
      return true;
    },
    commitTool(tool, ctx, params, r) {
      const label = t(MESH_TOOLS[tool].label);
      if (unchanged(r.mesh, ctx.mesh)) {
        edit.restore();
        ws.app.toast(t("{tool}: there was nothing to change in this selection.", { tool: label }), "primary", 3000);
        adjust.show({ id: tool, ctx, params, entry: lastStep(), made: false }); // other options may do something
        return false;
      }
      const ok = edit.commitMesh(r.mesh, r.selection, label);
      if (ok) adjust.show({ id: tool, ctx, params, entry: lastStep(), made: true });
      return ok;
    },
    /** "Adjust last step": the step is taken back and made again with other options. */
    redo({ id: tool, ctx, made }, params, r) {
      busy = true;
      try {
        if (made) ws.doc.undo();
        made = !unchanged(r.mesh, ctx.mesh) && edit.commit(r.mesh, r.selection, t(MESH_TOOLS[tool].label), { quiet: true });
        adjust.show({ id: tool, ctx, params, entry: lastStep(), made });
      } finally {
        busy = false;
      }
      ws.announce(edit.announceSelection());
    },
    get adjust() {
      return adjust;
    },
    preview(mesh, sel) {
      if (shown && sameShape(shown.mesh, mesh)) {
        shown = { mesh, exact: false };
        ws.view.editMoved(mesh.positions, mesh);
      } else show(mesh, sel);
    },
    restore() {
      if (session) show();
    },
    context: () => createContext({ mesh: session.mesh, sel: session.sel, mode: session.mode, matrix: matrix(), cursor: ws.cursor, active: activePoint(session.mesh, session) }),
    center() {
      const vs = session.verts();
      const p = session.mesh.positions;
      const c = [0, 0, 0];
      for (const v of vs) for (let k = 0; k < 3; k++) c[k] += p[v * 3 + k] / vs.length;
      return transformPoint(matrix(), c);
    },
    can(tool) {
      if (!session || ws.readOnly) return false;
      if (able?.sel !== session.sel) able = { sel: session.sel, of: {} };
      const { needs } = MESH_TOOLS[tool];
      return (able.of[needs] ??= canRun(tool, session));
    },
    /** The transform of the selection; the handles in the viewport share one until something changes. */
    handles(mode) {
      const W = matrix();
      const key = [session.sel, session.mesh, session.active, mode, ws.pivot, ...ws.cursor, ...W];
      if (!gizmo || !same(gizmo.key, key)) gizmo = { key, st: edit.elements(mode) };
      gizmo.st?.setProp(ws.prop);
      return gizmo.st;
    },
    elements(mode, s = session, work = null) {
      const st = beginElements(s.mesh, s, { matrix: matrix(), mode, pivot: ws.pivot, cursor: ws.cursor, prop: ws.prop });
      if (!st) return null;
      let mesh = null;
      return Object.assign(st, {
        mesh: s.mesh,
        id,
        count: s.verts().length,
        selected: (v) => bsHas(s.sel.v, v),
        again: (next) => edit.elements(next, s, work),
        preview(delta) {
          mesh = withPositions(s.mesh, st.positions(delta));
          edit.preview(mesh, s.sel);
        },
        cancel: () => edit.restore(),
        commit(delta, label) {
          const idle = delta.move ? !delta.move.some(Boolean) : delta.rotate ? !delta.rotate.deg : delta.scale.every((f) => f === 1);
          if (!mesh || idle) return edit.restore();
          if (work && delta.move && !ws.prop.on && "offset" in work.params) return edit.commitTool(work.id, work.ctx, { ...work.params, offset: delta.move.slice() }, { mesh, selection: s.sel });
          edit.commitMesh(mesh, s.sel, work ? t(MESH_TOOLS[work.id].label) : label);
        },
      });
    },
    start(tool) {
      if (ws.readOnly || !session) return false;
      if (tool !== "knife" && !edit.can(tool)) {
        const { needs } = MESH_TOOLS[tool];
        ws.app.toast(needs === "f" ? t("Select one or more faces first.") : needs === "e" ? t("Select one or more edges first.") : needs === "vv" ? t("Select two or more vertices first.") : t("Select something in the mesh first."), "primary", 3000);
        return true;
      }
      try {
        if (GRAB.includes(tool)) grab(tool);
        else if (tool === "knife" || MESH_TOOLS[tool].drag) ws.startTool({ driver: createDriver(ws, edit, tool) });
        else {
          const ctx = edit.context();
          const params = defaults(tool);
          edit.commitTool(tool, ctx, params, runTool(tool, ctx, params));
        }
      } catch (err) {
        edit.restore();
        ws.app.toast(t(err.message), "warning", 5000);
      }
      return true;
    },
    toolMenu: (name) => TOOL_MENUS[name],
    separate(by) {
      if (by === "selected" && !session.faces().length) return ws.app.toast(t("Select one or more faces first."), "primary", 3000);
      const r = runOp("separate", session.mesh, session.sel, { by });
      const parts = r.parts.filter((m) => faceCount(m));
      if (!parts.length || !faceCount(r.mesh)) return ws.app.toast(t("The mesh has only one part."), "primary", 3000);
      const { op } = separateOps(ws.model(), id, r.mesh, parts, ws.scene);
      known.set(op.ops[0].fields.body, { mesh: r.mesh, sel: null, mode: session.mode });
      remember();
      if (ws.apply(op, t("Separate"))) ws.announce(t("{n, plural, one {# new object} other {# new objects}}", { n: parts.length }));
    },
    /** The grid on the selection: its plane, with the first axis along the active edge. */
    workplane() {
      if (session.empty) return;
      const [x, , n] = normalAxes(session.mesh, session, matrix());
      ws.setGrid({ plane: { origin: edit.center(), normal: n, xAxis: x }, visible: true });
      ws.announce(t("Workplane on the selection"));
    },
    screen(pane = ws.pane) {
      const W = matrix();
      const key = [pane.w, pane.h, ...W, ...pane.lens.eye, ...pane.lens.back, ...pane.lens.up, pane.lens.fov, pane.lens.size, pane.lens.ortho ? 1 : 0];
      const old = screens.get(pane.index);
      if (old && old.mesh === session.mesh && key.every((v, i) => v === old.key[i])) return old.screen;
      const screen = createScreen({ mesh: session.mesh, matrix: W, lens: pane.lens, w: pane.w, h: pane.h });
      screens.set(pane.index, { mesh: session.mesh, key, screen });
      return screen;
    },
    /** The element of the current mode under a point of the active pane, or -1. */
    at(p, mode = session.mode, radius = undefined) {
      const s = edit.screen();
      if (mode === "v") return s.vertexAt(p.x, p.y, { through: through() });
      if (mode === "e") return s.edgeAt(p.x, p.y, { through: through(), radius });
      return s.faceAt(p.x, p.y);
    },
    click(p, { add = false, remove = false } = {}) {
      session.pick(edit.at(p), { add, remove });
    },
    /** A double click selects the edge loop in edge mode and the connected part in the other modes. */
    double(p, { add = false } = {}) {
      const at = edit.at(p);
      if (at < 0) return;
      if (session.mode === "e") session.loop(at, { add });
      else session.linkedFrom(at, { add });
    },
    loopAt(p, { add = false, ring = false } = {}) {
      session.loop(edit.at(p, "e"), { add, ring });
    },
    region(shape, { add = false, remove = false } = {}) {
      session.region(edit.screen().region(shape, session.mode, { through: through() }), { add, remove });
    },
    /** World bounds of the selection, or null. */
    bounds() {
      const W = matrix();
      const p = session.mesh.positions;
      let out = null;
      for (const v of session.verts()) {
        const q = transformPoint(W, [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
        if (!out) out = [q.slice(), q.slice()];
        else for (let k = 0; k < 3; k++) (out[0][k] = Math.min(out[0][k], q[k])), (out[1][k] = Math.max(out[1][k], q[k]));
      }
      return out;
    },
    action(name, arg) {
      const fn = ACTIONS[name];
      if (!fn) return false;
      fn(arg);
      return true;
    },
    has: (name) => name in ACTIONS,
    isSelected: (i) => bsHas(session.sel[session.mode], i),
    describeElement(i, mode = session.mode) {
      const W = matrix();
      const m = session.mesh;
      const pt = (v) => transformPoint(W, [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]]);
      const at = (q) => t("at {x}, {y}, {z}", { x: fmt(q[0]), y: fmt(q[1]), z: fmt(q[2]) });
      const topo = topology(m);
      if (mode === "v") return `${t("Vertex {n}", { n: i + 1 })}, ${at(pt(i))}`;
      if (mode === "e") {
        const a = pt(topo.edgeV[i * 2]);
        const b = pt(topo.edgeV[i * 2 + 1]);
        return `${t("Edge {n}", { n: i + 1 })}, ${t("{length} m long", { length: fmt(len(sub(a, b))) })}, ${t("{n, plural, one {# face} other {# faces}}", { n: edgeFaces(topo, i).length })}, ${at(a)}`;
      }
      return `${t("Face {n}", { n: i + 1 })}, ${t("{n} corners", { n: m.faceStart[i + 1] - m.faceStart[i] })}, ${at(transformPoint(W, faceCenter(m, i)))}`;
    },
    /** What the last change selected, for the live region. */
    announceSelection() {
      const c = session.counts()[session.mode];
      const vals = { n: c[0], all: c[1] };
      if (!c[0]) return t("Nothing selected");
      return session.mode === "v" ? t("{n} of {all} vertices selected", vals) : session.mode === "e" ? t("{n} of {all} edges selected", vals) : t("{n} of {all} faces selected", vals);
    },
    describe() {
      const c = session.counts();
      return `${t("Editing {name}: {v} vertices, {e} edges, {f} faces.", { name: node()?.name || t("Object"), v: c.v[1], e: c.e[1], f: c.f[1] })} ${edit.announceSelection()}.`;
    },
    statusText() {
      const c = session.counts();
      const part = ([n, all]) => `${n.toLocaleString()}/${all.toLocaleString()}`;
      return t("Vertices {v} · Edges {e} · Faces {f}", { v: part(c.v), e: part(c.e), f: part(c.f) });
    },
    menu() {
      const tools = { v: ["world.mesh.extrude", "world.mesh.bevelVertices", "world.mesh.mergeCenter", "world.mesh.smooth", "world.mesh.dissolveVertices", "world.mesh.deleteVertices"], e: ["world.mesh.extrude", "world.mesh.bevel", "world.mesh.loopCut", "world.mesh.edgeSlide", "world.mesh.bridge", "world.mesh.fill", "world.mesh.subdivide", "world.mesh.dissolveEdges", "world.mesh.deleteEdges"], f: ["world.mesh.extrude", "world.mesh.inset", "world.mesh.subdivide", "world.mesh.duplicate", "world.mesh.separateSelected", "world.mesh.flipNormals", "world.mesh.shadeSmooth", "world.material.show", "world.mesh.dissolveFaces", "world.mesh.deleteFaces"] }[session.mode];
      return [
        ...(session.empty ? ["world.mesh.loopCut", "world.mesh.knife"] : tools), "-",
        "world.edit.linked", "world.edit.loop", "world.edit.ring", "world.edit.more", "world.edit.less", "-",
        "world.selectAll", "world.deselect", "world.selectInvert", "-", "world.view.frameSelected", "world.edit.done",
      ];
    },
  };

  function load(n, model, mesh) {
    source = sourceOf(n, model);
    ids = typeof n.mesh === "string" ? Object.values(model.nodes).filter((x) => x.mesh === n.mesh).map((x) => x.id) : [id];
    known.set(source, { ...known.get(source), mesh });
  }

  const step = (dir, add) => () => {
    const i = session.step(dir, { add });
    if (i >= 0) ws.announce(edit.describeElement(i));
  };
  const run = (name) => (p) => session.run(name, p);
  const pointer = () => ws.pointer;
  const tool = (name) => () => edit.start(name);
  /** Delete, dissolve and bevel follow the element mode. */
  const byMode = (v, e, f) => () => edit.start({ v, e, f }[session.mode]);
  const ACTIONS = {
    ...Object.fromEntries(Object.keys(MESH_TOOLS).map((k) => [`edit.tool.${k}`, tool(k)])),
    ...Object.fromEntries(Object.entries(TOOL_MENUS).map(([k, items]) => [k, () => ws.menu(items)])),
    "edit.tool.knife": tool("knife"),
    "edit.delete": byMode("deleteVertices", "deleteEdges", "deleteFaces"),
    "edit.dissolve": byMode("dissolveVertices", "dissolveEdges", "dissolveFaces"),
    "edit.bevel": byMode("bevelVertices", "bevel", "bevel"),
    "edit.separate.selected": () => edit.separate("selected"),
    "edit.separate.material": () => edit.separate("material"),
    "edit.separate.loose": () => edit.separate("loose"),
    "edit.proportional": () => ws.setProp({ on: !ws.prop.on }),
    "edit.adjust": () => adjust.focus() || ws.announce(t("There is no step to adjust.")),
    "edit.workplane": () => edit.workplane(),
    "select.all": run("all"),
    "select.none": run("none"),
    "select.invert": run("invert"),
    "edit.mode.v": () => session.setMode("v"),
    "edit.mode.e": () => session.setMode("e"),
    "edit.mode.f": () => session.setMode("f"),
    "edit.next": step(1, false),
    "edit.previous": step(-1, false),
    "edit.nextAdd": step(1, true),
    "edit.previousAdd": step(-1, true),
    "edit.more": run("more"),
    "edit.less": run("less"),
    "edit.linked": run("linked"),
    "edit.linkedHere": () => {
      const at = pointer() ? edit.at(pointer()) : -1;
      if (at >= 0) session.linkedFrom(at, { add: true });
      else session.run("linked");
    },
    "edit.loop": run("loop"),
    "edit.ring": run("ring"),
    "edit.boundary": run("boundary"),
    "edit.sharp": run("sharp"),
    "edit.nonManifold": run("nonManifold"),
    "edit.random": () => session.run("random", { seed: 1 + Math.floor(Math.random() * 1e6) }),
    "edit.checker": run("checker"),
    "edit.material": run("material"),
    "edit.normal": run("normal"),
    // with the simple keys a second Escape leaves edit mode; Blender's Escape never does (Tab, Enter and Done leave)
    "edit.escape": () => (!session.empty ? session.run("none") : ws.app.prefs.worldKeymap === "simple" && onExit()),
  };

  return edit;
}
