// Baking: a material graph as images (docs/concepts/world-studio.md §7.5). Pure; the app runs it in the worker pool in
// bands of rows, the CLI and the exports run it directly. The nodes are the ones of the previews (cpu.js).
//
// Two layouts:
//   tile     the square 0..1 of the UV map, as a texture that repeats. Patterns made for the UV map are baked as they
//            are; patterns that follow the object are taken from a flat square of one meter. `seam` crossfades the edges
//            (part of the width), so that a pattern that does not repeat by itself has no visible border.
//   object   the UV map of a mesh: every pixel is calculated at its place on the surface. Exact, but only without
//            overlapping UVs (uvOverlap).
//
// Public API
//   MAPS                          baseColor | roughness | metalness | normal | orm | emissive | height
//   bakePlan(material) → { linked: Set of maps that a node drives, notes: [{ code: "view" | "time" | "model", node? }] }
//                          view: baked as seen straight on; time: the images hold one moment
//   bakeRows(material, { map ids, size, from, to, seam?, mesh?, image?, uv? }) → { rows: { [map]: RGBA bytes }, cover: Uint8Array | null }
//   composeTile(material, options, tiles) / inputsOfMaps(maps) / isWide(input)    for the GPU baker
//   surface(kernelMesh, slot) → { tris, … } for `mesh` (plain typed arrays, can be posted to a worker)
//   uvOverlap(surface) → 0..1     part of the used area that several faces share
//   dilate(data, cover, width, height, by)    fills the gaps around the islands (in place)
//   average(material, input, image?) → the mean of a linked input (what a map that is not baked keeps)
//   bakedMaterial(material, textures, { name }) → an entry whose output node reads the baked images
import { linearToSrgb } from "../tonemap.js";
import { cornerNormals } from "../mesh/normals.js";
import { triangulateFaceLocal } from "../mesh/triangulate.js";
import { BATCH, createCpu } from "./cpu.js";
import { graphLinks, isMoving, lower, outputNode } from "./graph.js";
import { nodeType } from "./nodes/index.js";

export const MAPS = Object.freeze({
  baseColor: { inputs: ["baseColor", "alpha"], srgb: true },
  roughness: { inputs: ["roughness"] },
  metalness: { inputs: ["metallic"] },
  normal: { inputs: ["normal"] },
  orm: { inputs: ["occlusion", "roughness", "metallic"] },
  emissive: { inputs: ["emissive"], srgb: true },
  height: { inputs: ["height"] },
});

/** Colors and directions have three numbers per pixel. */
export const isWide = (input) => input === "baseColor" || input === "emissive" || input === "normal";
export const inputsOfMaps = (maps) => [...new Set(maps.flatMap((m) => MAPS[m].inputs))];

/**
 * The maps of a tile from the values over the square (`tiles[0]`) and, with a seam, over the squares before it: to the
 * left, above, and both. The GPU baker (world/render/bake.js) uses it; bakeRows does the same with fewer samples.
 */
export function composeTile(material, { maps, size, from = 0, to = size, seam = 0 }, tiles) {
  const total = (to - from) * size;
  const v = tiles[0];
  if (seam > 0) {
    const weight = (x) => (x <= 1 - seam ? 0 : ((w) => w * w * (3 - 2 * w))((x - 1 + seam) / seam));
    const across = Float32Array.from({ length: size }, (_, x) => weight((x + 0.5) / size));
    for (const k of Object.keys(v)) {
      const n = isWide(k) ? 3 : 1;
      const [a, b, c, d] = tiles.map((t) => t[k]);
      for (let y = from; y < to; y++) {
        const wy = weight((y + 0.5) / size);
        for (let x = 0; x < size; x++) {
          const wx = across[x];
          if (!wx && !wy) continue;
          for (let i = ((y - from) * size + x) * n, e = i + n; i < e; i++) a[i] = MIX(MIX(a[i], b[i], wx), MIX(c[i], d[i], wx), wy);
        }
      }
    }
  }
  return Object.fromEntries(maps.map((m) => [m, encode(m, v, total, (material.blend || "opaque") === "opaque")]));
}

