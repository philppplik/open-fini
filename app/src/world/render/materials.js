// Materials: a World material entry → a three.js node material (docs/concepts/world-studio.md §7.1, §7.3).
//
// The graph is lowered to a TSL expression per linked input of its output node (tsl.js); unlinked inputs become plain
// material properties, and unlinked constants inside the graph become uniforms. So a slider changes a number and never
// compiles; only a change of the structure (a link, a node, a kind of noise, a feature such as clearcoat switched on)
// makes a new material. What a graph asks for and cannot be shown is reported in `problems`, and the input keeps its
// constant: a material is never a black hole.
//
// Animation changes only uniforms: time (a Time node) and animated constants never compile. An animated input counts as
// used from the start, so that a coat fading in from 0 does not make another shader on the way.
//
// Materials are cached per entry id and reference-counted; one is disposed when its last user goes.
//
// Public API
//   createMaterialCache(THREE, { texture?: (textureId) → THREE.Texture | null })
//     → { acquire(entry) → material, release(material), problems() → { [materialId]: problem[] }, size, compiled,
//         forget(test) (entries for which `test(entry)` holds are built again at the next acquire), dispose() }
//   MAX_TEXTURES  image and lookup textures one material may read (the rest of the 16 units belongs to lights)
import { t } from "../../i18n/index.js";
import { constant, eachConstant, hasKeys, imagesOf, lower, outputNode, structureKey, timeOf } from "../../engine/world/material/graph.js";
import { nodeType } from "../../engine/world/material/nodes/index.js";
import { createTsl, rampTexture, setUniform } from "./tsl.js";

export const MAX_TEXTURES = 10;
const NO_MATERIAL = { id: "", name: "", model: "pbr", graph: { nodes: { g1: { id: "g1", type: "output.pbr", in: { baseColor: "#cccccc", roughness: 0.5 } } }, links: [] } };

// input of output.pbr → [node slot, property] for inputs that need MeshPhysicalNodeMaterial
const PHYSICAL = {
  transmission: ["transmissionNode", "transmission"],
  thickness: ["thicknessNode", "thickness"],
  dispersion: ["dispersionNode", "dispersion"],
  specular: ["specularIntensityNode", "specularIntensity"],
  clearcoat: ["clearcoatNode", "clearcoat"],
  clearcoatRoughness: ["clearcoatRoughnessNode", "clearcoatRoughness"],
  sheenRoughness: ["sheenRoughnessNode", "sheenRoughness"],
  iridescence: ["iridescenceNode", "iridescence"],
  iridescenceIor: ["iridescenceIORNode", "iridescenceIOR"],
  ior: ["iorNode", "ior"],
};
const PHYSICAL_COLORS = { specularColor: "specularColorNode", attenuationColor: "attenuationColorNode" };
const black = (c) => c[0] === 0 && c[1] === 0 && c[2] === 0;

/** Every input of the output node: `set(name)` says whether it has a link, `v[name]` is its constant. */
function outputState(entry) {
  const out = outputNode(entry);
  const def = nodeType(out?.type) || nodeType("output.pbr");
  const v = {};
  for (const [k, d] of Object.entries(def.inputs)) v[k] = constant(d, out?.in?.[k]);
  const linked = new Set();
  for (const l of entry.graph?.links || []) if (l[2] === out?.id) linked.add(l[3]);
  return { type: out?.type, v, on: (k) => linked.has(k), keyed: (k) => hasKeys(entry, out?.id, k), raw: out?.in || {} };
}

/** Which optional features of the surface are on; switching one makes another shader. */
function features({ type, v, on: links, keyed }) {
  if (type !== "output.pbr") return {};
  const on = (k) => links(k) || keyed(k);
  return {
    sheen: on("sheenColor") || !black(v.sheenColor) || v.sheen > 0,
    clearcoat: on("clearcoat") || v.clearcoat > 0,
    transmission: on("transmission") || v.transmission > 0,
    iridescence: on("iridescence") || v.iridescence > 0,
    anisotropy: on("anisotropy") || v.anisotropy > 0,
    dispersion: on("dispersion") || v.dispersion > 0,
    reflectance: on("specular") || on("specularColor") || on("ior") || v.specular !== 1 || v.ior !== 1.5 || v.specularColor.some((x) => x !== 1),
  };
}

const settingsKey = (e) => JSON.stringify([e.side || "front", e.blend || "opaque", e.blend === "mask"]);

