// `ofini world lint` (docs/concepts/world-studio.md §10 ▸ world_lint, §12): findings about a scene with budgets per
// profile, as text, JSON or SARIF. Pure functions of the model; mesh geometry is read from the bodies (or built from
// primitives) without applying modifiers.
import { validate } from "../../app/src/engine/world/validate.js";
import { bodyProblems } from "../../app/src/engine/world/format.js";
import { nodeType } from "../../app/src/engine/world/material/nodes/index.js";
import { sceneList, walk } from "../../app/src/engine/world/tree.js";
import { createCpu } from "../../app/src/engine/world/material/cpu.js";
import { imagesOf, isMoving, lower } from "../../app/src/engine/world/material/graph.js";
import { animatedTargets, cameraCuts, isAnimatable } from "../../app/src/engine/world/evaluate.js";
import { baseMesh } from "./world-model.mjs";

const MiB = 1048576;

/** Budgets per profile: triangles, texture edge, texture memory, draw calls, file size (mesh bodies plus media). */
export const PROFILES = {
  web: { triangles: 200000, textureSize: 2048, textureBytes: 64 * MiB, drawCalls: 100, fileBytes: 10 * MiB, watertight: false },
  print: { triangles: 5000000, textureSize: 8192, textureBytes: 1024 * MiB, drawCalls: Infinity, fileBytes: 200 * MiB, watertight: true },
  realtime: { triangles: 150000, textureSize: 4096, textureBytes: 256 * MiB, drawCalls: 150, fileBytes: 50 * MiB, watertight: false },
};

export const LINT_RULES = {
  schema: { severity: "error", summary: "Schema, references and limits of the document" },
  "mesh-body": { severity: "error", summary: "Mesh bodies that are missing or do not match their hash" },
  "non-manifold": { severity: "warning", summary: "Edges shared by more than two faces (an error with the print profile)" },
  "open-edges": { severity: "note", summary: "Open boundaries: the mesh is not watertight (a warning with the print profile)" },
  "degenerate-faces": { severity: "warning", summary: "Faces without area" },
  "negative-scale": { severity: "warning", summary: "Unapplied negative scale (flips face winding)" },
  "missing-uvs": { severity: "warning", summary: "A textured material on a mesh without UV coordinates" },
  "missing-material": { severity: "note", summary: "Meshes without a material" },
  "huge-texture": { severity: "warning", summary: "Images larger than the profile's texture size" },
  "texture-memory": { severity: "warning", summary: "Decoded textures over the profile's memory budget" },
  "triangle-budget": { severity: "warning", summary: "More triangles than the profile allows" },
  "draw-calls": { severity: "warning", summary: "More draw calls (mesh and material pairs) than the profile allows" },
  "file-size": { severity: "warning", summary: "Mesh bodies and images larger than the profile's file size" },
  "light-no-shadow": { severity: "note", summary: "Directional and spot lights without shadows" },
  "camera-range": { severity: "warning", summary: "Camera clip planes that clip or waste depth precision" },
  "no-camera": { severity: "note", summary: "A scene without a camera" },
  material: { severity: "warning", summary: "Material graphs that ask for something that cannot be shown" },
  animation: { severity: "warning", summary: "Keys that move nothing, keys outside the timeline range, look-at targets, paths and cut cameras that are gone, materials whose loop does not fit the timeline" },
  unused: { severity: "note", summary: "Meshes, materials, textures and images nothing uses" },
};

const edgeKey = (a, b, stride) => (a < b ? a * stride + b : b * stride + a);

/** Edge and face problems of a kernel mesh: { nonManifold, open, degenerate }. */
export function meshProblems(m) {
  let stride = 1;
  for (let i = 0; i < m.corners.length; i++) if (m.corners[i] >= stride) stride = m.corners[i] + 1;
  const count = new Map();
  let degenerate = 0;
  const p = m.positions;
  for (let f = 0; f < m.faceStart.length - 1; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    for (let c = s; c < e; c++) {
      const k = edgeKey(m.corners[c], m.corners[c + 1 < e ? c + 1 : s], stride);
      count.set(k, (count.get(k) || 0) + 1);
    }
    // Newell's normal: the length is twice the face area
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let c = s; c < e; c++) {
      const a = m.corners[c] * 3;
      const b = m.corners[c + 1 < e ? c + 1 : s] * 3;
      nx += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]);
      ny += (p[a + 2] - p[b + 2]) * (p[a] + p[b]);
      nz += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
    }
    if (Math.hypot(nx, ny, nz) < 1e-12) degenerate++;
  }
  let nonManifold = 0;
  let open = 0;
  for (const n of count.values()) {
    if (n > 2) nonManifold++;
    else if (n === 1) open++;
  }
  return { nonManifold, open, degenerate };
}

