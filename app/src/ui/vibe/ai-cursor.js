// The pointer of the assistant: it travels to the control that belongs to a real action and on to the object. Loaded with
// the first run (live-view.js, which decides what is shown). Decoration only: it sends no events, takes no focus, is hidden
// from assistive technology and never touches the mouse or the selection of the person.
//   const c = new AiCursor({ name?, color? })     with a name: the pointer of one of several helpers
//   c.prepare(label, control)  the model writes a call: the pointer leaves for its control, before anything happens
//   c.drop()                   that call never came, or it failed: back to waiting, without words
//   c.call(label, control)     an action began; control: ai-anchors.js, or null when there is none on screen
//   c.look({ stops, rects, place, born, label, area, thinking, where })     what is true now, a few times a second: the points on the
//                              objects ([]: not on screen), where they are (for the frame), the number of the place and when it changed, its words, the work
//                              area, and the canvas they are on (another one is not travelled to: it jumps)
//   c.eta(i)                   ms until it is at stop i
//   c.hide()
//
// Invariants
//   - It never holds up the run. The object counts more than the control: a trip to a control ends when the change is there.
//   - Not later than about LATE ms after a change: trips get shorter, stops are left out, far ways are a jump.
//   - Travel is one animation on the compositor, so a busy app does not make it stutter. Nothing runs per frame here.
//   - Reduced motion, energy saving and a hidden window: it stands at the place at once and stays still, with a second
//     outline instead of the glow.
//   - The frame stands around the thing it has reached and goes when it leaves for the next one. It lies outside of the thing,
//     has no handles and glows outward only, so nobody takes it for a selection. No other mark is shown meanwhile.
//   - The trail follows the real way, only while it moves; a jump has none.
//   - The tip shows the exact point: at rest only the glow around the arrow moves, never the arrow.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { frameOf, labelAt, path, pointAt, timing, trail } from "./ai-motion.js";

