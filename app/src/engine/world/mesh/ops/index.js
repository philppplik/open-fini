// Registry of edit operations: name -> (mesh, selection, params) -> { mesh, selection, … }.

import { extrude, extrudeEdges, extrudeIndividual, extrudeRegion, extrudeVertices } from "./extrude.js";
import { inset, insetIndividual, insetRegion } from "./inset.js";
import { bevel, bevelEdges, bevelVertices } from "./bevel.js";
import { edgeSlide, loopCut } from "./loopcut.js";
import { bridgeLoops, fill, gridFill } from "./bridge.js";
import { merge, mergeAt, mergeByDistance } from "./merge.js";
import { dissolve, dissolveEdges, dissolveFaces, dissolveVertices, limitedDissolve } from "./dissolve.js";
import { deleteEdges, deleteFaces, deleteGeometry, deleteVertices } from "./delete.js";
import { join, rip, separate, split } from "./separate.js";
import { screw, spin } from "./spin.js";
import { subdivide, subdivideSmooth } from "./subdivide.js";
import { triangulate, trisToQuads } from "./triangulate.js";
import { flipNormals, markSeam, markSharp, recalcNormals, setCrease, setShading } from "./normals.js";
import { mirror, symmetrize } from "./mirror.js";
import { poke, solidify } from "./poke.js";
import { convexHull } from "./hull.js";
import { bisect, knife } from "./knife.js";

export const OPS = {
  extrude,
  "extrude-region": extrudeRegion,
  "extrude-individual": extrudeIndividual,
  "extrude-normals": (m, s, p = {}) => extrudeRegion(m, s, { ...p, alongNormals: true }),
  "extrude-edges": extrudeEdges,
  "extrude-vertices": extrudeVertices,
  inset,
  "inset-region": insetRegion,
  "inset-individual": insetIndividual,
  bevel,
  "bevel-edges": bevelEdges,
  "bevel-vertices": bevelVertices,
  "loop-cut": loopCut,
  "edge-slide": edgeSlide,
  knife,
  bisect,
  bridge: bridgeLoops,
  fill,
  "grid-fill": gridFill,
  merge,
  "merge-at": mergeAt,
  "merge-by-distance": mergeByDistance,
  dissolve,
  "dissolve-vertices": dissolveVertices,
  "dissolve-edges": dissolveEdges,
  "dissolve-faces": dissolveFaces,
  "dissolve-limited": limitedDissolve,
  delete: deleteGeometry,
  "delete-vertices": deleteVertices,
  "delete-edges": deleteEdges,
  "delete-faces": deleteFaces,
  "delete-only-faces": (m, s) => deleteFaces(m, s, { only: true }),
  separate,
  join,
  split,
  rip,
  spin,
  screw,
  subdivide,
  "subdivide-smooth": subdivideSmooth,
  triangulate,
  "tris-to-quads": trisToQuads,
  "flip-normals": flipNormals,
  "recalc-normals": recalcNormals,
  "mark-seam": markSeam,
  "mark-sharp": markSharp,
  "set-crease": setCrease,
  "set-shading": setShading,
  mirror,
  symmetrize,
  poke,
  solidify,
  "convex-hull": convexHull,
};

/** Runs an operation by name. */
export function runOp(name, mesh, selection, params) {
  const op = OPS[name];
  if (!op) throw new Error(`Unknown mesh operation "${name}"`);
  return op(mesh, selection, params);
}

export {
  extrude,
  extrudeRegion,
  extrudeIndividual,
  extrudeEdges,
  extrudeVertices,
  inset,
  insetRegion,
  insetIndividual,
  bevel,
  bevelEdges,
  bevelVertices,
  loopCut,
  edgeSlide,
  knife,
  bisect,
  bridgeLoops,
  fill,
  gridFill,
  merge,
  mergeAt,
  mergeByDistance,
  dissolve,
  dissolveVertices,
  dissolveEdges,
  dissolveFaces,
  limitedDissolve,
  deleteGeometry,
  deleteVertices,
  deleteEdges,
  deleteFaces,
  separate,
  join,
  split,
  rip,
  spin,
  screw,
  subdivide,
  subdivideSmooth,
  triangulate,
  trisToQuads,
  flipNormals,
  recalcNormals,
  markSeam,
  markSharp,
  setCrease,
  setShading,
  mirror,
  symmetrize,
  poke,
  solidify,
  convexHull,
};
