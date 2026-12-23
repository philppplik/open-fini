// Edit mode of the World Studio (docs/world-studio.md ▸ Edit mode): the mesh of one object with its element selection,
// wired to the viewport (view.js ▸ setEdit) and the document. Loaded the first time someone edits a mesh.
//
//   createEditMode(ws, { elements, onChange, onExit }) → edit
//     enter(id) → ok / exit() / id / session (edit/session.js)
//     changed()                         after every change of the document: undo, redo and collaboration restore the
//                                       mesh and, where this session made the step, its selection
//     commit(mesh, sel, label) → ok     a new mesh body as ONE undo step for every object that shares the mesh
//     screen(pane?) → edit/screen.js    the projected mesh of a pane, reused until view or mesh change
//     click(p, e) / double(p, e) / loopAt(p, { add, ring }) / region(shape, { add, remove })      pointer selection
//     action(name) → handled?           keymap and command actions ("edit.…" and the select actions)
//     matrix() / bounds() / through()   world matrix, world bounds of the selection, selecting through the surface
//     describe() / statusText() / menu()
// Selection is view state: it is not an undo step and is never saved.
import { t } from "../../i18n/index.js";
import { worldMatrix } from "../../engine/world/tree.js";
import { newId, ID_PREFIX } from "../../engine/world/ids.js";
import { meshEntrySync } from "../../engine/world/mesh-body.js";
import { meshToBody, toMeshData } from "../../engine/world/mesh/ofwm.js";
import { faceCenter } from "../../engine/world/mesh/mesh.js";
import { topology, edgeFaces } from "../../engine/world/mesh/halfedge.js";
import { kernelMesh } from "../geometry.js";
import { transformPoint, sub, len } from "../math.js";
import { createSession } from "./session.js";
import { createScreen, triangles } from "./screen.js";

const fmt = (v) => (Math.round(v * 1000) / 1000).toString();
const sourceOf = (node, model) => (typeof node?.mesh === "string" ? model.meshes?.[node.mesh]?.body : node?.prim) || null;

export function createEditMode(ws, { elements = "v", onChange = () => {}, onExit = () => {} } = {}) {
  let id = null;
  let ids = [];
  let source = null; // the body (or primitive) the session shows
  let session = null;
  const known = new WeakMap(); // body or primitive → { mesh, sel, mode }
  const screens = new Map(); // pane index → { key parts, screen }

  const node = () => ws.model().nodes[id] || null;
  const matrix = () => worldMatrix(ws.model(), id);
  const through = () => ws.xray || ws.shading === "wireframe";
  const remember = () => source && session && known.set(source, { mesh: session.mesh, sel: session.sel, mode: session.mode });

  /** Hands the mesh to the viewport: it stands for the stored one until the session ends. */
  function show() {
    const m = session.mesh;
    ws.view.setEdit({
      ids,
      mesh: m,
      data: toMeshData(m),
      tris: triangles(m),
      modified: !!node()?.mods?.length,
      matrix,
      through,
      selection: () => ({ sel: session.sel, mode: session.mode, active: session.active, marks: ws.overlays.marks, normals: ws.overlays.normals ? normalLength() : 0 }),
    });
  }
  function normalLength() {
    const p = session.mesh.positions;
    let r = 0;
    for (let i = 0; i < p.length; i += 3) r = Math.max(r, Math.abs(p[i]), Math.abs(p[i + 1]), Math.abs(p[i + 2]));
    return Math.max(1e-3, r * 0.12);
  }

  function changedSelection(what) {
    if (what !== "mesh") ws.view.editSelected();
    onChange(what);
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
      ws.view.setEdit(null);
    },
    changed() {
      if (!id) return;
      const model = ws.model();
      const n = model.nodes[id];
      if (!n || n.type !== "mesh" || n.visible === false || !sourceOf(n, model)) return onExit();
      if (sourceOf(n, model) === source) return ws.view.render();
      const k = known.get(sourceOf(n, model));
      const mesh = k?.mesh || kernelMesh(n, model);
      if (!mesh) return onExit();
      load(n, model, mesh);
      session.setMesh(mesh, k?.sel || null);
      show();
    },
    commit(mesh, sel, label) {
      const model = ws.model();
      const n = node();
      if (!n || ws.readOnly || mesh === session.mesh) return false;
      remember();
      const { id: _drop, ...entry } = meshEntrySync(meshToBody(mesh), { name: n.name || "Mesh" });
      const taken = new Set([...Object.keys(model.nodes), ...Object.keys(model.meshes || {}), ...Object.keys(model.materials || {})]);
      const meshId = newId(ID_PREFIX.mesh, taken);
      const ops = [{ op: "mesh.create", id: meshId, fields: entry }];
      for (const x of ids) ops.push({ op: "node.update", id: x, set: { mesh: meshId }, unset: ["prim"] });
      if (typeof n.mesh === "string") ops.push({ op: "mesh.delete", ids: [n.mesh] });
      known.set(entry.body, { mesh, sel, mode: session.mode });
      const wasPrim = !!n.prim && !n.mesh;
      const ok = !!ws.apply({ op: "batch", ops }, label);
      if (ok && wasPrim) ws.app.toast(t("“{name}” is now a free mesh: its size parameters are gone. Undo brings them back.", { name: n.name || t("Object") }), "primary", 5000);
      return ok;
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
    at(p, mode = session.mode) {
      const s = edit.screen();
      if (mode === "v") return s.vertexAt(p.x, p.y, { through: through() });
      if (mode === "e") return s.edgeAt(p.x, p.y, { through: through() });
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
      return [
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
  const ACTIONS = {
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
