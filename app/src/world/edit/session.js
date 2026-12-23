// The state of edit mode on one mesh: the kernel mesh, the selection (vertices, edges, faces), the select mode and the
// active element (docs/concepts/world-studio.md §5.1, §6.1). Pure: no DOM, no GPU, no document; tested in Node
// (tests/world/edit.test.js). world/edit/mode.js wires it to the viewport and the document.
//
//   createSession(mesh, { mode, sel, onChange }) → session
//     mesh / sel ({ v, e, f } bitsets, kept consistent) / mode "v" | "e" | "f" / active { type, id } | null
//     setMesh(mesh, sel?)                       after an operation or undo; without `sel` nothing is selected
//     setMode(mode) → converts the selection    counts() → { v: [selected, all], e, f, tris }
//     pick(id, { add, remove })                 a click on an element (-1 = empty space)
//     region(ids, { add, remove })              box, lasso, circle
//     loop(edge, { add, ring })                 an edge loop or ring; in face mode the strip of faces across the edge
//     linkedFrom(id, { add })                   everything connected to an element
//     run(name, params) → changed?              all, none, invert, more, less, linked, loop, ring, boundary, sharp,
//                                               nonManifold, random, checker, material, normal
//     step(dir, { add })                        the next or previous element (keyboard)
//     verts() / edges() / faces()               selected indices        bounds() → [[min], [max]] | null (local)
import { topology, edgeLoop, edgeRing, edgeFaces } from "../../engine/world/mesh/halfedge.js";
import { faceNormal, faceCount, vertexCount } from "../../engine/world/mesh/mesh.js";
import * as S from "../../engine/world/mesh/select.js";

export const SELECT_MODES = Object.freeze(["v", "e", "f"]);

