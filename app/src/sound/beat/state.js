// What pads, step grid and sounds panel share: which beat is being worked on, playing by hand and recording.
//
//   beatOf(ws) → beat                   one per workspace (sound/workspace.js)
//   beat.track() / clip() / pattern()   the selected instrument track, its clip, and { id, ...pattern }; null without one
//   beat.kit()                          the instrument of the track when it is a drum kit, else null
//   beat.edit(ops, label, coalesce?)    one undo step, with a message instead of an error when it does not fit
//   beat.view                           personal and kept with the window: { note, bank, mode, cycles, strength, full, keys }
//   beat.set(changes)                   changes the view
//   beat.hit(note, velocity, { when }) → release()     plays a pad, records it, and repeats it while it is held
//   beat.record(on?) / beat.recording   hits are written as they are played and all of them are one undo step
//   beat.on(event, fn) → off()          "view" | "hit" ({ note, velocity }: by hand or from the pattern) | "record" ({ count } at the end)
//
// A beat turns in a loop until it becomes a song: in a document that began as a beat and has no sections yet the loop is
// the clip of the pattern that is being worked on, so what is seen is what is heard. As soon as the person sets another loop, or none, it is left alone.
import { Emitter } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { MASTER, own, trackClips, trackList } from "../../engine/sound/model.js";
import { framesToTicks, ticksToFrames } from "../../engine/sound/time.js";
import { nextRepeat, recordHits } from "../../engine/sound/patterns.js";

const beats = new WeakMap();
export function beatOf(ws) {
  if (!beats.has(ws)) beats.set(ws, createBeat(ws));
  return beats.get(ws);
}

/** A played hit is written this many seconds later: until then the pattern would play it a second time. */
const SETTLE = 0.25;

