// Commands of the timeline, and the context menus made of them. Everything a musician can do with the mouse is here
// too, so it has a name in the palette and a key.
//
//   COMMANDS (commands/sound.js)      clipItems, spaceItems, sectionItems, markerItems, trackItems, laneItems, gridItems
import { t, N_ } from "../../i18n/index.js";
import { own } from "../../engine/sound/model.js";
import { STEP, barTicks, framesToTicks, meterAt } from "../../engine/sound/time.js";
import { clipSpan } from "../../engine/sound/validate.js";
import { crossfadeOps, splitOps } from "./edits.js";
import { COLOR_NAMES, ICONS, PALETTE, records, armTracks, chosenTracks as chosen, moveTrack, muteTracks, setColor, soloTracks } from "./tracks.js";
import { controlsOf } from "./automation.js";

const clips = (ws) => ws.session.clips.filter((id) => own(ws.model().clips, id));
const hasClips = (ws) => clips(ws).length > 0;
const hasTracks = (ws) => chosen(ws).length > 0;
const tl = (ws) => ws.timeline;
const tick = (ws) => framesToTicks(ws.model(), ws.transport.position());

const add = (type, label, name) => ({ id: `sound.track.${type}`, label, icon: ICONS[type], menu: "Track", group: 1, run: (ws) => ws.set({ tracks: ws.run({ op: "track.create", type, fields: { name: t(name) }, ...(chosen(ws).length && { after: chosen(ws).at(-1) }) }, label), clips: [] }) });

/** Files from the disk: onto the chosen audio track, otherwise each on a new one. */
async function importFiles(ws) {
  const { platform } = await import("../../platform/index.js");
  const { AUDIO_FILTER } = await import("../../core/open-filters.js");
  const files = await platform.openFiles({ accept: [AUDIO_FILTER], multiple: true, limit: true });
  if (files.length) await (await import("../import.js")).importInto(ws, files, { track: chosen(ws)[0] });
}

/** Clips under the playhead: the chosen ones, or those of the chosen tracks, or all. */
function split(ws) {
  const m = ws.model();
  const u = tl(ws).axis.fromFrames(ws.transport.position());
  const pool = hasClips(ws) ? clips(ws) : Object.keys(m.clips).filter((id) => !hasTracks(ws) || ws.session.tracks.includes(m.clips[id].track));
  const ops = splitOps(m, tl(ws).axis, pool, u);
  if (!ops.length) return ws.app.toast(t("There is no clip under the playhead to split."));
  const ids = ws.run(ops, N_("Split Clip"));
  if (hasClips(ws)) ws.set({ clips: ids.filter((_, i) => i % 2) }); // the right parts
}

function duplicate(ws) {
  ws.set({ clips: ws.run({ op: "clip.duplicate", ids: clips(ws) }, N_("Duplicate Clip")) });
}
/** Until the end of the loop when it reaches further, otherwise four times. */
function repeat(ws) {
  const m = ws.model();
  const ids = clips(ws);
  const spans = ids.map((id) => clipSpan(m, m.clips[id]));
  const speech = m.start === "speech";
  const unit = (f) => (speech ? f : framesToTicks(m, f));
  const from = unit(Math.min(...spans.map((s) => s.start)));
  const len = unit(Math.max(...spans.map((s) => s.end))) - from;
  const end = ws.session.loopMode === "part" && !speech ? ws.session.loop[1] : 0;
  const turns = end > from + len ? Math.floor((end - from) / len + 1e-6) - 1 : 3;
  if (turns < 1) return;
  const frames = ids.some((id) => m.clips[id].unit === "frame");
  if (frames && !speech) return duplicate(ws);
  const made = ws.run(Array.from({ length: Math.min(turns, 200) }, (_, i) => ({ op: "clip.duplicate", ids, by: Math.round(len * (i + 1)) })), N_("Repeat Clips"));
  ws.set({ clips: [...ids, ...made] });
}

