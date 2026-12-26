// A new object appears together with the pointer of the assistant (ai-cursor.js). The document has changed already and
// everything reads the new state: undo, export, collaboration, the assistant itself. Only the picture of it comes in softly,
// at most MOST ms late, and by itself: every animation has its end from the start, nothing has to take a cover away.
//   appear({ adapter, app, place, rects, fresh, old, eta }) → void
//     fresh: ids of new things (places.js freshOf), old: the canvas still shows the picture from before the change,
//     eta(i): ms until the pointer is at thing i
//   uncover()       takes all covers away (the person moves the view)
//
// Two ways, by what the studio draws with:
//   - one canvas (Vector, Pixel, Layout, whiteboard): the pixels from before, still on the canvas, are kept above the place
//     for that moment and fade out. Only when they really are from before: else the thing was visible already.
//   - elements of the page (slides, documents, Proto): the new element itself fades in.
import { calm } from "./ai-cursor.js";

const MOST = 200;
const FADE = 140;
const PAD = 10; // strokes and shadows reach out of the box
const covers = new Set();

export function uncover() {
  for (const c of covers) c.remove();
  covers.clear();
}

export function appear({ adapter, app, place, rects, fresh, old, eta }) {
  if (calm()) return;
  const canvas = adapter.canvas?.(app);
  if (canvas) {
    if (old) cover(canvas, rects, eta);
  } else if (fresh && adapter.els) fadeIn(adapter, app, place, fresh, eta(0));
}

function cover(canvas, rects, eta) {
  if (canvas.style.transform) return; // the view moves right now
  const o = canvas.getBoundingClientRect();
  const k = canvas.width / o.width;
  rects.forEach((r, i) => {
    const x = Math.max(0, Math.floor((r.left - PAD - o.left) * k));
    const y = Math.max(0, Math.floor((r.top - PAD - o.top) * k));
    const w = Math.min(canvas.width, Math.ceil((r.left + r.width + PAD - o.left) * k)) - x;
    const h = Math.min(canvas.height, Math.ceil((r.top + r.height + PAD - o.top) * k)) - y;
    if (!(w > 0 && h > 0)) return;
    const c = document.createElement("canvas");
    c.className = "of-aicover";
    c.setAttribute("aria-hidden", "true");
    c.width = w;
    c.height = h;
    c.style.cssText = `left:${x / k}px;top:${y / k}px;width:${w / k}px;height:${h / k}px`;
    c.getContext("2d").drawImage(canvas, x, y, w, h, 0, 0, w, h);
    canvas.after(c);
    covers.add(c);
    const ms = Math.min(MOST, eta(i));
    c.animate([{ opacity: 1 }, { opacity: 0 }], { delay: ms, duration: FADE, fill: "both" });
    setTimeout(() => (c.remove(), covers.delete(c)), ms + FADE + 20);
  });
}

function fadeIn(adapter, app, place, fresh, wait) {
  const t0 = performance.now();
  const done = new Set();
  const look = () => {
    let list = [];
    try {
      list = adapter.els(app, place, fresh);
    } catch {
      /* the view is being built or closed */
    }
    for (const el of list) {
      if (!el || done.has(el)) continue;
      done.add(el);
      el.animate?.([{ opacity: 0 }, { opacity: getComputedStyle(el).opacity }], { delay: Math.max(0, Math.min(MOST, wait) - (performance.now() - t0)), duration: FADE, fill: "backwards" });
    }
  };
  // before the frame in which it is painted for the first time
  const mo = new MutationObserver(look);
  mo.observe(adapter.el(app), { childList: true, subtree: true });
  look();
  requestAnimationFrame(look);
  setTimeout(() => mo.disconnect(), 120);
}
