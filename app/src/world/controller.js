// Editing controller of the World Studio: the scene shown, selection (with an active object), modes, and operations
// as undo steps. Pure (no DOM, no app): the workspace (world/workspace.js) wires it to the document history and the
// viewport; tests drive it with a plain model (tests/world/controller.test.js). Tools, panels, commands, the assistant
// and collaboration change the model only through `run` (engine/world/ops.js).
//
//   createController({ model, source?, rewrite?, commit, emit?, scene? }) → controller
//     model()                 the World model as it is seen (evaluated at the playhead)
//     source()                the document's model that operations change (default: model)
//     rewrite(op)             what an operation means for the source (world/keying.js; default: itself)
//     commit(step, label)     records a step (opStep) as one undo step and applies `step.after`
//     emit(event, detail)     "selection" | "scene" | "mode"
//
//   scene / setScene(id)                          the scene shown
//   selection / active                            selected node ids (in selection order) / the active one (the last)
//   select(ids, { add, toggle }) / clear() / prune()
//   order() → node ids of the scene in outliner order (pre-order)
//   selectAll() / selectNone() / invert() / selectParent() / selectChildren() / cycle(dir, { wrap }) → moved?
//   mode / setMode(m) → ok      MODES ("sculpt" arrives with a later task); the workspace runs edit mode (world/edit/mode.js)
//   run(op, label, { raw }) → ops.js result | null    `raw`: without `rewrite`
//   add(type, fields, { parent?, at? }) / deleteSelection() / duplicateSelection({ linked })
//   group() / parentTo(parentId) / clearParent() / setHidden(ids, hidden) / unhideAll() / rename(id, name)
//
//   opStep(model, op, { random }) → step | null    one operation as an undo step replayed through ops when the model
//     changed in between (live collaboration): { op, inverse, before, after, result, redo(cur), undo(cur) }
import { apply as applyOp } from "../engine/world/ops.js";
import { walk, topmost, children as childIds, sceneList, isInside, worldMatrix } from "../engine/world/tree.js";
import { newId, ID_PREFIX } from "../engine/world/ids.js";
import { reparentOps } from "./transform.js";
import { boundsOf } from "./geometry.js";
import { add, scale, invert, transformPoint } from "./math.js";

export const MODES = Object.freeze(["object", "edit", "sculpt"]);
/** Modes this version can enter (sculpting is task T12). */
export const AVAILABLE_MODES = Object.freeze(["object", "edit"]);

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One operation as an undo step (see the header). Returns null for a no-op; throws the OpError of a failing op. */
export function opStep(model, op, { apply = applyOp, random } = {}) {
  const res = apply(model, op, random ? { random } : {});
  if (res.model === model) return null;
  if (op?.op === "node.update" && same(model.nodes[op.id], res.model.nodes[op.id])) return null;
  const before = model;
  const after = res.model;
  let again = op;
  const replay = (cur, o) => {
    try {
      return apply(cur, o);
    } catch {
      return null;
    }
  };
  return {
    op,
    inverse: res.inverse,
    before,
    after,
    result: res,
    redo(cur) {
      if (cur === before) return after;
      const r = replay(cur, again);
      return r ? r.model : cur;
    },
    undo(cur) {
      if (cur === after) return before;
      const r = replay(cur, res.inverse);
      if (!r) return cur;
      again = r.inverse;
      return r.model;
    },
  };
}

