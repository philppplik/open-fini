// The workspace of one Sound document: it holds the document, the session and the runtime together and mounts the
// parts of the studio. Every part gets the same object `ws` and nothing else:
//
//   ws.app / ws.doc / ws.readOnly / ws.problems      problems: what validate.js found when the file was opened
//   ws.model() → the model                            never change it; every edit goes through run()
//   ws.run(op | ops, label, { coalesce }?) → ids      one undo step (engine/sound/ops.js); throws an OpError. `label` is an
//                                                     English text marked with N_. Equal `coalesce` texts merge (a drag)
//   ws.plan() → the plan of the model with the current solo (cached)
//   ws.session                                        personal, never saved: { tracks: [ids], clips: [ids], solo: [ids],
//                                                     snap: ticks | 0, view: {},
//                                                     loop: [from, to] in ticks | null, loopMode: "off" | "song" | "part",
//                                                     rows: { <track>: [notes] } drums of a kit that are heard alone,
//                                                     click: the metronome, arm: [ids] tracks ready to record,
//                                                     effect: the id of the effect whose controls are open }
//   ws.set(changes)                                   changes the session; ids that no longer exist are dropped by themselves.
//                                                     { loop } is a part (or off), { loopMode: "song" } the whole song, which
//                                                     then grows with it. Both are saved with the song (engine/sound/loop.js),
//                                                     without an undo step; `quiet: true` does not save it
//   ws.runtime                                        platform/sound/index.js
//   ws.transport                                      the player (transport/player.js): { state, playing, active, position(),
//                                                     start(frames?), stop(), toggle(), seek(frames), restart() }
//   ws.trigger(track, note, velocity) → release()    plays a note at once, also while stopped
//   ws.on(event, fn) → off()                          "model" | "session" | "transport" | "frame" (each picture while
//                                                     playing) | "problem" | "empty" (Play without anything to play) |
//                                                     "away" (the song is no longer in front)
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
import { loopFrames, songRange } from "../engine/sound/loop.js";
import { own } from "../engine/sound/model.js";
import { soloRows } from "../engine/sound/patterns.js";
import { CLICK, withClick } from "../engine/sound/click.js";
import { mountTransport } from "./transport/index.js";
import { createPlayer } from "./transport/player.js";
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
  let kept = null; // the saved loop the session follows
  let raf = 0;
  let active = false;

  const ws = {
    app,
    doc,
    runtime,
    readOnly: opened.readOnly,
    newer: opened.newer,
    problems: opened.problems,
    session: (prj.view.sound ||= { tracks: [], clips: [], solo: [], rows: {}, snap: 240, loop: null, loopMode: "off", view: {} }),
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
    set({ quiet = false, ...changes }) {
      const turns = changes.loop !== undefined || changes.loopMode !== undefined;
      if (turns) {
        const whole = changes.loopMode === "song";
        if (whole) changes.loop = songRange(prj.model).ticks;
        changes.loop ??= null;
        changes.loopMode = whole ? "song" : changes.loop ? "part" : "off";
        if (changes.loopMode === "part") ws.session.view.loop = changes.loop;
      }
      Object.assign(ws.session, changes);
      if (turns && !quiet) keepLoop();
      events.emit("session", changes);
      if (changes.solo || changes.rows || changes.click !== undefined) refresh();
      if (turns) player.loop();
    },
    trigger(track, note, velocity) {
      if (ws.readOnly) return () => {};
      if (player.ready) return runtime.trigger(track, note, velocity);
      let release = null;
      let over = false;
      player.refresh(true).then(() => ((release = runtime.trigger(track, note, velocity)), over && release()), player.fail);
      return () => ((over = true), release?.());
    },
    onKey(fn) {
      keys.unshift(fn);
      return () => void keys.splice(keys.indexOf(fn), 1);
    },
    transport: null,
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
      if (player.active) player.stop();
      events.emit("away");
    },
    destroy() {
      ws.deactivate();
      cancelAnimationFrame(raf);
      clearTimeout(later);
      offs.forEach((off) => off());
      for (const p of parts.values()) p.destroy?.();
      player.dispose();
    },
  };

  const player = createPlayer({ runtime, plan: ws.plan, media: (id) => mediaOf(id), range: () => loopFrames(prj.model, ws.session.loopMode, ws.session.loop) });
  ws.transport = player;
  player.on((what) => {
    if (what === "empty") return events.emit("empty");
    events.emit("transport");
    cancelAnimationFrame(raf);
    if (player.playing) raf = requestAnimationFrame(frame);
  });
  /** The newest edits for the engine, once it has a song. An edit it refuses is not heard; Play then says what is wrong. */
  const refresh = () => ws.readOnly || player.refresh().catch((err) => app.toast(err.message, "danger", 6000));

  // ----------------------------------------------------------------------------------------------- the loop
  /** Writes the loop into the song: a change of the file, but not a step of Undo, which takes back edits. */
  function keepLoop() {
    if (ws.readOnly) return;
    const { loopMode: mode, view } = ws.session;
    const part = view.loop;
    kept = { mode, ...(part && { at: Math.round(part[0]), len: Math.max(1, Math.round(part[1] - part[0])) }) };
    const same = planned?.model === prj.model;
    const was = prj.model.loop;
    if (was?.mode === kept.mode && was.at === kept.at && was.len === kept.len) return void (kept = was);
    const next = { ...prj.model, loop: kept };
    if (same) planned.model = next; // the sound is the same
    prj.set(next, { origin: "loop" });
    doc.markChanged();
  }
  /** Follows the song: a saved loop (opening, Undo, another person or the assistant), and an end that moved. */
  function followLoop() {
    const s = ws.session;
    const saved = prj.model.loop;
    let next = null;
    if (saved && saved !== kept) {
      kept = saved;
      const part = saved.len ? [saved.at || 0, (saved.at || 0) + saved.len] : null;
      if (part) s.view.loop = part;
      next = saved.mode === "song" ? { loopMode: "song" } : { loop: saved.mode === "part" ? part : null };
    } else if (s.loopMode === "song" && songRange(prj.model).ticks[1] !== s.loop[1]) next = { loopMode: "song" };
    if (next) ws.set({ ...next, quiet: true });
  }

  let later = 0;
  /**
   * Loads the engine before the first note is asked for, so it is heard at once. The audio device may only be opened
   * after a click or a key: right away when there was one, otherwise with the first one anywhere on the page.
   */
  function warmUp() {
    if (ws.readOnly || !active) return;
    player.refresh(true).then(() => navigator.userActivation?.hasBeenActive && active && runtime.wake()).catch(() => {}); // playing says what is wrong
  }
  const mediaOf = async (id) => prj.model.media[prj.model.sources[id]?.media] || null;

  function frame() {
    if (!player.playing) return;
    player.tick();
    if (!player.playing) return;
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
    if (ws.readOnly || e.defaultPrevented || ofControl(e) || inField(e.target) || document.querySelector("sl-dialog[open]")) return;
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
      followLoop();
      events.emit("model");
      // a fader sends many changes a second; the engine follows every 40 ms
      later ||= setTimeout(() => ((later = 0), refresh()), 40);
    }),
    runtime.onProblem((p) => events.emit("problem", p)),
  ];

  if (!ws.readOnly) followLoop();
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
