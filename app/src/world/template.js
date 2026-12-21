// New World documents (File ▸ New in the World Studio). Pure: no DOM; tested in Node.
//
//   starterModel({ starter: "studio" | "empty", title, random, created }) → model (canonical, ready for doc.office)
//
// "studio" is the product-shot starting point of the concept (§19 T5): a ground, a camera looking at the subject,
// three-point lighting (a key spot with shadows, a soft fill area light, a rim spot), an image-based studio light
// (a small HDRI generated here and stored as a Radiance `.hdr` media item, so the document is self-contained) and a
// rounded box with a clay material. "empty" is the model's own empty document (a camera and a key light).
import { emptyDocument, materialDefaults } from "../engine/world/schema.js";
import { apply } from "../engine/world/ops.js";
import { storeModel } from "../engine/world/format.js";
import { writeHdr } from "../engine/world/formats/hdr.js";
import { sha256Sync } from "../engine/world/mesh-body.js";
import { sub, norm, cross } from "./math.js";
import { cameraXf } from "./camera.js";

/**
 * The studio HDRI: a dark gradient room with a large warm key softbox, a cool fill strip and a rim panel (linear RGB).
 * @returns {{ width: number, height: number, data: Float32Array }}
 */
export function studioHdri(width = 128, height = 64) {
  const boxes = [
    { d: [0.55, 0.55, 0.62], size: 0.3, c: [7, 6.6, 6] },
    { d: [-0.85, 0.2, 0.5], size: 0.34, c: [1.4, 1.5, 1.7] },
    { d: [-0.2, 0.5, -0.85], size: 0.22, c: [3, 3, 3.2] },
  ].map((b) => ({ ...b, d: norm(b.d) }));
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const phi = ((x + 0.5) / width) * 2 * Math.PI - Math.PI / 2;
      const theta = ((y + 0.5) / height) * Math.PI;
      const d = [Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)];
      const up = Math.max(0, d[1]);
      const c = d[1] < 0 ? [0.05, 0.05, 0.055] : [0.06 + 0.16 * up, 0.065 + 0.17 * up, 0.075 + 0.2 * up];
      for (const b of boxes) {
        const cos = d[0] * b.d[0] + d[1] * b.d[1] + d[2] * b.d[2];
        const edge = 1 - b.size * b.size;
        if (cos > edge) {
          const k = Math.min(1, (cos - edge) / (b.size * b.size * 0.25));
          for (let i = 0; i < 3; i++) c[i] += b.c[i] * k;
        }
      }
      data.set([c[0], c[1], c[2], 1], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/** A transform at `eye` whose −Z looks at `target` (cameras, spot and area lights). */
export function lookAtXf(eye, target) {
  const back = norm(sub(eye, target));
  let right = norm(cross([0, 1, 0], back));
  if (!right.some((v) => v)) right = [1, 0, 0];
  const up = cross(back, right);
  const xf = cameraXf({ eye, right, up, back });
  return { ...xf, p: eye.slice() };
}

/**
 * A new World model.
 * @param {{ starter?: "studio"|"empty", title?: string, random?: () => number, created?: string|null }} [o]
 */
export function starterModel({ starter = "studio", title = "Untitled world", random = Math.random, created = null } = {}) {
  if (starter !== "studio") return storeModel(emptyDocument({ title, random, created, app: "OpenFini" }));
  let model = emptyDocument({ title, random, created, app: "OpenFini", starter: false });
  const opts = { random };
  const run = (op) => {
    const res = apply(model, op, opts);
    model = res.model;
    return res.ids[0];
  };
  const sceneId = Object.keys(model.scenes)[0];
  const envId = model.scenes[sceneId].env;

  // image-based lighting from the studio HDRI
  const img = studioHdri();
  const bytes = writeHdr(img);
  const media = run({ op: "media.create", fields: { mime: "image/vnd.radiance", name: "studio.hdr", size: bytes.length, hash: `sha256-${sha256Sync(bytes)}`, w: img.width, h: img.height, bytes } });
  run({ op: "env.update", id: envId, set: { name: "Studio", type: "hdri", media, intensity: 0.7, rot: 0, bg: "blur", blur: 0.5 }, unset: ["color"] });

  const material = (name, baseColor, roughness, metallic = 0) => {
    const m = materialDefaults("pbr", { name, baseColor });
    m.graph.nodes.g1.in = { baseColor, metallic, roughness };
    return run({ op: "material.create", fields: m });
  };
  const ground = material("Ground", "#9a9a9e", 0.85);
  const clay = material("Clay", "#d9734e", 0.42);

  const subject = [0, 0.5, 0];
  const node = (type, fields) => run({ op: "node.create", type, scene: sceneId, fields });
  const camera = node("camera", { name: "Camera", xf: lookAtXf([3.4, 2.3, 4.4], [0, 0.45, 0]), cam: { kind: "persp", fov: 35, size: 2, near: 0.1, far: 200, sensor: 36, dof: { on: false, focus: 5.8, fstop: 2.8, target: null } } });
  node("light", { name: "Key light", xf: lookAtXf([3.2, 4.4, 2.4], subject), light: { kind: "spot", color: "#fff4e6", power: 1600, unit: "lm", range: 0, cone: 32, penumbra: 0.45, shadow: { on: true, res: 2048, bias: -0.0001, normalBias: 0.02, soft: 1 } } });
  node("light", { name: "Fill light", xf: lookAtXf([-3.6, 2, 2.6], subject), light: { kind: "area", color: "#e6eeff", power: 160, unit: "lm", size: [2, 2], shadow: { on: false, res: 1024, bias: -0.0001, normalBias: 0.02, soft: 1 } } });
  node("light", { name: "Rim light", xf: lookAtXf([-1.4, 3.4, -3.6], subject), light: { kind: "spot", color: "#ffffff", power: 1100, unit: "lm", range: 0, cone: 28, penumbra: 0.5, shadow: { on: true, res: 1024, bias: -0.0001, normalBias: 0.02, soft: 1 } } });
  node("mesh", { name: "Ground", xf: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, prim: { kind: "plane", size: [12, 12] }, mods: [], mats: [ground], shadow: { cast: false, receive: true } });
  node("mesh", { name: "Rounded box", xf: { p: subject.slice(), r: [0, 28, 0], s: [1, 1, 1], ro: "XYZ" }, prim: { kind: "rounded-box", size: [1, 1, 1], radius: 0.12, segments: 4 }, mods: [], mats: [clay] });
  run({ op: "scene.update", id: sceneId, set: { camera } });
  return storeModel(model);
}
