// Plays an explanation on the board: what is not written yet stays hidden, the pen's current strokes grow on the
// overlay, a bar below has step back, play, step forward, speed and close (docs/office-board.md ▸ Explain). It changes
// nothing in the document. With reduced motion every step appears finished and stays as long as its writing would take.
//
//   createPlayer(host, frameId, { play }) → player
//   host: { stage, model(), invalidate(scene), toScreen(x, y), zoom(), say(text), onClose() }
//   player: hides(el), paint(ctx), toggle(), step(±1), end(), close(), key(event) → handled, playing, done, update()
import { h } from "../../../core/util.js";
import { t, N_ } from "../../../i18n/index.js";
import { strokeUntil } from "../../../engine/pen/ink.js";
import { inkOutline } from "../render.js";
import { inkStrokes, center } from "../model.js";
import { stepAt, stepTarget, lastStroke } from "./timeline.js";

const SPEEDS = [0.5, 0.75, 1, 1.5, 2, 4];
const calm = () => document.documentElement.classList.contains("of-reduce-motion"); // the system's wish or the setting (ui/appearance.js)

export function createPlayer(host, frameId, { play = true } = {}) {
  const film = () => host.model().elements[frameId]?.explain || null;
  let time = 0;
  let speed = 1;
  let playing = false;
  let last = 0;
  let raf = 0;
  let spoken = -1;
  let shownKey = "";
  let closed = false;

  // ------------------------------------------------------------------------------------------- the bar
  const btn = (icon, label, onClick, lib) => {
    const b = h("button.of-tk-btn", { type: "button", "aria-label": t(label), "data-tip": t(label) }, h("sl-icon", { name: icon, library: lib || undefined, "aria-hidden": "true" }));
    b.addEventListener("click", onClick);
    return b;
  };
  const back = btn("chevron-double-left", N_("Step back"), () => player.step(-1));
  const main = h("button.of-tk-btn.of-xplay__main", { type: "button" });
  main.addEventListener("click", () => player.toggle());
  const next = btn("chevron-double-right", N_("Step forward"), () => player.step(1));
  const where = h("span.of-xplay__where");
  const speedSel = h("select.of-tk-input.of-xplay__speed", { "aria-label": t("Speed"), "data-tip": t("Speed") }, SPEEDS.map((v) => h("option", { value: String(v) }, `${v.toLocaleString()}×`)));
  speedSel.value = "1";
  speedSel.addEventListener("change", () => (speed = Number(speedSel.value) || 1));
  const line = h("span.of-xplay__fill");
  const caption = h("p.of-xplay__say", { "aria-hidden": "true" }); // host.say reads it aloud, with what is written
  const bar = h("div.of-xplay__bar", { role: "toolbar", "aria-label": t("Playback") }, back, main, next, where, speedSel, btn("x-lg", N_("Close playback"), () => player.close()));
  const el = h("div.of-xplay", caption, h("div.of-xplay__panel", h("span.of-xplay__line", { "aria-hidden": "true" }, line), bar));
  for (const type of ["pointerdown", "dblclick", "wheel"]) el.addEventListener(type, (e) => e.stopPropagation());
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      player.close();
    } else if (e.target !== speedSel && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      player.step(e.key === "ArrowLeft" ? -1 : 1);
    }
    e.stopPropagation();
  });
  host.stage.append(el);

  // ------------------------------------------------------------------------------------------- time
  /** The time that is shown: with reduced motion a step is complete as soon as it begins. */
  const shown = () => {
    const f = film();
    return f && calm() ? f.steps[stepAt(f, time)].end : time;
  };
  function draw() {
    const f = film();
    if (!f) return player.close();
    const done = player.done;
    const i = stepAt(f, time);
    const label = done ? t("Play again") : playing ? t("Pause") : t("Play");
    const icon = done ? ["arrow-counterclockwise"] : playing ? ["anim-pause", "of"] : ["anim-play", "of"];
    if (main.dataset.icon !== icon[0]) {
      main.dataset.icon = icon[0];
      main.setAttribute("aria-label", label);
      main.dataset.tip = label;
      main.replaceChildren(h("sl-icon", { name: icon[0], library: icon[1], "aria-hidden": "true" }));
    }
    // not `disabled`: a button that has the focus would lose it, and the keys with it
    back.setAttribute("aria-disabled", String(time <= 0));
    next.setAttribute("aria-disabled", String(done));
    where.textContent = t("Step {n} of {total}", { n: i + 1, total: f.steps.length });
    line.style.transform = `scaleX(${Math.min(1, time / f.duration)})`;
    if (spoken !== i) {
      spoken = i;
      const say = f.steps[i].say;
      if (say) caption.textContent = say; // a step without words keeps the last sentence
      caption.hidden = !caption.textContent;
      host.say(stepText(f, i));
    }
    // the scene is drawn again only when an element is finished or hidden
    const now = shown();
    let key = "";
    for (const e of members()) key += e.at > now ? "0" : lastStroke(e) <= now ? "2" : "1";
    host.invalidate(key !== shownKey);
    shownKey = key;
  }
  const members = () => Object.values(host.model().elements).filter((e) => e.type === "ink" && e.frame === frameId && e.at !== undefined);
  /** A step in words for a screen reader: the sentence, then what the pen writes and draws. */
  function stepText(f, i) {
    const made = members().filter((e) => e.step === i).sort((a, b) => a.at - b.at);
    const seen = [...new Set(made.map((e) => e.text || e.alt).filter(Boolean))].map((s) => s.replace(/[.\s]+$/, ""));
    return [t("Step {n} of {total}", { n: i + 1, total: f.steps.length }), f.steps[i].say.replace(/[.\s]+$/, ""), seen.length ? t("On the board: {what}", { what: seen.join("; ") }) : ""].filter(Boolean).join(". ");
  }
  function tick(now) {
    raf = 0;
    if (!playing || closed) return;
    const f = film();
    if (!f) return player.close();
    time = Math.min(f.duration, time + Math.min(0.25, (now - last) / 1000) * speed); // a hidden window does not skip ahead
    last = now;
    if (time >= f.duration) playing = false;
    else raf = requestAnimationFrame(tick);
    draw();
  }
  function run(on) {
    playing = on;
    last = performance.now();
    if (on && !raf) raf = requestAnimationFrame(tick);
    draw();
  }

  const player = {
    el,
    frame: frameId,
    get playing() {
      return playing;
    },
    get done() {
      return time >= (film()?.duration ?? 0);
    },
    get time() {
      return time;
    },
    /** Elements that are not on the board yet, or that the overlay draws right now. */
    hides: (e) => e.frame === frameId && e.at !== undefined && lastStroke(e) > shown() + 1e-6,
    /** The strokes being written, in CSS pixels of the stage. */
    paint(ctx) {
      if (calm()) return; // whole steps are drawn with the scene
      const now = shown();
      const z = host.zoom();
      for (const e of members()) {
        if (e.at > now || lastStroke(e) <= now + 1e-6 || e.hidden) continue;
        const [cx, cy] = host.toScreen(...center(e));
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(e.angle || 0);
        ctx.scale(z, z);
        ctx.translate(-e.w / 2, -e.h / 2);
        ctx.globalAlpha = e.opacity ?? 1;
        ctx.fillStyle = e.stroke;
        for (const s of inkStrokes(e)) {
          const part = strokeUntil(s, now - e.at);
          if (!part) continue;
          ctx.beginPath();
          inkOutline(part.points, part.width).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.fill();
        }
        ctx.restore();
      }
    },
    toggle() {
      if (!playing && player.done) {
        time = 0;
        spoken = -1;
        caption.textContent = "";
      }
      run(!playing);
    },
    pause: () => playing && run(false),
    step(d) {
      const f = film();
      if (!f) return player.close();
      time = stepTarget(f, time, d);
      run(false);
    },
    end() {
      time = film()?.duration ?? 0;
      run(false);
    },
    close() {
      if (closed) return;
      closed = true;
      playing = false;
      cancelAnimationFrame(raf);
      const inside = el.contains(document.activeElement);
      el.remove();
      host.onClose(inside);
    },
    /** Keys of the board while an explanation is open: Space plays and pauses, arrows step, Escape closes. */
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.key === " ") return e.repeat || player.toggle(), true;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") return player.step(e.key === "ArrowLeft" ? -1 : 1), true;
      if (e.key === "Escape") return player.close(), true;
      return false;
    },
    /** The board changed (undo, another person): the explanation may be gone. */
    update: () => (film() ? draw() : player.close()),
  };
  run(play);
  return player;
}
