// Decimate modifier (concept 5.2). mode "collapse": meshoptimizer's simplifier (MIT, WebAssembly,
// app/vendor/meshopt/, loaded on first use) with the first UV set as a weighted attribute; materials and UV islands
// become seams it keeps (their property vertices differ, soup.js). preserve: "border" locks open borders. Vertices
// keep their positions (the simplifier collapses edges onto existing vertices). The result is triangles.
// mode "planar": a limited dissolve in our own code (faces flatter than `angle` merge; seams kept with "uv").

import { faceCount } from "../mesh/mesh.js";
import { limitedDissolve } from "../mesh/ops/dissolve.js";
import { clamp } from "./common.js";
import { fromSoup, toSoup, uvLayout } from "./soup.js";
import { loadMeshopt } from "./vendor.js";

/** decimate: { ratio, mode: "collapse" | "planar", angle, preserve: ["border", "uv"] } */
export async function decimate(m, mod) {
  const preserve = Array.isArray(mod.preserve) ? mod.preserve : ["border"];
  if (mod.mode === "planar") {
    const delimit = ["sharp", "material", ...(preserve.includes("uv") ? ["seam"] : [])];
    return { mesh: limitedDissolve(m, null, { angle: clamp(mod.angle, 0, 180, 5), delimit }).mesh };
  }
  const ratio = clamp(mod.ratio, 0, 1, 0.5);
  if (ratio >= 1 || !faceCount(m)) return { mesh: m };
  const simplifier = await loadMeshopt();
  const uvNames = uvLayout([m]);
  const s = toSoup(m, uvNames);
  const npv = s.count;
  const pos = new Float32Array(npv * 3);
  const attrDim = uvNames.length ? 2 : 0;
  const attrs = new Float32Array(npv * attrDim);
  for (let pv = 0; pv < npv; pv++) {
    pos[pv * 3] = s.props[pv * s.numProp];
    pos[pv * 3 + 1] = s.props[pv * s.numProp + 1];
    pos[pv * 3 + 2] = s.props[pv * s.numProp + 2];
    if (attrDim) {
      attrs[pv * 2] = s.props[pv * s.numProp + 5];
      attrs[pv * 2 + 1] = s.props[pv * s.numProp + 6];
    }
  }
  const target = Math.floor((s.tris.length / 3) * ratio) * 3;
  const flags = preserve.includes("border") ? ["LockBorder"] : [];
  const [indices] = attrDim
    ? simplifier.simplifyWithAttributes(s.tris, pos, 3, attrs, attrDim, preserve.includes("uv") ? [1, 1] : [0.25, 0.25], null, target, 1, flags)
    : simplifier.simplify(s.tris, pos, 3, target, 1, flags);
  const mesh = fromSoup({ numProp: s.numProp, props: s.props, tris: indices, vertexOf: s.propVertex }, uvNames);
  return { mesh };
}
