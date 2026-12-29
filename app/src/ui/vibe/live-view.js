// The live view: what the assistant is doing right now, where, and "Follow" (docs/vibe-studio.md ▸ "Watching the
// assistant work"). One per hub, installed with it (vibe/hub.js). It knows the sentence of every running chat, draws the
// marks on the canvas in front (live-adapters.js) and keeps the place in view while following is on.
//
//   const live = installLiveView(app, hub)     also hub.live
//   live.now(session) → { text, step?, detail? }
//   live.quiet(session) → ms                   how long nothing has been heard from the model or the tool
//   live.following / live.setFollow(on)        the switch; live.canFollow: there is a canvas to follow on
//   live.release()                            lets go of the view (the person looks elsewhere)
//   live.pointer / live.setPointer(on)        the pointer of the assistant is shown (hud.js keeps the switch)
//   live.on("change")                          sentence, place or switch changed
//
// Invariants
//   - Following ends with the first pan, zoom, click, key or edit of the person on the canvas, and stays off until they
//     switch it on again or, when they did not switch it off themselves, until the next request.
//   - The view moves only when the place is not visible already, and never selects or changes anything.
//   - The pointer (ai-cursor.js) goes to the control and to the thing of a real action, or it is not there. It is loaded
//     with the first run.
//   - Several pointers only while several helpers work at the same time: each has its own color and says its name.
//   - Positions are measured when something happened, when the person moves something, and else a few times a second.
//   - Marks and pointer are decoration: hidden from assistive technology, no pointer events, gone a moment after the work. Nothing
//     runs while no chat does.
import { Emitter, h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { doing, nowText } from "./now-text.js";
import { freshOf, placeOfCall, placeOfStep } from "./places.js";
import { sweep } from "./ai-motion.js";
import { adapterFor } from "./live-adapters.js";
import { controlOf } from "./ai-anchors.js";

const STAY = 3500; // ms a mark stays after a step
const HOLD = 1500; // ms the name of a step stays before "thinking" replaces it: most pauses are shorter
const MAX_MARKS = 8;
const PAUSE = 150; // ms between two looks at the positions when nothing happens
const MOVES = ["wheel", "pointermove", "scroll"];
const SAID = ["thinking", "text", "tool_start"];
const PAD = 3;
const HELPERS = 4; // pointers of helpers at the same time
const TINTS = ["#0f766e", "#b45309", "#be185d", "#1d4ed8"]; // white words on them have a contrast of 5 : 1

/** One pointer, and the last thing it is about. */
const track = () => ({ cursor: null, place: null, places: 0, born: 0, label: "", at: 0 });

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
    this.next = 0;
    this.me = track(); // the pointer of the chat itself; `places` counts, so that it goes to each one once
    this.helpers = new Map(); // id of a sub-agent → its own track
    this.pointer = true;
    this.drawn = null; // what the canvas shows: { doc, top } of its last paint
    this.soon = null; // the call that is being written
    this.still = false; // no frame has passed since the call began
    this.moved = (e) => {
      if (e.type === "pointermove" && !e.buttons) return;
      if (e.type !== "scroll") this.extra?.uncover();
      this.#look();
    };
    this.layer = h("div.of-aimarks", { "aria-hidden": "true" });
    hub.describeTool = (call) => doing(call, app.doc, app.doc?.office ? null : app.page);
    hub.on("activity", ({ session, ev }) => this.#activity(session, ev));
    hub.steps.on("step", (s) => {
      try {
        this.#step(s);
      } catch (e) {
        console.warn("live view:", e); // showing it must never hold up the run: the call still has its lock here
      }
    });
    for (const ev of ["studio", "doc", "page"]) app.on?.(ev, () => ((this.base = null), (this.seen = this.#edit()), this.emit("change")));
    app.on?.("rendered", () => (this.drawn = { doc: app.doc, top: this.#top() }));
    this.input = (e) => this.#input(e);
    // loaded while a request was already running: catch up
    for (const s of hub.running) {
      this.#listen(s);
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
  get cursor() {
    return this.me.cursor;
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
    s.on("event", (ev) => {
      this.heard.set(s, Date.now());
      if (s !== this.session || !this.pointer) return;
      if (ev.type === "tool_call_start") {
        // the model still writes the arguments: the pointer leaves for the control, and says no more than what is known
        this.soon = { name: ev.name, input: {} };
        this.#prepare();
      } else if (ev.type === "tool_start") this.soon = null;
      else if (ev.type === "tool_call_dropped" || (ev.type === "tool_end" && ev.isError)) {
        this.soon = null;
        this.cursor?.drop();
      }
    });
  }

  #prepare() {
    if (this.soon) this.cursor?.prepare(doing(this.soon, null, null, { name: 0 }), controlOf(this.soon, this.app, this.place));
  }

  #activity(s, ev) {
    this.#listen(s);
    const said = ev && !ev.agentId && SAID.includes(ev.type);
    if (said && (ev.type === "tool_start" || ev.type !== this.last.get(s)?.type)) {
      this.last.set(s, ev);
      if (ev.type === "tool_start" && s === this.session) {
        const place = placeOfCall(ev.name, ev.input, this.app.doc);
        if (this.cursor) this.cursor.call(this.#words(ev), controlOf(ev, this.app, place));
        this.still = true;
        requestAnimationFrame(() => (this.still = false));
        this.#at(place, this.me, this.#words(ev));
      }
      this.emit("change");
    }
    if (!ev && s.runStatus.state === "preparing") this.last.delete(s); // the words of an earlier run
    if (!ev) this.#running();
    this.#helpers();
  }

  #running() {
    const on = this.hub.running.length > 0;
    if (on === !!this.timer) return;
    if (on) {
      this.following = !this.off;
      this.place = null; // of an earlier run
      this.base = null;
      this.seen = this.#edit();
      this.timer = setInterval(() => this.#tick(), 200);
      for (const e of ["wheel", "pointerdown", "keydown"]) window.addEventListener(e, this.input, { capture: true, passive: true });
      for (const e of MOVES) window.addEventListener(e, this.moved, { capture: true, passive: true });
      this.#loadCursor();
    } else {
      clearInterval(this.timer);
      this.timer = 0;
      for (const e of ["wheel", "pointerdown", "keydown"]) window.removeEventListener(e, this.input, { capture: true });
      for (const e of MOVES) window.removeEventListener(e, this.moved, { capture: true });
      this.until = Math.min(this.until, Date.now() + STAY);
      this.bye = Date.now() + STAY;
    }
    this.emit("change");
  }

  #step(step) {
    if (step.undoes || (this.session && step.chat !== this.session.id)) return;
    // the pointer names what was done at its place: a question or a plan has no place and does not change it
    const place = placeOfStep(step, this.hub.files, this.app.doc);
    const who = this.#who(step.agent);
    if (!this.#at(place, who, this.#words(step))) return;
    if (!who.cursor || !this.pointer || place.doc !== this.app.doc) return;
    // at once, not in the next frame: the canvas still has the picture from before, and the pointer can leave now
    const old = this.drawn?.doc === place.doc ? this.drawn.top !== this.#top() : this.still;
    this.#show();
    const { rects, box } = this.#measure(place);
    if (!rects.length) return;
    this.#point(who, rects, box);
    this.extra?.appear({ adapter: this.adapter, app: this.app, place, rects, fresh: freshOf(step, place), old, eta: (i) => who.cursor.eta(i) });
  }

  // ------------------------------------------------------------ several at the same time

  #busy() {
    return (this.session?.runStatus.agents || []).filter((a) => a.status === "running");
  }
  /** Whose pointer shows a step: that of the helper while several work, else the one of the chat. */
  #who(id) {
    const list = id && this.extra ? this.#busy() : [];
    const agent = list.length > 1 && list.find((a) => a.id === id);
    if (!agent) return this.me;
    let who = this.helpers.get(id);
    if (!who && this.helpers.size < HELPERS) {
      const used = [...this.helpers.values()].map((x) => x.color);
      who = Object.assign(track(), { color: TINTS.find((c) => !used.includes(c)) });
      const role = String(agent.role).trim();
      who.cursor = new this.extra.AiCursor({ name: role.length > 16 ? `${role.slice(0, 15)}…` : role, color: who.color });
      this.helpers.set(id, who);
      this.me.place = null; // the chat itself only waits for them now
      this.cursor?.hide();
    }
    return who || this.me;
  }
  /** Those that have finished go. */
  #helpers() {
    if (!this.helpers.size) return;
    const list = this.#busy();
    for (const [id, x] of this.helpers) {
      if (this.pointer && this.timer && list.some((a) => a.id === id)) continue;
      this.helpers.delete(id);
      setTimeout(() => x.cursor.hide(), this.pointer ? 900 : 0); // the last step can still be seen
    }
  }

  /** The words at the pointer: short, the verb first; on a narrow window the kind of thing instead of its name. */
  #words(call) {
    const { app } = this;
    return doing(call, app.doc, app.doc?.office ? null : app.page, { name: innerWidth < 640 ? 0 : 20 });
  }

  async #loadCursor() {
    if (!this.pointer || !this.timer) return;
    if (!this.cursor) {
      const [a, b] = await Promise.all([import("./ai-cursor.js"), import("./ai-appear.js")]);
      this.extra = { ...a, ...b };
      this.me.cursor ||= new a.AiCursor();
      const last = this.session && this.last.get(this.session);
      if (last?.type === "tool_start") this.cursor.call(this.#words(last), controlOf(last, this.app, this.place));
      this.#prepare();
    }
    this.#look();
  }
  setPointer(on) {
    this.pointer = on;
    if (on) this.#loadCursor();
    else {
      this.cursor?.hide();
      this.#helpers();
    }
  }

  /** Measures and draws in the next frame. */
  #look() {
    clearTimeout(this.next);
    this.next = 0;
    this.raf ||= requestAnimationFrame(() => this.#draw());
  }

  #at(place, who, label) {
    if (!place || !(place.ids?.length || place.blocks || place.cells || place.file)) return false;
    this.place = place;
    this.pending = true;
    Object.assign(who, { place, label, places: who.places + 1, born: Date.now() });
    this.until = Date.now() + STAY;
    this.#look();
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
    this.#look();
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
  #top() {
    const hist = this.app.doc?.history;
    return hist?.entries[hist.index - 1] || null;
  }
  /** The newest edit of the person (edits of the assistant carry a tag). */
  #edit() {
    const top = this.#top();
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
      this.extra?.uncover();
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

  /** Tells a pointer what is true now. */
  #point(who, rects, box) {
    const { cursor } = who;
    if (!cursor || !this.pointer) return false;
    if (!this.timer && Date.now() > this.bye) cursor.hide();
    else {
      const stops = box ? sweep(rects).filter(([x, y]) => x > box.left && x < box.right - 4 && y > box.top && y < box.bottom - 4) : [];
      const { state, since } = this.session?.runStatus || {};
      const thinking = who === this.me && state === "thinking" && Date.now() - since > HOLD;
      cursor.look({ stops, rects, place: who.places, born: who.born, label: who.label, area: box, thinking, where: `${this.app.studio}/${this.app.docs?.indexOf(this.app.doc)}` });
    }
    return cursor.shown;
  }

  /** Where the things of a place are now. */
  #measure(place) {
    let box = null;
    const rects = (place?.doc === this.app.doc && this.#try((a) => {
      box = a.el(this.app).getBoundingClientRect();
      return a.rects(this.app, place).slice(0, MAX_MARKS).filter((r) => [r.left, r.top, r.width, r.height].every(Number.isFinite));
    })) || [];
    box ||= this.#try((a) => a.el(this.app).getBoundingClientRect());
    return { rects, box };
  }

  #draw() {
    this.raf = 0;
    if (this.pending) this.#show();
    const here = this.place && this.place.doc === this.app.doc;
    const show = here && Date.now() < this.until; // the marks go after a moment, the pointer rests until the run ends
    const { rects, box } = this.#measure(show || this.cursor?.shown ? this.place : null);
    const list = show && box ? rects : [];
    if (list.length) {
      this.layer.style.clipPath = `inset(${box.top}px ${Math.max(0, innerWidth - box.right)}px ${Math.max(0, innerHeight - box.bottom)}px ${box.left}px)`;
      if (!this.layer.isConnected) document.body.append(this.layer);
    }
    list.forEach((r, i) => {
      const el = this.layer.children[i] || this.layer.appendChild(h("div.of-aimark", i ? null : h("span", t("AI"))));
      el.style.transform = `translate(${Math.round(r.left - PAD)}px, ${Math.round(r.top - PAD)}px)`;
      el.classList.toggle("is-in", r.top - box.top < 20); // no room above for the label
      el.style.width = `${Math.round(Math.max(2, r.width) + PAD * 2)}px`;
      el.style.height = `${Math.round(Math.max(2, r.height) + PAD * 2)}px`;
    });
    while (this.layer.children.length > list.length) this.layer.lastChild.remove();
    let on = false;
    for (const who of [this.me, ...this.helpers.values()]) {
      const m = who.place === this.place ? { rects, box } : this.#measure(who.place);
      on = this.#point(who, m.rects, m.box) || on;
    }
    this.layer.classList.toggle("has-cursor", on);
    if (!show) this.layer.remove();
    if (show || on) this.next = setTimeout(() => this.#look(), PAUSE);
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