function createBeat(ws) {
  const events = new Emitter();
  const view = (ws.session.view.beat ||= { note: 36, bank: 0, mode: "velocity", cycles: {}, strength: 1, full: false, keys: ws.model().start === "beat", auto: null });
  let recording = null; // { key, track, waiting: [hit], count, lost }
  let turn = 0;

  const isPattern = (id) => id !== MASTER && own(ws.model().tracks, id) && ws.model().tracks[id].type === "pattern";
  const beat = {
    view,
    on: (event, fn) => events.on(event, fn),
    track() {
      const chosen = ws.session.tracks.filter(isPattern).at(-1);
      if (chosen) return chosen;
      const list = trackList(ws.model()).filter((x) => x.type === "pattern");
      return (list.find((x) => ws.model().instruments[x.inst]?.type === "drums") || list[0])?.id || null;
    },
    kit() {
      const id = beat.track();
      const inst = id && ws.model().instruments[ws.model().tracks[id].inst];
      return inst?.type === "drums" ? inst : null;
    },
    instrument() {
      const id = beat.track();
      return id ? ws.model().instruments[ws.model().tracks[id].inst] : null;
    },
    clip() {
      const id = beat.track();
      if (!id) return null;
      const clips = trackClips(ws.model(), id);
      return clips.find((c) => ws.session.clips.includes(c.id)) || clips.find((c) => c.pattern === view.pattern) || clips[0] || null;
    },
    pattern() {
      const id = beat.clip()?.pattern;
      return id ? { id, ...ws.model().patterns[id] } : null;
    },
    set(changes) {
      Object.assign(view, changes);
      events.emit("view", changes);
    },
    edit(ops, label, coalesce = null) {
      if (!ops.length) return [];
      try {
        return ws.run(ops, label, { coalesce });
      } catch (err) {
        ws.app.toast(err.message, "warning", 5000);
        return [];
      }
    },

    // ------------------------------------------------------------------------------------------- playing by hand
    hit(note, velocity, { when = performance.now() } = {}) {
      const track = beat.track();
      if (!track) return () => {};
      const v = view.full ? 127 : Math.max(1, Math.min(127, Math.round(velocity)));
      let stop = ws.trigger(track, note, v);
      events.emit("hit", { note, velocity: v });
      write(track, note, v, when);
      let timer = 0;
      let last = -1;
      const again = () => {
        const m = ws.model();
        const pos = framesToTicks(m, ws.transport.position());
        let wait;
        if (ws.transport.playing) {
          const loop = ws.session.loop;
          let next = nextRepeat(Math.max(pos, last > pos && last - pos < view.repeat ? last : 0), view.repeat, beat.pattern()?.swing ?? m.swing);
          last = next;
          if (loop && pos < loop[1] && next >= loop[1]) (next = loop[1]), (last = -1);
          wait = ((ticksToFrames(m, next) - ws.transport.position()) / m.rate) * 1000;
        } else wait = ((ticksToFrames(m, pos + view.repeat) - ticksToFrames(m, pos)) / m.rate) * 1000;
        timer = setTimeout(() => {
          stop();
          stop = ws.trigger(track, note, v);
          events.emit("hit", { note, velocity: v });
          write(track, note, v, performance.now());
          again();
        }, Math.max(10, wait));
      };
      if (view.repeat) again();
      return () => (clearTimeout(timer), stop());
    },

    // ------------------------------------------------------------------------------------------- recording
    get recording() {
      return !!recording;
    },
    /** `quiet`: nothing is said at the end, because a larger step has its own message. */
    async record(on = !recording, { quiet = false } = {}) {
      if (on === !!recording) return;
      if (on) {
        if (!beat.clip()) return ws.app.toast(t("Add a drum track first. Then your hits have a place to go."), "neutral", 4000);
        recording = { key: `record:${++turn}`, waiting: [], count: 0, lost: 0 };
        events.emit("record");
        if (!ws.transport.active) await ws.transport.start();
      } else {
        flush(true);
        const { count, lost } = recording;
        recording = null;
        events.emit("record", { count: quiet ? 0 : count }); // the pads say it; a message would cover the song
        if (quiet) return;
        if (lost) ws.app.toast(t("{n, plural, one {# hit was} other {# hits were}} played where this track has no pattern, so nothing was written there.", { n: lost }), "warning", 6000);
      }
    },
  };

  function write(track, note, velocity, when) {
    if (!recording || !ws.transport.playing) return;
    const m = ws.model();
    const late = Math.max(0, Math.min(200, performance.now() - when)); // since the finger came down
    recording.waiting.push({ track, note, velocity, frame: ws.transport.position() - (late * m.rate) / 1000, due: performance.now() + SETTLE * 1000 });
  }
  function flush(all = false) {
    const now = performance.now();
    const ready = recording.waiting.filter((h) => all || h.due <= now);
    if (!ready.length) return;
    recording.waiting = recording.waiting.filter((h) => !ready.includes(h));
    for (const track of new Set(ready.map((h) => h.track))) {
      if (!own(ws.model().tracks, track)) continue;
      const mine = ready.filter((h) => h.track === track);
      const { ops, lost } = recordHits(ws.model(), track, mine, { strength: view.strength });
      recording.lost += lost;
      recording.count += mine.length - lost;
      beat.edit(ops, N_("Record Hits"), recording.key);
    }
  }

  // ----------------------------------------------------------------------------------------------- following the song
  let heard = 0; // frame up to which the notes of the pattern were shown
  ws.on("frame", () => {
    if (recording) flush();
    const now = ws.transport.position();
    if (now < heard) heard = ws.session.loop ? ticksToFrames(ws.model(), ws.session.loop[0]) : 0;
    const track = beat.track();
    const plan = ws.plan();
    const node = plan.nodes.findIndex((n) => n.kind === "instrument" && n.track === track);
    // binary search: the first note that was not shown yet
    let [lo, hi] = [0, plan.notes.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (plan.notes[mid].at < heard) lo = mid + 1;
      else hi = mid;
    }
    for (; lo < plan.notes.length && plan.notes[lo].at < now; lo++) if (plan.notes[lo].node === node) events.emit("hit", { note: plan.notes[lo].note, velocity: plan.notes[lo].velocity });
    heard = now;
  });
  ws.on("transport", () => {
    heard = ws.transport.position();
    if (recording && !ws.transport.active) beat.record(false);
  });

  const equal = (a, b) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);
  function followLoop() {
    const m = ws.model();
    if (m.start !== "beat" || m.loop || !equal(ws.session.loop, view.auto)) return;
    const clip = Object.keys(m.sections).length ? null : beat.clip();
    const loop = clip && [clip.at, clip.at + clip.len];
    if (equal(loop, view.auto)) return;
    view.auto = loop;
    ws.set({ loop, quiet: true });
  }
  ws.on("model", followLoop);
  ws.on("session", followLoop);
  followLoop();
  return beat;
}