let board = null; // { doc, from, clips: [clip] }: clips point to patterns and files of their own song
function copy(ws) {
  const m = ws.model();
  const list = clips(ws).map((id) => m.clips[id]);
  board = { doc: ws.doc, from: Math.min(...list.map((c) => clipSpan(m, c).start)), clips: list.map((c) => ({ c, start: clipSpan(m, c).start })) };
}
function paste(ws) {
  const m = ws.model();
  const at = ws.transport.position();
  const home = board.clips[0].c.track;
  const one = board.clips.every((x) => x.c.track === home);
  const ops = board.clips.map(({ c, start }) => {
    const { track, type, unit, ...fields } = c;
    const to = one && hasTracks(ws) ? chosen(ws)[0] : track;
    const frame = at + start - board.from;
    return { op: "clip.create", track: to, type, fields: { ...fields, ...(unit && { unit }), at: unit === "frame" ? frame : framesToTicks(m, frame) } };
  });
  try {
    ws.set({ clips: ws.run(ops, N_("Paste Clips")) });
  } catch {
    ws.app.toast(t("These clips do not fit on this track."), "warning");
  }
}
const pasteable = (ws) => !!board && board.doc === ws.doc && board.clips.every(({ c }) => own(ws.model().tracks, c.track) || hasTracks(ws));

const rename = (ws) => (hasClips(ws) ? tl(ws).renameClip(clips(ws)[0]) : tl(ws).renameTrack(chosen(ws)[0]));
function remove(ws) {
  if (hasClips(ws)) return ws.run({ op: "clip.delete", ids: clips(ws) }, N_("Delete Clip"));
  if (hasTracks(ws)) ws.run({ op: "track.delete", ids: chosen(ws) }, N_("Delete Track"));
}
function mute(ws) {
  const ids = clips(ws);
  if (!ids.length) return muteTracks(ws, chosen(ws));
  const on = !ids.every((id) => ws.model().clips[id].mute);
  ws.run(ids.map((id) => ({ op: "clip.update", id, ...(on ? { set: { mute: true } } : { unset: ["mute"] }) })), on ? N_("Mute Clip") : N_("Unmute Clip"));
}
function crossfade(ws) {
  const ops = crossfadeOps(ws.model(), clips(ws));
  if (ops.length) ws.run(ops, N_("Crossfade"));
  else ws.app.toast(t("A crossfade needs two recordings that follow each other on one track."));
}
const newMark = (ws, kind) => {
  const at = tick(ws);
  if (kind === "marker") {
    const speech = ws.model().start === "speech";
    const [id] = ws.run({ op: "marker.create", fields: { name: t("Marker {n}", { n: Object.keys(ws.model().markers).length + 1 }), ...(speech ? { at: ws.transport.position(), unit: "frame" } : { at }) } }, N_("Add Marker"));
    return id;
  }
  const m = ws.model();
  const range = (ws.session.loopMode === "part" && ws.session.loop) || [at, at + 4 * barTicks(meterAt(m, at))];
  const [id] = ws.run({ op: "section.create", fields: { name: t("Part {n}", { n: Object.keys(m.sections).length + 1 }), at: range[0], len: range[1] - range[0] } }, N_("Add Section"));
  return id;
};
const both = (ws) => {
  const m = ws.model();
  return clips(ws).length === 2 && clips(ws).every((id) => m.clips[id].type === "audio");
};

