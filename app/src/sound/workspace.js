// The workspace of one Sound document: it holds the document, the session and the runtime together and mounts the
// parts of the studio. Every part gets the same object `ws` and nothing else:
//
//   ws.app / ws.doc / ws.readOnly / ws.problems      problems: what validate.js found when the file was opened
//   ws.model() → the model                            never change it; every edit goes through run()
//   ws.run(op | ops, label, { coalesce }?) → ids      one undo step (engine/sound/ops.js); throws an OpError. `label` is an
//                                                     English text marked with N_. Equal `coalesce` texts merge (a drag)
//   ws.plan() → the plan of the model with the current solo (cached)
//   ws.session                                        personal, never saved: { tracks: [ids], clips: [ids], solo: [ids],
//                                                     snap: ticks | 0, loop: [from, to] in ticks | null, view: {},
//                                                     rows: { <track>: [notes] } drums of a kit that are heard alone,
//                                                     click: the metronome, arm: [ids] tracks ready to record,
//                                                     effect: the id of the effect whose controls are open }
//   ws.set(changes)                                   changes the session; ids that no longer exist are dropped by themselves
//   ws.runtime                                        platform/sound/index.js
//   ws.transport                                      { playing, position(), start(frames?), stop(), toggle(), seek(frames) }
//   ws.trigger(track, note, velocity) → release()    plays a note at once, also while stopped
//   ws.on(event, fn) → off()                          "model" | "session" | "transport" | "frame" (each picture while
//                                                     playing) | "problem"
//   ws.onKey(fn) → off()                              fn(event) → true when it used the key; the last one added is asked
//                                                     first. Not called while a text field, a menu or a dialog has the keys;
//                                                     a focused button keeps only Space, Enter and the arrows
//
// A part is made by `mount…(ws) → { el, show?(), destroy?() }` and updates itself on the events above. Panels get their
// place from the docking engine (ids "sound-…", ui/panels/index.js).
import { Emitter, h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { setPanelSlot } from "../ui/panels/slots.js";
import { createSoundRuntime } from "../platform/sound/index.js";
import { apply, applyAll } from "../engine/sound/ops.js";
import { compilePlan } from "../engine/sound/plan.js";
import { errorText, openModel } from "../engine/sound/validate.js";
import { ticksToFrames } from "../engine/sound/time.js";
import { own } from "../engine/sound/model.js";
import { soloRows } from "../engine/sound/patterns.js";
import { CLICK, withClick } from "../engine/sound/click.js";
import { mountTransport } from "./transport/index.js";
import { mountArrange, mountDetails } from "./arrange/index.js";
import { mountMixer } from "./mixer/index.js";
import { mountLibrary, mountPads, mountSteps } from "./beat/index.js";

const PANELS = { "sound-library": mountLibrary, "sound-details": mountDetails, "sound-pads": mountPads, "sound-steps": mountSteps, "sound-mixer": mountMixer };

/** Applies an operation to a model that may have changed since (live editing); null when it no longer fits. */
const replay = (model, op) => {
  try {
    return apply(model, op);
  } catch {
    return null;
  }
};

export function mountSound(host, doc, app) {
  const prj = doc.office;
  const opened = openModel(prj.model);
  if (!opened.readOnly && prj.model._raw) prj.model = opened.model; // without the loading mark; nothing else changes
  const events = new Emitter();
  const keys = [];
  const runtime = createSoundRuntime();
  let planned = null; // { model, solo, rows, plan }
  let loaded = null; // the plan the runtime has
  let ready = false; // the runtime finished loading a first plan
  let raf = 0;
  let active = false;

  const ws = {
    app,
    doc,
    runtime,
    readOnly: opened.readOnly,
    newer: opened.newer,
    problems: opened.problems,
    session: (prj.view.sound ||= { tracks: [], clips: [], solo: [], rows: {}, snap: 240, loop: null, view: {} }),
    model: () => prj.model,
    /** The file of a source, for the engine and for exports. */
    mediaOf: (id) => mediaOf(id),
    on: (event, fn) => events.on(event, fn),
    run(op, label, { coalesce = null } = {}) {
      if (ws.readOnly) throw new Error(t("This song is read-only."));
      const before = prj.model;
      const res = Array.isArray(op) ? applyAll(before, op) : apply(before, op);
      if (res.model === before) return res.ids;
      const name = t(label || N_("Edit Sound"));
      let again = Array.isArray(op) ? { op: "batch", ops: op } : op;
      const go = (origin, from, to, step, done) => () => {
        const cur = prj.model;
        // edited together: only the records of this step go back, on top of what others did since (sound/collab.js)
        const r = cur === from ? { model: to } : prj.rebase ? { model: prj.rebase(cur, from, to) } : replay(cur, step());
        if (!r) return;
        done?.(r);
        prj.set(r.model, { origin, label: name });
      };
      doc.tx(
        name,
        () =>
          doc._do({
            redo: go("redo", before, res.model, () => again),
            undo: go("undo", res.model, before, () => res.inverse, (r) => r.inverse && (again = r.inverse)),
            meta: true,
            bytes: 256 + JSON.stringify(res.inverse, (k, v) => (ArrayBuffer.isView(v) ? v.byteLength : v)).length,
          }),
        coalesce ? { coalesce: `sound:${coalesce}` } : {},
      );
      return res.ids;
    },
    plan() {
      const { solo, rows, click } = ws.session;
      const on = !!click && prj.model.start !== "speech";
      if (planned?.model !== prj.model || planned.solo !== solo || planned.rows !== rows || planned.on !== on) {
        const heard = soloRows(prj.model, rows);
        planned = { model: prj.model, solo, rows, on, plan: compilePlan(on ? withClick(heard) : heard, { solo: on && solo.length ? [...solo, CLICK] : solo }) };
      }
      return planned.plan;
    },
    set(changes) {
      Object.assign(ws.session, changes);
      events.emit("session", changes);
      if (changes.solo || changes.rows || changes.click !== undefined) refresh();
      if (changes.loop !== undefined && runtime.playing) ws.transport.start(intoLoop(runtime.position())).catch(() => {});
    },
    trigger(track, note, velocity) {
      if (ws.readOnly) return () => {};
      if (ready) return runtime.trigger(track, note, velocity);
      let release = null;
      let over = false;
      refresh(true).then(() => ((release = runtime.trigger(track, note, velocity)), over && release()), (err) => app.toast(err.message, "danger", 6000));
      return () => ((over = true), release?.());
    },
    onKey(fn) {
      keys.unshift(fn);
      return () => void keys.splice(keys.indexOf(fn), 1);
    },
    transport: {
      get playing() {
        return runtime.playing;
      },
      position: () => runtime.position(),
      async start(at) {
        if (ws.readOnly) return;
        await refresh(true);
        const loop = ws.session.loop?.map((x) => ticksToFrames(prj.model, x)) || null;
        await runtime.start(at ?? (runtime.position() >= loaded.length ? 0 : runtime.position()), { loop });
        events.emit("transport");
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
      },
      stop() {
        runtime.stop();
        events.emit("transport");
      },
      toggle: () => (runtime.playing ? ws.transport.stop() : ws.transport.start()),
      async seek(frames) {
        if (ws.readOnly) return;
        await refresh(true);
        await runtime.seek(frames);
        events.emit("transport");
      },
    },
    activate() {
      active = true;
      document.addEventListener("keydown", onKeydown);
      publish();
      setTimeout(warmUp, 300); // the picture first
      for (const type of GESTURES) document.addEventListener(type, firstGesture, true);
    },
    deactivate() {
      active = false;
      document.removeEventListener("keydown", onKeydown);
      for (const type of GESTURES) document.removeEventListener(type, firstGesture, true);
      if (runtime.playing) ws.transport.stop();
    },
    destroy() {
      ws.deactivate();
      cancelAnimationFrame(raf);
      clearTimeout(later);
      offs.forEach((off) => off());
      for (const p of parts.values()) p.destroy?.();
      runtime.dispose();
    },
  };

  /** Gives the runtime the current plan: always before playing, otherwise only when it already has one. */
  async function refresh(needed = false) {
    if (ws.readOnly || (!needed && !loaded)) return;
    // one change at a time: while a fader moves, the engine gets the newest plan and not every one in between
    while (sending) await sending.catch(() => {});
    const plan = ws.plan();
    if (plan === loaded) return;
    const first = !loaded;
    loaded = plan;
    sending = (first ? runtime.load(plan, mediaOf) : runtime.patch(plan)).finally(() => (sending = null));
    try {
      await sending;
      ready = true;
    } catch (err) {
      if (first) loaded = null; // the next try loads again
      throw err;
    }
  }
  let sending = null;
  let later = 0;
  /**
   * Loads the engine before the first note is asked for, so it is heard at once. The audio device may only be opened
   * after a click or a key: right away when there was one, otherwise with the first one anywhere on the page.
   */
  function warmUp() {
    if (ws.readOnly || !active) return;
    refresh(true).then(() => navigator.userActivation?.hasBeenActive && active && runtime.wake()).catch(() => {}); // playing says what is wrong
  }
  /** The same place in the bar, inside the loop of the session. */
  const intoLoop = (at) => {
    const [a, b] = ws.session.loop?.map((x) => ticksToFrames(prj.model, x)) || [0, Infinity];
    return at >= a && at < b ? at : a + ((((at - a) % (b - a)) + (b - a)) % (b - a));
  };
  const mediaOf = async (id) => prj.model.media[prj.model.sources[id]?.media] || null;

  function frame() {
    if (!runtime.playing) return;
    if (!ws.session.loop && runtime.position() >= loaded.length) return ws.transport.stop();
    events.emit("frame");
    raf = requestAnimationFrame(frame);
  }

  const inField = (el) => !!el?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='menu'], sl-menu, sl-dialog, sl-select, sl-range, dialog");
  /** Space, Enter and the arrows work the control that has the focus; letters stay free for pads and shortcuts. */
  const ofControl = (e) => /^( |Enter|Arrow.*|Home|End)$/.test(e.key) && !!e.target?.closest?.("button, a, summary, [role='tab']");
  const GESTURES = ["pointerdown", "keydown"];
  function firstGesture() {
    for (const type of GESTURES) document.removeEventListener(type, firstGesture, true);
    warmUp();
  }

  function onKeydown(e) {
    if (e.defaultPrevented || ofControl(e) || inField(e.target) || document.querySelector("sl-dialog[open]")) return;
    if (keys.some((fn) => fn(e))) return e.preventDefault();
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.code === "Space") ws.transport.toggle();
    else if (e.key === "Enter") ws.transport.seek(0);
    else return;
    e.preventDefault();
  }

  const offs = [
    prj.on("change", () => {
      const m = prj.model;
      const alive = (list, map) => (list.every((id) => own(map, id)) ? list : list.filter((id) => own(map, id)));
      const s = ws.session;
      const next = { tracks: alive(s.tracks, m.tracks), clips: alive(s.clips, m.clips), solo: alive(s.solo, m.tracks) };
      if (Object.keys(next).some((k) => next[k] !== s[k])) ws.set(next);
      events.emit("model");
      // a fader sends many changes a second; the engine follows every 40 ms
      later ||= setTimeout(() => ((later = 0), refresh().catch((err) => app.toast(err.message, "danger", 6000))), 40);
    }),
    runtime.onProblem((p) => events.emit("problem", p)),
  ];

  const parts = new Map();
  function publish() {
    for (const [id, mount] of Object.entries(PANELS)) {
      if (ws.readOnly) setPanelSlot(app, id, null);
      else {
        if (!parts.has(id)) parts.set(id, mount(ws));
        const p = parts.get(id);
        if (id === "sound-pads" || id === "sound-steps") p.el.onpointerenter = warmUp; // the device rests after half a minute
        setPanelSlot(app, id, { el: p.el, show: p.show });
      }
    }
  }

  if (ws.readOnly) host.replaceChildren(closedView(ws));
  else {
    parts.set("transport", mountTransport(ws));
    parts.set("arrange", mountArrange(ws));
    host.replaceChildren(h("div.of-sound", parts.get("transport").el, parts.get("arrange").el));
  }
  return ws;
}

/** A song this version must not change: what is wrong, in place of the timeline. The file stays as it is. */
function closedView(ws) {
  const errors = ws.problems.filter((p) => p.severity === "error");
  return h(
    "div.of-sound__closed",
    h("sl-icon", { name: ws.newer ? "clock-history" : "bandaid", "aria-hidden": "true" }),
    h("h2", ws.newer ? t("This song needs a newer OpenFini") : t("This song has a problem")),
    h("p", ws.newer ? t("It was saved by a newer version. Update OpenFini to open it. Your file is safe and unchanged.") : t("It cannot be shown without risk of losing something, so it is locked. Your file is safe and unchanged.")),
    errors.length ? h("ul", ...errors.slice(0, 8).map((p) => h("li", h("code", errorText(p))))) : null,
  );
}
