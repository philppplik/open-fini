// Listening before choosing: a pattern or a kit from the library plays in a loop, in the tempo of the open song and
// without changing it. It has a player of its own; the song stops for it, and it stops for the song.
//
//   mountPreview(ws, onChange) → { toggle(id, { pattern?, kit? }), playing: id | null, stop(), destroy() }
import { createSoundRuntime } from "../../platform/sound/index.js";
import { compilePlan } from "../../engine/sound/plan.js";
import { KITS, PATTERNS, beatSong } from "../presets/index.js";
import { beatOf } from "./state.js";

/** The song that is heard: a pattern on the kit of the open song, or a kit with the pattern of the open song. */
export function previewSong(model, { pattern, kit }, { instrument = null, now = null } = {}) {
  const m = beatSong({ kit: kit || KITS[1], preset: pattern || PATTERNS[0] });
  if (!kit && instrument) Object.assign(m, { instruments: { i1: instrument }, sources: model.sources, media: model.media });
  if (!pattern && now) {
    const { id, ...own } = now;
    m.patterns.p1 = own;
    m.clips.c1 = { ...m.clips.c1, len: own.len * Math.max(1, Math.ceil(m.clips.c1.len / own.len)) };
  }
  return { ...m, rate: model.rate, tempo: [{ at: 0, bpm: model.tempo[0].bpm }], swing: model.swing };
}

export function mountPreview(ws, onChange) {
  const beat = beatOf(ws);
  let runtime = null;
  let playing = null;
  let turn = 0;
  const say = (id) => ((playing = id), onChange(id));
  const preview = {
    get playing() {
      return playing;
    },
    async toggle(id, what) {
      if (playing === id) return preview.stop();
      const mine = ++turn;
      if (ws.transport.playing) ws.transport.stop();
      say(id);
      try {
        const now = beat.pattern();
        const plan = compilePlan(previewSong(ws.model(), what, { instrument: beat.kit(), now: beat.kit() && now && Object.keys(now.lanes).length ? now : null }));
        runtime ||= createSoundRuntime();
        runtime.stop();
        await runtime.load(plan, ws.mediaOf);
        if (mine !== turn) return;
        await runtime.start(0, { loop: [0, plan.length] });
        if (mine !== turn && !playing) runtime.stop();
      } catch (err) {
        if (mine === turn) say(null);
        ws.app.toast(err.message, "warning", 5000);
      }
    },
    stop() {
      turn++;
      runtime?.stop();
      if (playing) say(null);
    },
    destroy() {
      preview.stop();
      runtime?.dispose();
    },
  };
  const off = ws.on("transport", () => ws.transport.playing && preview.stop());
  const { destroy } = preview;
  preview.destroy = () => (off(), destroy());
  return preview;
}