export const COMMANDS = [
  { id: "sound.cut", label: N_("Cut Clips"), icon: "scissors", shortcut: "Mod+X", menu: "Edit", group: 1, enabled: hasClips, run: (ws) => (copy(ws), ws.run({ op: "clip.delete", ids: clips(ws) }, N_("Cut Clips"))) },
  { id: "sound.copy", label: N_("Copy Clips"), icon: "copy", shortcut: "Mod+C", menu: "Edit", group: 1, enabled: hasClips, run: copy },
  { id: "sound.paste", label: N_("Paste at the Playhead"), icon: "clipboard", shortcut: "Mod+V", menu: "Edit", group: 1, enabled: pasteable, run: paste },
  { id: "sound.clip.duplicate", label: N_("Duplicate Clips"), icon: "copy", shortcut: "Mod+D", menu: "Edit", group: 1, enabled: hasClips, run: duplicate },
  { id: "sound.clip.repeat", label: N_("Repeat Clips"), icon: "repeat", shortcut: "Mod+Shift+D", menu: "Edit", group: 1, enabled: hasClips, run: repeat },
  { id: "sound.delete", label: N_("Delete"), icon: "trash", shortcut: "Delete", altShortcut: "Backspace", menu: "Edit", group: 1, enabled: (ws) => hasClips(ws) || hasTracks(ws), run: remove },
  { id: "sound.selectAll", label: N_("Select All Clips"), icon: "bounding-box", shortcut: "Mod+A", menu: "Edit", group: 1, run: (ws) => ws.set({ clips: Object.keys(ws.model().clips) }) },
  { id: "sound.clip.split", label: N_("Split at the Playhead"), icon: "scissors", shortcut: "S", menu: "Edit", group: 2, run: split },
  { id: "sound.clip.crossfade", label: N_("Crossfade"), icon: "intersect", menu: "Edit", group: 2, enabled: both, run: crossfade },
  { id: "sound.rename", label: N_("Rename"), icon: "pencil", menu: "Edit", group: 2, enabled: (ws) => hasClips(ws) || hasTracks(ws), run: rename },
  { id: "sound.clip.open", label: N_("Open Clip"), icon: "box-arrow-in-right", shortcut: "E", menu: "Edit", group: 2, enabled: hasClips, run: (ws) => tl(ws).open(clips(ws)[0]) },
  { id: "sound.mute", label: N_("Mute"), shortcut: "M", menu: "Track", group: 2, enabled: (ws) => hasClips(ws) || hasTracks(ws), run: mute },
  { id: "sound.solo", label: N_("Solo"), shortcut: "Shift+S", menu: "Track", group: 2, enabled: hasTracks, run: (ws) => soloTracks(ws, chosen(ws)), checked: (ws) => hasTracks(ws) && chosen(ws).every((id) => ws.session.solo.includes(id)) },
  { id: "sound.solo.clear", label: N_("Solo Off for All Tracks"), menu: "Track", group: 2, enabled: (ws) => ws.session.solo.length > 0, run: (ws) => ws.set({ solo: [] }) },
  { id: "sound.arm", label: N_("Ready to Record"), icon: "record", menu: "Track", group: 2, enabled: (ws) => hasTracks(ws) && chosen(ws).every((id) => records(ws, ws.model().tracks[id])), run: (ws) => armTracks(ws, chosen(ws)), checked: (ws) => hasTracks(ws) && chosen(ws).every((id) => (ws.session.arm || []).includes(id)) },
  add("pattern", N_("Add Instrument Track"), N_("Instrument")),
  add("audio", N_("Add Audio Track"), N_("Audio")),
  { id: "sound.import", label: N_("Import Audio Files…"), icon: "folder2-open", menu: "Track", group: 1, run: importFiles },
  add("speech", N_("Add Speech Track"), N_("Voice")),
  add("bus", N_("Add Bus"), N_("Bus")),
  { id: "sound.automation", label: N_("Automation"), icon: "graph-up", shortcut: "A", menu: "Track", group: 5, enabled: hasTracks, run: (ws) => tl(ws).lane(chosen(ws)[0]), checked: (ws) => hasTracks(ws) && !!ws.session.view.lanes?.[chosen(ws)[0]] },
  { id: "sound.automation.point", label: N_("Add Automation Point at the Playhead"), menu: "Track", group: 5, enabled: (ws) => hasTracks(ws) && !!ws.session.view.lanes?.[chosen(ws)[0]], run: (ws) => addPoint(ws) },
  { id: "sound.track.up", label: N_("Move Track Up"), icon: "arrow-up", shortcut: "Alt+ArrowUp", menu: "Track", group: 6, enabled: (ws) => chosen(ws).length === 1, run: (ws) => moveTrack(ws, chosen(ws)[0], -1) },
  { id: "sound.track.down", label: N_("Move Track Down"), icon: "arrow-down", shortcut: "Alt+ArrowDown", menu: "Track", group: 6, enabled: (ws) => chosen(ws).length === 1, run: (ws) => moveTrack(ws, chosen(ws)[0], 1) },
  { id: "sound.track.duplicate", label: N_("Duplicate Track"), icon: "copy", menu: "Track", group: 6, enabled: (ws) => chosen(ws).length === 1, run: (ws) => ws.set({ tracks: ws.run({ op: "track.duplicate", id: chosen(ws)[0] }, N_("Duplicate Track")), clips: [] }) },
  { id: "sound.track.delete", label: N_("Delete Track"), icon: "trash", menu: "Track", group: 6, enabled: hasTracks, run: (ws) => ws.run({ op: "track.delete", ids: chosen(ws) }, N_("Delete Track")) },
  { id: "sound.marker", label: N_("Add Marker"), icon: "bookmark-plus", shortcut: "Shift+M", menu: "Playback", group: 3, run: (ws) => newMark(ws, "marker") },
  { id: "sound.section", label: N_("Add Section"), icon: "distribute-horizontal", menu: "Playback", group: 3, enabled: (ws) => ws.model().start !== "speech", run: (ws) => newMark(ws, "section") },
  { id: "sound.marker.next", label: N_("Next Marker"), shortcut: "Mod+.", run: (ws) => jump(ws, 1) },
  { id: "sound.marker.previous", label: N_("Previous Marker"), shortcut: "Mod+,", run: (ws) => jump(ws, -1) },
  { id: "sound.snap", label: N_("Snap to Grid"), icon: "magnet", shortcut: "G", menu: "Playback", group: 4, run: (ws) => ws.set({ snap: ws.session.snap ? 0 : STEP }), checked: (ws) => !!ws.session.snap },
  { id: "sound.follow", label: N_("Follow the Playhead"), icon: "arrow-right", shortcut: "F", menu: "Playback", group: 4, run: (ws) => ((ws.session.view.follow = ws.session.view.follow === false), ws.set({ view: ws.session.view })), checked: (ws) => ws.session.view.follow !== false },
  { id: "sound.zoom.in", label: N_("Zoom In"), icon: "zoom-in", shortcut: "Mod+=", menu: "Playback", group: 5, run: (ws) => tl(ws).zoom(tl(ws).view.zoom * 1.5) },
  { id: "sound.zoom.out", label: N_("Zoom Out"), icon: "zoom-out", shortcut: "Mod+-", menu: "Playback", group: 5, run: (ws) => tl(ws).zoom(tl(ws).view.zoom / 1.5) },
  { id: "sound.zoom.fit", label: N_("Show the Whole Song"), icon: "arrows-expand", shortcut: "Mod+0", menu: "Playback", group: 5, run: (ws) => tl(ws).fit() },
  { id: "sound.zoom.selection", label: N_("Zoom to the Selection"), icon: "bounding-box", shortcut: "Z", menu: "Playback", group: 5, enabled: hasClips, run: zoomToSelection },
  { id: "sound.rows.taller", label: N_("Taller Tracks"), icon: "chevron-bar-expand", shortcut: "Mod+Shift+ArrowDown", menu: "Playback", group: 5, run: (ws) => tl(ws).rowHeight(tl(ws).view.rowH + 20) },
  { id: "sound.rows.lower", label: N_("Lower Tracks"), icon: "chevron-bar-contract", shortcut: "Mod+Shift+ArrowUp", menu: "Playback", group: 5, run: (ws) => tl(ws).rowHeight(tl(ws).view.rowH - 20) },
];

