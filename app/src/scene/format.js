// Scene Studio frame format changes (docs/scene-studio.md ▸ Format). Pure; tested in tests/scene/format-change.test.js.
//   resizeSeq(m, w, h) → the sequence (root or composition) in the new frame size
// Rules: positions follow the frame, layers scale with the smaller side ratio, and whatever filled the whole frame
// (solid colors, adjustment layers, full-size rectangles) still fills it. Values and tangent speeds scale alike.
import { isTrack, valueAt } from "./keyframes.js";
import { parsePath } from "./paths.js";

const scaleV = (v, f) => (isTrack(v) ? { kf: v.kf.map((q) => ({ ...q, v: q.v * f, ...(q.i ? { i: [q.i[0] * f, q.i[1]] } : {}), ...(q.o ? { o: [q.o[0] * f, q.o[1]] } : {}) })) } : v * f);
const r2 = (v) => Math.round(v * 100) / 100;
const scalePath = (d, fx, fy) =>
  parsePath(d)
    .map((s) => {
      const c = s.c.map((v, i) => r2(v * (i % 2 ? fy : fx)));
      let out = `M${r2(s.x * fx)} ${r2(s.y * fy)}`;
      for (let i = 0; i < c.length; i += 6) out += `C${c.slice(i, i + 6).join(" ")}`;
      return out + (s.closed ? "Z" : "");
    })
    .join("");

const still = (v, x) => typeof v === "number" && Math.abs(v - x) < 1e-6;

export function resizeSeq(m, w, h) {
  const W = Math.max(16, Math.min(8192, Math.round(w)));
  const H = Math.max(16, Math.min(8192, Math.round(h)));
  const fx = W / m.width;
  const fy = H / m.height;
  if (fx === 1 && fy === 1) return m;
  const k = Math.min(fx, fy);
  // the root takes its frame-sized compositions along (a pre-composed scene, a full-frame template)
  const comps = m.comps && !m.id ? { ...m.comps } : null;
  const along = new Set();
  if (comps)
    for (const [id, q] of Object.entries(comps))
      if (q.width === m.width && q.height === m.height) {
        const { width, height, clips } = resizeSeq({ ...q, comps: null }, W, H);
        comps[id] = { ...q, width, height, clips };
        along.add(id);
      }
  const clips = {};
  for (const [id, c] of Object.entries(m.clips)) {
    if (c.type === "audio") {
      clips[id] = c;
      continue;
    }
    const child = !!c.parent; // moves in its parent's space: the parent's scale already carries it
    const n = child ? { ...c } : { ...c, x: scaleV(c.x, fx), y: scaleV(c.y, fy) };
    const frameSized = c.type === "solid" || c.type === "adjustment" || (c.type === "comp" && along.has(c.comp));
    const full = c.type === "shape" && c.shape.kind === "rect" && !c.hug && valueAt(c.shape.w, 0) >= m.width && valueAt(c.shape.h, 0) >= m.height && still(c.sx, 1) && still(c.sy, 1);
    if (full) n.shape = { ...c.shape, w: scaleV(c.shape.w, fx), h: scaleV(c.shape.h, fy) };
    else if (!frameSized && !child) {
      n.sx = scaleV(c.sx, k);
      n.sy = scaleV(c.sy, k);
    }
    if (!child && c.mp) n.mp = { ...c.mp, d: scalePath(c.mp.d, fx, fy) };
    if (!child && c.rep) {
      n.rep = { ...c.rep };
      for (const [key, f] of [["x", fx], ["y", fy], ["r", k], ["jx", fx], ["jy", fy]]) if (c.rep[key] !== undefined) n.rep[key] = scaleV(c.rep[key], f);
    }
    clips[id] = n;
  }
  return { ...m, width: W, height: H, clips, ...(comps ? { comps } : {}) };
}
