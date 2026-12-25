// Automation lanes: what of a track can move by itself, and how a value stands in the lane. Pure.
//
//   controlsOf(model, track) → [{ id, label, value, y(value) → 0 … 1, at(y) → value, format(value), step }]
//       `id` is the name of the curve ("t1/gain"), `value` what the control has without one
//   valueAt(points, tick) → value       between two points, as the engine plays it
import catalog from "../../platform/sound/catalog.js";
import { t } from "../../i18n/index.js";
import { MASTER, own } from "../../engine/sound/model.js";
import { formatDb, levelAt, MAX_DB, place } from "../mixer/controls.js";
import { effectName, formatParam, paramName } from "../mixer/names.js";

const decibels = { y: place, at: (y) => Math.max(-144, Math.min(MAX_DB, Math.round(levelAt(y) * 10) / 10)), format: (v) => `${formatDb(v)} dB`, step: 0.5 };
export const formatPan = (v) => (Math.abs(v) < 0.005 ? t("Middle") : v < 0 ? t("{n} left", { n: Math.round(-v * 100) }) : t("{n} right", { n: Math.round(v * 100) }));

export function controlsOf(model, id) {
  const track = model.tracks[id];
  if (!track) return [];
  const out = [
    { id: `${id}/gain`, label: t("Volume"), value: track.gain, ...decibels },
    { id: `${id}/pan`, label: t("Left and right"), value: track.pan, y: (v) => (1 - v) / 2, at: (y) => Math.round((1 - 2 * y) * 100) / 100, format: formatPan, step: 0.05 },
  ];
  for (const s of track.sends || []) out.push({ id: `${id}/send:${s.to}`, label: t("Send to {name}", { name: s.to === MASTER ? t("Master") : model.tracks[s.to]?.name }), value: s.gain, ...decibels });
  for (const x of track.fx) {
    const e = model.effects[x];
    const def = catalog.effects.find((c) => c.id === e?.type);
    for (const p of def?.params || []) {
      if (p.type !== "range") continue;
      const log = p.log && p.min > 0;
      const y = log ? (v) => Math.log(Math.max(p.min, v) / p.min) / Math.log(p.max / p.min) : (v) => (v - p.min) / (p.max - p.min);
      const at = (n) => Number((log ? p.min * (p.max / p.min) ** n : p.min + n * (p.max - p.min)).toPrecision(4));
      out.push({ id: `${x}/${p.id}`, label: `${effectName(e.type)}: ${paramName(p.id)}`, value: typeof e.params[p.id] === "number" ? e.params[p.id] : p.default, y, at, format: (v) => formatParam(p, v), step: (p.max - p.min) / 50, main: p.id === def.main });
    }
  }
  return out;
}

export function valueAt(points, tick) {
  if (tick <= points[0][0]) return points[0][1];
  let i = points.length - 1;
  while (points[i][0] > tick) i--;
  const [a, va, shape = "linear"] = points[i];
  const next = points[i + 1];
  if (!next || shape === "hold") return va;
  let x = (tick - a) / (next[0] - a);
  if (shape === "smooth") x = x * x * (3 - 2 * x);
  return va + (next[1] - va) * x;
}

/** The lane a track shows: the chosen control, or volume when that one is gone. */
export const laneControl = (model, id, chosen) => {
  const list = controlsOf(model, id);
  return list.find((c) => c.id === chosen) || (own(model.tracks, id) ? list[0] : null);
};