function zoomToSelection(ws) {
  const m = ws.model();
  const spans = clips(ws).map((id) => clipSpan(m, m.clips[id]));
  tl(ws).fitSpan(tl(ws).axis.fromFrames(Math.min(...spans.map((s) => s.start))), tl(ws).axis.fromFrames(Math.max(...spans.map((s) => s.end))));
}

function jump(ws, by) {
  const m = ws.model();
  const { axis } = tl(ws);
  const places = [0, ...Object.values(m.sections).map((s) => axis.toFrames(axis.fromTicks(s.at))), ...Object.values(m.markers).map((k) => (k.unit === "frame" ? k.at : axis.toFrames(axis.fromTicks(k.at))))].map(Math.round).sort((a, b) => a - b);
  const now = ws.transport.position();
  const to = by > 0 ? places.find((x) => x > now + 1) : places.findLast((x) => x < now - (ws.transport.playing ? m.rate / 2 : 1));
  if (to === undefined) return;
  ws.transport.seek(to);
  tl(ws).reveal(axis.fromFrames(to), axis.fromFrames(to));
}

function addPoint(ws) {
  const id = chosen(ws)[0];
  const row = tl(ws).rows.find((r) => r.id === id);
  const c = row.lane.control;
  const at = tick(ws);
  ws.run({ op: "curve.points", id: c.id, add: [[at, c.value]] }, N_("Add Point"));
  tl(ws).point = { id: c.id, tick: at };
  ws.set({ clips: [] });
  tl(ws).list.focus();
}