export function bakePlan(material) {
  const out = outputNode(material);
  const links = graphLinks(material);
  const linked = new Set();
  const notes = [];
  if (!out) return { linked, notes };
  if (out.type !== "output.pbr") notes.push({ code: "model" });
  for (const [id, m] of Object.entries(MAPS)) if (m.inputs.some((k) => links.has(`${out.id}.${k}`))) linked.add(id);
  const seen = new Set();
  const queue = [out.id];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const node = material.graph.nodes[id];
    if (nodeType(node.type)?.view && !node.off) notes.push({ code: "view", node: id });
    if (nodeType(node.type)?.time && isMoving(material)) notes.push({ code: "time", node: id });
    for (const [key, from] of links) if (key.startsWith(`${id}.`)) queue.push(from[0]);
  }
  // keys inside the graph stop too; those of plain values of the output do not concern the images
  if (Object.keys(material.anim || {}).some((p) => seen.has(p.split(".")[0]) && !p.startsWith(`${out.id}.`)) && !notes.some((n) => n.code === "time")) notes.push({ code: "time" });
  return { linked, notes };
}

const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const part = (v, k, i) => {
  const c = Array.isArray(v) ? v[v.length === 1 ? 0 : k] : v;
  return typeof c === "number" ? c : c[i];
};

/** Values of the wanted inputs at `count` samples: Float32Arrays per input (3 per sample for colors and normals). */
function evaluate(material, want, geo, count, detail, image) {
  const res = Object.fromEntries(want.map((k) => [k, new Float32Array(count * (isWide(k) ? 3 : 1))]));
  for (let at = 0; at < count; at += BATCH) {
    const n = Math.min(BATCH, count - at);
    const cut = (v) => (typeof v === "number" ? v : v.subarray(at, at + n));
    const O = createCpu({ count: n, image, detail, geo: Object.fromEntries(Object.entries(geo).map(([k, v]) => [k, Array.isArray(v) ? v.map(cut) : cut(v)])) });
    const r = lower(O, material, { want });
    for (const k of want) {
      const o = res[k];
      const wide = o.length === count * 3 ? 3 : 1;
      const v = r.values[k] ?? (k === "normal" ? [0, 0, 1] : k === "alpha" || k === "occlusion" ? 1 : 0);
      for (let i = 0; i < n; i++) for (let c = 0; c < wide; c++) o[(at + i) * wide + c] = part(v, c, i);
    }
  }
  return res;
}

const MIX = (a, b, t) => a + (b - a) * t;

export function bakeRows(material, { maps, size, from = 0, to = size, seam = 0, mesh = null, image = () => null } = {}) {
  const want = inputsOfMaps(maps);
  const width = size;
  const total = (to - from) * width;
  let values;
  let cover = null;
  if (mesh) {
    const hit = rasterize(mesh, size, from, to);
    cover = hit.cover;
    values = Object.fromEntries(want.map((k) => [k, new Float32Array(total * (isWide(k) ? 3 : 1))]));
    const v = evaluate(material, want, hit.geo, hit.pixels.length, 1 / size, image);
    for (const k of want) {
      const wide = v[k].length / Math.max(1, hit.pixels.length);
      hit.pixels.forEach((p, i) => {
        for (let c = 0; c < wide; c++) values[k][p * wide + c] = v[k][i * wide + c];
      });
    }
  } else {
    const flat = (list) => {
      const n = list.length / 2;
      const u = new Float32Array(n);
      const v = new Float32Array(n);
      for (let i = 0; i < n; i++) (u[i] = list[i * 2]), (v[i] = list[i * 2 + 1]);
      const position = [u.map((x) => x - 0.5), v.map((y) => 0.5 - y), 0];
      return evaluate(material, want, { uv: [u, v], position, positionWorld: position, dPdu: [1, 0, 0], dPdv: [0, -1, 0] }, n, 1 / size, image);
    };
    const uv = [];
    for (let y = from; y < to; y++) for (let x = 0; x < width; x++) uv.push((x + 0.5) / width, (y + 0.5) / size);
    values = flat(uv);
    if (seam > 0) {
      // toward the right and the lower border the pattern turns into the one that comes before the left and upper border
      const blend = (axis) => {
        const pixels = [];
        const list = [];
        const share = [];
        for (let i = 0; i < total; i++) {
          const w = (uv[i * 2 + axis] - (1 - seam)) / seam;
          if (w <= 0) continue;
          pixels.push(i);
          share.push(w * w * (3 - 2 * w));
          list.push(uv[i * 2] - (axis === 0 ? 1 : 0), uv[i * 2 + 1] - (axis === 1 ? 1 : 0));
        }
        return { pixels, list, share };
      };
      const across = blend(0);
      const down = blend(1);
      // the lower band crosses the right one: its pixels need the shifted pattern blended to the right as well
      const second = flat(down.list);
      const corner = { pixels: [], list: [], share: [] };
      down.pixels.forEach((p, k) => {
        const w = (uv[p * 2] - (1 - seam)) / seam;
        if (w > 0) corner.pixels.push(k), corner.share.push(w * w * (3 - 2 * w)), corner.list.push(uv[p * 2] - 1, uv[p * 2 + 1] - 1);
      });
      mixInto(second, corner, flat(corner.list));
      mixInto(values, across, flat(across.list));
      mixInto(values, down, second);
    }
  }
  const rows = Object.fromEntries(maps.map((m) => [m, encode(m, values, total, (material.blend || "opaque") === "opaque")]));
  return { rows, cover };
}
function mixInto(values, { pixels, share }, other) {
  const n = pixels.length;
  if (!n) return;
  for (const k of Object.keys(values)) {
    const wide = other[k].length / n;
    for (let i = 0; i < n; i++) for (let c = 0; c < wide; c++) values[k][pixels[i] * wide + c] = MIX(values[k][pixels[i] * wide + c], other[k][i * wide + c], share[i]);
  }
}

