// On-canvas gradient handles shared by the Vector/Layout Gradient tool and Pixel's Gradient tool: linear start and
// end, radial center, radius and focal point, conic center and start angle, and the color stops along the line (or
// around the ring) that can be dragged to new positions. Proto draws the same handles in DOM (proto/gradient-handles.js).
//
// A host maps the gradient's own space (Vector: unit coordinates of the shape's box; Pixel: layer pixels) to the page:
//   M = { toPage(u, v) → [x, y], box: { w, h } (document size of one unit; radii are relative to max(w, h)) }
//   gradientHandles(f, M) → [{ id, p: [x, y], stop? }]      ids: p0, p1 (linear), c, r, f (radial), c, a (conic), s<i>
//   drawGradientHandles(ctx, f, handles, S, { sel })        S: page → screen; sel: the selected stop index
//   dragGradientHandle(f, id, u, v, M, { shift })           moves a handle to (u, v) in gradient space (mutates f)
//   hitGradientHandle(handles, x, y, tol, { focal }) → id | null       the nearest; at the same place end handles win
import { snapAngle } from "../core/math.js";

const ACCENT = "#8b7cf6";
const TAU = Math.PI * 2;

/** Ring radius of the conic handles in gradient units (a third of the larger box side). */
const CONIC_RING = 0.35;

function stopsSorted(f) {
  return (f.stops || []).map((s, i) => ({ s, i })).sort((a, b) => a.s.o - b.s.o);
}

export function gradientHandles(f, M) {
  if (!f) return [];
  const R = Math.max(M.box.w, M.box.h) || 1;
  const out = [];
  if (f.type === "linear") {
    const a = M.toPage(f.x0, f.y0);
    const b = M.toPage(f.x1, f.y1);
    for (const { s, i } of stopsSorted(f)) out.push({ id: `s${i}`, p: [a[0] + (b[0] - a[0]) * s.o, a[1] + (b[1] - a[1]) * s.o], stop: i });
    out.push({ id: "p0", p: a }, { id: "p1", p: b });
  } else if (f.type === "radial") {
    // the radius handle sits to the right of the center (in the box's units)
    const du = (f.r * R) / (M.box.w || 1);
    const c = M.toPage(f.cx, f.cy);
    const e = M.toPage(f.cx + du, f.cy);
    for (const { s, i } of stopsSorted(f)) out.push({ id: `s${i}`, p: [c[0] + (e[0] - c[0]) * s.o, c[1] + (e[1] - c[1]) * s.o], stop: i });
    out.push({ id: "f", p: M.toPage(f.fx ?? f.cx, f.fy ?? f.cy), focal: true }, { id: "c", p: c }, { id: "r", p: e });
  } else if (f.type === "conic") {
    const ring = CONIC_RING * R;
    const at = (ang) => M.toPage(f.cx + (Math.cos(ang) * ring) / (M.box.w || 1), f.cy + (Math.sin(ang) * ring) / (M.box.h || 1));
    const a0 = f.angle || 0;
    for (const { s, i } of stopsSorted(f)) if (s.o > 0.001 && s.o < 0.999) out.push({ id: `s${i}`, p: at(a0 + s.o * TAU), stop: i });
    out.push({ id: "c", p: M.toPage(f.cx, f.cy) }, { id: "a", p: at(a0) });
  }
  return out;
}

export function hitGradientHandle(handles, x, y, tol, { focal = false } = {}) {
  // the focal point starts on the center, where the center wins: Ctrl/Cmd+drag takes the focal point
  const fp = focal && handles.find((hd) => hd.focal);
  if (fp && Math.hypot(fp.p[0] - x, fp.p[1] - y) <= tol) return fp.id;
  let best = null;
  let bd = Infinity;
  // end handles are listed last and win ties: a stop exactly on an end handle stays reachable through the editor
  for (const hd of handles) {
    const d = Math.hypot(hd.p[0] - x, hd.p[1] - y);
    if (d <= tol && d <= bd) {
      bd = d;
      best = hd.id;
    }
  }
  return best;
}

function dot(ctx, x, y, r, fill, stroke, lw = 2) {
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.stroke();
}