// ------------------------------------------------------------------------------------------------- context menus

const colors = (ws, on, apply) => [{ label: N_("Automatic"), checked: !on, run: () => apply(null) }, "-", ...PALETTE.map((c, i) => ({ label: COLOR_NAMES[i], checked: on === c, run: () => apply(c) }))];

export function clipItems({ ws }) {
  const m = ws.model();
  const ids = clips(ws);
  const audio = ids.some((id) => m.clips[id].type === "audio");
  return [
    "sound.clip.open", "sound.rename", { label: N_("Color"), icon: "palette", items: colors(ws, m.clips[ids[0]]?.color, (color) => ws.run(ids.map((id) => ({ op: "clip.update", id, ...(color ? { set: { color } } : { unset: ["color"] }) })), N_("Change Clip Color"))) },
    "-", "sound.clip.split", "sound.clip.duplicate", "sound.clip.repeat", "sound.loop", ...(audio ? ["sound.clip.crossfade"] : []), "sound.mute",
    "-", "sound.cut", "sound.copy", "sound.paste", "sound.delete",
  ];
}
export function spaceItems(line, u, row, point) {
  const { ws } = line;
  const items = [];
  if (point) {
    const c = row.lane.control;
    const shape = point[2] || "linear";
    const set = (s) => ws.run({ op: "curve.points", id: c.id, add: [[point[0], point[1], ...(s === "linear" ? [] : [s])]] }, N_("Change Curve"));
    items.push(
      { label: N_("Straight Line to the Next Point"), checked: shape === "linear", run: () => set("linear") }, { label: N_("Smooth to the Next Point"), checked: shape === "smooth", run: () => set("smooth") }, { label: N_("Hold until the Next Point"), checked: shape === "hold", run: () => set("hold") }, "-",
      { label: N_("Delete Point"), icon: "trash", run: () => ws.run({ op: "curve.points", id: c.id, remove: [point[0]] }, N_("Delete Point")) }, "-",
    );
  }
  if (row?.lane && ws.model().curves[row.lane.control.id]) items.push({ label: N_("Clear This Automation"), icon: "trash", run: () => ws.run({ op: "curve.set", id: row.lane.control.id, points: null }, N_("Clear Automation")) }, "-");
  return [...items, { label: N_("Put the Playhead Here"), run: () => ws.transport.seek(Math.round(line.axis.toFrames(u))) }, "sound.paste", "sound.marker", "sound.section", "-", "sound.zoom.fit", "sound.zoom.in", "sound.zoom.out", { label: N_("Grid"), icon: "magnet", items: gridItems(ws) }];
}
export function sectionItems(line, id) {
  const { ws } = line;
  const s = ws.model().sections[id];
  return [
    { label: N_("Rename"), icon: "pencil", run: () => line.renameMark("section", id) },
    { label: N_("Loop This Section"), icon: "repeat", run: () => ws.set({ loop: [s.at, s.at + s.len] }) },
    { label: N_("Select Its Clips"), run: () => ws.set({ clips: Object.entries(ws.model().clips).filter(([, c]) => c.unit !== "frame" && c.at >= s.at && c.at < s.at + s.len).map(([k]) => k) }) },
    { label: N_("Color"), icon: "palette", items: colors(ws, s.color, (color) => ws.run({ op: "section.update", id, ...(color ? { set: { color } } : { unset: ["color"] }) }, N_("Change Section Color"))) },
    "-", { label: N_("Delete Section"), icon: "trash", run: () => ws.run({ op: "section.delete", ids: [id] }, N_("Delete Section")) },
  ];
}
export const markerItems = (line, id) => [
  { label: N_("Rename"), icon: "pencil", run: () => line.renameMark("marker", id) },
  { label: N_("Delete Marker"), icon: "trash", run: () => line.ws.run({ op: "marker.delete", ids: [id] }, N_("Delete Marker")) },
];
export function trackItems(line, id) {
  const { ws } = line;
  const track = ws.model().tracks[id];
  return [
    "sound.rename", { label: N_("Color"), icon: "palette", items: colors(ws, track.color, (c) => setColor(ws, chosen(ws), c)) },
    "-", "sound.mute", "sound.solo", ...(records(ws, track) ? ["sound.arm"] : []), { label: N_("Automation"), icon: "graph-up", items: laneItems(line, id) },
    "-", "sound.track.up", "sound.track.down", "sound.track.duplicate", "sound.track.delete",
  ];
}
/** What a lane can show: volume, position and sends first, then the effects with one entry for each. */
export function laneItems(line, id) {
  const { ws, view } = line;
  const now = view.lanes[id];
  const m = ws.model();
  const list = controlsOf(m, id);
  const item = (c) => ({ label: `${c.label}${m.curves[c.id] ? " •" : ""}`, checked: now === c.id, run: () => line.lane(id, c.id) });
  const groups = new Map();
  for (const c of list) if (!c.id.startsWith(`${id}/`)) groups.set(c.id.split("/")[0], [...(groups.get(c.id.split("/")[0]) || []), c]);
  return [
    ...list.filter((c) => c.id.startsWith(`${id}/`)).map(item),
    ...(groups.size ? ["-"] : []),
    ...[...groups.values()].map((g) => ({ label: g[0].label.split(": ")[0], items: g.map(item) })),
    ...(now ? ["-", { label: N_("Hide Automation"), icon: "eye-slash", run: () => line.lane(id) }] : []),
  ];
}
const GRIDS = [[0, N_("Automatic, follows the zoom")], [3840, N_("Bar")], [960, "1/4"], [480, "1/8"], [320, N_("1/8 triplet")], [240, "1/16"], [160, N_("1/16 triplet")], [120, "1/32"]];
export function gridItems(ws) {
  const { view, snap } = ws.session;
  const bar = barTicks(ws.model().meter[0]);
  const set = (grid) => ((view.grid = grid === 3840 ? bar : grid), ws.set({ snap: grid || STEP }));
  return [
    { label: N_("Snap to Grid"), icon: "magnet", checked: !!snap, shortcut: "G", run: () => ws.set({ snap: snap ? 0 : STEP }) }, "-",
    ...(ws.model().start === "speech" ? [] : GRIDS.map(([value, label]) => ({ label, checked: !!snap && (view.grid || 0) === (value === 3840 ? bar : value), run: () => set(value) }))),
  ];
}
