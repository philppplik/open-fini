// Output nodes of the material graph (docs/concepts/world-studio.md §7.1): the surface a renderer shades. The inputs of
// output.pbr carry the names and defaults of glTF's metallic-roughness model and its KHR_materials_* extensions
// (engine/world/formats/materials.js), so that a graph of image textures survives a round trip.
import { UNIT, COLOR } from "./common.js";

const F = (def, min, max, o = {}) => ({ type: "float", def, min, max, ...o });
const NORMAL = { type: "normal", def: null };
const SURFACE = {
  baseColor: COLOR("#cccccc"),
  alpha: UNIT(1),
};
const GLOW = { emissive: COLOR("#000000"), emissiveStrength: F(1, 0, 1e6, { soft: 20 }) };

export const OUTPUT = {
  "output.pbr": {
    group: "output",
    inputs: {
      ...SURFACE,
      metallic: UNIT(0),
      roughness: UNIT(0.5),
      normal: NORMAL,
      ...GLOW,
      occlusion: UNIT(1),
      height: { type: "float", def: 0.5, link: true },
      transmission: UNIT(0),
      ior: F(1.5, 1, 3),
      thickness: F(0, 0, 1000, { soft: 1, unit: "m" }),
      attenuationColor: COLOR("#ffffff"),
      attenuationDistance: F(0, 0, 1e6, { soft: 5, unit: "m" }),
      dispersion: F(0, 0, 100, { soft: 1 }),
      specular: UNIT(1),
      specularColor: COLOR("#ffffff"),
      clearcoat: UNIT(0),
      clearcoatRoughness: UNIT(0),
      clearcoatNormal: NORMAL,
      sheenColor: COLOR("#000000"),
      sheenRoughness: UNIT(0),
      iridescence: UNIT(0),
      iridescenceIor: F(1.3, 1, 3),
      iridescenceThickness: { type: "float", def: 1, link: true },
      iridescenceThicknessMin: F(100, 0, 2000, { step: 10, unit: "nm" }),
      iridescenceThicknessMax: F(400, 0, 2000, { step: 10, unit: "nm" }),
      anisotropy: UNIT(0),
      anisotropyRotation: F(0, -6.2832, 6.2832),
      // imported data without a control of its own
      anisotropyDirection: { type: "color", def: null, hidden: true, link: true },
      sheen: { ...UNIT(0), hidden: true },
      normalScale: { ...F(1, -10, 10), hidden: true },
      occlusionStrength: { ...UNIT(1), hidden: true },
      clearcoatNormalScale: { ...F(1, -10, 10), hidden: true },
    },
    outputs: {},
  },
  "output.unlit": { group: "output", inputs: { ...SURFACE }, outputs: {} },
  "output.toon": { group: "output", inputs: { ...SURFACE, steps: { type: "int", static: true, def: 3, min: 2, max: 8 }, normal: NORMAL, ...GLOW }, outputs: {} },
  "output.matcap": { group: "output", inputs: { ...SURFACE, matcap: { type: "image", static: true, def: null }, normal: NORMAL }, outputs: {} },
};
/** The shading model (material.model) of an output node type. */
export const MODEL_OF = { "output.pbr": "pbr", "output.unlit": "unlit", "output.toon": "toon", "output.matcap": "matcap" };
