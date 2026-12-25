// Technical shapes in exact millimeters: gears with involute teeth, flanges, bolts, rulers and protractors.
import { N_, tr } from "../../_shared/text.js";
import { circle, f, group, line, path, polar, poly, svg, text } from "../../_shared/svg.js";
import {} from "../../_shared/tools.js";

const RAD = Math.PI / 180;

/** Radii and tooth angles of a spur gear. */
export function gearSize({ module: m, teeth: z, angle, inner }) {
  const pitch = (m * z) / 2;
  const base = pitch * Math.cos(angle * RAD);
  return inner ? { pitch, base, tip: pitch - m, root: pitch + 1.25 * m } : { pitch, base, tip: pitch + m, root: pitch - 1.25 * m };
}

const inv = (a) => Math.tan(a) - a;
/** Half the angle a tooth covers at radius r. */
export function halfTooth({ module: m, teeth: z, angle, play = 0 }, r) {
  const pitch = (m * z) / 2;
  const base = pitch * Math.cos(angle * RAD);
  const at = Math.acos(Math.min(1, base / Math.max(r, base)));
  return Math.PI / (2 * z) - play / (2 * pitch) + inv(angle * RAD) - inv(at);
}

/** Outline of a gear: involute flanks from the base circle to the tip, straight below it. */
export function gear(g, cx, cy) {
  const s = gearSize(g);
  const lo = Math.max(s.root, s.base);
  const flank = Array.from({ length: 10 }, (_, i) => lo + ((s.tip - lo) * i) / 9);
  const pts = [];
  for (let k = 0; k < g.teeth; k++) {
    const mid = (k * 2 * Math.PI) / g.teeth - Math.PI / 2;
    const up = flank.map((r) => [r, -halfTooth(g, r)]);
    const tooth = [[s.root, up[0][1]], ...up, ...up.slice().reverse().map(([r, a]) => [r, -a]), [s.root, -up[0][1]]];
    pts.push(...tooth.map(([r, a]) => polar(cx, cy, r, mid + a)));
  }
  return pts;
}

/** Head width across flats and height of ISO hexagon bolts, thickness of the nut, thread pitch (coarse). */
export const BOLTS = { 3: [5.5, 2, 2.4, 0.5], 4: [7, 2.8, 3.2, 0.7], 5: [8, 3.5, 4.7, 0.8], 6: [10, 4, 5.2, 1], 8: [13, 5.3, 6.8, 1.25], 10: [16, 6.4, 8.4, 1.5], 12: [18, 7.5, 10.8, 1.75], 16: [24, 10, 14.8, 2], 20: [30, 12.5, 18, 2.5] };

