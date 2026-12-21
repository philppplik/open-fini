// Wavefront MTL material libraries, with the PBR extensions (Pr, Pm, Ps, Pc, Pcr, aniso, map_Pr, map_Pm, norm).
// Pure. Used by obj.js.
//
//   parseMtl(text, { report }) → [{ name, pbr, maps: { slot: { file, transform? } }, blend }]
//   writeMtl(materials, { imageFile(map) → file name | null }) → text
//
// Colors (Kd, Ke, Ks) are read and written as linear values, as Blender and most tools do. Roughness comes from `Pr`,
// or from the Phong exponent `Ns` (roughness = sqrt(2 / (Ns + 2))) when `Pr` is missing.
import { finite, round6 } from "./common.js";
import { PBR_DEFAULTS } from "./materials.js";

/** Arguments per texture option (-o, -s and -t take up to three numbers). */
const OPT_ARGS = { "-blendu": 1, "-blendv": 1, "-bm": 1, "-boost": 1, "-cc": 1, "-clamp": 1, "-imfchan": 1, "-mm": 2, "-texres": 1, "-type": 1, "-o": 3, "-s": 3, "-t": 3 };

/** { file, opts } of the arguments of a map_ statement. */
export function parseMapArgs(rest) {
  const tok = rest.trim().split(/\s+/);
  const opts = {};
  let i = 0;
  while (i < tok.length && tok[i].startsWith("-") && OPT_ARGS[tok[i]] !== undefined) {
    const k = tok[i++];
    const vals = [];
    for (let n = 0; n < OPT_ARGS[k] && i < tok.length; n++) {
      if (OPT_ARGS[k] === 3 && n > 0 && !finite(Number(tok[i]))) break;
      vals.push(tok[i++]);
    }
    opts[k] = vals;
  }
  return { file: tok.slice(i).join(" "), opts };
}

const SLOT_OF = {
  map_kd: "baseColor",
  map_ke: "emissive",
  map_pr: "roughness",
  map_pm: "metallic",
  map_bump: "normal",
  bump: "normal",
  norm: "normal",
  map_d: "alpha",
};

/** Parses an MTL library. */
export function parseMtl(text, { report = null, maxMaterials = 4096 } = {}) {
  const out = [];
  let cur = null;
  let ns = null;
  const finish = () => {
    if (!cur) return;
    if (cur.pbr.roughness === undefined) cur.pbr.roughness = ns !== null ? Math.min(1, Math.max(0, Math.sqrt(2 / (Math.max(0, ns) + 2)))) : 0.5;
    if (cur.pbr.metallic === undefined) cur.pbr.metallic = 0;
    out.push(cur);
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const sp = line.search(/\s/);
    const key = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
    const rest = sp < 0 ? "" : line.slice(sp + 1).trim();
    const nums = () => rest.split(/\s+/).map(Number).filter(finite);
    if (key === "newmtl") {
      finish();
      if (out.length >= maxMaterials) break;
      cur = { name: rest.slice(0, 256) || `Material ${out.length + 1}`, pbr: { baseColor: [0.8, 0.8, 0.8, 1] }, maps: {}, blend: "opaque" };
      ns = null;
      continue;
    }
    if (!cur) continue;
    const p = cur.pbr;
    const n = nums();
    switch (key) {
      case "kd":
        if (n.length >= 3) p.baseColor = [n[0], n[1], n[2], p.baseColor[3]];
        break;
      case "ke":
        if (n.length >= 3) p.emissive = n.slice(0, 3);
        break;
      case "d":
        if (n.length) p.baseColor[3] = Math.min(1, Math.max(0, n[0]));
        break;
      case "tr":
        if (n.length) p.baseColor[3] = Math.min(1, Math.max(0, 1 - n[0]));
        break;
      case "ns":
        if (n.length) ns = n[0];
        break;
      case "ni":
        if (n.length && n[0] >= 1) p.ior = n[0];
        break;
      case "pr":
        if (n.length) p.roughness = Math.min(1, Math.max(0, n[0]));
        break;
      case "pm":
        if (n.length) p.metallic = Math.min(1, Math.max(0, n[0]));
        break;
      case "ps":
        if (n.length) p.sheenColor = n.length >= 3 ? n.slice(0, 3) : [n[0], n[0], n[0]];
        break;
      case "pc":
        if (n.length) p.clearcoat = n[0];
        break;
      case "pcr":
        if (n.length) p.clearcoatRoughness = n[0];
        break;
      case "aniso":
        if (n.length) p.anisotropy = n[0];
        break;
      case "anisor":
        if (n.length) p.anisotropyRotation = n[0];
        break;
      default: {
        const slot = SLOT_OF[key];
        if (!slot) break;
        const { file, opts } = parseMapArgs(rest);
        if (!file) break;
        const map = { file };
        const o = (opts["-o"] || []).map(Number);
        const s = (opts["-s"] || []).map(Number);
        if ((o.length && (o[0] || o[1])) || (s.length && (s[0] !== 1 || (s[1] ?? s[0]) !== 1))) map.transform = { offset: [o[0] || 0, o[1] || 0], rotation: 0, scale: [s[0] ?? 1, s[1] ?? s[0] ?? 1] };
        if (slot === "normal" && opts["-bm"]) p.normalScale = Number(opts["-bm"][0]) || 1;
        if (slot === "alpha") {
          report?.drop(`The opacity map of “${cur.name}” was not imported (use the alpha channel of the color map).`);
          break;
        }
        if (key !== "norm" && slot === "normal") report?.note("Bump maps of MTL files are imported as normal maps (what most exporters write).");
        cur.maps[slot] = map;
      }
    }
  }
  finish();
  for (const m of out) if (m.pbr.baseColor[3] < 1) m.blend = "blend";
  return out;
}

