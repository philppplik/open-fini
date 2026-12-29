// What the timeline, the mixer and the details panel share about tracks: their colors, icons and the changes a musician
// makes all the time.
//
//   trackColors(model) → { <track>: "#rrggbb" }      a track without a color of its own gets one that stays when it moves
//   change(ws, id, field, label) → (value) => void   one undo step for a whole drag
//   muteTracks / soloTracks / armTracks(ws, ids)     solo and arm are personal and never saved. `only`: nothing else
//   addEffect / addSend / openEffect                 openEffect(ws, track, effect) shows it in the details panel
import { t, N_ } from "../../i18n/index.js";
import { MASTER, own, trackList } from "../../engine/sound/model.js";

export const ICONS = { pattern: "music-note-beamed", audio: "file-earmark-music", speech: "mic", bus: "diagram-2", master: "volume-up" };
const RECORDS = ["audio", "speech"];
/** Whether a track takes a recording, once this version can record (commands/sound.js). Pads write notes without this. */
export const records = (ws, track) => RECORDS.includes(track.type) && ws.app.commands.has("sound.arm");
export const PALETTE = ["#5b8def", "#e0803a", "#3fa66b", "#c95fc0", "#d2a126", "#28a3b3", "#dd5a6c", "#8b7cf6", "#7f9a3b", "#b07a52"];
export const COLOR_NAMES = [N_("Blue"), N_("Orange"), N_("Green"), N_("Pink"), N_("Yellow"), N_("Turquoise"), N_("Red"), N_("Violet"), N_("Olive"), N_("Brown")];

const colors = new WeakMap();
export function trackColors(model) {
  let out = colors.get(model.tracks);
  if (!out) {
    let i = 0;
    out = Object.fromEntries(Object.entries(model.tracks).map(([id, x]) => [id, id === MASTER ? x.color || "#8a8d98" : x.color || PALETTE[i++ % PALETTE.length]]));
    colors.set(model.tracks, out);
  }
  return out;
}

export const chosenTracks = (ws) => ws.session.tracks.filter((id) => id !== MASTER && own(ws.model().tracks, id));
export const trackName = (model, id) => (id === MASTER ? t("Master") : model.tracks[id]?.name || "");
export const clipName = (m, c) => c.name || m.patterns[c.pattern]?.name || m.sources[c.src]?.name || m.designs[c.design]?.name || "";
export const armed = (ws) => ws.session.arm || [];

export const change = (ws, id, field, label) => (value) => ws.run({ op: "track.update", id, set: { [field]: value } }, label, { coalesce: `${id}.${field}` });

export function muteTracks(ws, ids) {
  if (!ids.length) return;
  const mute = !ids.every((id) => ws.model().tracks[id].mute);
  ws.run(ids.map((id) => ({ op: "track.update", id, set: { mute } })), mute ? N_("Mute Track") : N_("Unmute Track"));
}

const toggled = (list, ids, only) => {
  const on = ids.every((id) => list.includes(id));
  if (only) return on && list.length === ids.length ? [] : ids;
  return on ? list.filter((id) => !ids.includes(id)) : [...new Set([...list, ...ids])];
};
export const soloTracks = (ws, ids, { only = false } = {}) => ids.length && ws.set({ solo: toggled(ws.session.solo, ids, only) });
export const armTracks = (ws, ids) => ids.length && ws.set({ arm: toggled(armed(ws), ids, false) });

export const setColor = (ws, ids, color) => ws.run(ids.map((id) => ({ op: "track.update", id, ...(color ? { set: { color } } : { unset: ["color"] }) })), N_("Change Track Color"));

export function moveTrack(ws, id, by) {
  const list = trackList(ws.model()).map((x) => x.id);
  const to = list.indexOf(id) + by;
  if (to < 0 || to >= list.length) return;
  ws.run({ op: "track.move", ids: [id], [by < 0 ? "before" : "after"]: list[to] }, N_("Move Track"));
}

export const openEffect = (ws, track, effect) => {
  ws.set({ tracks: [track], clips: [], effect });
  ws.app.dock?.showPanel("sound-details");
};
export function addEffect(ws, track, type) {
  const m = ws.model();
  const fx = m.tracks[track].fx;
  // the limiter of the master stays last
  const last = track === MASTER && type !== "limiter" && m.effects[fx.at(-1)]?.type === "limiter" ? { index: fx.length - 1 } : {};
  const [id] = ws.run({ op: "effect.create", track, type, ...last }, N_("Add Effect"));
  openEffect(ws, track, id);
}

/** Buses a track can send to: not itself, and none that feeds it. */
export function busesFor(model, track) {
  const feeds = (from, to, seen = new Set()) => {
    if (from === to) return true;
    if (seen.has(from) || from === MASTER) return false;
    seen.add(from);
    const x = model.tracks[from];
    return [x.out, ...x.sends.map((s) => s.to)].some((n) => feeds(n, to, seen));
  };
  return trackList(model).filter((x) => x.type === "bus" && x.id !== track && !feeds(x.id, track));
}
export function setSend(ws, track, to, gain) {
  const sends = ws.model().tracks[track].sends;
  const next = gain === null ? sends.filter((s) => s.to !== to) : sends.some((s) => s.to === to) ? sends.map((s) => (s.to === to ? { ...s, gain } : s)) : [...sends, { to, gain }];
  ws.run({ op: "track.update", id: track, set: { sends: next } }, gain === null ? N_("Remove Send") : N_("Change Send"), gain === null ? {} : { coalesce: `${track}.send.${to}` });
}
/** A new bus with a reverb, and a send of the track into it: what most people want from their first send. */
export function sendToNewRoom(ws, track) {
  const id = `t${Math.random().toString(36).slice(2, 10)}`;
  const sends = ws.model().tracks[track].sends;
  ws.run([{ op: "track.create", type: "bus", id, fields: { name: t("Reverb") } }, { op: "effect.create", track: id, type: "reverb" }, { op: "track.update", id: track, set: { sends: [...sends, { to: id, gain: -12 }] } }], N_("Add Send"));
}
