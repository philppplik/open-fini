// The pointer of the assistant: it travels to the control that belongs to a real action, presses it, and goes on to the
// object. Loaded with the first run (live-view.js, which decides what is shown). Decoration only: it sends no events, takes
// no focus, is hidden from assistive technology and never touches the mouse or the selection of the person.
//   const c = new AiCursor()
//   c.call(label, control)      an action began; control: ai-anchors.js, or null when there is none on screen
//   c.look({ spot, place, label, area, thinking })     what is true now, a few times a second: the point on the object (null:
//                                                 not on screen), the number of the place, its words, the work area
//   c.hide()
//
// Invariants
//   - It never holds up the run. While it travels only the newest action waits; older ones are skipped.
//   - Travel is one animation of `transform` on the compositor, so a busy app does not make it stutter. Nothing runs per
//     frame here, and the place on the way is computed, not measured.
//   - Reduced motion, energy saving and a hidden window: it stands at the place at once and stays still.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { labelAt, path, pointAt } from "./ai-motion.js";

const SVG = '<svg viewBox="0 0 20 22" width="20" height="22"><path d="M2 1.6 17.4 11l-7 1.5-3.6 6.6z" fill="var(--of-accent)" stroke="var(--of-on-accent, #fff)" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const PATIENCE = 400; // ms without motion until it stands at a control
const PRESS = 170; // ms it stays after a press
const calm = () => document.hidden || document.documentElement.matches(".of-reduce-motion, .of-low-power") || matchMedia("(prefers-reduced-motion: reduce)").matches;

export class AiCursor {
  constructor() {
    this.arrow = h("span.of-aicursor__arrow");
    this.arrow.innerHTML = SVG;
    this.words = h("span.of-aicursor__words");
    this.label = h("span.of-aicursor__label", this.words);
    this.ring = h("span.of-aicursor__ring");
    this.el = h("div.of-aicursor", { "aria-hidden": "true" }, h("div.of-aicursor__float", this.ring, this.arrow, this.label));
    this.size = [0, 0];
    this.#reset();
  }

  #reset() {
    this.pos = null; // where it is, or where it is going
    this.trip = null; // { path, anim }
    this.next = null; // the newest action that has not been shown
    this.at = null; // the control it stands on; null: on the object
    this.seen = 0; // number of the place it has been to
    this.now = { spot: null, place: 0, label: "", area: null, thinking: false };
    this.wait = 0;
  }

  get shown() {
    return this.el.isConnected && this.el.classList.contains("is-in");
  }

  call(label, control) {
    if (control) this.next = { label, control, since: Date.now() };
    this.#go();
  }

  look(now) {
    this.now = now;
    this.#go();
  }

  hide() {
    if (!this.el.isConnected) return;
    clearTimeout(this.trip?.late);
    this.trip?.anim.cancel();
    clearTimeout(this.wait);
    this.el.classList.remove("is-in", "is-resting", "is-thinking");
    this.#reset();
    clearTimeout(this.gone);
    this.gone = setTimeout(() => this.el.remove(), 250);
  }

  // ------------------------------------------------------------ what comes next

  #go() {
    if (this.trip || this.wait) return; // it looks again when it has arrived
    const { spot, place, label } = this.now;
    if (this.next && calm()) {
      // no way to follow, so no stop on the way: only the object, and the control when no object comes
      if (spot && place > this.seen) this.next = null;
      else if (Date.now() - this.next.since < PATIENCE) return void (this.wait = setTimeout(() => ((this.wait = 0), this.#go()), 100));
    }
    if (this.next) {
      const { control, label: words } = this.next;
      this.next = null;
      const r = control.rect();
      if (r?.width) {
        const same = this.at?.key === control.key;
        this.at = control;
        return this.#travel([r.left + Math.min(r.width / 2, 60), r.top + r.height * 0.6], words, { over: true, still: same });
      }
    }
    if (spot && place > this.seen) {
      this.seen = place;
      this.at = null;
      return this.#travel(spot, label, { over: false });
    }
    if (!this.pos) return;
    // it rests: stay with the thing when the view moves, and go when it is not there any more
    const r = this.at?.rect();
    const to = this.at ? r?.width ? [r.left + Math.min(r.width / 2, 60), r.top + r.height * 0.6] : null : spot;
    if (!to) return this.hide();
    if (Math.hypot(to[0] - this.pos[0], to[1] - this.pos[1]) > 1) this.#stand(to);
    this.#say(this.now.thinking ? t("Thinking…") : this.said);
    this.el.classList.toggle("is-thinking", this.now.thinking);
  }

  // ------------------------------------------------------------ movement

  #travel(to, label, { over, still = false }) {
    this.said = label;
    this.el.classList.remove("is-resting", "is-thinking");
    this.el.classList.add("is-over"); // above the panels while it crosses them
    if (!this.el.isConnected) document.body.append(this.el);
    clearTimeout(this.gone);
    const from = this.pos || start(to);
    const arrive = () => {
      if (this.trip?.late) clearTimeout(this.trip.late);
      this.trip = null;
      this.pos = to;
      this.#stand(to);
      this.el.classList.toggle("is-over", over);
      if (!calm()) this.#press();
      this.el.classList.add("is-resting");
      this.wait = setTimeout(() => ((this.wait = 0), this.#go()), PRESS);
    };
    this.#say(label, to);
    this.el.classList.add("is-in");
    if (still || calm() || !this.el.animate) return arrive();
    const way = path(from, to, this.next ? 0.6 : 1);
    this.#stand(to, false); // where it is when the animation ends
    const anim = this.el.animate(way.points.map(([x, y]) => ({ transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)` })), { duration: way.ms });
    const trip = (this.trip = { way, anim });
    const end = () => this.trip === trip && arrive();
    anim.finished.then(end, () => {});
    trip.late = setTimeout(end, way.ms + 400); // the window went to the background on the way
  }

  /** Where it is right now, also on the way (window coordinates). */
  where() {
    return this.trip ? pointAt(this.trip.way, this.trip.anim.currentTime || 0) : this.pos;
  }

  #stand(to, words = true) {
    this.pos = to;
    this.el.style.transform = `translate3d(${Math.round(to[0])}px, ${Math.round(to[1])}px, 0)`;
    if (words) this.#place(to);
  }

  #press() {
    this.arrow.animate([{ transform: "scale(1)" }, { transform: "scale(0.8)" }, { transform: "scale(1)" }], { duration: 220, easing: "ease-out" });
    this.ring.animate([{ opacity: 0.9, transform: "scale(0.4)" }, { opacity: 0, transform: "scale(1.3)" }], { duration: 480, easing: "ease-out" });
  }

  // ------------------------------------------------------------ words

  #say(label, at = this.pos) {
    if (this.words.textContent !== label) {
      this.words.textContent = label;
      this.size = [this.label.offsetWidth, this.label.offsetHeight]; // the only measuring, once for each new sentence
    }
    this.label.hidden = !label;
    this.#place(at);
  }

  #place(at) {
    if (!at) return;
    const [x, y] = labelAt(at, this.size, this.now.area, [innerWidth, innerHeight]);
    const to = `translate(${x}px, ${y}px)`;
    if (this.label.style.transform !== to) this.label.style.transform = to;
  }
}

/** The first trip begins at the pill of the assistant, or right beside the place when there is none. */
function start(to) {
  const r = document.querySelector(".of-aipill:not(.hidden) .of-aipill__open")?.getBoundingClientRect();
  return r?.width ? [r.left + 14, r.top + r.height / 2] : [to[0] - 24, to[1] + 24];
}
