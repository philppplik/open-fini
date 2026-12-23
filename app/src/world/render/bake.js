// Baking a tile on the GPU (docs/concepts/world-studio.md §7.5): the same maps as engine/world/material/bake.js ▸
// bakeRows, drawn as a flat square that fills the target. The shader is the one of the viewport, so a 2048 pixel tile
// takes a fraction of a second. Everything the square cannot do (the UV map of an object, nodes that depend on the
// camera, images still loading) stays with the CPU.
//
// Public API
//   bakeTile(THREE, renderer, material, { maps, size, from, to, seam }, texture) → Promise<{ rows, cover: null } | null>
import { composeTile, inputsOfMaps, isWide } from "../../engine/world/material/bake.js";
import { constant, graphLinks, lower, outputNode } from "../../engine/world/material/graph.js";
import { nodeType } from "../../engine/world/material/nodes/index.js";
import { accumulate } from "./capture.js";
import { createTsl } from "./tsl.js";

export async function bakeTile(THREE, renderer, material, { maps, size, from = 0, to = size, seam = 0 }, texture) {
  const T = THREE.TSL;
  const out = outputNode(material);
  const def = nodeType(out?.type);
  if (!def || !renderer) return null;
  const links = graphLinks(material);
  const want = inputsOfMaps(maps);
  const linked = want.filter((k) => links.has(`${out.id}.${k}`) && def.inputs[k]);
  const [width, height] = [size, to - from];
  const total = width * height;
  const tsl = createTsl(THREE, { texture });
  const target = new THREE.RenderTarget(width, height, { type: THREE.FloatType, depthBuffer: false, samples: 0 });
  target.texture.generateMipmaps = false;
  const camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10);
  camera.position.z = 3;
  const made = [];
  const saved = { tone: renderer.toneMapping, target: renderer.getRenderTarget() };
  const flipY = !!renderer.backend?.isWebGLBackend;
  try {
    const r = lower(tsl, material, { want: linked, uniform: (_id, _name, _kind, value) => tsl.uniform(value) });
    if (r.problems.length) return null; // the CPU says what is wrong and keeps the rest
    // one drawing per color or direction, and one for every three numbers
    const single = linked.filter((k) => !isWide(k));
    const passes = [...linked.filter(isWide).map((k) => [k])];
    for (let i = 0; i < single.length; i += 3) passes.push(single.slice(i, i + 3));
    const materials = passes.map((keys) => {
      const m = new THREE.MeshBasicNodeMaterial();
      m.toneMapped = false;
      m.blending = THREE.NoBlending;
      const v = keys.map((k) => r.values[k]);
      // colors below 0 are cut off, so directions travel as 0..1
      m.colorNode = keys[0] === "normal" ? T.vec3(T.nodeObject(v[0])).mul(0.5).add(0.5) : isWide(keys[0]) ? T.vec3(T.nodeObject(v[0])) : T.vec3(...[0, 1, 2].map((i) => (v[i] === undefined ? T.float(0) : T.float(T.nodeObject(v[i])))));
      made.push(m);
      return m;
    });
    /** Every wanted input over the square moved by whole tiles. */
    const values = async (dx, dy) => {
      const res = {};
      for (const k of want) {
        const n = isWide(k) ? 3 : 1;
        if (linked.includes(k)) {
          res[k] = new Float32Array(total * n);
          continue;
        }
        const d = def.inputs[k];
        const c = k === "normal" ? [0, 0, 1] : d ? constant(d, out.in?.[k]) : null;
        const v = c ?? (k === "alpha" || k === "occlusion" ? 1 : 0);
        res[k] = Float32Array.from({ length: total * n }, (_, i) => (typeof v === "number" ? v : v[i % n]));
      }
      const [u0, v0, v1] = [dx, dy + from / size, dy + to / size];
      const geometry = new THREE.BufferGeometry();
      const corners = [[u0, v0], [u0, v1], [u0 + 1, v1], [u0 + 1, v0]];
      geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(corners.flatMap(([u, v]) => [u - 0.5, 0.5 - v, 0])), 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(Float32Array.from(corners.flatMap(() => [0, 0, 1])), 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(Float32Array.from(corners.flat()), 2));
      geometry.setIndex([0, 1, 2, 0, 2, 3]);
      made.push(geometry);
      Object.assign(camera, { left: u0 - 0.5, right: u0 + 0.5, top: 0.5 - v0, bottom: 0.5 - v1 });
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      for (let p = 0; p < passes.length; p++) {
        const scene = new THREE.Scene();
        const mesh = new THREE.Mesh(geometry, materials[p]);
        mesh.frustumCulled = false;
        scene.add(mesh);
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, camera);
        const read = renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
        renderer.setRenderTarget(saved.target); // the viewport may draw while the pixels are on their way
        renderer.toneMapping = saved.tone;
        const px = accumulate(new Float32Array(total * 4), await read, flipY, width, height);
        passes[p].forEach((k, c) => {
          const o = res[k];
          if (k === "normal") for (let i = 0; i < total; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = px[i * 4 + j] * 2 - 1;
          else if (isWide(k)) for (let i = 0; i < total; i++) (o[i * 3] = px[i * 4]), (o[i * 3 + 1] = px[i * 4 + 1]), (o[i * 3 + 2] = px[i * 4 + 2]);
          else for (let i = 0; i < total; i++) o[i] = px[i * 4 + c];
        });
      }
      return res;
    };
    const tiles = [await values(0, 0)];
    if (seam > 0) for (const [dx, dy] of [[-1, 0], [0, -1], [-1, -1]]) tiles.push(await values(dx, dy));
    return { rows: composeTile(material, { maps, size, from, to, seam }, tiles), cover: null };
  } finally {
    renderer.setRenderTarget(saved.target);
    renderer.toneMapping = saved.tone;
    for (const m of made) m.dispose();
    target.dispose();
    tsl.dispose();
  }
}