function encode(map, v, total, opaque) {
  const data = new Uint8ClampedArray(total * 4);
  const gray = (src) => {
    for (let i = 0; i < total; i++) (data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = clamp(src[i]) * 255), (data[i * 4 + 3] = 255);
  };
  if (map === "roughness") gray(v.roughness);
  else if (map === "metalness") gray(v.metallic);
  else if (map === "height") gray(v.height);
  else if (map === "orm") for (let i = 0; i < total; i++) (data[i * 4] = clamp(v.occlusion[i]) * 255), (data[i * 4 + 1] = clamp(v.roughness[i]) * 255), (data[i * 4 + 2] = clamp(v.metallic[i]) * 255), (data[i * 4 + 3] = 255);
  else if (map === "normal")
    for (let i = 0; i < total; i++) {
      const [x, y, z] = [v.normal[i * 3], v.normal[i * 3 + 1], v.normal[i * 3 + 2]];
      const l = Math.hypot(x, y, z) || 1;
      data[i * 4] = (x / l) * 127.5 + 127.5;
      data[i * 4 + 1] = (y / l) * 127.5 + 127.5;
      data[i * 4 + 2] = (z / l) * 127.5 + 127.5;
      data[i * 4 + 3] = 255;
    }
  else
    for (let i = 0; i < total; i++) {
      for (let c = 0; c < 3; c++) data[i * 4 + c] = clamp(linearToSrgb(Math.max(0, v[map][i * 3 + c]))) * 255;
      data[i * 4 + 3] = map === "baseColor" && !opaque ? clamp(v.alpha[i]) * 255 : 255;
    }
  return data;
}

// ------------------------------------------------------------------------------------------------ surfaces
export function surface(m, slot = null) {
  const attr = m.attrs?.find?.((a) => a.kind === "uv");
  if (!attr) return null;
  const normals = cornerNormals(m);
  const corners = [];
  for (let f = 0; f < m.faceStart.length - 1; f++) if (slot === null || m.faceMat[f] === slot) for (const c of triangulateFaceLocal(m, f)) corners.push(m.faceStart[f] + c);
  const n = corners.length;
  const [uv, position, normal] = [new Float32Array(n * 2), new Float32Array(n * 3), new Float32Array(n * 3)];
  corners.forEach((c, i) => {
    uv.set([attr.data[c * 2], attr.data[c * 2 + 1]], i * 2);
    position.set(m.positions.subarray(m.corners[c] * 3, m.corners[c] * 3 + 3), i * 3);
    normal.set(normals.subarray(c * 3, c * 3 + 3), i * 3);
  });
  return { uv, position, normal };
}

