// The software preview of a scene with its modifiers (raster.js, approximate): one picture or the frames of a turntable.
// Pure; used by `ofini world render --preview` and by the assistant without a window.
import { rasterize } from "./raster.js";
import { toMeshData } from "./mesh/ofwm.js";
import { baseMesh, bakeModifiers, sceneBounds } from "./scene-mesh.js";

/** The scene with its subjects turned by `angle` degrees about the vertical axis through `center`; lights and cameras stay. */
function turned(model, sceneId, center, angle) {
  const nodes = { ...model.nodes };
  const base = { type: "group", scene: sceneId, visible: true };
  const [x, , z] = center;
  nodes.ofiniTurn = { ...base, id: "ofiniTurn", parent: null, ord: "a0", xf: { p: [x, 0, z], r: [0, angle, 0], s: [1, 1, 1], ro: "XYZ" } };
  nodes.ofiniPivot = { ...base, id: "ofiniPivot", parent: "ofiniTurn", ord: "a0", xf: { p: [-x, 0, -z], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } };
  for (const n of Object.values(model.nodes)) if (n.scene === sceneId && n.parent == null && n.type !== "camera" && n.type !== "light") nodes[n.id] = { ...n, parent: "ofiniPivot" };
  return { ...model, nodes };
}

/**
 * Renders the preview frames of a scene.
 * @param {object} model
 * @param {{ width, height, scene: string, camera?: string, frames?: number, background?: string|null, edges?: boolean }} o
 * @returns {Promise<{ images: { width, height, data: RGBA bytes }[], triangles: number, meshes: number, warnings: string[] }>}
 */
export async function renderPreview(model, o) {
  const b = await bakeModifiers(model);
  const geometry = (node) => {
    const m = baseMesh(b.model, node);
    return m ? toMeshData(m) : null;
  };
  const bounds = sceneBounds(b.model, o.scene);
  const center = bounds ? bounds.min.map((v, i) => (v + bounds.max[i]) / 2) : [0, 0, 0];
  const frames = o.frames || 1;
  const hidden = new Set(Object.values(model.nodes).filter((n) => n.render === false).map((n) => n.id)); // guides and paths
  const images = [];
  let stats = { triangles: 0, meshes: 0 };
  for (let i = 0; i < frames; i++) {
    const scene = frames > 1 ? turned(b.model, o.scene, center, (360 * i) / frames) : b.model;
    const r = rasterize(scene, { width: o.width, height: o.height, scene: o.scene, camera: o.camera, geometry, hidden, edges: o.edges, ...(o.background !== undefined ? { background: o.background } : {}) });
    stats = { triangles: r.triangles, meshes: r.meshes };
    images.push({ width: r.width, height: r.height, data: r.data });
  }
  return { images, ...stats, warnings: b.warnings.map((w) => `${w.node}: ${w.message}`) };
}