/** Sets the plain properties of a material from the constants of the output node (no compilation). */
function setConstants(THREE, m, entry, state, uniforms) {
  const { type, v, raw } = state;
  const color = (c, value) => c.setRGB(value[0], value[1], value[2]);
  color(m.color, v.baseColor);
  m.opacity = state.on("alpha") ? 1 : v.alpha;
  if (entry.blend === "mask") m.alphaTest = Math.max(1e-4, entry.alphaCutoff ?? 0.5);
  if (type === "output.unlit" || type === "output.matcap") return;
  if (state.on("emissive") || state.on("emissiveStrength")) {
    uniforms.emissive?.value.fromArray(v.emissive);
    if (uniforms.emissiveStrength) uniforms.emissiveStrength.value = v.emissiveStrength;
  } else {
    color(m.emissive, v.emissive);
    m.emissiveIntensity = v.emissiveStrength;
  }
  if (type === "output.toon") return;
  m.metalness = v.metallic;
  m.roughness = v.roughness;
  if (uniforms.occlusionStrength) uniforms.occlusionStrength.value = v.occlusionStrength;
  if (!m.isMeshPhysicalNodeMaterial) return;
  // an animated one is a uniform already; its property would switch the feature on and off
  for (const [k, [, prop]] of Object.entries(PHYSICAL)) if (!uniforms.live?.[k]) m[prop] = v[k];
  color(m.specularColor, v.specularColor);
  color(m.attenuationColor, v.attenuationColor);
  m.attenuationDistance = v.attenuationDistance > 0 ? v.attenuationDistance : Infinity;
  const plain = raw.sheenColor === undefined && !state.on("sheenColor") && !state.keyed("sheenColor");
  m.sheen = plain ? v.sheen : 1;
  color(m.sheenColor, plain ? [1, 1, 1] : v.sheenColor);
  m.iridescenceThicknessMinimum = v.iridescenceThicknessMin;
  m.iridescenceThicknessMaximum = v.iridescenceThicknessMax;
  m.anisotropy = state.on("anisotropy") || state.keyed("anisotropy") ? 1 : v.anisotropy;
  m.anisotropyRotation = v.anisotropyRotation;
}

/** Builds a new material. → { material, uniforms, own (output uniforms), tsl, problems } */
function build(THREE, entry, texture) {
  const T = THREE.TSL;
  const state = outputState(entry);
  const { type, on } = state;
  const has = features(state);
  const physical = Object.values(has).some(Boolean);
  const M = { "output.unlit": THREE.MeshBasicNodeMaterial, "output.toon": THREE.MeshToonNodeMaterial, "output.matcap": THREE.MeshMatcapNodeMaterial }[type] || (physical ? THREE.MeshPhysicalNodeMaterial : THREE.MeshStandardNodeMaterial);
  const m = new M();
  const tsl = createTsl(THREE, { texture });
  const uniforms = new Map();
  const own = {};
  const names = Object.keys(nodeType(type)?.inputs || {}).filter((k) => on(k));
  const outId = outputNode(entry)?.id;
  let r = { values: {}, linked: new Set(), problems: [] };
  const images = imagesOf(entry);
  if (images.length > MAX_TEXTURES) r.problems = [{ node: outId, code: "too-many-textures", message: t("The material reads {n} images; at most {max} work at once. Bake it, or combine images.", { n: images.length, max: MAX_TEXTURES }) }];
  else {
    try {
      r = lower(tsl, entry, {
        want: names,
        uniform(id, name, kind, value) {
          const u = tsl.uniform(value);
          uniforms.set(`${id}.${name}`, u);
          return u;
        },
      });
    } catch (e) {
      r.problems = [{ node: outId, code: "compile", message: t("The material could not be compiled: {message}", { message: e.message }) }];
    }
  }
  const val = (k) => (r.linked.has(k) ? r.values[k] : null);
  const put = (slot, k) => {
    if (val(k)) m[slot] = T.nodeObject(val(k));
  };
  put("colorNode", "baseColor");
  put("opacityNode", "alpha");
  put("normalNode", "normal");
  if (type === "output.matcap") {
    const map = state.v.matcap ? texture(state.v.matcap) : null;
    if (map) m.matcap = map;
    else r.problems.push({ node: outId, socket: "matcap", code: "no-image", message: t("Choose an image for the lighting (matcap).") });
  } else if (type !== "output.unlit") {
    if (r.linked.has("emissive") || r.linked.has("emissiveStrength")) {
      own.emissive = val("emissive") ? null : T.uniform(new THREE.Vector3());
      own.emissiveStrength = val("emissiveStrength") ? null : T.uniform(1);
      m.emissiveNode = T.mul(val("emissive") || own.emissive, val("emissiveStrength") || own.emissiveStrength);
    }
  }
  if (type === "output.toon") {
    const n = state.v.steps;
    const map = new THREE.DataTexture(Uint8Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 255 : 255 * (0.25 + (0.75 * Math.floor(i / 4)) / (n - 1)))), n, 1, THREE.RGBAFormat);
    map.minFilter = map.magFilter = THREE.NearestFilter;
    map.needsUpdate = true;
    m.gradientMap = map;
  }
  if (type === "output.pbr") {
    put("metalnessNode", "metallic");
    put("roughnessNode", "roughness");
    if (val("occlusion")) {
      own.occlusionStrength = T.uniform(1);
      m.aoNode = T.mix(T.float(1), val("occlusion"), own.occlusionStrength);
    }
  }
  if (m.isMeshPhysicalNodeMaterial) {
    // animated values are uniforms of their own: three.js builds another shader when a plain one leaves 0
    const live = (slot, k) => {
      if (val(k)) return put(slot, k);
      if (!state.keyed(k)) return;
      own.live ||= {};
      m[slot] = own.live[k] = tsl.uniform(state.v[k]);
    };
    for (const [k, [slot]] of Object.entries(PHYSICAL)) live(slot, k);
    for (const [k, slot] of Object.entries(PHYSICAL_COLORS)) live(slot, k);
    live("sheenNode", "sheenColor");
    if (val("clearcoat") || has.clearcoat) put("clearcoatNormalNode", "clearcoatNormal");
    if (val("iridescenceThickness")) {
      const [a, b] = [T.uniform(100), T.uniform(400)];
      own.range = [a, b];
      m.iridescenceThicknessNode = T.mix(a, b, val("iridescenceThickness"));
    }
    if (val("anisotropy") || val("anisotropyDirection") || state.keyed("anisotropy")) {
      const dir = val("anisotropyDirection");
      const turn = T.uniform(0);
      own.turn = turn;
      const d = dir ? T.vec2(dir.x, dir.y).mul(2).sub(1) : T.vec2(1, 0);
      const strength = val("anisotropy") || (own.anisotropy = T.uniform(1));
      m.anisotropyNode = T.vec2(d.x.mul(T.cos(turn)).sub(d.y.mul(T.sin(turn))), d.x.mul(T.sin(turn)).add(d.y.mul(T.cos(turn)))).mul(strength);
    }
  }
  m.name = entry.name || "";
  m.side = entry.side === "double" ? THREE.DoubleSide : entry.side === "back" ? THREE.BackSide : THREE.FrontSide;
  m.transparent = entry.blend === "blend" || entry.blend === "add";
  if (entry.blend === "add") m.blending = THREE.AdditiveBlending;
  m.depthWrite = !m.transparent;
  setConstants(THREE, m, entry, state, own);
  setExtras(own, state);
  return { material: m, uniforms, own, tsl, problems: r.problems };
}
function setExtras(own, { v }) {
  for (const [k, u] of Object.entries(own.live || {})) setUniform(u, v[k]);
  if (own.range) [own.range[0].value, own.range[1].value] = [v.iridescenceThicknessMin, v.iridescenceThicknessMax];
  if (own.turn) own.turn.value = v.anisotropyRotation;
  if (own.anisotropy) own.anisotropy.value = v.anisotropy;
}