const hole = (cx, cy, r) => (r > 0 ? circle(cx, cy, r) : "");
const DRAW = {
  gear(v) {
    const g = { module: v.module, teeth: Math.round(v.teeth), angle: Number(v.angle), play: v.play };
    const s = gearSize(g);
    if (v.bore / 2 >= s.root - 0.5) throw new Error(tr("The hole is too large for this gear."));
    const c = s.tip + 2;
    const size = c * 2;
    const notes = [{ kind: "ok", text: tr("Outside {tip} mm, pitch circle {pitch} mm. Gears turn together when their module is the same; put their centers {sum} mm plus half the pitch circle of the other gear apart.", { tip: f(s.tip * 2), pitch: f(s.pitch * 2), sum: f(s.pitch) }) }];
    if (g.teeth < (g.angle >= 25 ? 12 : 17)) notes.push({ kind: "warning", text: tr("With so few teeth the gears can jam. Use at least {n} teeth.", { n: g.angle >= 25 ? 12 : 17 }) });
    return { w: size, h: size, part: poly(gear(g, c, c)) + hole(c, c, v.bore / 2), helper: v.helpers ? circle(c, c, s.pitch) + cross(c, c, s.tip + 1.5) : "", notes, data: { pitchDiameter: s.pitch * 2, tipDiameter: s.tip * 2, rootDiameter: s.root * 2 } };
  },
  flange(v) {
    const [ro, rc] = [v.diameter / 2, v.circle / 2];
    const rh = v.hole / 2;
    if (rc + rh > ro - 0.5 || rc - rh < v.bore / 2 + 0.5) throw new Error(tr("The holes do not fit between the center hole and the edge."));
    const n = Math.round(v.holes);
    const notes = [];
    const web = 2 * rc * Math.sin(Math.PI / n) - 2 * rh;
    if (n > 1 && web <= 0) throw new Error(tr("The holes overlap. Use fewer or smaller holes."));
    if (n > 1) notes.push({ kind: web < rh ? "warning" : "ok", text: tr("{mm} mm of material remain between two holes.", { mm: f(web) }) });
    const c = ro + 2;
    const holes = Array.from({ length: n }, (_, i) => circle(...polar(c, c, rc, (i * 2 * Math.PI) / n - Math.PI / 2), rh)).join("");
    return { w: c * 2, h: c * 2, part: circle(c, c, ro) + hole(c, c, v.bore / 2) + holes, helper: v.helpers ? circle(c, c, rc) + cross(c, c, ro + 1.5) : "", notes };
  },
  bolt(v) {
    const d = Number(v.size);
    const [s, k, nut, p] = BOLTS[d];
    const e = s / Math.cos(30 * RAD); // across corners
    const [y, x0] = [e / 2 + 2, 2];
    const L = v.bolt;
    const th = Math.min(L, 2 * d + (L <= 125 ? 6 : 12)); // thread length of partly threaded bolts
    const x1 = x0 + k;
    const x2 = x1 + L;
    const c = p * 0.6;
    const part = poly([[x0, y - e / 2 + k * 0.15], [x0 + k * 0.2, y - e / 2], [x1, y - e / 2], [x1, y + e / 2], [x0 + k * 0.2, y + e / 2], [x0, y + e / 2 - k * 0.15]]) + poly([[x1, y - d / 2], [x2 - c, y - d / 2], [x2, y - d / 2 + c], [x2, y + d / 2 - c], [x2 - c, y + d / 2], [x1, y + d / 2]]);
    const core = d / 2 - 0.6134 * p;
    let thin = line(x0, y - e / 4, x1, y - e / 4) + line(x0, y + e / 4, x1, y + e / 4) + line(x2 - th, y - d / 2, x2 - th, y + d / 2) + line(x2 - th, y - core, x2, y - core) + line(x2 - th, y + core, x2, y + core);
    let w = x2 + 2;
    let nutPart = "";
    if (v.nut) {
      const cx = x2 + 6 + e / 2;
      nutPart = poly(Array.from({ length: 6 }, (_, i) => polar(cx, y, e / 2, i * 60 * RAD))) + circle(cx, y, core);
      thin += poly(Array.from({ length: 28 }, (_, i) => polar(cx, y, d / 2, i * 10 * RAD)), false); // three quarters: the sign for an inner thread
      w = cx + e / 2 + 2;
    }
    return { w, h: e + 4, part: part + nutPart, helper: v.helpers ? line(0.5, y, w - 0.5, y) : "", thin, notes: [{ kind: "ok", text: tr("Wrench size {s} mm, head {k} mm high, nut {nut} mm thick, thread pitch {p} mm.", { s, k, nut, p }) }] };
  },
  ruler(v) {
    const inch = v.units === "inch";
    const L = v.long;
    const h = 16;
    const n = Math.floor(inch ? (L / 25.4) * 16 + 1e-6 : L + 1e-6);
    const step = inch ? 25.4 / 16 : 1;
    let d = "";
    let t = "";
    for (let i = 0; i <= n; i++) {
      const len = inch ? (i % 16 === 0 ? 8 : i % 8 === 0 ? 6 : i % 4 === 0 ? 4.5 : i % 2 === 0 ? 3 : 2) : i % 10 === 0 ? 7 : i % 5 === 0 ? 5 : 3;
      d += line(5 + i * step, 1, 5 + i * step, 1 + len);
      if (i % (inch ? 16 : 10) === 0) t += text(5 + i * step, 12.5, i / (inch ? 16 : 10), { "font-size": 3.2, "text-anchor": "middle", fill: v.color });
    }
    return { w: L + 10, h, part: "", thin: d, body: group("Numbers", t), notes: [{ kind: "ok", text: tr("Exact when you print at 100 %. Check it with a real ruler.") }] };
  },
  protractor(v) {
    const r = v.diameter / 2;
    const c = r + 3;
    let d = "";
    let t = "";
    for (let a = 0; a <= 180; a++) {
      const len = a % 10 === 0 ? r * 0.12 : a % 5 === 0 ? r * 0.08 : r * 0.05;
      if (r < 40 && a % 5) continue;
      const w = -a * RAD;
      d += line(...polar(c, c, r, w), ...polar(c, c, r - len, w));
      if (a % (r < 40 ? 30 : 10) === 0) t += text(...polar(c, c, r * 0.8, w).map((q, i) => (i ? q + r * 0.015 : q)), a, { "font-size": Math.max(2, r * 0.05), "text-anchor": "middle", fill: v.color });
    }
    d += line(c - r, c, c + r, c) + line(c, c, c, c - r * 0.12);
    const edge = poly([...Array.from({ length: 91 }, (_, i) => polar(c, c, r, -i * 2 * RAD)), [c - r, c + 2], [c + r, c + 2]]);
    return { w: c * 2, h: c + 5, part: edge, thin: d, body: group("Numbers", t), notes: [] };
  },
};
const cross = (x, y, r) => line(x - r, y, x + r, y) + line(x, y - r, x, y + r);