function line(ctx, a, b) {
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

export function drawGradientHandles(ctx, f, hs, S, { sel = -1 } = {}) {
  if (!f || !hs.length) return;
  const by = Object.fromEntries(hs.map((hd) => [hd.id, S(hd.p)]));
  ctx.save();
  if (f.type === "linear") line(ctx, by.p0, by.p1);
  else if (f.type === "radial") {
    const c = by.c;
    const r = Math.hypot(by.r[0] - c[0], by.r[1] - c[1]);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(c[0], c[1], r, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    line(ctx, c, by.r);
  } else if (f.type === "conic") {
    const c = by.c;
    const r = Math.hypot(by.a[0] - c[0], by.a[1] - c[1]);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(c[0], c[1], r, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    line(ctx, c, by.a);
  }
  for (const hd of hs) {
    const [x, y] = by[hd.id];
    if (hd.stop !== undefined) {
      const s = f.stops[hd.stop];
      dot(ctx, x, y, hd.stop === sel ? 6.5 : 5.5, typeof s.color === "string" ? s.color : "#808080", hd.stop === sel ? ACCENT : "#fff", 2);
    } else if (hd.focal) {
      // the focal point: a small diamond
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y - 5.5);
      ctx.lineTo(x + 5.5, y);
      ctx.lineTo(x, y + 5.5);
      ctx.lineTo(x - 5.5, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else dot(ctx, x, y, 5, "#fff", ACCENT, 2);
  }
  ctx.restore();
}

/** Projects (u, v) on the segment a → b in box units → 0..1. */
function along(a, b, u, v, M) {
  const dx = (b[0] - a[0]) * M.box.w;
  const dy = (b[1] - a[1]) * M.box.h;
  const l2 = dx * dx + dy * dy;
  if (!(l2 > 0)) return 0;
  const t = ((u - a[0]) * M.box.w * dx + (v - a[1]) * M.box.h * dy) / l2;
  return Math.max(0, Math.min(1, t));
}

export function dragGradientHandle(f, id, u, v, M, { shift = false } = {}) {
  const R = Math.max(M.box.w, M.box.h) || 1;
  const W = M.box.w || 1;
  const H = M.box.h || 1;
  if (id[0] === "s") {
    const s = f.stops[+id.slice(1)];
    if (!s) return;
    if (f.type === "linear") s.o = along([f.x0, f.y0], [f.x1, f.y1], u, v, M);
    else if (f.type === "radial") s.o = Math.max(0, Math.min(1, Math.hypot((u - f.cx) * W, (v - f.cy) * H) / (f.r * R || 1)));
    else {
      let a = Math.atan2((v - f.cy) * H, (u - f.cx) * W) - (f.angle || 0);
      a -= TAU * Math.floor(a / TAU);
      s.o = a / TAU;
    }
    return;
  }
  const snapTo = (x0, y0) => {
    if (!shift) return [u, v];
    const dx = (u - x0) * W;
    const dy = (v - y0) * H;
    const a = snapAngle(Math.atan2(dy, dx), Math.PI / 4);
    const l = Math.hypot(dx, dy);
    return [x0 + (Math.cos(a) * l) / W, y0 + (Math.sin(a) * l) / H];
  };
  if (f.type === "linear") {
    if (id === "p0") [f.x0, f.y0] = snapTo(f.x1, f.y1);
    else if (id === "p1") [f.x1, f.y1] = snapTo(f.x0, f.y0);
  } else if (f.type === "radial") {
    if (id === "c") {
      // the focal point moves with the center
      const fx = (f.fx ?? f.cx) - f.cx;
      const fy = (f.fy ?? f.cy) - f.cy;
      [f.cx, f.cy] = [u, v];
      [f.fx, f.fy] = [u + fx, v + fy];
    } else if (id === "r") f.r = Math.max(0.001, Math.hypot((u - f.cx) * W, (v - f.cy) * H) / R);
    else if (id === "f") {
      // keep the focal point inside the circle
      const dx = (u - f.cx) * W;
      const dy = (v - f.cy) * H;
      const d = Math.hypot(dx, dy);
      const max = f.r * R * 0.98;
      const k = d > max ? max / d : 1;
      const near = d * k < 2 && !shift ? 0 : k; // snaps back to the center when dropped close to it
      [f.fx, f.fy] = [f.cx + (dx * near) / W, f.cy + (dy * near) / H];
    }
  } else if (f.type === "conic") {
    if (id === "c") [f.cx, f.cy] = [u, v];
    else if (id === "a") {
      const a = Math.atan2((v - f.cy) * H, (u - f.cx) * W);
      f.angle = shift ? snapAngle(a) : a;
    }
  }
}