export function createSession(mesh, { mode = "v", sel = null, onChange = () => {} } = {}) {
  const s = {
    mesh,
    sel: null,
    mode,
    active: null,
    setMesh(next, nextSel = null) {
      s.mesh = next;
      s.sel = S.flush(next, nextSel || S.emptySelection(next), s.mode);
      if (s.active && !holds(s.active)) s.active = null;
      onChange("mesh");
    },
    setMode(next) {
      if (!SELECT_MODES.includes(next) || next === s.mode) return false;
      s.mode = next;
      s.sel = S.flush(s.mesh, s.sel, next);
      s.active = null;
      onChange("mode");
      return true;
    },
    pick(id, { add = false, remove = false } = {}) {
      if (id < 0) return add || remove ? false : apply([]);
      const on = has(id);
      if (remove) return on && apply(list().filter((x) => x !== id));
      // Shift on a selected element makes it active first, as in object mode; again removes it
      if (add) return apply(on && isActive(id) ? list().filter((x) => x !== id) : [...list().filter((x) => x !== id), id], on && isActive(id) ? null : id);
      return apply([id], id);
    },
    region(ids, { add = false, remove = false } = {}) {
      if (remove) {
        const drop = new Set(ids);
        return apply(list().filter((x) => !drop.has(x)));
      }
      return apply(add ? [...new Set([...list(), ...ids])] : ids);
    },
    loop(edge, { add = false, ring = false } = {}) {
      if (edge < 0) return false;
      const m = s.mesh;
      const t = topology(m);
      let ids;
      let active = edge;
      if (s.mode === "f") {
        const n = new Map();
        for (const e of edgeRing(m, t, edge)) for (const f of edgeFaces(t, e)) n.set(f, (n.get(f) || 0) + 1);
        ids = [...n.keys()].filter((f) => n.get(f) > 1);
        if (!ids.length) ids = edgeFaces(t, edge);
        active = edgeFaces(t, edge)[0];
      } else {
        ids = ring ? edgeRing(m, t, edge) : edgeLoop(m, t, edge);
        if (s.mode === "v") {
          ids = [...new Set(ids.flatMap((e) => [t.edgeV[e * 2], t.edgeV[e * 2 + 1]]))];
          active = t.edgeV[edge * 2];
        }
      }
      return apply(add ? [...new Set([...list(), ...ids])] : ids, active);
    },
    /** Everything connected to one element. */
    linkedFrom(id, { add = false } = {}) {
      if (id < 0) return false;
      const part = S.linked(s.mesh, from([id]));
      if (add) for (const k of ["v", "f"]) for (let i = 0; i < part[k].length; i++) part[k][i] |= s.sel[k][i];
      s.sel = S.flush(s.mesh, { ...part, e: null }, "v");
      s.active = { type: s.mode, id };
      onChange("selection");
      return true;
    },
    run(name, p = {}) {
      // faces cannot show an edge selection
      if (s.mode === "f" && ["loop", "ring", "boundary", "sharp", "nonManifold"].includes(name)) s.setMode("e");
      const m = s.mesh;
      const fn = {
        all: () => S.selectAll(m),
        none: () => S.emptySelection(m),
        invert: () => {
          const cur = new Set(list());
          const n = total();
          const rest = [];
          for (let i = 0; i < n; i++) if (!cur.has(i)) rest.push(i);
          return from(rest);
        },
        more: () => S.grow(m, s.sel),
        less: () => S.shrink(m, s.sel),
        linked: () => S.linked(m, s.sel),
        loop: () => S.loop(m, s.sel),
        ring: () => S.ring(m, s.sel),
        boundary: () => S.boundary(m),
        sharp: () => S.sharpEdges(m, p.angle ?? 30),
        nonManifold: () => S.nonManifold(m),
        random: () => S.random(m, { seed: p.seed ?? 1, ratio: p.ratio ?? 0.5, mode: s.mode }),
        checker: () => S.checkerDeselect(m, s.sel, p),
        material: () => {
          const f = activeFace();
          return f < 0 ? null : S.byMaterial(m, m.faceMat[f]);
        },
        normal: () => {
          const f = activeFace();
          return f < 0 ? null : S.byNormal(m, faceNormal(m, f), p.angle ?? 5);
        },
      }[name];
      const next = fn?.();
      if (!next) return false;
      // vertices without edges and faces are fine in vertex mode only; loops keep exactly their edges
      s.sel = next.e && s.mode === "e" ? next : S.flush(m, next, s.mode);
      if (s.active && !holds(s.active)) s.active = null;
      onChange("selection");
      return true;
    },
    step(dir, { add = false } = {}) {
      const n = total();
      if (!n) return -1;
      const cur = s.active?.type === s.mode ? s.active.id : dir > 0 ? -1 : 0;
      const id = (cur + dir + n) % n;
      apply(add ? [...new Set([...list(), id])] : [id], id);
      return id;
    },
    verts: () => S.selectedVerts(s.mesh, s.sel),
    edges: () => S.selectedEdges(s.mesh, s.sel),
    faces: () => S.selectedFaces(s.mesh, s.sel),
    get empty() {
      return !S.bsCount(s.sel.v);
    },
    counts() {
      const m = s.mesh;
      const t = topology(m);
      return { v: [S.bsCount(s.sel.v), t.nv], e: [S.bsCount(s.sel.e), t.ne], f: [S.bsCount(s.sel.f), t.nf], tris: m.corners.length - 2 * t.nf };
    },
    bounds() {
      const p = s.mesh.positions;
      let out = null;
      for (const v of s.verts()) {
        const q = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
        if (!out) out = [q.slice(), q.slice()];
        else for (let k = 0; k < 3; k++) (out[0][k] = Math.min(out[0][k], q[k])), (out[1][k] = Math.max(out[1][k], q[k]));
      }
      return out;
    },
  };

  const list = () => (s.mode === "f" ? s.faces() : s.mode === "e" ? s.edges() : s.verts());
  const total = () => (s.mode === "f" ? faceCount(s.mesh) : s.mode === "e" ? topology(s.mesh).ne : vertexCount(s.mesh));
  const has = (id) => S.bsHas(s.sel[s.mode], id);
  const isActive = (id) => s.active?.type === s.mode && s.active.id === id;
  const holds = (a) => a.type === s.mode && a.id < total() && has(a.id);
  const from = (ids) => (s.mode === "f" ? S.selectFaces(s.mesh, ids) : s.mode === "e" ? S.selectEdges(s.mesh, ids) : S.selectVerts(s.mesh, ids));
  const activeFace = () => (s.active?.type === "f" ? s.active.id : (s.faces()[0] ?? -1));
  function apply(ids, active = undefined) {
    s.sel = from(ids);
    if (active !== undefined) s.active = active == null ? null : { type: s.mode, id: active };
    else if (s.active && !holds(s.active)) s.active = null;
    onChange("selection");
    return true;
  }

  s.sel = S.flush(mesh, sel || S.emptySelection(mesh), mode);
  return s;
}