export function make(v) {
  const r = DRAW[v.kind](v);
  const fill = v.filled && r.part ? { fill: v.color, "fill-rule": "evenodd" } : { fill: "none", stroke: v.color, "stroke-width": v.line };
  const body = group("Outline", path(r.part, fill)) + group("Details", path(r.thin || "", { fill: "none", stroke: v.color, "stroke-width": v.line * 0.6 })) + (r.body || "") + group("Center lines", path(r.helper || "", { fill: "none", stroke: "#1f6fd1", "stroke-width": v.line * 0.5, "stroke-dasharray": "4 1 1 1" }));
  return { svg: svg(r.w, r.h, body), name: "Technical Shape", width: r.w, height: r.h, unit: "mm", notes: r.notes, data: r.data };
}

const is = (...k) => (v) => k.includes(v.kind);
export const CONTROLS = [
  { name: "kind", label: "Shape", type: "select", default: "gear", options: [{ value: "gear", label: "Gear" }, { value: "flange", label: "Disc with holes" }, { value: "bolt", label: "Hexagon bolt" }, { value: "ruler", label: "Ruler" }, { value: "protractor", label: "Protractor" }] },
  { name: "teeth", label: "Teeth", type: "range", min: 6, max: 120, default: 20, when: is("gear") },
  { name: "module", label: "Tooth size (module)", type: "number", min: 0.3, max: 20, step: 0.1, default: 2, unit: "mm", when: is("gear"), hint: "Gears only turn together with the same value." },
  { name: "size", label: "Thread", type: "select", default: "8", when: is("bolt"), options: Object.keys(BOLTS).map((d) => ({ value: d, label: `M${d}` })) },
  { name: "bolt", label: "Length", type: "number", min: 4, max: 200, default: 40, unit: "mm", when: is("bolt"), about: "Length of the bolt in mm" },
  { name: "nut", label: "Draw the nut", type: "switch", default: true, when: is("bolt") },
  { name: "diameter", label: "Diameter", type: "number", min: 10, max: 500, default: 100, unit: "mm", when: is("flange", "protractor") },
  { name: "holes", label: "Number of holes", type: "range", min: 1, max: 48, default: 6, when: is("flange") },
  { name: "circle", label: "Diameter of the hole circle", type: "number", min: 5, max: 490, default: 76, unit: "mm", when: is("flange") },
  { name: "hole", label: "Size of the holes", type: "number", min: 0.5, max: 100, step: 0.1, default: 9, unit: "mm", when: is("flange") },
  { name: "bore", label: "Hole in the center", type: "number", min: 0, max: 400, step: 0.1, default: 8, unit: "mm", when: is("gear", "flange") },
  { name: "units", label: "Units", type: "segmented", options: [{ value: "metric", label: "Centimeters" }, { value: "inch", label: "Inches" }], when: is("ruler") },
  { name: "long", label: "Length", type: "number", min: 20, max: 1000, default: 150, unit: "mm", when: is("ruler"), about: "Length of the ruler in mm" },
  { name: "filled", label: "Filled", type: "switch", default: false, when: is("gear", "flange", "bolt") },
  { name: "angle", label: "Pressure angle", type: "select", default: "20", more: true, when: is("gear"), options: [{ value: "14.5", label: "14.5°" }, { value: "20", label: "20° (usual)" }, { value: "25", label: "25°" }] },
  { name: "play", label: "Play between the teeth", type: "number", min: 0, max: 1, step: 0.01, default: 0.05, unit: "mm", more: true, when: is("gear"), hint: "3D prints and laser cuts need about 0.1 mm." },
  { name: "helpers", label: "Center lines", type: "switch", default: true, more: true, when: is("gear", "flange", "bolt") },
  { name: "line", label: "Line width", type: "number", min: 0.05, max: 2, step: 0.05, default: 0.25, unit: "mm", more: true },
  { name: "color", label: "Color", type: "color", default: "#1b1f24", more: true },
];
export const TOOLS = { make: { description: "Draws technical shapes in exact millimeters: spur gears with involute teeth, discs with bolt circles, ISO hexagon bolts with nuts, rulers and protractors.", controls: CONTROLS, run: make } };
