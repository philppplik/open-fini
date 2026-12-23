// Mesh editing in steps: the logic of world_mesh. Pure. Faces are chosen by rule (“top”, “facing”, “above”), because a
// language model cannot click; every step works on the result of the one before.
import { bad, fail, label, nodeOf, nodesOf, Plan, plural, round, worldOf } from "./scene.js";
import { materialFor, meshFor, report } from "./build.js";
import { modDefaults } from "../../../engine/world/schema.js";
import { baseMesh, evaluatedMesh } from "../../../engine/world/scene-mesh.js";
import { worldMatrix } from "../../../engine/world/tree.js";
import { invert as inverse, multiply } from "../../../engine/world/math.js";
import { bounds, concatMeshes, faceCount, vertexCount, withPositions } from "../../../engine/world/mesh/mesh.js";
import { transformMesh } from "../../../engine/world/mods/common.js";
import { runOp } from "../../../engine/world/mesh/ops/index.js";
import * as Q from "../../../engine/world/mesh/select.js";
import { OBJECT_FACES, STEP_OPS } from "./words.js";

const DIRS = { top: [0, 1, 0], bottom: [0, -1, 0], front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0] };
const AX = { x: 0, y: 1, z: 2 };

/** Middle of every face. */
function centers(m) {
  return Array.from({ length: faceCount(m) }, (_, f) => {
    const c = [0, 0, 0];
    const [a, b] = [m.faceStart[f], m.faceStart[f + 1]];
    for (let k = a; k < b; k++) for (let i = 0; i < 3; i++) c[i] += m.positions[m.corners[k] * 3 + i] / (b - a);
    return c;
  });
}

function chosen(plan, id, m, last, s, path) {
  const how = s.faces ?? (["facing", "above", "below", "material", "ratio"].some((k) => s[k] !== undefined) ? "all" : null);
  let list = Array.from({ length: faceCount(m) }, (_, f) => f);
  if (how === "last") list = last ? Q.selectedFaces(m, last) : bad(`${path}.faces`, "“last” needs a step before it.");
  else if (how === "sides") {
    const side = Q.bitset(faceCount(m));
    for (const d of ["front", "back", "left", "right"]) for (const f of Q.selectedFaces(m, Q.byNormal(m, DIRS[d], 46))) Q.bsSet(side, f);
    list = Q.bsIndices(side, faceCount(m));
  } else if (DIRS[how]) list = Q.selectedFaces(m, Q.byNormal(m, DIRS[how], s.angle ?? 30));
  if (s.facing) {
    const ok = new Set(Q.selectedFaces(m, Q.byNormal(m, s.facing, s.angle ?? 30)));
    list = list.filter((f) => ok.has(f));
  }
  if (s.above !== undefined || s.below !== undefined) {
    const c = centers(m);
    list = list.filter((f) => (s.above === undefined || c[f][1] > s.above) && (s.below === undefined || c[f][1] < s.below));
  }
  if (s.material !== undefined && s.op !== "material") {
    const mats = plan.node(id).mats || [];
    const slot = mats.findIndex((x) => x && (x === s.material || plan.model.materials[x]?.name.toLowerCase() === String(s.material).toLowerCase()));
    if (slot < 0) bad(`${path}.material`, `${label(plan.node(id))} does not use “${s.material}”.`, { candidates: mats.filter(Boolean).map((x) => ({ ref: x, name: plan.model.materials[x]?.name })) });
    list = list.filter((f) => m.faceMat[f] === slot);
  }
  if (s.ratio !== undefined) {
    const r = Q.rng(s.seed ?? 1);
    list = list.filter(() => r() < s.ratio);
  }
  if (!list.length) {
    const [lo, hi] = bounds(m);
    bad(`${path}.faces`, `no face fits. The mesh has ${faceCount(m)} faces and goes from ${lo.map((v) => round(v)).join(", ")} to ${hi.map((v) => round(v)).join(", ")} in its own coordinates.`);
  }
  return Q.selectFaces(m, list);
}

