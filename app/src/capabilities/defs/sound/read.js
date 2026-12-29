// sound_describe: a song as a short text. Rhythms and notes are written the way sound_notes takes them.
import { KITS, PATTERNS } from "../../../sound/presets/index.js";
import { notesIn, trackClips, trackList } from "../../../engine/sound/model.js";
import { songRange } from "../../../engine/sound/loop.js";
import { songLength } from "../../../engine/sound/plan.js";
import { framesToTicks, formatClock, PPQ, STEP } from "../../../engine/sound/time.js";
import { allTracks, barAt, noteName, plural, quoted, round, songOf, trackOf } from "./song.js";

const mark = (velocity) => (velocity >= 108 ? "X" : velocity >= 78 ? "x" : "o");

/** Rows of steps, when every hit lies on the grid of the pattern; otherwise null. */
function stepRows(p, inst) {
  const step = p.step || STEP;
  const n = Math.ceil(p.len / step);
  const rows = {};
  for (const [note, hits] of Object.entries(p.lanes)) {
    const cells = Array(n).fill(".");
    for (const [tick, velocity] of hits) {
      if (tick % step) return null;
      if (tick < p.len) cells[tick / step] = mark(velocity);
    }
    rows[inst.pads?.[note]?.name || noteName(Number(note))] = cells.join("");
  }
  return { grid: (PPQ * 4) / step, rows };
}
const noteRows = (p) =>
  Object.entries(p.lanes)
    .flatMap(([note, hits]) => hits.filter((h) => h[0] < p.len).map(([tick, velocity, extra]) => [tick, noteName(Number(note)), round(tick / PPQ + 1), round((extra?.len || p.step || STEP) / PPQ), velocity]))
    .sort((a, b) => a[0] - b[0])
    .map((r) => r.slice(1));

export function describe(ctx, { track, library, max }) {
  if (library === "kits") return { summary: plural(KITS.length, "drum kit"), text: KITS.map((k) => `${k.id}: ${k.name}. ${k.about}`.trim()).join("\n") };
  if (library === "patterns") return { summary: plural(PATTERNS.length, "rhythm"), text: PATTERNS.map((p) => `${p.id} (${p.bpm} BPM, kit ${p.kit})`).join("\n") };
  const w = songOf(ctx);
  const m = w.model;
  const only = track === undefined ? null : trackOf(m, track, "track");
  const [, end] = songRange(m).ticks;
  const length = songLength(m);
  const loop = m.loop || { mode: "off" };
  const meter = m.meter.map((x) => `${x.num}/${x.den}${x.at ? ` from bar ${barAt(m, x.at)}` : ""}`).join(", ");
  const tempo = m.tempo.map((x) => `${round(x.bpm)} BPM${x.at ? ` from bar ${barAt(m, x.at)}` : ""}`).join(", ");
  const lines = [`Song “${m.title || w.doc.name}”: ${tempo}, ${meter}${m.key ? `, ${m.key.root} ${m.key.scale}` : ""}, swing ${m.swing}, ends at bar ${barAt(m, end)} (${formatClock(length, m.rate)})`];
  lines.push(`Loop: ${loop.mode === "part" && loop.len ? `bar ${barAt(m, loop.at || 0)} up to ${barAt(m, (loop.at || 0) + loop.len)}` : loop.mode === "song" ? "whole song" : "off"}${w.ws ? `. Playback: ${w.ws.transport.state}` : ""}`);
  const sections = Object.values(m.sections).sort((a, b) => a.at - b.at);
  if (sections.length && !only) lines.push(`Sections: ${sections.map((s) => `${s.name} (bar ${barAt(m, s.at)} up to ${barAt(m, s.at + s.len)})`).join(", ")}`);
  const used = new Map();
  for (const t of only ? [only] : allTracks(m)) {
    const inst = t.inst && m.instruments[t.inst];
    const about = [inst ? (inst.type === "drums" ? `drums${inst.preset ? `, kit ${inst.preset.replace("kits/", "")}` : ""}` : inst.type) : t.type, `${t.gain} dB`, t.pan && `pan ${t.pan}`, t.mute && "muted", t.fx.length && `effects ${t.fx.map((x) => m.effects[x]?.type).join(", ")}`];
    lines.push(`${t.id} ${quoted(t)} (${about.filter(Boolean).join(", ")})`);
    const clips = trackClips(m, t.id);
    for (const c of clips.slice(0, max)) {
      const frames = c.unit === "frame";
      const at = frames ? framesToTicks(m, c.at) : c.at;
      if (c.pattern) used.set(c.pattern, inst);
      lines.push(`  ${c.id} bar ${barAt(m, at)}${c.type === "pattern" ? ` up to ${barAt(m, at + c.len)}: pattern ${c.pattern} ${quoted({ id: c.pattern, ...m.patterns[c.pattern] })}${c.transpose ? `, ${c.transpose} semitones` : ""}` : `: ${c.type} ${c.name || m.sources[c.src]?.name || ""}`}${c.mute ? ", muted" : ""}`);
    }
    if (clips.length > max) lines.push(`  … ${clips.length - max} more clips`);
  }
  for (const [id, inst] of used) {
    const p = m.patterns[id];
    lines.push(`Pattern ${id} ${quoted({ id, ...p })}: ${round(p.len / PPQ)} beats, ${plural(notesIn(p), "note")}`);
    const steps = inst?.type === "drums" ? stepRows(p, inst) : null;
    if (steps) lines.push(`  grid ${steps.grid}`, ...Object.entries(steps.rows).map(([name, row]) => `  ${name}: ${row}`));
    else if (notesIn(p)) {
      const rows = noteRows(p);
      lines.push(`  [note, beat, beats, velocity]: ${rows.slice(0, max).map((r) => JSON.stringify(r)).join(" ")}${rows.length > max ? ` … ${rows.length - max} more` : ""}`);
    }
  }
  return { summary: `${plural(trackList(m).length, "track")}, ${plural(Object.keys(m.clips).length, "clip")}.`, text: lines.join("\n") };
}