export function createController({ model, source = model, rewrite = (op) => op, commit, emit = () => {}, scene = null }) {
  let sel = [];
  let sceneId = scene;
  let mode = "object";

  const nodes = () => model().nodes;
  const ensureScene = () => {
    const m = model();
    if (!sceneId || !m.scenes[sceneId]) sceneId = sceneList(m)[0]?.id || null;
    return sceneId;
  };
  const setSel = (next) => {
    if (mode === "edit") return false; // the edited object stays selected until edit mode ends
    if (next.length === sel.length && next.every((id, i) => id === sel[i])) return false;
    sel = next;
    emit("selection", sel);
    return true;
  };
  const selectable = (id) => {
    const n = nodes()[id];
    return !!n && n.scene === ensureScene();
  };

  const ctl = {
    get scene() {
      return ensureScene();
    },
    setScene(id) {
      if (!model().scenes[id] || id === sceneId) return false;
      sceneId = id;
      sel = [];
      emit("scene", id);
      emit("selection", sel);
      return true;
    },
    get selection() {
      return sel;
    },
    get active() {
      return sel.length ? sel[sel.length - 1] : null;
    },
    get mode() {
      return mode;
    },
    /** Enters a mode; false when it is not available in this version or needs a mesh selection. */
    setMode(next) {
      if (!AVAILABLE_MODES.includes(next)) return false;
      if (next === mode) return true;
      mode = next;
      emit("mode", mode);
      return true;
    },
    /** Selects `ids` (unknown ids and nodes of other scenes are ignored); the last one becomes active. */
    select(ids, { add: plus = false, toggle = false } = {}) {
      const list = (Array.isArray(ids) ? ids : ids == null ? [] : [ids]).filter(selectable);
      let next;
      if (toggle) {
        next = sel.slice();
        for (const id of list) {
          const i = next.indexOf(id);
          if (i >= 0) next.splice(i, 1);
          else next.push(id);
        }
      } else if (plus) {
        next = sel.filter((id) => !list.includes(id));
        next.push(...list);
      } else next = [...new Set(list)];
      return setSel(next);
    },
    clear: () => setSel([]),
    /** Drops ids that no longer exist or left the scene (after undo, redo and remote changes). */
    prune: () => setSel(sel.filter(selectable)),
    /** Node ids of the scene in outliner order. */
    order() {
      const out = [];
      const s = ensureScene();
      if (s) walk(model(), s, (n) => void out.push(n.id));
      return out;
    },
    selectAll() {
      const ns = nodes();
      return setSel(ctl.order().filter((id) => ns[id].visible !== false && !ns[id].locked));
    },
    selectNone: () => setSel([]),
    invert() {
      const ns = nodes();
      return setSel(ctl.order().filter((id) => !sel.includes(id) && ns[id].visible !== false && !ns[id].locked));
    },
    selectParent() {
      const ns = nodes();
      const parents = [...new Set(sel.map((id) => ns[id]?.parent).filter(Boolean))];
      return parents.length ? setSel(parents) : false;
    },
    selectChildren() {
      const kids = sel.flatMap((id) => childIds(model(), id));
      return kids.length ? setSel(kids) : false;
    },
    /**
     * Tab / Shift+Tab: the next or previous object in outliner order. Without `wrap`, returns false at the ends (so the
     * keyboard focus can leave the viewport).
     */
    cycle(dir = 1, { wrap = false } = {}) {
      const list = ctl.order();
      if (!list.length) return false;
      const cur = ctl.active;
      let i = cur ? list.indexOf(cur) : -1;
      if (i < 0) i = dir > 0 ? -1 : list.length;
      let j = i + dir;
      if (j < 0 || j >= list.length) {
        if (!wrap) return false;
        j = (j + list.length) % list.length;
      }
      setSel([list[j]]);
      return true;
    },
    /** Applies an operation as one undo step. Returns the ops.js result, or null when nothing changed. */
    run(op, label, { raw = false } = {}) {
      const real = raw ? op : rewrite(op);
      if (real?.op === "batch" && !real.ops?.length) return null;
      const step = opStep(source(), real);
      if (!step) return null;
      commit(step, label);
      return step.result;
    },
    /** Adds a node (at the 3D cursor `at`, inside `parent`), selects it and returns its id. */
    add(type, fields = {}, { parent = null, at = null, label } = {}) {
      const f = { ...fields };
      if (at) f.xf = { r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ", ...(fields.xf || {}), p: at.slice() };
      const res = ctl.run({ op: "node.create", type, scene: ensureScene(), ...(parent ? { parent } : {}), fields: f }, label);
      const id = res?.ids?.[0] || null;
      if (id) setSel([id]);
      return id;
    },
    deleteSelection(label) {
      if (!sel.length) return null;
      const ids = topmost(model(), sel);
      const res = ctl.run({ op: "node.delete", ids }, label);
      ctl.prune();
      return res;
    },
    duplicateSelection({ linked = false, label } = {}) {
      if (!sel.length) return null;
      const ids = topmost(model(), sel);
      const res = ctl.run({ op: "node.duplicate", ids, linked }, label);
      if (res?.map) setSel(ids.map((id) => res.map[id]).filter(Boolean));
      return res;
    },
    /** Ctrl+G: a new group at the selection's center holding the selection (world transforms kept). */
    group(label, name = "Group") {
      if (!sel.length) return null;
      const m = model();
      const ids = topmost(m, sel);
      const parents = new Set(ids.map((id) => m.nodes[id].parent || null));
      const parent = parents.size === 1 ? [...parents][0] : null;
      const b = boundsOf(m, ids);
      const center = b ? scale(add(b[0], b[1]), 0.5) : [0, 0, 0];
      const gid = newId(ID_PREFIX.node, new Set([...Object.keys(m.nodes), ...Object.keys(m.meshes || {})]));
      // the group's transform is the center in its parent's space; the members keep their world transforms
      const inv = parent ? invert(worldMatrix(m, parent)) : null;
      const p = inv ? transformPoint(inv, center) : center;
      const create = { op: "node.create", type: "group", scene: ensureScene(), id: gid, ...(parent ? { parent } : {}), before: ids[0], fields: { name, xf: { p, r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } } };
      const withGroup = applyOp(m, create).model;
      const res = ctl.run({ op: "batch", ops: [create, ...reparentOps(withGroup, ids, gid, ensureScene()).ops] }, label);
      if (!res) return null;
      setSel([gid]);
      return gid;
    },
    /** Ctrl+P: the selection becomes children of `parentId` (default: the active object), world transforms kept. */
    parentTo(parentId = ctl.active, label) {
      const m = model();
      if (!parentId || !m.nodes[parentId]) return null;
      const ids = topmost(
        m,
        sel.filter((id) => id !== parentId && !isInside(m, parentId, id)),
      ).filter((id) => m.nodes[id].parent !== parentId);
      if (!ids.length) return null;
      return ctl.run(reparentOps(m, ids, parentId, ensureScene()), label);
    },
    /** Alt+P: the selection moves to the scene root, world transforms kept. */
    clearParent(label) {
      const m = model();
      const ids = topmost(m, sel).filter((id) => m.nodes[id].parent);
      if (!ids.length) return null;
      return ctl.run(reparentOps(m, ids, null, ensureScene()), label);
    },
    setHidden(ids, hidden, label) {
      const m = model();
      const list = ids.filter((id) => m.nodes[id] && (m.nodes[id].visible !== false) === hidden);
      if (!list.length) return null;
      const res = ctl.run({ op: "batch", ops: list.map((id) => ({ op: "node.update", id, set: { visible: !hidden } })) }, label);
      if (hidden) setSel(sel.filter((id) => !list.includes(id)));
      return res;
    },
    unhideAll(label) {
      return ctl.setHidden(ctl.order(), false, label);
    },
    rename(id, name, label) {
      const n = nodes()[id];
      const v = String(name ?? "").trim().slice(0, 200);
      if (!n || !v || v === n.name) return null;
      return ctl.run({ op: "node.update", id, set: { name: v } }, label);
    },
  };
  return ctl;
}