/** Moves the vertices of a selection with fn(p, bounds) → p. */
function moved(m, sel, fn) {
  const p = m.positions.slice();
  const has = Q.vertMask(m, sel);
  const [lo, hi] = bounds(m);
  for (let v = 0; v < vertexCount(m); v++) {
    if (!has[v]) continue;
    const q = fn([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]], lo, hi);
    p.set(q, v * 3);
  }
  return { mesh: withPositions(m, p), selection: sel };
}
const three = (v, path, def) => (v === undefined ? def : Array.isArray(v) ? v : [v, v, v].map((x) => (typeof x === "number" ? x : bad(path, "needs numbers."))));

const middle = (m, sel) => {
  const has = Q.vertMask(m, sel);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < vertexCount(m); v++) if (has[v]) for (let i = 0; i < 3; i++) (lo[i] = Math.min(lo[i], m.positions[v * 3 + i])), (hi[i] = Math.max(hi[i], m.positions[v * 3 + i]));
  return lo.map((v, i) => (v + hi[i]) / 2);
};
const spun = (axis, deg) => {
  const [i, j] = [[1, 2], [2, 0], [0, 1]][axis];
  const a = (deg * Math.PI) / 180;
  return (p, c = [0, 0, 0]) => {
    const q = p.slice();
    const u = p[i] - c[i];
    const v = p[j] - c[j];
    q[i] = c[i] + u * Math.cos(a) - v * Math.sin(a);
    q[j] = c[j] + u * Math.sin(a) + v * Math.cos(a);
    return q;
  };
};

/** Step operations on (mesh, selection, step). Lengths in meters along the object's own axes. */
const DO = {
  extrude: (m, sel, s) => runOp("extrude", m, sel, { distance: s.offset ? 0 : s.amount ?? 0.1, offset: s.offset, individual: s.individual, mode: s.individual ? "individual" : "region" }),
  inset: (m, sel, s) => runOp("inset", m, sel, { thickness: s.amount ?? 0.05, depth: s.depth ?? 0, individual: s.individual }),
  bevel(m, sel, s) {
    // the sharp edges of the chosen faces, not every line of the mesh
    const sharp = new Set(Q.selectedEdges(m, Q.sharpEdges(m, s.angle ?? 30)));
    const edges = Q.selectedEdges(m, sel).filter((e) => sharp.has(e));
    if (!edges.length) throw new Error("there is no sharp edge to round here");
    const r = runOp("bevel", m, Q.selectEdges(m, edges), { amount: s.amount ?? 0.02, segments: s.segments ?? 2, profile: 0.5 });
    // rounded rims leave a flat sliver without area at every vertex: close them
    return runOp("merge-by-distance", r.mesh, r.selection, { distance: 1e-7 });
  },
  subdivide: (m, sel, s) => runOp("subdivide", m, sel, { cuts: s.count ?? 1 }),
  smooth(m, sel, s) {
    let r = { mesh: m };
    for (let i = 0; i < Math.min(4, s.count ?? 1); i++) r = runOp("subdivide-smooth", r.mesh, Q.selectAll(r.mesh));
    return r;
  },
  delete: (m, sel) => runOp("delete-faces", m, sel),
  solidify: (m, sel, s) => runOp("solidify", m, sel, { thickness: s.amount ?? 0.05 }),
  poke: (m, sel, s) => runOp("poke", m, sel, { offset: s.amount ?? 0 }),
  triangulate: (m, sel) => runOp("triangulate", m, sel),
  weld: (m, sel, s) => runOp("merge-by-distance", m, null, { distance: s.amount ?? 1e-4 }),
  shade: (m, sel, s) => runOp("set-shading", m, sel, { smooth: s.smooth !== false }),
  symmetrize: (m, sel, s) => runOp("symmetrize", m, Q.selectAll(m), { axis: AX[s.axis ?? "x"], direction: (s.amount ?? 1) < 0 ? -1 : 1 }),
  cut(m, sel, s) {
    // removes everything on one side of a plane
    const i = AX[s.axis ?? "y"];
    const point = [0, 0, 0];
    point[i] = s.at ?? 0;
    const normal = [0, 0, 0];
    normal[i] = 1;
    const r = runOp("bisect", m, Q.selectAll(m), { point, normal, clearInner: s.keep === "above", clearOuter: s.keep !== "above" });
    const open = Q.boundary(r.mesh);
    if (s.fill === false || !Q.selectedEdges(r.mesh, open).length) return r;
    return runOp("fill", r.mesh, open);
  },
  move: (m, sel, s, path) => {
    const d = three(s.offset, `${path}.offset`, [0, s.amount ?? 0.1, 0]);
    return moved(m, sel, (p) => p.map((v, i) => v + d[i]));
  },
  scale: (m, sel, s, path) => {
    const k = three(s.factor ?? s.amount, `${path}.factor`, [1, 1, 1]);
    const c = middle(m, sel);
    return moved(m, sel, (p) => p.map((v, i) => c[i] + (v - c[i]) * k[i]));
  },
  rotate: (m, sel, s) => {
    const c = middle(m, sel);
    const f = spun(AX[s.axis ?? "y"], s.angle ?? 45);
    return moved(m, sel, (p) => f(p, c));
  },
  taper: (m, sel, s) => {
    const i = AX[s.axis ?? "y"];
    const c = middle(m, sel);
    const k = s.factor ?? s.amount ?? 0.5;
    return moved(m, sel, (p, lo, hi) => p.map((v, a) => (a === i ? v : c[a] + (v - c[a]) * (1 + ((k - 1) * (p[i] - lo[i])) / (hi[i] - lo[i] || 1)))));
  },
  twist: (m, sel, s) => {
    const i = AX[s.axis ?? "y"];
    const c = middle(m, sel);
    return moved(m, sel, (p, lo, hi) => spun(i, ((s.angle ?? 45) * (p[i] - lo[i])) / (hi[i] - lo[i] || 1))(p, c));
  },
  bend: (m, sel, s) => {
    // an upright object leans over along +X, as much as `angle` at the top
    const a = ((s.angle ?? 45) * Math.PI) / 180;
    if (Math.abs(a) < 1e-6) return { mesh: m, selection: sel };
    return moved(m, sel, (p, lo, hi) => {
      const h = hi[1] - lo[1] || 1;
      const r = h / a;
      const t = ((p[1] - lo[1]) / h) * a;
      return [r - (r - p[0]) * Math.cos(t), lo[1] + (r - p[0]) * Math.sin(t), p[2]];
    });
  },
  roughen: (m, sel, s) => {
    const r = Q.rng(s.seed ?? 1);
    const k = s.amount ?? 0.03;
    return moved(m, sel, (p) => p.map((v) => v + (r() * 2 - 1) * k));
  },
};
const FACES = new Set(["extrude", "inset", "delete", "move", "scale", "rotate", "poke", "material"]);

