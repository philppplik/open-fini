// The timeline and the details of what is selected. This first version shows the tracks and their clips and changes
// track settings; task SO-A5 replaces it with the full timeline (moving, trimming, splitting, zoom, keyboard).
//
//   mountArrange(ws) → { el }       mountDetails(ws) → { el, show }       COMMANDS (commands/sound.js)
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { button, sliderField } from "../../ui/controls.js";
import { MASTER, own, trackList } from "../../engine/sound/model.js";
import { clipSpan } from "../../engine/sound/validate.js";
import { barsToTicks, ticksToBars, framesToTicks, ticksToFrames } from "../../engine/sound/time.js";
import { songLength } from "../../engine/sound/plan.js";

const ICONS = { pattern: "music-note-beamed", audio: "file-earmark-music", speech: "mic", bus: "diagram-2" };
/** This list draws every clip as an element, so it stops at a number that stays quick. */
const SHOWN = 600;

const chosen = (ws) => ws.session.tracks.filter((id) => id !== MASTER);
const add = (type, label, name) => ({ id: `sound.track.${type}`, label, icon: ICONS[type], menu: "Track", group: 1, run: (ws) => ws.set({ tracks: ws.run({ op: "track.create", type, name: t(name), ...(chosen(ws).length && { after: chosen(ws).at(-1) }) }, label), clips: [] }) });
export const COMMANDS = [
  add("pattern", N_("Add Instrument Track"), N_("Instrument")),
  add("audio", N_("Add Audio Track"), N_("Audio")),
  add("speech", N_("Add Speech Track"), N_("Voice")),
  add("bus", N_("Add Bus"), N_("Bus")),
  { id: "sound.track.duplicate", label: N_("Duplicate Track"), icon: "copy", menu: "Track", group: 2, enabled: (ws) => chosen(ws).length === 1, run: (ws) => ws.set({ tracks: ws.run({ op: "track.duplicate", id: chosen(ws)[0] }, N_("Duplicate Track")), clips: [] }) },
  { id: "sound.track.delete", label: N_("Delete Track"), icon: "trash", menu: "Track", group: 2, enabled: (ws) => chosen(ws).length > 0, run: (ws) => ws.run({ op: "track.delete", ids: chosen(ws) }, N_("Delete Track")) },
];

