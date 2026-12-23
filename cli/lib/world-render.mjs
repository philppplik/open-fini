// `ofini world render`: the software preview (engine/world/raster.js, approximate) written as PNG with Node's zlib,
// and turntable frames.
import { deflateSync } from "node:zlib";
import { rasterize } from "../../app/src/engine/world/raster.js";
import { toMeshData } from "../../app/src/engine/world/mesh/ofwm.js";
import { crc32 } from "../../app/src/core/doctor/zip.js";
import { baseMesh, bakeModifiers, sceneBounds } from "./world-model.mjs";

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return out;
}

/** An 8-bit RGBA PNG. */
export function encodePng(width, height, data) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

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
 * @returns {Promise<{ images: Uint8Array[], triangles: number, meshes: number, warnings: string[] }>}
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
    images.push(encodePng(r.width, r.height, r.data));
  }
  return { images, ...stats, warnings: b.warnings.map((w) => `${w.node}: ${w.message}`) };
}
