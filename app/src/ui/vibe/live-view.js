// The live view: what the assistant is doing right now, where, and "Follow" (docs/vibe-studio.md ▸ "Watching the
// assistant work"). One per hub, installed with it (vibe/hub.js). It knows the sentence of every running chat, draws the
// marks on the canvas in front (live-adapters.js) and keeps the place in view while following is on.
//
//   const live = installLiveView(app, hub)     also hub.live
//   live.now(session) → { text, step?, detail? }
//   live.quiet(session) → ms                   how long nothing has been heard from the model or the tool
//   live.following / live.setFollow(on)        the switch; live.canFollow: there is a canvas to follow on
//   live.release()                            lets go of the view (the person looks elsewhere)
//   live.on("change")                          sentence, place or switch changed
//
// Invariants
//   - Following ends with the first pan, zoom, click, key or edit of the person on the canvas, and stays off until they
//     switch it on again or, when they did not switch it off themselves, until the next request.
//   - The view moves only when the place is not visible already, and never selects or changes anything.
//   - The pointer (ai-cursor.js) stands on something the assistant is changing or reading right now, or not at all.
//   - Marks and pointer are decoration: hidden from assistive technology, no pointer events, gone a moment after the work. Nothing
//     runs while no chat does.
import { Emitter, h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { doing, nowText } from "./now-text.js";
import { placeOfCall, placeOfStep } from "./places.js";
import { adapterFor } from "./live-adapters.js";
import { anchorOf, createAiCursor } from "./ai-cursor.js";

const STAY = 3500; // ms a mark stays after a step
const HOLD = 1500; // ms the name of a step stays before "thinking" replaces it: most pauses are shorter
const MAX_MARKS = 8;
const SAID = ["thinking", "text", "tool_start"];
const PAD = 3;

export class LiveView extends Emitter {
  constructor(app, hub) {
    super();
    this.app = app;
    this.hub = hub;
    this.last = new WeakMap(); // session → its latest event with a sentence
    this.heard = new WeakMap(); // session → time of its latest event
    this.said = "";
    this.following = true;
    this.off = false; // the person switched following off
    this.place = null;
    this.until = 0;
    this.pending = false; // a place that is not shown yet
    this.base = null; // what the camera looked like after our last move
    this.seen = null; // latest edit in the document's history
    this.could = null; // canFollow at the last look
    this.size = null; // of the canvas at the last look
    this.timer = 0;
    this.raf = 0;
    this.cursor = createAiCursor();
    this.label = ""; // what is done at the place, in words
    this.anchor = null; // { el, until }: a button or panel the call is about
    this.layer = h("div.of-aimarks", { "aria-hidden": "true" });
    hub.describeTool = (call) => doing(call, app.doc, app.doc?.office ? null : app.page);
    hub.on("activity", ({ session, ev }) => this.#activity(session, ev));
    hub.steps.on("step", (s) => this.#step(s));
    for (const ev of ["studio", "doc", "page"]) app.on?.(ev, () => ((this.base = null), (this.seen = this.#edit()), this.emit("change")));
    this.input = (e) => this.#input(e);
    // loaded while a request was already running: catch up
    for (const s of hub.running) {
      const ev = s.live.findLast((e) => !e.agentId && SAID.includes(e.type));
      if (ev) this.last.set(s, ev);
    }
    this.#running();
    const step = hub.steps.steps.at(-1);
    if (step && this.session?.id === step.chat && Date.now() - step.time < STAY) this.#step(step);
  }

  get session() {
    const list = this.hub.running;
    return list.includes(this.hub.active) ? this.hub.active : list.at(-1) || null;
  }
  get canFollow() {
    return !!this.adapter;
  }
  get adapter() {
    try {
      return adapterFor(this.app, this.hub);
    } catch {
      return null;
    }
  }

  now(s) {
    const { app } = this;
    const status = s.runStatus;
    let last = this.last.get(s);
    if (status.state === "thinking" && (last?.type !== "tool_start" || last.name === "ask_user" || Date.now() - status.since > HOLD)) last = { type: "thinking" };
    return nowText({ status, plan: s.plan, fixing: s.fixing, waiting: !!(s.pendingPlan || s.pendingAsks.length || s.pendingApprovals.length), last, doc: app.doc, page: app.doc?.office ? null : app.page });
  }

  quiet(s) {
    const { state, since } = s.runStatus;
    return ["thinking", "writing", "calling", "preparing"].includes(state) ? Date.now() - Math.max(this.heard.get(s) || 0, since) : 0;
  }

  // ------------------------------------------------------------ the work

  /** Every event counts as a sign of life; the hub only passes on some of them. */
  #listen(s) {
    if (this.heard.has(s)) return;
    this.heard.set(s, Date.now());
    s.on("event", () => this.heard.set(s, Date.now()));
  }

  #activity(s, ev) {
    this.#listen(s);
    const said = ev && !ev.agentId && SAID.includes(ev.type);
    if (said && (ev.type === "tool_start" || ev.type !== this.last.get(s)?.type)) {
      this.last.set(s, ev);
      if (ev.type === "tool_start" && s === this.session) {
        this.#label(ev, this.#at(placeOfCall(ev.name, ev.input, this.app.doc)), this.#anchorAt(ev.name));
      }
      this.emit("change");
    }
    if (!ev && s.runStatus.state === "preparing") this.last.delete(s); // the words of an earlier run
    if (!ev) this.#running();
  }

  #running() {
    const on = this.hub.running.length > 0;
    if (on === !!this.timer) return;
    if (on) {
      this.following = !this.off;
      this.base = null;
      this.seen = this.#edit();
      this.timer = setInterval(() => this.#tick(), 200);
      for (const e of ["wheel", "pointerdown", "keydown"]) window.addEventListener(e, this.input, { capture: true, passive: true });
    } else {
      clearInterval(this.timer);
      this.timer = 0;
      for (const e of ["wheel", "pointerdown", "keydown"]) window.removeEventListener(e, this.input, { capture: true });
      this.until = Math.min(this.until, Date.now() + STAY);
    }
    this.emit("change");
  }

  #step(step) {
    if (step.undoes || (this.session && step.chat !== this.session.id)) return;
    this.#label(step, this.#at(placeOfStep(step, this.hub.files, this.app.doc)), this.#anchorAt(step.name)); // the button may be there only now
    this.done = true;
  }

  /** The pointer names what was done at its place: a question or a plan has no place and does not change it. */
  #label(call, ...found) {
    if (found.some(Boolean)) this.label = this.hub.describeTool(call);
  }

  #anchorAt(name) {
    const el = anchorOf(name === "call_tool" ? "" : name);
    if (!el) return false;
    this.anchor = { el, until: Date.now() + STAY };
    this.raf ||= requestAnimationFrame(() => this.#draw());
    return true;
  }

  #at(place) {
    if (!place || !(place.ids?.length || place.blocks || place.cells || place.file)) return false;
    this.place = place;
    this.pending = true;
    this.until = Date.now() + STAY;
    this.raf ||= requestAnimationFrame(() => this.#draw());
    return true;
  }

  // ------------------------------------------------------------ following

  setFollow(on) {
    this.off = !on;
    this.following = on;
    this.base = null;
    this.seen = this.#edit();
    this.pending = !!this.place;
    if (on && this.place) this.until = Date.now() + STAY;
    this.raf ||= requestAnimationFrame(() => this.#draw());
    this.emit("change");
  }
  release() {
    if (!this.following) return;
    this.following = false;
    this.emit("change");
  }

  #input(e) {
    if (!this.following || !(e.target instanceof Node)) return;
    if (e.type === "keydown" && ["Shift", "Control", "Alt", "Meta", "Tab", "Escape"].includes(e.key)) return;
    const el = this.#try((a) => a.el(this.app, this.hub));
    if (el?.contains(e.target) || (e.type === "keydown" && e.target === document.body && this.app.studio !== "vibe")) this.release();
  }
  /** The newest edit of the person (edits of the assistant carry a tag). */
  #edit() {
    const hist = this.app.doc?.history;
    const top = hist?.entries[hist.index - 1];
    return top && !top.tag ? top : null;
  }
  #try(fn) {
    try {
      const a = this.adapter;
      return a ? fn(a) : null;
    } catch {
      return null; // the view is being built or closed
    }
  }

  #tick() {
    const edit = this.#edit();
    if (edit !== this.seen) {
      this.seen = edit;
      if (edit) this.release();
    }
    const cam = this.#try((a) => a.camera?.(this.app));
    if (this.following && cam && this.base && cam[0] === this.base[0] && cam[1] !== this.base[1]) this.release();
    if (cam) this.base = cam;
    // the canvas got another size (a narrower window, the voice bar): the place may be outside now
    const o = this.#try((a) => a.el(this.app).getBoundingClientRect());
    const size = o && `${Math.round(o.width)}x${Math.round(o.height)}`;
    if (size && this.size && size !== this.size && this.place) {
      this.pending = true;
      this.until = Math.max(this.until, Date.now() + 1200);
      this.raf ||= requestAnimationFrame(() => this.#draw());
    }
    this.size = size;
    const said = this.session ? this.now(this.session).text : "";
    if (said !== this.said) (this.said = said), this.emit("change");
    if (this.could !== this.canFollow) (this.could = this.canFollow), this.emit("change");
    this.#show();
  }

  #show() {
    const { place, app } = this;
    if (!this.following || !this.pending || !place || place.doc !== app.doc) return;
    this.#try((a) => {
      if (this.#visible(a)) return void (this.pending = false);
      if (Date.now() > this.until) return void (this.pending = false);
      a.reveal(app, place);
      this.base = null; // our own move
      this.until = Math.max(this.until, Date.now() + 1200);
      if (app.studio === "vibe") this.pending = false;
    });
  }
  #visible(a) {
    const list = a.rects(this.app, this.place);
    if (!list.length) return false;
    const o = a.el(this.app).getBoundingClientRect();
    // large things count as visible when their middle is
    return list.some((r) => {
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      return x > o.left + 8 && x < o.right - 8 && y > o.top + 8 && y < o.bottom - 8;
    });
  }

  // ------------------------------------------------------------ marks

  /** Puts the pointer on the first visible mark, else on the button the call is about. */
  #point(marks, box) {
    const m = marks.map((r) => [r.left + r.width - Math.min(14, r.width / 2), r.top + r.height - Math.min(12, r.height / 2)]).find(([x, y]) => x > box.left && x < box.right - 4 && y > box.top && y < box.bottom - 4);
    const a = !m && this.anchor && Date.now() < this.anchor.until && this.anchor.el.isConnected ? this.anchor.el.getBoundingClientRect() : null;
    if (m) this.cursor.point(m[0], m[1], this.label);
    else if (a?.width) this.cursor.point(a.left + a.width / 2, a.top + a.height * 0.6, this.label, true);
    else {
      this.cursor.hide();
      return false;
    }
    if (this.done) this.cursor.tap();
    this.done = false;
    return true;
  }

  #draw() {
    this.raf = 0;
    const show = this.place && this.place.doc === this.app.doc && Date.now() < this.until;
    let top = 0;
    let box = null;
    const list = (show && this.#try((a) => {
      const o = a.el(this.app).getBoundingClientRect();
      top = o.top;
      box = o;
      this.layer.style.clipPath = `inset(${o.top}px ${Math.max(0, innerWidth - o.right)}px ${Math.max(0, innerHeight - o.bottom)}px ${o.left}px)`;
      return a.rects(this.app, this.place).slice(0, MAX_MARKS).filter((r) => [r.left, r.top, r.width, r.height].every(Number.isFinite));
    })) || [];
    if (!this.layer.isConnected && list.length) document.body.append(this.layer);
    list.forEach((r, i) => {
      const el = this.layer.children[i] || this.layer.appendChild(h("div.of-aimark", i ? null : h("span", t("AI"))));
      el.style.transform = `translate(${Math.round(r.left - PAD)}px, ${Math.round(r.top - PAD)}px)`;
      el.classList.toggle("is-in", r.top - top < 20); // no room above for the label
      el.style.width = `${Math.round(Math.max(2, r.width) + PAD * 2)}px`;
      el.style.height = `${Math.round(Math.max(2, r.height) + PAD * 2)}px`;
    });
    while (this.layer.children.length > list.length) this.layer.lastChild.remove();
    const on = this.#point(list, box);
    this.layer.classList.toggle("has-cursor", on);
    if (show || on) this.raf = requestAnimationFrame(() => this.#draw());
    else this.layer.remove();
  }
}

export function installLiveView(app, hub) {
  return (hub.live ||= new LiveView(app, hub));
}

/** The Follow switch, for the chat's Now line and the pill. */
export function followSwitch(live) {
  const el = h("button.of-follow", { type: "button", role: "switch", title: t("Keeps the place where the assistant works in view. Moving the canvas or editing switches it off.") }, h("span.of-follow__knob", { "aria-hidden": "true" }), h("span", t("Follow")));
  el.addEventListener("click", () => live.setFollow(!live.following));
  const paint = () => {
    el.setAttribute("aria-checked", String(live.following));
    el.hidden = !live.canFollow;
  };
  live.on("change", paint);
  paint();
  return el;
}