/** Does a material read the UV map? */
const usesTexture = (mat) =>
  Object.entries(mat?.graph?.nodes || {}).some(([id, n]) => {
    const def = nodeType(n?.type);
    if (!def) return false;
    if (def.inputs.image) return (n.in?.projection || "uv") === "uv" && !mat.graph.links?.some((l) => l[2] === id && l[3] === "vector");
    return Object.entries(def.inputs).some(([k, d]) => d.bind && (n.in?.[k]?.bind || d.def.bind) === "uv" && !mat.graph.links?.some((l) => l[2] === id && l[3] === k)) || (n.type === "input.coords" && mat.graph.links?.some((l) => l[0] === id && l[1] === "uv"));
  });

/**
 * Lints a model.
 * @param {object} model
 * @param {{ rules?: string[], profile?: string }} [o]
 * @returns {{ rule, severity: "error"|"warning"|"note", code, message, id?, path? }[]}
 */
export function lintModel(model, { rules = Object.keys(LINT_RULES), profile = "web" } = {}) {
  const on = new Set(rules);
  const P = PROFILES[profile];
  const out = [];
  const add = (rule, severity, message, extra = {}) => on.has(rule) && out.push({ rule, severity, code: extra.code || rule, message, ...extra });
  const v = validate(model);
  for (const p of v.errors) add("schema", "error", p.message, { code: p.code, path: p.path });
  for (const p of v.warnings) add("schema", "warning", p.message, { code: p.code, path: p.path });
  if (!v.ok) return sort(out);
  for (const p of bodyProblems(model, { hash: false })) add("mesh-body", "error", p.message, { code: p.code, path: p.path });
  const name = (n) => `“${n.name || n.id}”`;

  // geometry per mesh key
  const stats = new Map();
  const statsOf = (n) => {
    const key = n.mesh || (n.prim ? `p:${JSON.stringify(n.prim)}` : `n:${n.id}`);
    if (!stats.has(key)) {
      const m = baseMesh(model, n);
      stats.set(key, m ? { ...meshProblems(m), triangles: m.corners.length - 2 * (m.faceStart.length - 1), uv: !!(m.uvs?.length || m.attrs?.some?.((a) => a.kind === "uv") || n.prim) } : null);
    }
    return stats.get(key);
  };
  const reported = new Set();
  let triangles = 0;
  let drawCalls = 0;
  const usedMeshes = new Set();
  const usedMats = new Set();
  for (const scene of sceneList(model)) {
    walk(model, scene.id, (n) => {
      if (n.render === false || n.visible === false) return false;
      const src = n.type === "instance" ? model.nodes[n.of] : n;
      if (n.type === "instance" && n.of) usedMeshes.add(model.nodes[n.of]?.mesh);
      if (n.mesh) usedMeshes.add(n.mesh);
      for (const mid of n.mats || []) usedMats.add(mid);
      if (src && (src.type === "mesh" || src.type === "shape3d" || src.type === "instance")) {
        const st = statsOf(src);
        if (st) {
          triangles += st.triangles;
          drawCalls += Math.max(1, new Set(n.mats?.length ? n.mats : src.mats || []).size);
          const key = src.mesh || src.id;
          if (!reported.has(key)) {
            reported.add(key);
            if (st.nonManifold) add("non-manifold", P.watertight ? "error" : "warning", `${name(src)} has ${st.nonManifold} non-manifold edge${st.nonManifold === 1 ? "" : "s"}.`, { id: src.id });
            if (st.open) add("open-edges", P.watertight ? "warning" : "note", `${name(src)} is not watertight (${st.open} open edge${st.open === 1 ? "" : "s"}).`, { id: src.id });
            if (st.degenerate) add("degenerate-faces", "warning", `${name(src)} has ${st.degenerate} face${st.degenerate === 1 ? "" : "s"} without area.`, { id: src.id });
          }
          const mats = n.mats?.length ? n.mats : src.mats || [];
          if (!mats.length && src.type === "mesh") add("missing-material", "note", `${name(n)} has no material.`, { id: n.id });
          if (!st.uv && mats.some((id) => usesTexture(model.materials?.[id]))) add("missing-uvs", "warning", `${name(n)} has a textured material but the mesh has no UV coordinates.`, { id: n.id });
        }
        const s = n.xf?.s;
        if (Array.isArray(s) && s[0] * s[1] * s[2] < 0) add("negative-scale", "warning", `${name(n)} has a negative scale; apply it to fix the face winding.`, { id: n.id });
      }
      if (n.type === "light" && (n.light?.kind === "dir" || n.light?.kind === "spot") && n.light?.shadow?.on === false) add("light-no-shadow", "note", `${name(n)} casts no shadows.`, { id: n.id });
      if (n.type === "camera" && n.cam?.kind !== "ortho") {
        const { near, far } = n.cam || {};
        if (typeof near === "number" && typeof far === "number" && (near >= far || far / near > 1e6)) add("camera-range", "warning", `${name(n)} has clip planes ${near} to ${far}${near >= far ? " (near is not before far)" : " (the ratio wastes depth precision)"}.`, { id: n.id });
      }
      return true;
    });
    if (!scene.camera || !model.nodes[scene.camera]) add("no-camera", "note", `The scene “${scene.name || scene.id}” has no camera.`, { id: scene.id, path: `scenes.${scene.id}.camera` });
  }
  if (triangles > P.triangles) add("triangle-budget", "warning", `${triangles.toLocaleString("en-US")} triangles exceed the ${profile} budget of ${P.triangles.toLocaleString("en-US")}.`);
  if (drawCalls > P.drawCalls) add("draw-calls", "warning", `${drawCalls} draw calls exceed the ${profile} budget of ${P.drawCalls}.`);

  if (on.has("animation")) lintAnimation(model, add, name);
  // material graphs: what the viewport would report
  if (on.has("material"))
    for (const [id, m] of Object.entries(model.materials || {})) {
      const known = new Set(v.warnings.filter((w) => w.path?.startsWith(`materials.${id}.`)).map((w) => w.code));
      const image = (t) => (model.media?.[model.textures?.[t]?.media]?.bytes ? { width: 1, height: 1, data: [255, 255, 255, 255] } : null);
      for (const p of lower(createCpu({ count: 1, image }), m).problems) {
        if (known.size && ["unknown-node", "unknown-output", "unknown-input", "type-mismatch"].includes(p.code)) continue; // the schema check says so
        add("material", "warning", `The material “${m.name || id}”: ${p.message}`, { id, path: `materials.${id}.graph.nodes.${p.node}${p.socket ? `.in.${p.socket}` : ""}` });
      }
      const images = imagesOf(m).length;
      if (images > 10) add("material", "warning", `The material “${m.name || id}” reads ${images} images; at most 10 work at once.`, { id, path: `materials.${id}` });
    }

  // textures and size
  let texBytes = 0;
  for (const [id, md] of Object.entries(model.media || {})) {
    if (md.w && md.h) {
      texBytes += Math.round(md.w * md.h * 4 * 1.33);
      if (Math.max(md.w, md.h) > P.textureSize) add("huge-texture", "warning", `The image “${md.name || id}” is ${md.w}×${md.h}; the ${profile} profile allows ${P.textureSize}.`, { id, path: `media.${id}` });
    }
  }
  if (texBytes > P.textureBytes) add("texture-memory", "warning", `Decoded textures need about ${Math.round(texBytes / MiB)} MiB; the ${profile} budget is ${Math.round(P.textureBytes / MiB)} MiB.`);
  const fileBytes = Object.values(model.meshes || {}).reduce((s, m) => s + (m.size || 0), 0) + Object.values(model.media || {}).reduce((s, m) => s + (m.size || m.bytes?.length || 0), 0);
  if (fileBytes > P.fileBytes) add("file-size", "warning", `Meshes and images take ${(fileBytes / MiB).toFixed(1)} MiB; the ${profile} budget is ${Math.round(P.fileBytes / MiB)} MiB.`);

  // unused resources
  if (on.has("unused")) {
    const usedTex = new Set();
    for (const m of Object.values(model.materials || {})) for (const g of Object.values(m.graph?.nodes || {})) for (const val of Object.values(g?.in || {})) if (val && typeof val === "object" && typeof val.tex === "string") usedTex.add(val.tex);
    for (const m of Object.values(model.materials || {})) for (const t of imagesOf(m)) usedTex.add(t);
    for (const n of Object.values(model.nodes || {})) for (const mod of n.mods || []) if (String(mod.texture).startsWith("material:")) usedMats.add(mod.texture.slice(9));
    for (const id of Object.keys(model.meshes || {})) if (!usedMeshes.has(id)) add("unused", "note", `The mesh “${model.meshes[id].name || id}” is not used by any node.`, { id, path: `meshes.${id}` });
    for (const id of Object.keys(model.materials || {})) if (!usedMats.has(id)) add("unused", "note", `The material “${model.materials[id].name || id}” is not used by any node.`, { id, path: `materials.${id}` });
    const mediaUsed = new Set();
    for (const [id, t] of Object.entries(model.textures || {})) if (usedTex.has(id)) mediaUsed.add(t.media);
    for (const e of Object.values(model.envs || {})) if (e.media) mediaUsed.add(e.media);
    for (const id of Object.keys(model.textures || {})) if (!usedTex.has(id)) add("unused", "note", `The texture “${model.textures[id].name || id}” is not used by any material.`, { id, path: `textures.${id}` });
    for (const id of Object.keys(model.media || {})) if (!mediaUsed.has(id)) add("unused", "note", `The image “${model.media[id].name || id}” is not used by any texture.`, { id, path: `media.${id}` });
  }
  return sort(out);
}