/** Walks the pixels (centers) of every triangle that lie in the rows from..to. */
function scan({ uv }, size, from, to, fn) {
  for (let t = 0; t < uv.length / 6; t++) {
    const [ax, ay, bx, by, cx, cy] = Array.from({ length: 6 }, (_, k) => uv[t * 6 + k] * size - 0.5);
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (!area || !Number.isFinite(area)) continue;
    const [y0, y1] = [Math.max(from, Math.ceil(Math.min(ay, by, cy))), Math.min(to - 1, Math.floor(Math.max(ay, by, cy)))];
    const [x0, x1] = [Math.max(0, Math.ceil(Math.min(ax, bx, cx))), Math.min(size - 1, Math.floor(Math.max(ax, bx, cx)))];
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const b = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
        const c = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
        if (b >= -1e-6 && c >= -1e-6 && b + c <= 1 + 1e-6) fn(t, (y - from) * size + x, 1 - b - c, b, c);
      }
  }
}

function rasterize(mesh, size, from, to) {
  const total = (to - from) * size;
  const tri = new Int32Array(total).fill(-1);
  const wb = new Float32Array(total);
  const wc = new Float32Array(total);
  scan(mesh, size, from, to, (t, p, a, b, c) => {
    if (tri[p] < 0) (tri[p] = t), (wb[p] = b), (wc[p] = c);
  });
  const pixels = [];
  for (let i = 0; i < total; i++) if (tri[i] >= 0) pixels.push(i);
  const n = pixels.length;
  const three = () => [0, 1, 2].map(() => new Float32Array(n));
  const geo = { uv: [new Float32Array(n), new Float32Array(n)], position: three(), normal: three(), dPdu: three(), dPdv: three() };
  const frames = new Map();
  const frame = (t) => {
    if (!frames.has(t)) {
      const P = (k, c) => mesh.position[t * 9 + k * 3 + c];
      const U = (k, c) => mesh.uv[t * 6 + k * 2 + c];
      const [u1, v1, u2, v2] = [U(1, 0) - U(0, 0), U(1, 1) - U(0, 1), U(2, 0) - U(0, 0), U(2, 1) - U(0, 1)];
      const d = u1 * v2 - u2 * v1 || 1e-12;
      const e = [0, 1, 2].map((c) => [P(1, c) - P(0, c), P(2, c) - P(0, c)]);
      frames.set(t, [e.map(([a, b]) => (a * v2 - b * v1) / d), e.map(([a, b]) => (b * u1 - a * u2) / d)]);
    }
    return frames.get(t);
  };
  pixels.forEach((p, i) => {
    const t = tri[p];
    const w = [1 - wb[p] - wc[p], wb[p], wc[p]];
    for (let c = 0; c < 2; c++) geo.uv[c][i] = w[0] * mesh.uv[t * 6 + c] + w[1] * mesh.uv[t * 6 + 2 + c] + w[2] * mesh.uv[t * 6 + 4 + c];
    const N = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      geo.position[c][i] = w[0] * mesh.position[t * 9 + c] + w[1] * mesh.position[t * 9 + 3 + c] + w[2] * mesh.position[t * 9 + 6 + c];
      N[c] = w[0] * mesh.normal[t * 9 + c] + w[1] * mesh.normal[t * 9 + 3 + c] + w[2] * mesh.normal[t * 9 + 6 + c];
    }
    const l = Math.hypot(...N) || 1;
    const [du, dv] = frame(t);
    for (let c = 0; c < 3; c++) (geo.normal[c][i] = N[c] / l), (geo.dPdu[c][i] = du[c]), (geo.dPdv[c][i] = dv[c]);
  });
  geo.viewDir = geo.normal; // seen straight on: nodes that depend on the camera take that value
  const cover = new Uint8Array(total);
  for (const p of pixels) cover[p] = 1;
  return { pixels, geo, cover };
}

