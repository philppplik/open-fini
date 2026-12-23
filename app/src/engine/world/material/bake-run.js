// Baking whole images and whole models (bake.js does the rows). Pure; the app passes functions that run in its worker
// pool, the CLI uses the direct ones.
//
// Public API
//   bakeImages(material, { maps, size, seam?, mesh?, images?, rows?, whole?, png?, onProgress?, signal? }) → { [map]: PNG bytes }
//   mapPng({ data, width, height, cover?, by?, color }) → PNG bytes
//   bakeOps(model, materialId, { maps, size, …, name, random }) → { ops, id, images }   a new material that reads the
//                                      baked images, as operations: media, textures and the material
//   needsBake(material) → does it use more than images and plain values?
//   bakeForExport(model, { scene?, size?, meshOf?, imagesFor?, rows?, png?, onProgress? }) → { model, baked: [{ material, name,
//                                      size, maps, layout: "object" | "tile", view }] }   every such material as images
import { encodePng } from "../../export/png.js";
import { apply } from "../ops.js";
import { entryDefaults } from "../schema.js";
import { sha256 } from "../mesh-body.js";
import { ID_PREFIX, newId } from "../ids.js";
import { graphLinks, outputNode } from "./graph.js";
import { bakePlan, bakeRows, bakedMaterial, dilate, MAPS, surface, uvOverlap } from "./bake.js";

export function mapPng({ data, width, height, cover = null, by = 16, color = "rgba" }) {
  if (cover) dilate(data, cover, width, height, by);
  return encodePng({ width, height, data }, { color });
}

const directRows = ({ material, images = {}, ...options }) => bakeRows(material, { ...options, image: (k) => images[k] || null });

export async function bakeImages(material, { maps, size, seam = 0, mesh = null, images = {}, rows = directRows, whole = null, png = mapPng, onProgress = () => {}, signal = null } = {}) {
  // the GPU takes large parts at once; what it cannot do (null) goes to `rows`
  const part = Math.max(256, Math.floor(2 ** 20 / 2 / size)); // rows per drawing: short enough for the window to stay alive
  const quick = whole && !mesh ? await whole({ material, maps, size, from: 0, to: Math.min(size, part), seam }).catch(() => null) : null;
  signal?.throwIfAborted();
  const band = quick ? part : Math.max(16, Math.ceil(size / 24));
  const parts = [];
  for (let from = 0; from < size; from += band) parts.push([from, Math.min(size, from + band)]);
  const data = Object.fromEntries(maps.map((m) => [m, new Uint8ClampedArray(size * size * 4)]));
  const cover = mesh ? new Uint8Array(size * size) : null;
  let done = 0;
  await Promise.all(
    parts.map(async ([from, to]) => {
      const r = quick ? (from ? await whole({ material, maps, size, from, to, seam }) : quick) : await rows({ material, images, maps, size, from, to, seam, mesh });
      signal?.throwIfAborted();
      for (const m of maps) data[m].set(r.rows[m], from * size * 4);
      if (cover) cover.set(r.cover, from * size);
      onProgress(++done / (parts.length + 1));
    })
  );
  const clear = (material.blend || "opaque") !== "opaque";
  const out = {};
  for (const m of maps) {
    out[m] = await png({ data: data[m], width: size, height: size, cover, by: Math.max(4, Math.round(size / 128)), color: m === "baseColor" && clear ? "rgba" : ["roughness", "metalness", "height"].includes(m) ? "gray" : "rgb" });
    signal?.throwIfAborted();
  }
  onProgress(1);
  return out;
}

const LABEL = { baseColor: "color", orm: "roughness-metal", normal: "normal", emissive: "emission", roughness: "roughness", metalness: "metalness", height: "height" };

