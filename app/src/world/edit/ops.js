// The mesh tools of edit mode as data: what each needs, its options and how it runs on the kernel
// (engine/world/mesh/ops/). Pure; tested in Node (tests/world/edit-tools.test.js). The menus, the interactive tools
// (edit/tools.js), the "Adjust last step" panel (edit/adjust.js) and, later, the assistant all go through this table.
//
//   MESH_TOOLS[id] = { label, needs, params: { name: { label, kind, def, min?, max?, step?, options? } }, run(ctx, p) }
//     needs     "v" | "e" | "f" (at least one selected vertex, edge, face), "vv" (two vertices) or "" (nothing)
//     kind      "length" (meters in the world), "angle", "count", "factor", "bool", "choice", "vec" (world meters)
//     drag      { param, how: "in" | "out" | "slide" | "normal" } the option the pointer changes; wheel / toggle: { key,
//               param }: options the wheel and a key change while dragging
//     run(ctx, params) → { mesh, selection }     throws MeshError with a sentence for people
//   createContext({ mesh, sel, mode, matrix, cursor?, active? }) → ctx     canRun(id, session) → boolean
//   defaults(id) → params     runTool(id, ctx, params) → { mesh, selection }
import { N_ } from "../../i18n/index.js";
import { runOp } from "../../engine/world/mesh/ops/index.js";
import { MeshError, vertexCount, withPositions } from "../../engine/world/mesh/mesh.js";
import { topology } from "../../engine/world/mesh/halfedge.js";
import { bsHas, selectEdges, selectedEdges, selectedVerts } from "../../engine/world/mesh/select.js";
import { laplacian } from "../../engine/world/mods/deform.js";
import { invert, applyLinear, transformPoint, linear, len, IDENTITY } from "../math.js";

/** What the kernel says about selections that do not fit, for the translations (shown with t(error.message)). */
export const MESSAGES = [
  N_("Fill needs a closed loop of boundary edges"),
  N_("Grid fill needs one closed loop of boundary edges"),
  N_("Convex hull needs at least four points"),
  N_("Spin a face region by less than 360 degrees, or spin its edges"),
  N_("Bridge: the chains run in opposite directions; flip one side's faces first"),
  N_("Edges slide along one line at a time: select loops without branches"),
];