export function uvOverlap(mesh, size = 256) {
  const hits = new Uint16Array(size * size);
  scan(mesh, size, 0, size, (t, p, a, b, c) => {
    if (Math.min(a, b, c) > 1e-3) hits[p]++; // shared edges are no overlap
  });
  let used = 0;
  let twice = 0;
  for (const x of hits) (used += x > 0), (twice += x > 1);
  let outside = 0;
  for (const x of mesh.uv) outside += x < -1e-4 || x > 1 + 1e-4;
  return !used || outside ? 1 : twice / used;
}

export function dilate(data, cover, width, height, by = 8) {
  let ring = [];
  const near = [-1, 1, -width, width];
  const free = (p, d) => {
    const q = p + d;
    return q >= 0 && q < width * height && !((d === -1 && p % width === 0) || (d === 1 && q % width === 0)) ? q : -1;
  };
  const done = Uint8Array.from(cover);
  for (let p = 0; p < done.length; p++) if (done[p]) ring.push(p);
  for (let k = 0; k < by && ring.length; k++) {
    const next = [];
    for (const p of ring)
      for (const d of near) {
        const q = free(p, d);
        if (q < 0 || done[q]) continue;
        done[q] = 1;
        data.copyWithin(q * 4, p * 4, p * 4 + 4);
        next.push(q);
      }
    ring = next;
  }
  return data;
}

// ------------------------------------------------------------------------------------------------ results
export function average(material, input, image) {
  const n = 32;
  const u = Float32Array.from({ length: n * n }, (_, i) => ((i % n) + 0.5) / n);
  const v = Float32Array.from({ length: n * n }, (_, i) => (Math.floor(i / n) + 0.5) / n);
  const position = [u.map((x) => x - 0.5), v.map((y) => 0.5 - y), 0];
  const r = evaluate(material, [input], { uv: [u, v], position, positionWorld: position, dPdu: [1, 0, 0], dPdv: [0, -1, 0] }, n * n, 1 / 256, image)[input];
  const wide = r.length / (n * n);
  const sum = Array(wide).fill(0);
  r.forEach((x, i) => (sum[i % wide] += x / (n * n)));
  return wide === 1 ? Math.round(sum[0] * 1000) / 1000 : sum.map((x) => Math.round(x * 1e4) / 1e4);
}

/** `textures`: { baseColor?, orm?, normal?, emissive? } → texture ids. Inputs that no image covers keep their mean. */
export function bakedMaterial(material, textures, { name = material.name, image } = {}) {
  const out = outputNode(material);
  const inputs = {};
  const links = graphLinks(material);
  const has = new Set(Object.keys(textures).flatMap((m) => MAPS[m].inputs));
  const defs = nodeType("output.pbr").inputs;
  for (const [k, v] of Object.entries(out.in || {})) if (defs[k] && !links.has(`${out.id}.${k}`)) inputs[k] = v;
  for (const key of links.keys()) {
    const k = key.slice(out.id.length + 1);
    if (key.startsWith(`${out.id}.`) && defs[k] && !has.has(k) && k !== "height" && defs[k].type !== "normal") inputs[k] = average(material, k, image);
  }
  const nodes = { g1: { id: "g1", type: "output.pbr", in: inputs } };
  const wires = [];
  const add = (id, type, tex, to) => {
    nodes[id] = { id, type, in: { image: { tex } } };
    for (const [socket, input] of to) wires.push([id, socket, "g1", input]);
  };
  const clear = (material.blend || "opaque") !== "opaque";
  if (textures.baseColor) add("g2", "texture.image", textures.baseColor, [["color", "baseColor"], ...(clear ? [["alpha", "alpha"]] : [])]);
  if (textures.orm) add("g3", "texture.image", textures.orm, [["g", "roughness"], ["b", "metallic"], ...(links.has(`${out.id}.occlusion`) ? [["r", "occlusion"]] : [])]);
  if (textures.normal) add("g4", "texture.normal", textures.normal, [["normal", "normal"]]);
  if (textures.emissive) add("g5", "texture.image", textures.emissive, [["color", "emissive"]]);
  for (const [, , , to] of wires) delete inputs[to];
  if (textures.normal) delete inputs.normal;
  const { id: _id, graph: _g, anim: _a, time: _t, gltfExtensions: _x, ...rest } = material;
  return { ...rest, name, model: "pbr", graph: { nodes, links: wires } };
}
