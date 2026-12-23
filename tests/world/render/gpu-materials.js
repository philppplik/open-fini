// The node library on the GPU against the CPU (gpu.test.js, ?materials=1): every probe of tests/world/material on a
// square that fills the picture, the way bump and normal maps lean, and that sliders do not compile.
import { createViewport } from "../../../app/src/world/render/viewport.js";
import { writeBody } from "../../../app/src/engine/world/mesh-body.js";
import { emptyDocument } from "../../../app/src/engine/world/schema.js";
import { createCpu } from "../../../app/src/engine/world/material/cpu.js";
import { lower } from "../../../app/src/engine/world/material/graph.js";
import { evaluateAt } from "../../../app/src/engine/world/evaluate.js";
import { linearToSrgb } from "../../../app/src/engine/world/tonemap.js";
import { PRESETS, presetMaterial } from "../../../app/src/engine/world/material/presets.js";
import { bakeRows } from "../../../app/src/engine/world/material/bake.js";
import { probes } from "../material/fixtures.js";

const S = 32;
const quad = { positions: Float32Array.of(-0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5), faceSizes: Uint32Array.of(4), corners: Uint32Array.of(0, 1, 2, 3), uvs: [{ name: "UVMap", data: Float32Array.of(0, 0, 0, 1, 1, 1, 1, 0) }] };

function scene(material, { light = null } = {}) {
  const m = emptyDocument({ starter: false, created: "2026-12-01T00:00:00Z" });
  const s = Object.keys(m.scenes)[0];
  m.meshes.m1 = { id: "m1", hash: "sha256-" + "c".repeat(64), body: writeBody(quad) };
  m.materials.mat = { ...material, id: "mat" };
  const xf = (p, r = [0, 0, 0]) => ({ p, r, s: [1, 1, 1], ro: "XYZ" });
  m.nodes.n1 = { id: "n1", type: "mesh", scene: s, parent: null, ord: "a", xf: xf([0, 0, 0]), mesh: "m1", mats: ["mat"] };
  m.nodes.c1 = { id: "c1", type: "camera", scene: s, parent: null, ord: "b", xf: xf([0, 0, 3]), cam: { kind: "ortho", size: 1, fov: 40, near: 0.1, far: 10 } };
  if (light) m.nodes.l1 = { id: "l1", type: "light", scene: s, parent: null, ord: "c", xf: xf([0, 0, 3], light), light: { kind: "dir", color: "#ffffff", power: 2, unit: "lux", shadow: { on: false } } };
  m.scenes[s].camera = "c1";
  const env = m.scenes[s].env;
  m.envs[env] = { id: env, type: "color", color: "#000000", intensity: light ? 0 : 1, rot: 0, bg: "color", blur: 0 };
  return { model: m, scene: s };
}

