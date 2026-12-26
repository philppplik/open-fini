// The small scroll toolkit of the story pages (docs/website.md, "Story pages"). A scene is a section with a sticky
// stage and ordinary steps of text that scroll past it. The page never takes over scrolling: this file only reads
// where the page is and tells a scene how far it has come.
//
//   scene(el, { draw(p, z, i, x, y), smooth })   p: 0..1 over the whole scene · z: 0..n-1, resting at each step ·
//                                          i: nearest step · x: z without the rests · y: pixels scrolled into the scene
//   onView(el, fn, margin)                 once, when an element comes near
//   canvas2d(el) → { g, w, h }             a canvas in device pixels that follows its size
//
// The class "motion" is set on <html> before the first paint (templates/layout.js) when JavaScript runs and the person
// has not asked for reduced motion. Without it every step carries its own picture and nothing is sticky.

export const motion = document.documentElement.classList.contains("motion");
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const ease = (t) => t * t * (3 - 2 * t);
/** 0..1 while v runs from a to b. */
export const ramp = (v, a, b) => clamp((v - a) / (b - a));

const live = new Set();
let queued = false;
let last = 0;

function frame(now) {
  queued = false;
  const dt = Math.min(64, now - last || 16);
  last = now;
  for (const s of live) if (s.tick(dt)) wake();
}
function wake() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(frame);
}

if (motion) {
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => {
    for (const s of live) s.measure();
    wake();
  });
}

/** Where each step rests: a flat part of the curve around the step, a quick move between two of them. */
export function rest(x, hold = 0.24) {
  const i = Math.floor(x);
  return i + ease(ramp(x - i, hold, 1 - hold));
}

export function scene(el, { draw, smooth = 0.012, hold = 0.24 } = {}) {
  if (!motion || !el) return null;
  const steps = [...el.querySelectorAll(".step")];
  const stage = el.querySelector(".scene__stage");
  const phone = matchMedia("(max-width: 859px)");
  let cur = null;
  let marks = [];
  let top = 0;
  let range = 1;
  let eye = 0; // where on the screen a step is read: the middle of the space its text has
  const s = {
    steps,
    measure() {
      const y = scrollY;
      const box = el.getBoundingClientRect();
      top = box.top + y;
      range = Math.max(1, box.height - innerHeight);
      marks = steps.map((n) => {
        const r = (n.querySelector(".step__t") ?? n).getBoundingClientRect();
        return r.top + y + r.height / 2;
      });
      const head = stage ? parseFloat(getComputedStyle(stage).top) || 0 : 0;
      eye = ((phone.matches && stage ? head + stage.offsetHeight : head) + innerHeight) / 2;
    },
    tick(dt) {
      const y = scrollY;
      if (cur === null) cur = y;
      // follows the scroll position with a short, soft delay, so a mouse wheel does not make the picture jump
      cur = Math.abs(y - cur) < 0.4 ? y : mix(cur, y, 1 - Math.exp(-smooth * dt));
      if (Math.abs(y - cur) > innerHeight * 3) cur = y;
      const line = cur + eye;
      let x = 0;
      for (let i = 0; i < marks.length - 1; i++) if (line > marks[i]) x = i + clamp((line - marks[i]) / (marks[i + 1] - marks[i]));
      const i = Math.round(x);
      if (el.dataset.at !== String(i)) {
        el.dataset.at = String(i);
        steps.forEach((n, k) => n.classList.toggle("is-on", k === i));
      }
      draw?.(clamp((cur - top) / range), rest(x, hold), i, x, cur - top);
      return cur !== y;
    },
  };
  s.measure();
  new ResizeObserver(() => { s.measure(); wake(); }).observe(document.body);
  new IntersectionObserver((list) => {
    for (const e of list) {
      if (e.isIntersecting) live.add(s);
      else live.delete(s);
    }
    s.measure();
    wake();
  }, { rootMargin: "20% 0px" }).observe(el);
  s.tick(16);
  return s;
}

export function onView(el, fn, margin = "0px") {
  if (!el) return;
  const io = new IntersectionObserver((list) => {
    if (!list.some((e) => e.isIntersecting)) return;
    io.disconnect();
    fn(el);
  }, { rootMargin: margin });
  io.observe(el);
}

/** Moves the pictures of the steps into the stage; without motion they stay where they are, inside the text. */
export function lift(el, stage) {
  return [...el.querySelectorAll(".step__fig")].map((f) => {
    stage.append(f);
    return f;
  });
}

/** Short films play once, when they are in view; the person can start and stop them at any time. */
if (motion) {
  for (const v of document.querySelectorAll("[data-film]")) {
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !v.dataset.seen) {
        v.dataset.seen = "1";
        v.play().catch(() => {});
      } else if (!e.isIntersecting) v.pause();
    }, { threshold: 0.6 });
    io.observe(v);
  }
}

export function canvas2d(el) {
  const g = el.getContext("2d");
  const c = { g, w: 0, h: 0, el, changed: null };
  const fit = () => {
    const k = Math.min(2, devicePixelRatio || 1);
    c.w = el.clientWidth;
    c.h = el.clientHeight;
    el.width = Math.round(c.w * k);
    el.height = Math.round(c.h * k);
    g.setTransform(k, 0, 0, k, 0, 0);
    c.changed?.();
  };
  fit();
  new ResizeObserver(fit).observe(el);
  return c;
}

/** A color of the page's theme, for canvases. */
export const token = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim();