const f = (v) => String(round6(v));

/**
 * MTL text for interchange materials. `imageFile(map)` returns the file name of a map's image (written next to the
 * OBJ) or null. Returns { text, problems }.
 */
export function writeMtl(materials, { imageFile = () => null } = {}) {
  const lines = ["# Written by OpenFini", ""];
  const problems = [];
  for (const m of materials) {
    const p = { ...PBR_DEFAULTS, ...(m.pbr || {}) };
    lines.push(`newmtl ${m.mtlName || m.name}`);
    lines.push(`Kd ${p.baseColor.slice(0, 3).map(f).join(" ")}`);
    lines.push(`Ks 0.5 0.5 0.5`);
    lines.push(`Ns ${f(Math.max(0, Math.min(1000, 2 / Math.max(1e-4, p.roughness * p.roughness) - 2)))}`);
    if (p.baseColor[3] < 1) lines.push(`d ${f(p.baseColor[3])}`);
    if (p.emissive.some((x) => x)) lines.push(`Ke ${p.emissive.map((x) => f(x * (p.emissiveStrength || 1))).join(" ")}`);
    if (p.ior !== 1.5) lines.push(`Ni ${f(p.ior)}`);
    lines.push(`Pr ${f(p.roughness)}`, `Pm ${f(m.unlit ? 0 : p.metallic)}`);
    if (p.clearcoat) lines.push(`Pc ${f(p.clearcoat)}`, `Pcr ${f(p.clearcoatRoughness)}`);
    if (p.sheenColor.some((x) => x)) lines.push(`Ps ${p.sheenColor.map(f).join(" ")}`);
    if (p.anisotropy) lines.push(`aniso ${f(p.anisotropy)}`);
    lines.push("illum 2");
    const maps = m.maps || {};
    const mapLine = (key, map, extra = "") => {
      const file = imageFile(map);
      if (!file) return;
      const t = map.transform;
      const opts = [];
      if (t?.offset && (t.offset[0] || t.offset[1])) opts.push(`-o ${f(t.offset[0])} ${f(t.offset[1])}`);
      if (t?.scale && (t.scale[0] !== 1 || t.scale[1] !== 1)) opts.push(`-s ${f(t.scale[0])} ${f(t.scale[1])}`);
      lines.push(`${key} ${[extra, ...opts].filter(Boolean).join(" ")}${extra || opts.length ? " " : ""}${file}`);
    };
    if (maps.baseColor) mapLine("map_Kd", maps.baseColor);
    if (maps.emissive) mapLine("map_Ke", maps.emissive);
    if (maps.normal) mapLine("norm", maps.normal, p.normalScale !== 1 ? `-bm ${f(p.normalScale)}` : "");
    if (maps.metallicRoughness) problems.push(`the packed metal/roughness texture of “${m.name}”`);
    if (maps.occlusion) problems.push(`the occlusion texture of “${m.name}”`);
    for (const k of Object.keys(maps)) if (!["baseColor", "emissive", "normal", "metallicRoughness", "occlusion"].includes(k)) problems.push(`the ${k} texture of “${m.name}”`);
    lines.push("");
  }
  return { text: lines.join("\n"), problems };
}