export async function run(q, errors) {
  const canvas = document.querySelector("canvas");
  const vp = await createViewport({ canvas, preference: q.get("backend") || "auto" });
  window.__viewport = vp;
  vp.resize(64, 64, 1);
  const shoot = async (material, o) => {
    const d = scene(material, o);
    vp.update(d.model, d.scene);
    const shot = await vp.capture({ width: S, height: S, samples: 1, tone: "none", exposure: 0 });
    return shot.beauty;
  };
  const uv = [new Float32Array(S * S), new Float32Array(S * S)];
  for (let i = 0; i < S * S; i++) (uv[0][i] = ((i % S) + 0.5) / S), (uv[1][i] = (Math.floor(i / S) + 0.5) / S);
  const geo = { uv, position: [uv[0].map((x) => x - 0.5), uv[1].map((y) => 0.5 - y), 0.5] };
  const report = [];
  for (const [name, m] of probes()) {
    const t0 = performance.now();
    const got = await shoot(m);
    const ms = performance.now() - t0;
    const want = lower(createCpu({ count: S * S, geo }), m).values.baseColor;
    let sum = 0;
    let bad = 0;
    for (let i = 0; i < S * S; i++)
      for (let k = 0; k < 3; k++) {
        const c = want[want.length === 1 ? 0 : k];
        const w = Math.round(255 * Math.min(1, Math.max(0, linearToSrgb(Math.max(0, typeof c === "number" ? c : c[i])))));
        const d = Math.abs(w - got[i * 4 + k]);
        sum += d;
        if (d > 12) bad++;
      }
    report.push({ name, varies: got.some((v, i) => i % 4 < 3 && Math.abs(v - got[i % 4]) > 8), mean: sum / (S * S * 3), bad: bad / (S * S * 3), ms: Math.round(ms), problems: vp.problems().mat || [] });
  }

  // lit from the right: a surface that leans to the right is brighter
  const brightness = (px) => px.reduce((a, v, i) => (i % 4 < 3 ? a + v : a), 0) / (S * S * 3);
  const slope = (axis, strength) => ({ name: "slope", model: "pbr", side: "front", blend: "opaque", graph: { nodes: { uv: { id: "uv", type: "input.coords", in: {} }, s: { id: "s", type: "vector.separate", in: {} }, b: { id: "b", type: "normal.bump", in: { strength, distance: 0.5 } }, o: { id: "o", type: "output.pbr", in: { roughness: 1 } } }, links: [["uv", "uv", "s", "vector"], ["s", axis, "b", "height"], ["b", "normal", "o", "normal"]] } });
  const flat = { name: "flat", model: "pbr", side: "front", blend: "opaque", graph: { nodes: { o: { id: "o", type: "output.pbr", in: { roughness: 1 } } }, links: [] } };
  const right = { light: [0, 45, 0] };
  const above = { light: [-45, 0, 0] };
  const lean = {
    flat: brightness(await shoot(flat, right)),
    risesRight: brightness(await shoot(slope("x", 1), right)),
    fallsRight: brightness(await shoot(slope("x", -1), right)),
    risesDown: brightness(await shoot(slope("y", 1), above)),
    risesUp: brightness(await shoot(slope("y", -1), above)),
  };

  // a slider: same material object, no compilation
  const a = structuredClone(PRESETS.find((p) => p.id === "wood").material);
  const d = scene(a, right);
  vp.update(d.model, d.scene);
  await vp.capture({ width: S, height: S, samples: 1 });
  const before = vp.stats().compiled;
  const first = (await vp.capture({ width: S, height: S, samples: 1 })).beauty;
  const next = structuredClone(d.model.materials.mat);
  next.graph.nodes.g2.in = { light: "#00ff00", rings: 20 };
  const model = { ...d.model, materials: { mat: next } };
  vp.update(model, d.scene);
  const second = (await vp.capture({ width: S, height: S, samples: 1 })).beauty;
  const slider = { compiled: vp.stats().compiled - before, changed: first.some((v, i) => v !== second[i]) };

  // a second of a moving material with animated constants: how much is built, and how long a frame takes
  const moves = { ...presetMaterial("lavaflow", "lavaflow"), id: "mat" };
  const outId = Object.values(moves.graph.nodes).find((n) => n.type === "output.pbr").id;
  moves.anim = { [`${outId}.in.clearcoat`]: { kf: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }, "g2.in.scale": { kf: [{ t: 0, v: 3 }, { t: 1, v: 5 }] } };
  const mv = scene(moves, right);
  mv.model.materials.mat = moves;
  vp.update(evaluateAt(mv.model, 0), mv.scene);
  await vp.capture({ width: S, height: S, samples: 1 });
  vp.frame();
  const built = vp.stats().compiled;
  const still = (await vp.capture({ width: S, height: S, samples: 1 })).beauty;
  const times = [];
  for (let f = 1; f <= 60; f++) {
    await new Promise(requestAnimationFrame);
    const t0 = performance.now();
    vp.update(evaluateAt(mv.model, f / 60), mv.scene, { moving: true });
    vp.frame();
    times.push(performance.now() - t0);
  }
  const later = (await vp.capture({ width: S, height: S, samples: 1 })).beauty;
  times.sort((x, y) => x - y);
  const playing = { compiled: vp.stats().compiled - built, median: times[30], worst: times[59], changed: still.some((v, i) => v !== later[i]) };

  const presets = [];
  for (const p of PRESETS) {
    const t0 = performance.now();
    const px = await shoot(p.material, right);
    presets.push({ id: p.id, ms: Math.round(performance.now() - t0), light: brightness(px), problems: vp.problems().mat || [] });
  }
  // baked tiles: the shader against the CPU (engine/world/material/bake.js)
  const bakes = [];
  for (const id of ["tiles", "stone", "rust", "wood"]) {
    const material = { ...presetMaterial(id, id), id: "mat" };
    const o = { maps: ["baseColor", "orm", "normal"], size: 384, seam: 0.12 };
    const gpu = await vp.bake(material, o);
    const cpu = bakeRows(material, o);
    bakes.push({ id, ...Object.fromEntries(o.maps.map((k) => [k, gpu ? gpu.rows[k].reduce((a, v, i) => a + Math.abs(v - cpu.rows[k][i]), 0) / gpu.rows[k].length : Infinity])) });
  }
  window.__result = { backend: vp.backend.kind, report, lean, slider, playing, presets, bakes, errors };
}
