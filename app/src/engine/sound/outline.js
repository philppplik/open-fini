// A song as a short outline, for get_state of the MCP server. Pure.
import { trackClips, trackList } from "./model.js";
import { songLength } from "./plan.js";

export function songOutline(m) {
  return {
    seconds: Math.round((songLength(m) / m.rate) * 100) / 100,
    bpm: m.tempo[0]?.bpm,
    ...(m.key ? { key: `${m.key.root} ${m.key.scale}` } : {}),
    sections: Object.values(m.sections).map((s) => s.name).filter(Boolean).slice(0, 50),
    tracks: trackList(m).slice(0, 100).map((t) => ({ id: t.id, name: t.name, type: t.type, clips: trackClips(m, t.id).length, ...(t.mute ? { mute: true } : {}) })),
  };
}