/** Every corner is an arc. The outline of the tip, not its fill, ends at (0, 0): that is the point it shows. */
const SHAPE = "M-0.4 3.56A2.7 2.7 0 0 1 3.54 0.5L18.28 8.92A2.9 2.9 0 0 1 17.48 14.27L12.83 15.31A2.4 2.4 0 0 0 11.2 16.61L9.44 20.25A2.9 2.9 0 0 1 4.03 19.75z";
const SVG = `<svg viewBox="0 0 20 22" width="20" height="22">${["edge", "calm", "line", "fill"].map((c) => `<path class="of-aicursor__${c}" d="${SHAPE}"/>`).join("")}</svg>`;
const LATE = 300; // ms
const FRAMES = 160; // ms of it that a busy app needs until the first picture of a trip
const QUICK = 600; // ms: steps that follow each other faster than this need no way over the control
const PATIENCE = 400; // ms without motion until it stands at a control
const FINISH = { control: 90, object: 150 }; // a trip with less than this left is finished before the next one
export const calm = () => document.hidden || document.documentElement.matches(".of-reduce-motion, .of-low-power") || matchMedia("(prefers-reduced-motion: reduce)").matches;
const tr = ([x, y]) => `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;

export class AiCursor {
  constructor({ name = "", color = "" } = {}) {
    this.name = name;
    this.arrow = h("span.of-aicursor__arrow");
    this.arrow.innerHTML = SVG;
    this.words = h("span.of-aicursor__words");
    this.label = h("span.of-aicursor__label", this.words);
    this.ring = h("span.of-aicursor__ring");
    this.glow = h("span.of-aicursor__glow", h("i"));
    this.el = h("div.of-aicursor", { "aria-hidden": "true" }, this.glow, this.ring, this.arrow, this.label);
    this.box = h("i");
    this.frame = h("div.of-aiframe", { "aria-hidden": "true" }, this.box);
    this.tail = null;
    if (color) for (const el of [this.el, this.frame]) el.style.setProperty("--of-ai-tint", color);
    this.size = [0, 0];
    this.#reset();
  }

  #reset() {
    this.pos = null; // where it is, or where it is going
    this.trip = null; // { way, anim, ms, t0, to: "control" | "object" }
    this.next = null; // the newest control that has not been shown
    this.at = null; // the control it stands on; null: on the object
    this.early = false; // it stands there for a call that is still being written
    this.seen = 0; // number of the place it goes to or has been to
    this.arrived = 0; // … and the last one it reached
    this.where = "";
    this.now = { stops: [], rects: [], place: 0, born: 0, label: "", area: null, thinking: false };
    this.wait = 0;
  }

  get shown() {
    return this.el.isConnected && this.el.classList.contains("is-in");
  }

  prepare(label, control) {
    if (control && !calm()) this.next = { label, control, since: Date.now(), place: this.now.place, early: true };
    this.#go();
  }

  drop() {
    if (this.next?.early) this.next = null;
    if (!this.at) return;
    this.early = false;
    this.said = ""; // nothing was done there, so nothing is claimed
    this.#rest();
  }

  call(label, control) {
    if (control && this.early && this.at?.key === control.key) this.#begun(label);
    else if (control) this.next = { label, control, since: Date.now(), place: this.now.place, early: false };
    this.#go();
  }

  look(now) {
    this.now = now;
    this.#go();
    this.#surround();
  }

  eta(i = 0) {
    const s = this.trip;
    if (!s) return 0;
    const n = Math.max(1, this.now.stops.length - 1);
    return Math.max(0, s.t0 + s.ms + (s.sweep * Math.min(i, n)) / n - performance.now());
  }

  hide() {
    if (!this.el.isConnected) return;
    this.#cut();
    clearTimeout(this.wait);
    this.el.classList.remove("is-in", "is-resting", "is-thinking");
    this.frame.classList.remove("is-in", "is-thinking");
    this.#reset();
    clearTimeout(this.gone);
    this.gone = setTimeout(() => (this.el.remove(), this.frame.remove()), 250);
  }

  // ------------------------------------------------------------ what comes next

  #go() {
    const { stops, place, label, born } = this.now;
    const object = place > this.seen && stops.length;
    if (this.trip) {
      // on the last part of the way it goes on, and looks again when it has arrived. A trip that has no picture yet,
      // because the app was too busy to paint, is taken back
      const { trip } = this;
      const at = trip.anim.currentTime || 0;
      const stuck = at < 20 && performance.now() - trip.t0 > trip.ms;
      if (!object || (trip.ms - at <= FINISH[trip.to] && !stuck)) return;
      this.pos = this.#cut();
    }
    if (this.wait) return;
    if (this.next && place > this.next.place) this.next = null; // what it was for has happened
    if (object) {
      this.seen = place;
      this.at = null;
      this.early = false;
      return this.#travel(stops, label, { to: "object", left: born + LATE - FRAMES - Date.now() });
    }
    if (this.next && calm() && Date.now() - this.next.since < PATIENCE) return void (this.wait = setTimeout(() => ((this.wait = 0), this.#go()), 100));
    if (this.next && Date.now() - born >= QUICK) {
      const { control, label: words, early } = this.next;
      this.next = null;
      const r = control.rect();
      if (r?.width) {
        const same = this.at?.key === control.key;
        this.at = control;
        this.early = early;
        return this.#travel([tip(r)], words, { to: "control", still: same });
      }
    }
    this.#rest();
  }

  /** Stays with the thing when the view moves, and goes when it is not there any more. */
  #rest() {
    if (!this.pos || this.trip) return;
    const r = this.at?.rect();
    const to = this.at ? r?.width && tip(r) : this.now.stops.at(-1);
    if (!to) return this.hide();
    if (Math.hypot(to[0] - this.pos[0], to[1] - this.pos[1]) > 1) this.#stand(to);
    const waits = this.now.thinking && !this.early;
    this.#say(waits ? t("Thinking…") : this.said);
    this.el.classList.toggle("is-thinking", waits || this.early);
  }

  #begun(label) {
    this.early = false;
    this.said = label;
    if (!this.trip) this.#press();
  }

  /** The frame: styles are written only when the thing or the view has moved. */
  #surround() {
    const { rects = [], area, place, thinking } = this.now;
    const f = this.shown && this.arrived === place && place ? frameOf(rects, area) : null;
    this.frame.classList.toggle("is-in", !!f);
    this.frame.classList.toggle("is-thinking", !!f && thinking);
    if (!f) return;
    const key = [f.left, f.top, f.width, f.height, area.left, area.top, area.right, area.bottom, innerWidth, innerHeight].join();
    if (key !== this.framed) {
      this.framed = key;
      this.box.style.cssText = `transform: translate(${f.left}px, ${f.top}px); width: ${f.width}px; height: ${f.height}px`;
      this.frame.style.clipPath = `inset(${area.top}px ${Math.max(0, innerWidth - area.right)}px ${Math.max(0, innerHeight - area.bottom)}px ${area.left}px)`;
    }
    if (!this.frame.isConnected) document.body.append(this.frame);
  }

  // ------------------------------------------------------------ movement

  /** The way it leaves behind: a few still pieces, each fades in and out by itself. */
  #trail(way) {
    const tail = h("div.of-aitrail", { "aria-hidden": "true" });
    tail.style.setProperty("--of-ai-tint", this.el.style.getPropertyValue("--of-ai-tint"));
    if (!this.name) tail.removeAttribute("style");
    const end = Math.max(0, ...trail(way).map((p) => {
      const piece = tail.appendChild(h("i"));
      const at = (thick) => `translate(${(p.at[0] + 7).toFixed(1)}px, ${(p.at[1] + 8).toFixed(1)}px) rotate(${p.angle.toFixed(3)}rad) scale(${(p.length / 10 + 0.2).toFixed(2)}, ${thick})`;
      piece.animate([{ opacity: 0, transform: at(1), offset: 0 }, { opacity: 0, transform: at(1), offset: (p.start / p.end) * 0.98 }, { opacity: 0.75, transform: at(1), offset: p.start / p.end }, { opacity: 0, transform: at(0.2), offset: 1 }], { duration: p.end, fill: "both" });
      return p.end;
    }));
    document.body.append(tail);
    this.tail = tail;
    setTimeout(() => tail.remove(), end + 30);
  }

  #travel(stops, label, { to: kind, left = Infinity, still = false }) {
    const [first] = stops;
    const last = stops.at(-1);
    this.said = label;
    this.el.classList.remove("is-resting", "is-thinking");
    this.el.classList.add("is-over"); // above the panels while it crosses them
    if (!this.el.isConnected) document.body.append(this.el);
    clearTimeout(this.gone);
    const from = this.pos || start(first);
    const far = !!this.where && this.where !== this.now.where;
    this.where = this.now.where;
    const reached = () => {
      if (kind !== "object") return;
      this.arrived = this.seen;
      this.#surround();
    };
    const arrive = () => {
      clearTimeout(this.trip?.late);
      this.trip = null;
      reached();
      this.#stand(last);
      this.el.classList.toggle("is-over", kind === "control");
      if (!calm() && !this.early) this.#press();
      this.el.classList.add("is-resting");
      this.#go();
    };
    this.#say(label, last);
    this.el.classList.add("is-in");
    if (still || calm() || !this.el.animate || Math.hypot(last[0] - from[0], last[1] - from[1]) < 3) return arrive();
    const { ms, jump } = timing(from, first, left, far);
    const way = path(from, first, ms);
    const sweep = stops.length > 1 ? Math.min(160, 30 * stops.length) : 0;
    let frames = way.points.map((p, i, a) => ({ transform: tr(p), offset: (i / (a.length - 1)) * (ms / (ms + sweep)) }));
    if (jump) frames = [{ opacity: 1, transform: tr(from), offset: 0 }, { opacity: 0, transform: tr(from), offset: 0.4 }, { opacity: 0, transform: tr(first), offset: 0.41 }, { opacity: 1, transform: tr(first), offset: ms / (ms + sweep) }];
    for (let i = 1; i < stops.length; i++) frames.push({ transform: tr(stops[i]), offset: (ms + (sweep * i) / (stops.length - 1)) / (ms + sweep), ...(jump ? { opacity: 1 } : {}) });
    this.#stand(last, false); // where it is when the animation ends
    const anim = this.el.animate(frames, { duration: ms + sweep });
    if (kind === "object") this.#surround(); // it leaves the thing before
    if (!jump) this.#trail(way);
    const trip = (this.trip = { way, anim, jump, from, ms, sweep, to: kind, t0: performance.now() });
    const end = () => this.trip === trip && arrive();
    anim.finished.then(end, () => {});
    trip.late = setTimeout(end, ms + sweep + 400); // the window went to the background on the way
    if (sweep) setTimeout(() => this.trip === trip && reached(), ms);
  }

  /** Ends the trip; → where it is right now (window coordinates). */
  #cut() {
    const { trip } = this;
    if (!trip) return this.pos;
    const at = trip.anim.currentTime || 0;
    this.trip = null;
    clearTimeout(trip.late);
    trip.anim.cancel();
    this.tail?.remove();
    return trip.jump ? (at < trip.ms * 0.4 ? trip.from : trip.way.points.at(-1)) : pointAt(trip.way, at);
  }

  #stand(to, words = true) {
    this.pos = to;
    this.el.style.transform = `translate3d(${Math.round(to[0])}px, ${Math.round(to[1])}px, 0)`;
    if (words) this.#place(to);
  }

  #press() {
    if (calm()) return;
    this.arrow.animate([{ transform: "scale(1)" }, { transform: "scale(0.8)" }, { transform: "scale(1)" }], { duration: 220, easing: "ease-out" });
    this.glow.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 1, transform: "scale(0.5)", offset: 0.25 }, { opacity: 1, transform: "scale(1)" }], { duration: 440, easing: "ease-out" });
    this.ring.animate([{ opacity: 0.9, transform: "scale(0.4)" }, { opacity: 0, transform: "scale(1.3)" }], { duration: 480, easing: "ease-out" });
  }

  // ------------------------------------------------------------ words

  #say(label, at = this.pos) {
    const text = this.name && label ? `${this.name}: ${label}` : label || this.name;
    if (this.words.textContent !== text) {
      this.words.textContent = text;
      this.size = [this.label.offsetWidth, this.label.offsetHeight]; // the only measuring, once for each new sentence
    }
    this.label.hidden = !text;
    this.#place(at);
  }

  #place(at) {
    if (!at) return;
    const [x, y] = labelAt(at, this.size, this.now.area, [innerWidth, innerHeight]);
    const to = `translate(${x}px, ${y}px)`;
    if (this.label.style.transform !== to) this.label.style.transform = to;
  }
}

/** The point on a control. */
const tip = (r) => [r.left + Math.min(r.width / 2, 60), r.top + r.height * 0.6];

/** The first trip begins at the pill of the assistant, or right beside the place when there is none. */
function start(to) {
  const r = document.querySelector(".of-aipill:not(.hidden) .of-aipill__open")?.getBoundingClientRect();
  return r?.width ? [r.left + 14, r.top + r.height / 2] : [to[0] - 24, to[1] + 24];
}
