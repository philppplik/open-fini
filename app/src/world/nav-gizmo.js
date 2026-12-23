// The navigation gizmo in the corner of the World Studio viewport: the world axes as the view sees them. A click on an
// end looks along that axis, a drag turns the view. Every direction is also in View and on the numpad. The geometry is
// pure (tested in Node); painting takes a 2D context.
//
//   navPoints(lens, w) → [{ axis, sign, view, x, y, depth }]     back to front
//   navHit(lens, w, p) → { view } | { orbit: true } | null
//   paintNav(ctx, lens, w, hover)
const R = 30; // distance of an end from the middle
const DOT = 9;
const MARGIN = 14;
const COLORS = ["#e5484d", "#30a46c", "#3e8ef7"];
const VIEWS = [["right", "left"], ["top", "bottom"], ["front", "back"]];

const middle = (w) => ({ x: w - R - DOT - MARGIN, y: R + DOT + MARGIN });

export function navPoints(l, w) {
  const c = middle(w);
  const out = [];
  for (let axis = 0; axis < 3; axis++)
    for (const sign of [1, -1]) out.push({ axis, sign, view: VIEWS[axis][sign > 0 ? 0 : 1], x: c.x + l.right[axis] * sign * R, y: c.y - l.up[axis] * sign * R, depth: l.back[axis] * sign });
  return out.sort((a, b) => a.depth - b.depth);
}

export function navHit(l, w, p) {
  const c = middle(w);
  if (Math.hypot(p.x - c.x, p.y - c.y) > R + DOT + 2) return null;
  const hit = navPoints(l, w).reverse().find((q) => Math.hypot(p.x - q.x, p.y - q.y) <= DOT);
  return hit ? { view: hit.view } : { orbit: true };
}

export function paintNav(ctx, l, w, hover) {
  const c = middle(w);
  ctx.save();
  if (hover) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.beginPath();
    ctx.arc(c.x, c.y, R + DOT + 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const q of navPoints(l, w)) {
    ctx.globalAlpha = q.depth < -0.3 ? 0.55 : 1;
    ctx.strokeStyle = ctx.fillStyle = COLORS[q.axis];
    ctx.lineWidth = 2;
    if (q.sign > 0) {
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(q.x, q.y, q.sign > 0 ? DOT : DOT - 2, 0, Math.PI * 2);
    if (q.sign > 0) ctx.fill();
    else {
      ctx.fillStyle = "rgba(30, 30, 34, 0.75)";
      ctx.fill();
      ctx.stroke();
    }
    if (hover?.view === q.view) {
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
    if (q.sign > 0) {
      ctx.fillStyle = "#101014";
      ctx.fillText("XYZ"[q.axis], q.x, q.y + 0.5);
    }
  }
  ctx.restore();
}
