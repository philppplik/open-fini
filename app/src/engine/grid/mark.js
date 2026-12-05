// The snap indicator of the angled grids and guides (core/snap.js ▸ mark): the line, ring or point a tool snapped to.
const COLOR = "#ff4fa3";

/**
 * Draws a snap mark { x, y, feature } given in page coordinates of `page` on the overlay (screen pixels).
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ toScreen(x: number, y: number): number[], zoom: number, w: number, h: number }} view
 */
export function drawSnapMark(ctx, view, page, mark) {
  if (!mark) return;
  const px = page?.x || 0;
  const py = page?.y || 0;
  const [sx, sy] = view.toScreen(px + mark.x, py + mark.y);
  const f = mark.feature;
  ctx.save();
  ctx.strokeStyle = COLOR;
  ctx.fillStyle = COLOR;
  ctx.lineWidth = 1;
  if (f?.type === "line") {
    const [lx, ly] = view.toScreen(px + f.x, py + f.y);
    const R = Math.hypot(view.w, view.h);
    ctx.beginPath();
    ctx.moveTo(lx - f.dx * R, ly - f.dy * R);
    ctx.lineTo(lx + f.dx * R, ly + f.dy * R);
    ctx.stroke();
  } else if (f?.type === "circle") {
    const [cx, cy] = view.toScreen(px + f.cx, py + f.cy);
    ctx.beginPath();
    ctx.arc(cx, cy, f.r * view.zoom, 0, Math.PI * 2);
    ctx.stroke();
  }
  // the snapped point: a small diamond
  ctx.beginPath();
  ctx.moveTo(sx, sy - 4);
  ctx.lineTo(sx + 4, sy);
  ctx.lineTo(sx, sy + 4);
  ctx.lineTo(sx - 4, sy);
  ctx.closePath();
  if (f?.type === "point") ctx.fill();
  else ctx.stroke();
  ctx.restore();
}
