// Selection regions on screen (box, lasso, circle) for objects and mesh elements. Pure.
//   rectRegion(x0, y0, x1, y1) / lassoRegion(points) / circleRegion(x, y, r) → { kind, box: [x0, y0, x1, y1], has(x, y) }
export function rectRegion(ax, ay, bx, by) {
  const x0 = Math.min(ax, bx);
  const x1 = Math.max(ax, bx);
  const y0 = Math.min(ay, by);
  const y1 = Math.max(ay, by);
  return { kind: "box", box: [x0, y0, x1, y1], has: (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 };
}

export function circleRegion(cx, cy, r) {
  return { kind: "circle", box: [cx - r, cy - r, cx + r, cy + r], has: (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r };
}

export function lassoRegion(pts) {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const has = (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i];
      const b = pts[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  };
  return { kind: "lasso", box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], has };
}