function lintAnimation(model, add, name) {
  const { start = 0, end = 4 } = model.timeline || {};
  const maps = { node: "nodes", material: "materials", env: "envs" };
  for (const { kind, id, entry, paths } of animatedTargets(model)) {
    const dead = paths.filter((p) => !isAnimatable(kind, entry, p));
    if (dead.length) add("animation", "warning", `${name(entry)} has keys for ${dead.join(", ")}, which it does not have or which cannot be animated.`, { id, path: `${maps[kind]}.${id}.anim` });
    const late = paths.filter((p) => entry.anim[p].kf.some((k) => k.t < start - 1e-6 || k.t > end + 1e-6));
    if (late.length) add("animation", "note", `${name(entry)} has keys outside the range of the timeline (${start} to ${end} s): ${late.join(", ")}.`, { id, path: `${maps[kind]}.${id}.anim` });
  }
  // a loop of its own that the timeline cuts off jumps when the animation repeats
  for (const [id, m] of Object.entries(model.materials || {})) {
    if (!isMoving(m) || model.timeline?.loop === false) continue;
    for (const [gid, g] of Object.entries(m.graph.nodes)) {
      const n = g.type === "input.time" ? g.in?.length : 0;
      if (n > 0 && Math.abs((end - start) / n - Math.round((end - start) / n)) * n > 1e-3) add("animation", "note", `The material ${name(m)} repeats every ${n} s, which does not fit into the timeline of ${end - start} s: it jumps when the animation starts over. A length of 0 follows the timeline.`, { id, path: `materials.${id}.graph.nodes.${gid}.in.length` });
    }
  }
  for (const n of Object.values(model.nodes)) {
    if (n.track?.target && !model.nodes[n.track.target]) add("animation", "warning", `${name(n)} looks at an object that is gone.`, { id: n.id, path: `nodes.${n.id}.track.target` });
    if (n.track?.path && model.nodes[n.track.path]?.type !== "shape3d") add("animation", "warning", `${name(n)} follows a path that is gone.`, { id: n.id, path: `nodes.${n.id}.track.path` });
  }
  const cuts = new Set(cameraCuts(model).map((c) => c.id));
  (model.timeline?.markers || []).forEach((k, i) => k.camera && !cuts.has(k.id) && add("animation", "warning", `The camera cut at ${k.t} s names a camera that is gone.`, { path: `timeline.markers.${i}` }));
}

