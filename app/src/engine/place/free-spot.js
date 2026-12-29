// Where a new element goes when nobody said where: the usual spot, or the nearest free one below or beside what is
// already there. Without this, three new shapes lie exactly on each other. Pure; boxes are { x, y, w, h }.

const hit = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

const BACK = 4; // people read to the right and down: a place to the left or above has to be much nearer

/**
 * @param {{x:number,y:number,w:number,h:number}} want the usual spot with the size of the new element
 * @param {{x:number,y:number,w:number,h:number}[]} boxes what is already there
 * @param {{area?:{x:number,y:number,w:number,h:number}|null, gap?:number}} [o] area: the page (null = endless board)
 * @returns {{x:number,y:number,free:boolean}} free false: no room, so it is the usual spot
 */
export function freeSpot(want, boxes, { area = null, gap = 24 } = {}) {
  const home = { x: want.x, y: want.y, w: Math.max(1, want.w || 0), h: Math.max(1, want.h || 0) };
  // a background that fills most of the page is no obstacle
  const things = boxes.filter((b) => b && Number.isFinite(b.x + b.y + b.w + b.h) && !(area && b.w * b.h >= area.w * area.h * 0.6)).slice(0, 400);
  const fits = (p) => !things.some((b) => hit(p, b, 0));
  if (fits(home)) return { x: home.x, y: home.y, free: true };
  const inside = (p) => !area || (p.x >= area.x && p.y >= area.y && p.x + p.w <= area.x + area.w && p.y + p.h <= area.y + area.h);
  const xs = [home.x, ...things.flatMap((b) => [b.x + b.w + gap, b.x - gap - home.w])];
  const ys = [home.y, ...things.flatMap((b) => [b.y + b.h + gap, b.y - gap - home.h])];
  let best = null;
  for (const y of ys) {
    for (const x of xs) {
      const far = Math.abs(x - home.x) * (x < home.x ? BACK : 1) + Math.abs(y - home.y) * (y < home.y ? BACK : 1);
      if (best && far >= best.far) continue;
      const p = { ...home, x, y };
      if (inside(p) && !things.some((b) => hit(p, b, gap - 0.01))) best = { x, y, far };
    }
  }
  return best ? { x: best.x, y: best.y, free: true } : { x: home.x, y: home.y, free: false };
}
