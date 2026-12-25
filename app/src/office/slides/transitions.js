// Presentation app: how one slide becomes the next (slide show and preview on the canvas). Browser only (Web Animations).
//
//   runTransition({ screen, from, to, deck, oldSlide, newSlide, dir }) → Promise   resolves when `to` stands alone
//       from, to: slide nodes (slide-dom.js ▸ slideNode) already in `screen` at their place; `dir` 1 forward, -1 back
//   morphPairs(oldElements, newElements) → [[old, new]]    pure (tests/office/slides-look.test.js): the same object on
//       both slides: a copy (`twin`), the same id (master graphics), then the same title, picture or text
const EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

export function morphPairs(a, b) {
  const pairs = [];
  const left = new Set(a), right = new Set(b);
  const match = (key) => {
    const by = new Map();
    for (const e of left) if (key(e) != null && !by.has(key(e))) by.set(key(e), e);
    for (const e of [...right]) {
      const o = key(e) != null && by.get(key(e));
      if (!o || o.type !== e.type) continue;
      by.delete(key(e));
      left.delete(o);
      right.delete(e);
      pairs.push([o, e]);
    }
  };
  match((e) => e.id);
  match((e) => e.twin || e.id);
  match((e) => (e.ph === "title" ? "title" : null));
  match((e) => (e.type === "image" ? `m:${e.media}` : null));
  match((e) => (e.text?.trim() ? `t:${e.type}:${e.text.trim()}` : null));
  return pairs;
}

const GEO = ["x", "y", "w", "h", "rot", "z", "id", "twin", "ord", "master", "group", "part"];
const lookOf = (e) => JSON.stringify(Object.entries(e).filter(([k]) => !GEO.includes(k)).sort(([x], [y]) => (x < y ? -1 : 1)));
const nodeOf = (root, e) => (e.master ? null : root.querySelector(`[data-id="${CSS.escape(e.id)}"]`));

function morph({ screen, from, to, oldSlide, newSlide }, timing) {
  const runs = [];
  const play = (el, frames, o = {}) => el && runs.push(el.animate(frames, { ...timing, fill: "both", ...o }));
  // the new background fades in between the two slides; what leaves fades out above it
  const back = to.cloneNode(false);
  const leaving = from.cloneNode(true);
  const clear = (n) => Object.assign(n.style, { background: "none", backgroundImage: "none" });
  clear(leaving);
  to.before(back, leaving);
  const own = { background: to.style.background, backgroundImage: to.style.backgroundImage };
  clear(to);
  for (const n of from.querySelectorAll(".of-sl-el")) n.style.visibility = "hidden";
  play(back, [{ opacity: 0 }, { opacity: 1 }]);
  const pairs = morphPairs(oldSlide.elements, newSlide.elements);
  const stay = new Set(pairs.map(([a]) => a.id)), came = new Set(pairs.map(([, b]) => b.id));
  for (const n of leaving.querySelectorAll(".of-sl-el")) {
    if (n.classList.contains("is-master")) n.remove();
    else if (!stay.has(n.dataset.id)) play(n, [{ opacity: getComputedStyle(n).opacity }, { opacity: 0 }], { duration: timing.duration * 0.5 });
  }
  for (const [a, b] of pairs) {
    const was = nodeOf(leaving, a), is = nodeOf(to, b);
    if (!was || !is) continue;
    const dx = a.x + a.w / 2 - b.x - b.w / 2, dy = a.y + a.h / 2 - b.y - b.h / 2;
    let turn = (a.rot || 0) - (b.rot || 0);
    turn = ((((turn + 180) % 360) + 360) % 360) - 180; // the short way round
    const text = a.type === "text" && a.text; // letters keep their proportions
    const k = text ? (a.style.size || 1) / (b.style.size || 1) : 0;
    const sx = text ? k : a.w / (b.w || 1) || 1, sy = text ? k : a.h && b.h ? a.h / b.h : 1;
    const same = lookOf(a) === lookOf(b);
    const o = getComputedStyle(is).opacity;
    const at = (e, x, y, rot, kx, ky) => `translate(${x}px, ${y}px) rotate(${rot}deg) scale(${e.flipH ? -kx : kx}, ${e.flipV ? -ky : ky})`;
    play(is, [{ transform: at(b, dx, dy, (b.rot || 0) + turn, sx, sy), opacity: same ? o : 0 }, { transform: at(b, 0, 0, b.rot || 0, 1, 1), opacity: o }]);
    if (same) was.remove();
    else play(was, [{ transform: at(a, 0, 0, a.rot || 0, 1, 1), opacity: getComputedStyle(was).opacity }, { transform: at(a, -dx, -dy, (a.rot || 0) - turn, 1 / sx, 1 / sy), opacity: 0 }]);
  }
  for (const e of newSlide.elements) if (!came.has(e.id)) {
    const n = nodeOf(to, e);
    if (n) play(n, [{ opacity: 0 }, { opacity: getComputedStyle(n).opacity }], { delay: timing.duration * 0.4, duration: timing.duration * 0.6 });
  }
  return { runs, done: () => {
    back.remove();
    leaving.remove();
    Object.assign(to.style, own);
  } };
}

const AWAY = { left: ["100%", "0%"], right: ["-100%", "0%"], up: ["0%", "100%"], down: ["0%", "-100%"] };
const WIPE = { left: "inset(0 0 0 100%)", right: "inset(0 100% 0 0)", up: "inset(100% 0 0 0)", down: "inset(0 0 100% 0)" };

export function runTransition(o) {
  const { from, to, newSlide, oldSlide, dir = 1 } = o;
  // going back plays the transition of the slide that is left, the other way round
  const tr = (dir < 0 ? oldSlide : newSlide).transition;
  const timing = { duration: tr.duration * 1000, easing: EASE, fill: "both" };
  const way = tr.dir || "left";
  const flip = { left: "right", right: "left", up: "down", down: "up" };
  const [x, y] = AWAY[dir < 0 ? flip[way] : way];
  const minus = (v) => (v.startsWith("-") ? v.slice(1) : v === "0%" ? v : `-${v}`);
  let runs = [];
  let done = () => {};
  if (tr.type === "morph" && from) ({ runs, done } = morph(o, timing));
  else if (tr.type === "slide" || tr.type === "cover") {
    runs.push(to.animate([{ translate: `${x} ${y}` }, { translate: "0% 0%" }], timing));
    if (tr.type === "slide" && from) runs.push(from.animate([{ translate: "0% 0%" }, { translate: `${minus(x)} ${minus(y)}` }], timing));
  } else if (tr.type === "wipe") runs.push(to.animate([{ clipPath: WIPE[dir < 0 ? flip[way] : way] }, { clipPath: "inset(0 0 0 0)" }], timing));
  else if (tr.type === "zoom") {
    runs.push(to.animate([{ scale: dir < 0 ? "1.25" : "0.8", opacity: 0 }, { scale: "1", opacity: 1 }], timing));
    if (from) runs.push(from.animate([{ scale: "1", opacity: 1 }, { scale: dir < 0 ? "0.8" : "1.25", opacity: 0 }], timing));
  } else if (tr.type !== "none") runs.push(to.animate([{ opacity: 0 }, { opacity: 1 }], timing));
  return Promise.allSettled(runs.map((a) => a.finished)).then(() => {
    done();
    for (const a of runs) a.cancel();
  });
}
