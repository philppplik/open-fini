// Snapping to vertices, edges and faces of the meshes on screen (docs/concepts/world-studio.md §6.2), for objects and for
// mesh elements. Pure; tested in Node (tests/world/edit-tools.test.js).
//
//   createSnapper() → { find(p, { pane, targets, kinds, through }) → { point, kind, id, x, y } | null, clear() }
//     p: the pointer in the pane; targets: [{ id, mesh, matrix, skip(v)? }] (skip: vertices that move along);
//     kinds: ["vertex", "edge", "face"], tried in this order. An edge snaps to its middle near it.
//   pointOnEdge(lens, w, h, p, a, b) → t       where the view ray through p passes a world segment closest
import { topology } from "../../engine/world/mesh/halfedge.js";
import { faceNormal, bounds } from "../../engine/world/mesh/mesh.js";
import { ray, project } from "../camera.js";
import { sub, add, scale, dot, cross, lerp, transformPoint, transformBounds, boxCorners } from "../math.js";
import { createScreen } from "./screen.js";

const RADIUS = 14;
const MID = 9;

export function pointOnEdge(l, w, h, p, a, b) {
  const r = ray(l, p.x, p.y, w, h);
  const d = sub(b, a);
  const n = cross(d, r.dir);
  const n2 = dot(n, n);
  if (n2 < 1e-18) return 0.5;
  return Math.max(0, Math.min(1, dot(cross(sub(r.origin, a), r.dir), n) / n2));
}

export function createSnapper() {
  const screens = new Map(); // id → { mesh, key, screen }
  const boxes = new WeakMap(); // mesh → local bounds

  function screenOf(t, pane) {
    const key = [...t.matrix, ...pane.lens.eye, ...pane.lens.back, ...pane.lens.up, pane.lens.fov, pane.lens.size, pane.w, pane.h];
    const old = screens.get(t.id);
    if (old && old.mesh === t.mesh && key.every((v, i) => v === old.key[i])) return old.screen;
    const screen = createScreen({ mesh: t.mesh, matrix: t.matrix, lens: pane.lens, w: pane.w, h: pane.h });
    screens.set(t.id, { mesh: t.mesh, key, screen });
    return screen;
  }

  function near(t, pane, p) {
    let b = boxes.get(t.mesh);
    if (!b) boxes.set(t.mesh, (b = bounds(t.mesh)));
    const pts = boxCorners(transformBounds(t.matrix, b)).map((c) => project(pane.lens, c, pane.w, pane.h));
    if (pts.some((q) => !q.visible)) return true;
    return Math.min(...pts.map((q) => q.x)) - RADIUS <= p.x && Math.max(...pts.map((q) => q.x)) + RADIUS >= p.x && Math.min(...pts.map((q) => q.y)) - RADIUS <= p.y && Math.max(...pts.map((q) => q.y)) + RADIUS >= p.y;
  }

  function hit(t, pane, p, kind, through) {
    const s = screenOf(t, pane);
    const pos = t.mesh.positions;
    const world = (v) => transformPoint(t.matrix, [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
    const topo = topology(t.mesh);
    if (kind === "vertex") {
      const v = s.vertexAt(p.x, p.y, { radius: RADIUS, through, skip: t.skip });
      return v < 0 ? null : { point: world(v), kind };
    }
    if (kind === "edge") {
      const e = s.edgeAt(p.x, p.y, { radius: RADIUS, through, skip: t.skip && ((i) => t.skip(topo.edgeV[i * 2]) || t.skip(topo.edgeV[i * 2 + 1])) });
      if (e < 0) return null;
      const a = world(topo.edgeV[e * 2]);
      const b = world(topo.edgeV[e * 2 + 1]);
      const mid = lerp(a, b, 0.5);
      const m = project(pane.lens, mid, pane.w, pane.h);
      if (Math.hypot(m.x - p.x, m.y - p.y) < MID) return { point: mid, kind: "middle" };
      return { point: lerp(a, b, pointOnEdge(pane.lens, pane.w, pane.h, p, a, b)), kind };
    }
    const f = s.faceAt(p.x, p.y);
    if (f < 0) return null;
    if (t.skip) for (let c = t.mesh.faceStart[f]; c < t.mesh.faceStart[f + 1]; c++) if (t.skip(t.mesh.corners[c])) return null;
    // the plane of the face through one of its corners
    const c0 = world(t.mesh.corners[t.mesh.faceStart[f]]);
    const n0 = faceNormal(t.mesh, f);
    const u = cross(Math.abs(n0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n0);
    const v = cross(n0, u);
    const o = transformPoint(t.matrix, [0, 0, 0]);
    const n = cross(sub(transformPoint(t.matrix, u), o), sub(transformPoint(t.matrix, v), o));
    const r = ray(pane.lens, p.x, p.y, pane.w, pane.h);
    const k = dot(r.dir, n);
    return Math.abs(k) < 1e-12 ? null : { point: add(r.origin, scale(r.dir, dot(sub(c0, r.origin), n) / k)), kind };
  }

  return {
    find(p, { pane, targets, kinds, through = false }) {
      const list = targets.filter((t) => near(t, pane, p));
      for (const kind of kinds) {
        let best = null;
        for (const t of list) {
          const h = hit(t, pane, p, kind, through);
          if (!h) continue;
          const q = project(pane.lens, h.point, pane.w, pane.h);
          if (!best || q.depth < best.depth) best = { ...h, id: t.id, x: q.x, y: q.y, depth: q.depth };
        }
        if (best) return best;
      }
      return null;
    },
    clear: () => screens.clear(),
  };
}