/** A reference-counted cache of the materials of a model. */
export function createMaterialCache(THREE, { texture = () => null } = {}) {
  const byId = new Map(); // entry id → the current record
  const byMaterial = new Map(); // material → record
  let compiled = 0;

  const keyOf = (entry) => {
    const state = outputState(entry);
    return [structureKey(entry), settingsKey(entry), JSON.stringify([features(state), state.v.steps || 0]), imagesOf(entry).map((id) => texture(id)?.uuid || "-").join()].join("|");
  };
  const drop = (rec) => {
    byMaterial.delete(rec.material);
    if (byId.get(rec.id) === rec) byId.delete(rec.id);
    rec.material.gradientMap?.dispose();
    rec.material.dispose();
    rec.tsl.dispose();
  };
  const FIELDS = ["graph", "side", "blend", "alphaCutoff", "anim"];
  /** Only the time went on: nothing else to compare. */
  const later = (rec, entry) => {
    if (!FIELDS.every((k) => rec.entry[k] === entry[k])) return false;
    rec.entry = entry;
    const u = rec.uniforms.get(".time");
    if (u) setUniform(u, timeOf(entry));
    return true;
  };
  /** The same structure: only numbers, colors and gradients changed. */
  const update = (rec, entry) => {
    rec.entry = entry;
    eachConstant(entry, (id, name, type, value) => {
      const key = `${id}.${name}`;
      if (type === "gradient") {
        const lut = rec.tsl.luts.find((l) => l.key === key);
        if (lut && lut.gradient !== value) rampTexture(THREE, (lut.gradient = value), lut.texture);
        return;
      }
      const u = rec.uniforms.get(key);
      if (u) setUniform(u, value);
    });
    const state = outputState(entry);
    setConstants(THREE, rec.material, entry, state, rec.own);
    setExtras(rec.own, state);
  };

  return {
    acquire(input) {
      const entry = input || NO_MATERIAL;
      const id = entry.id || "";
      let rec = byId.get(id);
      if (!rec || (rec.entry !== entry && !later(rec, entry))) {
        const key = keyOf(entry);
        if (rec?.key === key) update(rec, entry);
        else {
          compiled++;
          rec = { id, key, entry, refs: 0, ...build(THREE, entry, texture) };
          byId.set(id, rec);
          byMaterial.set(rec.material, rec);
        }
      }
      rec.refs++;
      return rec.material;
    },
    release(material) {
      const rec = byMaterial.get(material);
      if (rec && --rec.refs <= 0) drop(rec);
    },
    forget(test) {
      for (const [id, rec] of byId) if (test(rec.entry)) byId.delete(id);
    },
    problems() {
      const out = {};
      for (const [id, rec] of byId) if (rec.problems.length) out[id] = rec.problems;
      return out;
    },
    get size() {
      return byMaterial.size;
    },
    get compiled() {
      return compiled;
    },
    dispose() {
      for (const rec of [...byMaterial.values()]) drop(rec);
    },
  };
}