export async function bakeOps(model, materialId, { name, random, images = {}, labels = LABEL, ...options }) {
  const material = model.materials[materialId];
  const png = await bakeImages(material, { ...options, images });
  const taken = { media: new Set(Object.keys(model.media)), textures: new Set(Object.keys(model.textures)) };
  const ops = [];
  const textures = {};
  for (const [map, bytes] of Object.entries(png)) {
    const title = `${name} · ${labels[map]}`;
    const hash = `sha256-${await sha256(bytes)}`;
    let media = Object.values(model.media).find((x) => x.hash === hash)?.id || ops.find((o) => o.fields.hash === hash)?.id;
    if (!media) {
      media = `md${hash.slice(7, 19)}`;
      ops.push({ op: "media.create", id: media, fields: { mime: "image/png", name: `${title}.png`, size: bytes.length, hash, w: options.size, h: options.size, bytes } });
    }
    const id = newId(ID_PREFIX.texture, taken.textures, random);
    taken.textures.add(id);
    ops.push({ op: "texture.create", id, fields: { ...entryDefaults("texture"), name: title, media, color: MAPS[map].srgb ? "srgb" : "linear", ...(options.mesh ? { wrap: ["clamp", "clamp"] } : {}) } });
    textures[map] = id;
  }
  const id = newId(ID_PREFIX.material, new Set([...Object.keys(model.materials), ...Object.keys(model.nodes), ...Object.keys(model.meshes)]), random);
  const { id: _, ...fields } = bakedMaterial(material, textures, { name, image: (k) => images[k] || null });
  ops.push({ op: "material.create", id, fields });
  return { ops, id, images: png };
}

const PLAIN = { baseColor: ["color"], alpha: ["alpha"], roughness: ["g"], metallic: ["b"], occlusion: ["r"], emissive: ["color"], normal: ["normal"] };
export function needsBake(material) {
  const out = outputNode(material);
  if (!out || out.type !== "output.pbr") return false; // other shading models have no maps in glTF
  const links = graphLinks(material);
  const at = (k) => links.get(`${out.id}.${k}`);
  for (const [k, sockets] of Object.entries(PLAIN)) {
    const from = at(k);
    if (!from) continue;
    const src = material.graph.nodes[from[0]];
    if (src.off || src.type !== (k === "normal" ? "texture.normal" : "texture.image") || !sockets.includes(from[1]) || links.has(`${src.id}.vector`) || (src.in?.projection || "uv") !== "uv") return true;
  }
  // glTF keeps color and opacity in one image, roughness and metal in another
  const differs = (a, b) => at(a) && at(b) && at(a)[0] !== at(b)[0];
  return !!differs("baseColor", "alpha") || !!differs("roughness", "metallic");
}

export async function bakeForExport(model, { scene = null, size = 1024, meshOf = () => null, imagesFor = async () => ({}), rows, whole, png, onProgress = () => {} } = {}) {
  const used = new Map();
  for (const n of Object.values(model.nodes)) if ((!scene || n.scene === scene) && Array.isArray(n.mats)) n.mats.forEach((id, slot) => id && model.materials[id] && used.set(id, [...(used.get(id) || []), [n, slot]]));
  const todo = [...used].filter(([id]) => needsBake(model.materials[id]));
  const baked = [];
  let next = model;
  for (const [id, places] of todo) {
    const material = model.materials[id];
    const plan = bakePlan(material);
    const maps = ["baseColor", "orm", "normal", "emissive"].filter((m) => plan.linked.has(m));
    if (!maps.length) continue;
    // one object with a UV map of its own keeps exactly what it shows; everything else gets a tile
    let mesh = null;
    if (places.length === 1) {
      const m = await meshOf(places[0][0]);
      mesh = m && surface(m, places[0][1]);
      if (mesh && uvOverlap(mesh) > 0.01) mesh = null;
    }
    const images = await imagesFor(model, material);
    const r = await bakeOps(next, id, { name: material.name, maps, size, mesh, seam: mesh ? 0 : 0.12, images, rows, whole, png, onProgress: (p) => onProgress((baked.length + p) / todo.length) });
    const fields = r.ops.at(-1).fields;
    next = apply(next, { op: "batch", ops: r.ops.slice(0, -1) }).model;
    next = { ...next, materials: { ...next.materials, [id]: { ...fields, id } } };
    baked.push({ material: id, name: material.name, size, maps, layout: mesh ? "object" : "tile", view: plan.notes.some((n) => n.code === "view"), moves: plan.notes.some((n) => n.code === "time") });
  }
  return { model: next, baked };
}
