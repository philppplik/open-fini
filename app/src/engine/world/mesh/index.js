// World Studio mesh kernel (concept 5.1): pure JavaScript on typed arrays, no DOM, GPU or dependencies, usable in
// Node, workers and the app. Import the modules directly or through this barrel.

export * from "./mesh.js";
export * from "./halfedge.js";
export * from "./select.js";
export * from "./normals.js";
export * from "./triangulate.js";
export { primitive, primitiveKinds, PRIMITIVES } from "./prims.js";
export { svgToRings, svgToPolylines, svgToOutlines, ringsToOutlines, extrudeShape, lathe, sweepShape, shapeMesh } from "./shapes.js";
export { toMeshData, fromMeshData, canonicalEdges, meshToBody, meshFromBody } from "./ofwm.js";
export { OPS, runOp } from "./ops/index.js";