export function mountArrange(ws) {
  const rows = h("div.of-sound-tracks", { role: "listbox", "aria-label": t("Tracks") });
  const ruler = h("div.of-sound-ruler", { "aria-hidden": "true" });
  const head = h("div.of-sound-playhead", { "aria-hidden": "true" });
  const el = h("div.of-sound-arrange", h("div.of-sound-row.is-ruler", h("span.of-sound-row__head"), ruler), rows, head);
  let end = 1; // frames across the whole width

  function render() {
    const m = ws.model();
    const speech = m.start === "speech";
    const total = Math.max(songLength(m), speech ? m.rate * 60 : ticksToFrames(m, barsToTicks(m, 8)));
    const bars = Math.ceil(ticksToBars(m, framesToTicks(m, total)));
    end = speech ? total : ticksToFrames(m, barsToTicks(m, bars));
    const at = (frames) => `${(frames / end) * 100}%`;
    const every = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 4096, 65536].find((n) => bars / n <= 16) || bars;
    ruler.replaceChildren(...(speech ? [] : Array.from({ length: Math.ceil(bars / every) }, (_, i) => h("span", { style: { left: at(ticksToFrames(m, barsToTicks(m, i * every))) } }, String(i * every + 1)))));
    const byTrack = new Map();
    const clips = Object.entries(m.clips);
    for (const [id, c] of clips.slice(0, SHOWN)) byTrack.set(c.track, [...(byTrack.get(c.track) || []), [id, c]]);
    const list = trackList(m);
    const focus = rows.contains(document.activeElement) ? document.activeElement.dataset.track : null;
    rows.replaceChildren(
      ...list.map((track, i) => {
        const on = ws.session.tracks.includes(track.id);
        const blocks = (byTrack.get(track.id) || []).map(([, c]) => {
          const s = clipSpan(m, c);
          return h("span.of-sound-clip", { class: c.mute ? "is-muted" : "", style: { left: at(s.start), width: at(s.len) } }, c.name || m.patterns[c.pattern]?.name || m.sources[c.src]?.name || "");
        });
        return h(
          "div.of-sound-row",
          { role: "option", tabIndex: on || (!ws.session.tracks.length && !i) ? 0 : -1, "aria-selected": String(on), class: track.mute ? "is-muted" : "", dataset: { track: track.id }, "aria-label": t("{name}, {n, plural, =0 {no clips} one {# clip} other {# clips}}", { name: track.name, n: blocks.length }), onclick: () => ws.set({ tracks: [track.id], clips: [] }) },
          h("span.of-sound-row__head", h("sl-icon", { name: ICONS[track.type], "aria-hidden": "true" }), h("span.of-sound-row__name", track.name)),
          h("span.of-sound-row__lane", ...blocks),
        );
      }),
      ...(list.length ? [] : [h("div.of-sound-arrange__empty", h("b", t("This song has no tracks yet.")), button(N_("Add Instrument Track"), () => ws.app.run("sound.track.pattern"), { icon: "plus-lg", variant: "primary" }))]),
      ...(clips.length > SHOWN ? [h("p.of-sound-arrange__more", t("{n} more clips are in the song. They are kept, but not drawn here.", { n: clips.length - SHOWN }))] : []),
    );
    if (focus) rows.querySelector(`[data-track="${focus}"]`)?.focus();
    place();
  }
  const place = () => el.style.setProperty("--at", String(Math.min(1, ws.transport.position() / end)));

  rows.addEventListener("keydown", (e) => {
    const list = trackList(ws.model()).map((x) => x.id);
    const i = list.indexOf(e.target.dataset?.track);
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (i < 0) return;
    if (e.key === "Delete" || e.key === "Backspace") ws.app.run("sound.track.delete");
    else if (next === undefined) return;
    else if (list[next]) {
      ws.set({ tracks: [list[next]], clips: [] });
      rows.querySelector(`[data-track="${list[next]}"]`)?.focus();
    }
    e.preventDefault();
  });
  ruler.addEventListener("pointerdown", (e) => {
    const r = ruler.getBoundingClientRect();
    ws.transport.seek(Math.max(0, Math.round(((e.clientX - r.left) / r.width) * end)));
  });

  ws.on("model", render);
  ws.on("session", render);
  ws.on("frame", place);
  ws.on("transport", place);
  render();
  return { el };
}

export function mountDetails(ws) {
  const el = h("div.of-sound-details");
  let shown = null; // what the fields belong to: they stay while only values change, so a drag is not cut off
  let update = () => {};
  function render() {
    const m = ws.model();
    const id = ws.session.tracks.at(-1);
    const track = own(m.tracks, id) ? m.tracks[id] : null;
    if (shown === (track ? id : "")) return track && update(track);
    shown = track ? id : "";
    if (!track) return el.replaceChildren(h("div.of-empty", t("Select a track to change its name, volume and position.")));
    const change = (field, label) => (v) => ws.run({ op: "track.update", id, set: { [field]: v } }, label, { coalesce: `${id}.${field}` });
    const name = h("input.of-sound-details__name", { type: "text", maxLength: 120, "aria-label": t("Name"), onchange: () => name.value.trim() && change("name", N_("Rename Track"))(name.value.trim()) });
    const slide = (o) => sliderField({ ...o, onInput: o.set, onChange: o.set });
    const gain = slide({ label: N_("Volume"), min: -60, max: 12, step: 0.5, unit: "dB", precision: 1, value: track.gain, set: change("gain", N_("Change Volume")) });
    const pan = slide({ label: N_("Left and right"), min: -100, max: 100, value: Math.round(track.pan * 100), set: (v) => change("pan", N_("Change Position"))(v / 100) });
    const mute = h("sl-switch", { size: "small" }, t("Mute"));
    mute.addEventListener("sl-change", () => change("mute", N_("Mute Track"))(mute.checked));
    update = (x) => {
      if (document.activeElement !== name) name.value = x.name;
      gain.set(x.gain);
      pan.set(Math.round(x.pan * 100));
      mute.checked = x.mute;
    };
    el.replaceChildren(name, gain.el, pan.el, mute);
    update(track);
  }
  ws.on("model", render);
  ws.on("session", render);
  render();
  return { el, show: render };
}
