// Plays the object animations of one slide in its DOM (slide-dom.js ▸ slideNode): the slide show and the preview on the
// canvas. Every frame is computed from the model (anim.js ▸ showState), so going back, jumping and resizing need no
// undoing. `reduce` (prefers-reduced-motion): every step shows its end at once.
//
//   createPlayer(node, slide, size, { reduce, onDone }) → { start, next, back, finish, seek, destroy, done, total, running }
//     start()  first look; plays the first step when it starts by itself      next()/back() → false when there is no more
import { showSteps, showState } from "./anim.js";

export function createPlayer(node, slide, size, { reduce = false, onDone = null } = {}) {
  const steps = showSteps(slide);
  const first = steps[0]?.auto ? 1 : 0; // this step belongs to the slide's appearing, there is no click before it
  let done = 0;
  let since = null; // start time of the running step
  let raf = 0;

  const target = (key) => {
    const [, id, para] = /^(.*?)(?:#(\d+))?$/.exec(key);
    const el = node.querySelector(`[data-id="${CSS.escape(id)}"]`);
    return para === undefined ? el : el?.querySelectorAll(".of-sl-p")[+para];
  };
  const els = new Map([...showState(slide, steps, 0, null, size).keys()].map((k) => [k, target(k)]));

  const draw = (t = null) => {
    for (const [k, s] of showState(slide, steps, done, t, size)) {
      const st = els.get(k)?.style;
      if (!st) continue;
      st.visibility = s.visible ? "" : "hidden";
      st.opacity = s.opacity === 1 ? "" : String(s.opacity);
      st.translate = s.tx || s.ty ? `${s.tx}px ${s.ty}px` : "";
      st.scale = s.scale === 1 ? "" : String(s.scale);
      st.rotate = s.rot ? `${s.rot}deg` : "";
      st.clipPath = s.clip;
    }
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    since = null;
  };
  const end = () => {
    stop();
    done++;
    draw();
    onDone?.();
  };
  const frame = () => {
    if (since === null) return;
    const t = (performance.now() - since) / 1000;
    if (t >= steps[done].dur) return end();
    draw(t);
    raf = requestAnimationFrame(frame);
  };
  const play = () => {
    if (done >= steps.length) return false;
    since = performance.now();
    if (reduce || !steps[done].dur) end();
    else frame();
    return true;
  };

  const api = {
    start: () => (draw(), first ? play() : false),
    /** A click: ends the running step at once, otherwise plays the next one. */
    next: () => (since !== null ? (end(), true) : play()),
    back() {
      if (since !== null && done >= first) stop();
      else if (since === null && done > first) done--;
      else return false;
      draw();
      return true;
    },
    seek(n) {
      stop();
      done = Math.max(0, Math.min(steps.length, n));
      draw();
    },
    destroy: stop,
    get done() { return done; },
    get total() { return steps.length; },
    get running() { return since !== null; },
  };
  return api;
}