export async function planMesh(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const id = nodeOf(plan, a.object);
  const n = () => plan.node(id);
  if (n().type === "instance") bad("object", `${label(n())} is a copy of ${label(plan.node(n().of))}; edit that one, and every copy follows.`, { candidates: [{ ref: n().of, name: plan.node(n().of).name }] });
  if (n().type !== "mesh") bad("object", `${label(n())} is a ${n().type}, not a mesh.`);
  let mesh = baseMesh(plan.model, n()) || bad("object", `${label(n())} has no geometry.`);
  const start = faceCount(mesh);
  let last = null;
  let mats = Array.from(n().mats || [], (x) => x ?? null);
  const gone = [];
  for (const [i, s] of a.steps.entries()) {
    const path = `steps[${i}]`;
    if (s.op === "join" || s.op === "boolean") {
      const others = s.op === "join" ? nodesOf(plan, s.with ?? bad(`${path}.with`, "needs the objects to join."), `${path}.with`) : [nodeOf(plan, s.with ?? bad(`${path}.with`, "needs the object that cuts."), `${path}.with`)];
      if (others.includes(id)) bad(`${path}.with`, "names the object itself.");
      const inv = inverse(worldMatrix(plan.model, id)) || bad("object", "is scaled to zero.");
      if (s.op === "join") {
        for (const o of others) {
          const on = plan.node(o);
          const src = on.type === "instance" ? plan.node(on.of) : on;
          const r = await evaluatedMesh(plan.model, { ...src, id: on.id });
          if (!r) bad(`${path}.with`, `${label(on)} has no geometry.`);
          const add = transformMesh(r.mesh, multiply(inv, worldMatrix(plan.model, o)));
          // materials keep their faces
          if (!mats.length) mats = [null];
          const map = Array.from({ length: Math.max(1, ...add.faceMat.map((v) => v + 1)) }, (_, k) => {
            const m = on.mats?.[k] ?? src.mats?.[k] ?? null;
            const at = mats.indexOf(m);
            return at >= 0 ? at : mats.push(m) - 1;
          });
          mesh = concatMeshes([mesh, { ...add, faceMat: add.faceMat.map((v) => map[v] ?? 0) }]);
        }
      } else {
        const mod = { id: "d1", ...modDefaults("boolean"), op: s.mode ?? "difference", with: others[0], solver: "manifold" };
        const tmp = meshFor(plan, mesh, "work", path);
        const r = await evaluatedMesh(plan.model, { ...n(), mesh: tmp, prim: undefined, mods: [mod] });
        if (r.warnings.length) bad(path, r.warnings.map((w) => w.message || w).join(" "));
        if (!faceCount(r.mesh)) bad(path, "nothing is left. Do the two objects overlap as you expect?");
        mesh = r.mesh;
      }
      if (!s.keep) gone.push(...others);
      last = null;
      continue;
    }
    if (s.op === "apply") {
      if (!n().mods?.length) bad(path, `${label(n())} has no modifiers to apply.`);
      const tmp = meshFor(plan, mesh, "work", path);
      mesh = (await evaluatedMesh(plan.model, { ...n(), mesh: tmp, prim: undefined })).mesh;
      plan.update(id, { mods: [] }, path);
      last = null;
      continue;
    }
    if (FACES.has(s.op) && s.faces === undefined && !["facing", "above", "below", "ratio"].some((k) => s[k] !== undefined) && s.op !== "scale" && s.op !== "move" && s.op !== "rotate" && !(s.op === "material")) bad(`${path}.faces`, `${s.op} needs to know which faces: ${OBJECT_FACES.join(", ")}, or facing, above, below.`);
    const sel = chosen(plan, id, mesh, last, s, path);
    if (s.op === "material") {
      const m = materialFor(plan, s.material ?? bad(`${path}.material`, "needs a material."), `${path}.material`);
      let slot = mats.indexOf(m);
      if (slot < 0) {
        if (!mats.length) mats.push(null);
        slot = mats.push(m) - 1;
      }
      const faceMat = mesh.faceMat.slice();
      for (const f of Q.selectedFaces(mesh, sel)) faceMat[f] = slot;
      mesh = { ...mesh, faceMat };
      last = sel;
      continue;
    }
    if (!DO[s.op]) bad(`${path}.op`, `is one of ${STEP_OPS.join(", ")}.`);
    let r;
    try {
      r = DO[s.op](mesh, sel, s, path);
    } catch (e) {
      if (e.code) throw e;
      bad(path, `${s.op}: ${e.message}`);
    }
    mesh = r.mesh;
    last = r.selection || null;
    if (!faceCount(mesh)) bad(path, "removed every face.");
    if (faceCount(mesh) > 200000) fail("limit", `${path}: the mesh would have ${faceCount(mesh)} faces.`, { path });
  }
  const old = n().mesh;
  const key = meshFor(plan, mesh, n().name || "Mesh", "steps");
  plan.update(id, { mesh: key, mats }, "steps", n().prim ? ["prim"] : []);
  if (gone.length) {
    const all = [...new Set(gone)];
    const of = Object.values(plan.model.nodes).find((x) => x.type === "instance" && all.includes(x.of) && !all.includes(x.id));
    if (of) bad("steps", `${label(plan.node(of.of))} has copies and cannot be used up; add "keep": true to the step.`);
    plan.do({ op: "node.delete", ids: all }, "steps");
  }
  // geometry nobody uses any more: the old mesh and the working copies
  const inUse = new Set(Object.values(plan.model.nodes).map((x) => x.mesh));
  const spare = Object.keys(plan.model.meshes).filter((k) => !inUse.has(k) && (k === old || !plan.w.model.meshes[k]));
  if (spare.length) plan.do({ op: "mesh.delete", ids: spare });
  const copies = Object.values(plan.model.nodes).filter((x) => x.type === "instance" && x.of === id).length;
  return { plan, select: [id], result: { summary: `Edited ${label(n())}: ${plural(a.steps.length, "step")}, ${start} → ${faceCount(mesh)} faces${copies ? `; ${plural(copies, "copy follows", "copies follow")}` : ""}.`, id, faces: faceCount(mesh), objects: await report(plan, [id]) } };
}