const length = (label, def, o = {}) => ({ label, kind: "length", def, step: 0.01, ...o });
const count = (label, def, o = {}) => ({ label, kind: "count", def, step: 1, min: 1, max: 100, ...o });
const factor = (label, def, o = {}) => ({ label, kind: "factor", def, step: 0.05, min: 0, max: 1, ...o });
const angle = (label, def, o = {}) => ({ label, kind: "angle", def, step: 1, min: 0, max: 180, ...o });
const bool = (label, def = false) => ({ label, kind: "bool", def });
const choice = (label, def, options) => ({ label, kind: "choice", def, options });
const AXES = [["x", "X"], ["y", "Y"], ["z", "Z"]];
const axisOf = (ctx, a) => ctx.dir({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[a]);

/** Kernel operations take lengths in the space of the mesh: one world meter is `unit` there (mean of the scales). */
export function createContext({ mesh, sel, mode = "v", matrix = IDENTITY, cursor = [0, 0, 0], active = null }) {
  const inv = invert(matrix) || IDENTITY;
  const unit = 1 / (linear(matrix).reduce((s, a) => s + len(a), 0) / 3 || 1);
  const verts = selectedVerts(mesh, sel);
  const center = [0, 0, 0];
  for (const v of verts) for (let k = 0; k < 3; k++) center[k] += mesh.positions[v * 3 + k] / verts.length;
  return { mesh, sel, mode, unit, center, active, cursor: transformPoint(inv, cursor), dir: (d) => applyLinear(inv, d) };
}

const op = (name, map = (p) => p) => (ctx, p) => runOp(name, ctx.mesh, ctx.sel, map(p, ctx));
const extrudeOp = (ctx) => (ctx.sel.f?.some((x) => x) ? "extrude-region" : ctx.mode !== "v" || ctx.sel.e?.some((x) => x) ? "extrude-edges" : "extrude-vertices");

/** The selected edges with a face on one side only: what can be filled or bridged. */
function open({ mesh, sel }) {
  const { edgeN } = topology(mesh);
  return selectEdges(mesh, selectedEdges(mesh, sel).filter((e) => edgeN[e] === 1));
}

/** Two selected faces are bridged too: they go away and their borders are joined. */
function bridge(ctx, p) {
  let { mesh, sel } = ctx;
  if (sel.f?.some(Boolean)) {
    const t0 = topology(mesh);
    const key = (t, e) => [t.edgeV[e * 2], t.edgeV[e * 2 + 1]].sort((a, b) => a - b).join();
    const chosen = new Set(selectedEdges(mesh, sel).map((e) => key(t0, e)));
    mesh = runOp("delete-only-faces", mesh, sel).mesh;
    const t1 = topology(mesh);
    const edges = [];
    for (let e = 0; e < t1.ne; e++) if (t1.edgeN[e] === 1 && chosen.has(key(t1, e))) edges.push(e);
    sel = selectEdges(mesh, edges);
  }
  return runOp("bridge", mesh, open({ mesh, sel }), p);
}

export const MESH_TOOLS = {
  extrude: { label: N_("Extrude"), needs: "v", params: { offset: { label: N_("Offset"), kind: "vec", def: [0, 0, 0] } }, run: (ctx, p) => runOp(extrudeOp(ctx), ctx.mesh, ctx.sel, { offset: ctx.dir(p.offset) }) },
  extrudeNormals: { label: N_("Extrude along normals"), needs: "f", drag: { param: "distance", how: "normal" }, params: { distance: length(N_("Distance"), 0.2) }, run: op("extrude-normals", (p, c) => ({ distance: p.distance * c.unit })) },
  extrudeIndividual: { label: N_("Extrude individual faces"), needs: "f", drag: { param: "distance", how: "normal" }, params: { distance: length(N_("Distance"), 0.2) }, run: op("extrude-individual", (p, c) => ({ distance: p.distance * c.unit })) },
  inset: {
    label: N_("Inset faces"),
    needs: "f",
    drag: { param: "thickness", how: "in", alt: "depth" },
    toggle: { key: "i", param: "individual" },
    params: { thickness: length(N_("Thickness"), 0.1, { min: 0 }), depth: length(N_("Depth"), 0), individual: bool(N_("Each face on its own")) },
    run: op("inset", (p, c) => ({ thickness: p.thickness * c.unit, depth: p.depth * c.unit, individual: p.individual })),
  },
  bevel: {
    label: N_("Bevel edges"),
    needs: "e",
    drag: { param: "amount", how: "out" },
    wheel: "segments",
    params: { amount: length(N_("Width"), 0.1, { min: 0 }), segments: count(N_("Segments"), 1, { max: 32 }), profile: factor(N_("Profile"), 0.5), clamp: bool(N_("Keep edges from crossing"), true) },
    run: op("bevel-edges", (p, c) => ({ ...p, amount: p.amount * c.unit })),
  },
  bevelVertices: { label: N_("Bevel vertices"), needs: "v", drag: { param: "amount", how: "out" }, params: { amount: length(N_("Width"), 0.1, { min: 0 }), clamp: bool(N_("Keep edges from crossing"), true) }, run: op("bevel-vertices", (p, c) => ({ ...p, amount: p.amount * c.unit })) },
  loopCut: {
    label: N_("Loop cut"),
    needs: "",
    drag: { param: "slide", how: "slide" },
    wheel: "count",
    params: { count: count(N_("Number of cuts"), 1), slide: factor(N_("Position"), 0, { min: -1 }), even: bool(N_("Even distance")), edge: { kind: "hidden", def: null } },
    /** The new loops are selected, without the pieces of the old edges between them. */
    run({ mesh, sel }, p) {
      const r = runOp("loop-cut", mesh, sel, p);
      const { edgeV } = topology(r.mesh);
      const from = (v) => (v < vertexCount(mesh) ? -1 : Math.floor((v - vertexCount(mesh)) / p.count)); // the edge a new vertex lies on
      const loops = [];
      for (let e = 0; e < edgeV.length / 2; e++) {
        const a = from(edgeV[e * 2]);
        const b = from(edgeV[e * 2 + 1]);
        if (a >= 0 && b >= 0 && a !== b) loops.push(e);
      }
      return { mesh: r.mesh, selection: selectEdges(r.mesh, loops) };
    },
  },
  edgeSlide: {
    label: N_("Slide edges"),
    needs: "e",
    drag: { param: "factor", how: "slide" },
    params: { factor: factor(N_("Position"), 0, { min: -1 }) },
    run(ctx, p) {
      const { edgeV } = topology(ctx.mesh);
      const n = new Map();
      for (const e of selectedEdges(ctx.mesh, ctx.sel)) for (const v of [edgeV[e * 2], edgeV[e * 2 + 1]]) n.set(v, (n.get(v) || 0) + 1);
      if ([...n.values()].some((k) => k > 2)) throw new MeshError(MESSAGES[5]);
      return runOp("edge-slide", ctx.mesh, ctx.sel, p);
    },
  },
  subdivide: { label: N_("Subdivide"), needs: "e", params: { cuts: count(N_("Number of cuts"), 1, { max: 10 }), smooth: bool(N_("Smooth")) }, run: op("subdivide") },
  smooth: {
    label: N_("Smooth vertices"),
    needs: "v",
    params: { factor: factor(N_("Strength"), 0.5), repeat: count(N_("Repeat"), 1) },
    run({ mesh, sel }, p) {
      const next = laplacian(mesh, p.factor, p.repeat);
      const out = mesh.positions.slice();
      for (let v = 0; v < out.length / 3; v++) if (bsHas(sel.v, v)) for (let k = v * 3; k < v * 3 + 3; k++) out[k] = next[k];
      return { mesh: withPositions(mesh, out), selection: sel };
    },
  },
  mergeCenter: { label: N_("Merge at center"), needs: "vv", params: {}, run: op("merge-at", () => ({ at: "center" })) },
  mergeCursor: { label: N_("Merge at 3D cursor"), needs: "vv", params: {}, run: op("merge-at", (_p, c) => ({ at: "cursor", point: c.cursor })) },
  mergeActive: { label: N_("Merge at active vertex"), needs: "vv", params: {}, run: op("merge-at", (_p, c) => (c.active ? { at: "cursor", point: c.active } : { at: "first" })) },
  mergeDistance: { label: N_("Merge by distance"), needs: "", params: { distance: length(N_("Distance"), 0.001, { min: 0, step: 0.001 }) }, run: op("merge-by-distance", (p, c) => ({ distance: p.distance * c.unit })) },
  dissolveVertices: { label: N_("Dissolve vertices"), needs: "v", params: {}, run: op("dissolve-vertices") },
  dissolveEdges: { label: N_("Dissolve edges"), needs: "e", params: { dissolveVerts: bool(N_("Dissolve vertices too"), true) }, run: op("dissolve-edges") },
  dissolveFaces: { label: N_("Dissolve faces"), needs: "f", params: {}, run: op("dissolve-faces") },
  dissolveLimited: { label: N_("Limited dissolve"), needs: "", params: { angle: angle(N_("Angle"), 5) }, run: op("dissolve-limited") },
  deleteVertices: { label: N_("Delete vertices"), needs: "v", params: {}, run: op("delete-vertices") },
  deleteEdges: { label: N_("Delete edges"), needs: "e", params: {}, run: op("delete-edges") },
  deleteFaces: { label: N_("Delete faces"), needs: "f", params: {}, run: op("delete-faces") },
  deleteOnlyFaces: { label: N_("Delete only faces"), needs: "f", params: {}, run: op("delete-only-faces") },
  fill: {
    label: N_("Fill"),
    needs: "e",
    params: {},
    /** A closed loop gets a face; two open chains of edges are bridged. */
    run(ctx) {
      try {
        return runOp("fill", ctx.mesh, open(ctx));
      } catch (err) {
        try {
          return runOp("bridge", ctx.mesh, open(ctx));
        } catch {
          throw err;
        }
      }
    },
  },
  gridFill: { label: N_("Grid fill"), needs: "e", params: { offset: count(N_("Offset"), 0, { min: -100 }) }, run: (ctx, p) => runOp("grid-fill", ctx.mesh, open(ctx), p) },
  bridge: { label: N_("Bridge edge loops"), needs: "e", params: { twist: count(N_("Twist"), 0, { min: -100 }) }, run: bridge },
  triangulate: { label: N_("Triangulate faces"), needs: "f", params: {}, run: op("triangulate") },
  trisToQuads: { label: N_("Triangles to quads"), needs: "f", params: { faceAngle: angle(N_("Largest angle between faces"), 40), shapeAngle: angle(N_("Largest angle of the shape"), 40) }, run: op("tris-to-quads") },
  poke: { label: N_("Poke faces"), needs: "f", params: { offset: length(N_("Offset"), 0) }, run: op("poke", (p, c) => ({ offset: p.offset * c.unit })) },
  split: { label: N_("Split"), needs: "f", params: {}, run: op("split") },
  rip: { label: N_("Rip"), needs: "v", params: {}, run: op("rip") },
  duplicate: {
    label: N_("Duplicate"),
    needs: "f",
    params: { offset: { label: N_("Offset"), kind: "vec", def: [0, 0, 0] } },
    run(ctx, p) {
      const part = runOp("separate", ctx.mesh, ctx.sel, { by: "selected" }).parts[0];
      const d = ctx.dir(p.offset);
      return runOp("join", ctx.mesh, ctx.sel, { meshes: [withPositions(part, part.positions.map((x, i) => x + d[i % 3]))] });
    },
  },
  flipNormals: { label: N_("Flip normals"), needs: "f", params: {}, run: op("flip-normals") },
  recalcNormals: { label: N_("Recalculate normals"), needs: "", params: { inside: bool(N_("Inside")) }, run: op("recalc-normals") },
  shadeSmooth: { label: N_("Shade smooth"), needs: "f", params: {}, run: op("set-shading", () => ({ smooth: true })) },
  shadeFlat: { label: N_("Shade flat"), needs: "f", params: {}, run: op("set-shading", () => ({ smooth: false })) },
  markSeam: { label: N_("Mark seam"), needs: "e", params: {}, run: op("mark-seam") },
  clearSeam: { label: N_("Clear seam"), needs: "e", params: {}, run: op("mark-seam", () => ({ clear: true })) },
  markSharp: { label: N_("Mark sharp"), needs: "e", params: {}, run: op("mark-sharp") },
  clearSharp: { label: N_("Clear sharp"), needs: "e", params: {}, run: op("mark-sharp", () => ({ clear: true })) },
  crease: { label: N_("Edge crease"), needs: "e", params: { value: factor(N_("Crease"), 1) }, run: op("set-crease") },
  mirror: { label: N_("Mirror"), needs: "v", params: { axis: choice(N_("Axis"), "x", AXES), duplicate: bool(N_("Keep the original")) }, run: (ctx, p) => runOp("mirror", ctx.mesh, ctx.sel, { axis: axisOf(ctx, p.axis), center: ctx.center, duplicate: p.duplicate }) },
  symmetrize: { label: N_("Symmetrize"), needs: "", params: { axis: choice(N_("Axis"), "x", AXES), direction: choice(N_("Copy from"), "1", [["1", N_("Positive side")], ["-1", N_("Negative side")]]) }, run: op("symmetrize", (p) => ({ axis: p.axis, direction: Number(p.direction) })) },
  spin: { label: N_("Spin"), needs: "v", params: { axis: choice(N_("Axis"), "y", AXES), angle: angle(N_("Angle"), 90, { min: -360, max: 360 }), steps: count(N_("Steps"), 12, { max: 256 }) }, run: op("spin", (p, c) => ({ axis: axisOf(c, p.axis), center: c.cursor, angle: p.angle, steps: p.steps })) },
  screw: { label: N_("Screw"), needs: "v", params: { axis: choice(N_("Axis"), "y", AXES), turns: count(N_("Turns"), 2, { max: 50 }), steps: count(N_("Steps per turn"), 12, { min: 3, max: 256 }), offset: length(N_("Height per turn"), 1) }, run: op("screw", (p, c) => ({ axis: axisOf(c, p.axis), center: c.cursor, turns: p.turns, steps: p.steps, offset: p.offset * c.unit })) },
  bisect: { label: N_("Bisect"), needs: "", params: { axis: choice(N_("Axis"), "x", AXES), at: length(N_("Distance from the middle"), 0), clearInner: bool(N_("Remove the negative side")), clearOuter: bool(N_("Remove the positive side")) }, run: op("bisect", (p, c) => { const n = axisOf(c, p.axis); return { point: c.center.map((x, k) => x + n[k] * p.at), normal: n, clearInner: p.clearInner, clearOuter: p.clearOuter }; }) },
  solidify: { label: N_("Solidify"), needs: "f", params: { thickness: length(N_("Thickness"), 0.1), offset: factor(N_("Offset"), -1, { min: -1 }), even: bool(N_("Even thickness"), true), rim: bool(N_("Close the rim"), true) }, run: op("solidify", (p, c) => ({ ...p, thickness: p.thickness * c.unit })) },
  hull: { label: N_("Convex hull"), needs: "", params: {}, run: op("convex-hull") },
};

export const defaults = (id) => Object.fromEntries(Object.entries(MESH_TOOLS[id].params).map(([k, p]) => [k, Array.isArray(p.def) ? p.def.slice() : p.def]));

export function canRun(id, session) {
  const { needs } = MESH_TOOLS[id];
  const c = session.counts();
  if (needs === "f") return c.f[0] > 0;
  if (needs === "e") return c.e[0] > 0;
  return c.v[0] >= needs.length;
}

export const runTool = (id, ctx, params) => MESH_TOOLS[id].run(ctx, { ...defaults(id), ...params });
