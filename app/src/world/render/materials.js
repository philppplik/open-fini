// Materials: a World material entry → a three.js node material (docs/concepts/world-studio.md §7.1, §7.3).
//
// T4 scope: the plain PBR output node only (engine/world/pbr.js reads its constants and a linked base-color texture);
// material graphs compile to TSL in T8. Materials are cached by their parameter key and reference-counted, so equal
// materials share one three.js material and a removed one is disposed when its last user goes.
//
// Public API
//   createMaterialCache(THREE, { texture?: (textureId) → THREE.Texture | null })
//     → { acquire(entry) → material, release(material), size, dispose() }
//   materialOf(THREE, params, map?) → a new MeshStandardNodeMaterial / MeshPhysicalNodeMaterial / MeshBasicNodeMaterial
import { paramsKey, pbrParams } from "../../engine/world/pbr.js";

/** A new three.js material from PBR parameters (engine/world/pbr.js). */
export function materialOf(THREE, p, map = null) {
  const physical = p.transmission > 0 || p.clearcoat > 0 || p.sheen > 0;
  const M = p.model === "unlit" ? THREE.MeshBasicNodeMaterial : physical ? THREE.MeshPhysicalNodeMaterial : THREE.MeshStandardNodeMaterial;
  const m = new M();
  m.color = new THREE.Color(p.baseColor);
  if (map) m.map = map;
  if (p.model !== "unlit") {
    m.metalness = p.metallic;
    m.roughness = p.roughness;
    m.emissive = new THREE.Color(p.emissive);
    m.emissiveIntensity = p.emissiveStrength;
  }
  if (physical) {
    m.ior = p.ior;
    m.transmission = p.transmission;
    m.clearcoat = p.clearcoat;
    m.clearcoatRoughness = p.clearcoatRoughness;
    m.sheen = p.sheen;
  }
  m.side = p.side === "double" ? THREE.DoubleSide : p.side === "back" ? THREE.BackSide : THREE.FrontSide;
  m.opacity = p.alpha;
  m.transparent = p.blend === "blend" || p.blend === "add";
  if (p.blend === "add") m.blending = THREE.AdditiveBlending;
  if (p.blend === "mask") m.alphaTest = p.alphaCutoff;
  m.depthWrite = !m.transparent;
  return m;
}

/** A reference-counted cache of materials keyed by their parameters. */
export function createMaterialCache(THREE, { texture = () => null } = {}) {
  const byKey = new Map(); // key → { material, refs }
  const keyOf = new Map(); // material → key
  return {
    acquire(entry) {
      const p = pbrParams(entry || null);
      const key = paramsKey(p);
      let rec = byKey.get(key);
      if (!rec) {
        rec = { material: materialOf(THREE, p, p.baseColorTexture ? texture(p.baseColorTexture) : null), refs: 0 };
        byKey.set(key, rec);
        keyOf.set(rec.material, key);
      }
      rec.refs++;
      return rec.material;
    },
    release(material) {
      const key = keyOf.get(material);
      const rec = key && byKey.get(key);
      if (!rec) return;
      if (--rec.refs > 0) return;
      byKey.delete(key);
      keyOf.delete(material);
      material.dispose();
    },
    get size() {
      return byKey.size;
    },
    dispose() {
      for (const rec of byKey.values()) rec.material.dispose();
      byKey.clear();
      keyOf.clear();
    },
  };
}
