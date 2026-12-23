// Test page of the GPU render regression suite (gpu.test.js drives it through Playwright). Renders a fixed fixture
// scene with the real adapter on the backend named in the query (?backend=webgpu|webgl2), captures it, optionally
// simulates a device or context loss (?loss=1), or compares the material nodes with the CPU (?materials=1) and reports through window.__result.
import { createViewport } from "../../../app/src/world/render/viewport.js";
import { writeBody } from "../../../app/src/engine/world/mesh-body.js";
import { emptyDocument, materialDefaults } from "../../../app/src/engine/world/schema.js";
import { CUBE } from "../../world/fixtures/cube.js";

const q = new URLSearchParams(location.search);
const errors = [];
addEventListener("error", (e) => errors.push(String(e.message)));
addEventListener("unhandledrejection", (e) => errors.push(String(e.reason?.message || e.reason)));

/** The fixture: a red cube on a gray ground, a sun, a camera, a gradient environment, AgX. */
export function fixture() {
  let k = 0;
  const m = emptyDocument({ starter: false, random: () => (++k * 0.618034) % 1, created: "2026-12-01T00:00:00Z" });
  const s = Object.keys(m.scenes)[0];
  const ground = { positions: Float32Array.of(-3, 0, -3, 3, 0, -3, 3, 0, 3, -3, 0, 3), faceSizes: Uint32Array.of(4), corners: Uint32Array.of(0, 3, 2, 1) };
  m.meshes.m1 = { id: "m1", hash: "sha256-" + "a".repeat(64), body: writeBody(CUBE) };
  m.meshes.m2 = { id: "m2", hash: "sha256-" + "b".repeat(64), body: writeBody(ground) };
  m.materials.mt1 = { id: "mt1", ...materialDefaults("pbr", { baseColor: "#d03030" }) };
  m.materials.mt2 = { id: "mt2", ...materialDefaults("pbr", { baseColor: "#909090" }) };
  const xf = (p, r = [0, 0, 0]) => ({ p, r, s: [1, 1, 1], ro: "XYZ" });
  Object.assign(m.nodes, {
    n1: { id: "n1", type: "mesh", scene: s, parent: null, ord: "a", xf: xf([-0.5, 0, -0.5]), mesh: "m1", mats: ["mt1"] },
    n2: { id: "n2", type: "mesh", scene: s, parent: null, ord: "b", xf: xf([0, 0, 0]), mesh: "m2", mats: ["mt2"] },
    l1: { id: "l1", type: "light", scene: s, parent: null, ord: "c", xf: xf([0, 4, 0], [-60, 30, 0]), light: { kind: "dir", color: "#ffffff", power: 3, unit: "lux", shadow: { on: true, res: 1024, bias: -0.0005, normalBias: 0.02, soft: 1 } } },
    c1: { id: "c1", type: "camera", scene: s, parent: null, ord: "d", xf: xf([2.5, 2, 3.5]), track: { target: "n1", up: [0, 1, 0] }, cam: { kind: "persp", fov: 40, size: 2, near: 0.1, far: 100, sensor: 36, dof: { on: false, focus: 5, fstop: 2.8, target: null } } },
  });
  m.scenes[s].camera = "c1";
  const env = m.scenes[s].env;
  m.envs[env] = { id: env, type: "gradient", stops: [{ at: 0, color: "#202020" }, { at: 1, color: "#8090a0" }], intensity: 1, rot: 0, bg: "env", blur: 0 };
  return { model: m, scene: s };
}

async function run() {
  const canvas = document.querySelector("canvas");
  const { model, scene } = fixture();
  let restored = 0;
  const vp = await createViewport({ canvas, preference: q.get("backend") || "auto", onRestored: () => restored++ });
  window.__viewport = vp; // for manual inspection
  vp.resize(256, 256, 1);
  vp.update(model, scene);
  await vp.frame();
  const shot = await vp.capture({ width: 96, height: 96, samples: 4, passes: ["beauty", "depth", "id"] });
  const result = { backend: vp.backend.kind, info: vp.backend.info(), stats: vp.stats(), beauty: [...shot.beauty], depthCenter: shot.depth[48 * 96 + 48], ids: shot.ids };
  // edits must not leave render targets of replaced pipelines on the graphics card
  const memory = () => vp.backend.renderer.info.memory.textures;
  const held = [];
  for (let i = 0; i < 12; i++) {
    vp.update({ ...model, renders: Object.fromEntries(Object.entries(model.renders || {}).map(([id, r]) => [id, { ...r, tone: i % 2 ? "aces" : "agx" }])) }, scene);
    await vp.frame();
    if (i === 3 || i === 11) held.push(memory());
  }
  result.held = held;
  if (q.get("loss")) {
    await vp.backend.simulateLoss();
    for (let i = 0; i < 100 && !restored; i++) await new Promise((r) => setTimeout(r, 50));
    await vp.frame();
    result.restored = restored;
    result.objectsAfterLoss = vp.stats().objects;
  }
  result.errors = errors;
  window.__result = result;
}

const page = q.get("materials") ? import("./gpu-materials.js").then((m) => m.run(q, errors)) : run();
page.catch((err) => {
  window.__result = { error: String(err?.code || err?.message || err), errors };
});