const rank = { error: 0, warning: 1, note: 2 };
const sort = (list) => list.sort((a, b) => rank[a.severity] - rank[b.severity] || a.rule.localeCompare(b.rule) || String(a.id || "").localeCompare(String(b.id || "")));

/** SARIF 2.1.0 for CI annotations: runs = [{ file, findings }]. */
export function sarif(runs) {
  const ids = Object.keys(LINT_RULES);
  const rules = ids.map((id) => ({ id, name: id, shortDescription: { text: LINT_RULES[id].summary }, defaultConfiguration: { level: LINT_RULES[id].severity } }));
  const results = [];
  for (const { file, findings } of runs)
    for (const x of findings)
      results.push({
        ruleId: x.rule,
        ruleIndex: ids.indexOf(x.rule),
        level: x.severity,
        message: { text: x.message },
        locations: [{ physicalLocation: { artifactLocation: { uri: file.replace(/\\/g, "/") } }, ...(x.id || x.path ? { logicalLocations: [{ name: x.id || x.path, kind: "element", ...(x.path ? { fullyQualifiedName: x.path } : {}) }] } : {}) }],
        properties: { code: x.code },
      });
  return { $schema: "https://json.schemastore.org/sarif-2.1.0.json", version: "2.1.0", runs: [{ tool: { driver: { name: "ofini world lint", informationUri: "https://github.com/philppplik/open-fini/blob/main/docs/cli.md", rules } }, results }] };
}
