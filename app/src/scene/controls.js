// Scene Studio templates, the model side (docs/scene-studio.md ▸ Templates): a composition may name a few controls
// (text, color, number, choice, on / off, chart data, table, picture) that point at properties of its clips. Pure; tested in
// tests/scene/controls.test.js. People (inspector), the assistant (tools) and `ofini scene` all use these functions.
//
//   comp.controls [{ id, label, type, targets: [[clip id, path, options?]], def }]     path "text.text", "color",
//     "shape.fill", "shape.chart.data", "off", "vals.<id>" (a control of a nested composition) …
//     options: k, b (number × k + b), inv (bool), map { choice: value }, line / word (the n-th line or word of a text),
//     line + give (this text when the line is not empty), line + ch (one letter of a line),
//     pick + col (last, first, change, max, min, sum, name, from, to: one value of a table, scene/table.js),
//     mix + k (color mixed with another), with + k (mixed with
//     the color of another control), on: true (black or white, whichever reads better on the color)
//   clip.vals { <control id>: value }     values of one use; the composition itself holds the defaults
// Invariants: valuedModel() returns the same object for the same input (the renderer caches by identity); colors keep
// the opacity of what they replace; values that do not fit a control are refused with an error that says why.
import { sequence, commitSequence, compUsage, normalizeClip } from "./model.js";
import { isTrack } from "./keyframes.js";
import { chartRows, hexOr, normVals } from "./extras.js";
import { normTable, parseTable, pickValue } from "./table.js";
import { six, inkOn, mixColor } from "./color.js";

export { inkOn, mixColor };

const derive = (v, o, all = {}) => (o?.on ? inkOn(v) : o?.with ? mixColor(v, all[o.with] ?? v, o.k ?? 0.5) : o?.mix ? mixColor(v, o.mix, o.k ?? 0.5) : six(v));

const getAt = (obj, keys) => keys.reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
function setAt(obj, keys, v) {
  const [k, ...rest] = keys;
  const n = Array.isArray(obj) ? obj.slice() : { ...obj };
  if (rest.length) n[k] = setAt(n[k] ?? {}, rest, v);
  else if (v === undefined) delete n[k];
  else n[k] = v;
  return n;
}

function targetValue(ctl, value, o, old, now, before) {
  if (ctl.type === "text") {
    const line = o?.line !== undefined ? String(value).split("\n")[o.line] ?? "" : "";
    if (o?.ch !== undefined) return [...line][o.ch] ?? "";
    if (o?.give !== undefined) return line ? o.give : "";
    if (o?.line !== undefined) return line;
    if (o?.word !== undefined) return String(value).split(/\s+/).filter(Boolean)[o.word] ?? "";
    return String(value);
  }
  if (ctl.type === "color") {
    const next = derive(value, o, now);
    const paint = (c) => next + (typeof c === "string" && c.length === 9 ? c.slice(7) : "");
    if (isTrack(old)) {
      const was = derive(ctl.def ?? value, o, before);
      return { kf: old.kf.map((k) => (typeof k.v === "string" && six(k.v) === was ? { ...k, v: paint(k.v) } : k)) };
    }
    return paint(old);
  }
  if (ctl.type === "number") {
    const f = (v) => v * (o?.k ?? 1) + (o?.b ?? 0);
    if (isTrack(old)) return { kf: old.kf.map((k) => (Math.abs(k.v - f(+ctl.def || 0)) < 1e-9 ? { ...k, v: f(value) } : k)) };
    return f(value);
  }
  if (ctl.type === "bool") return (o?.inv ? !value : !!value) || undefined;
  if (ctl.type === "data") return chartRows(value);
  if (ctl.type === "table") {
    if (!o?.pick) return value;
    const next = pickValue(value, o);
    if (!isTrack(old)) return next;
    const was = pickValue(ctl.def, o);
    return { kf: old.kf.map((k) => (Math.abs(k.v - was) < 1e-9 ? { ...k, v: next } : k)) };
  }
  if (o?.map) return o.map[value];
  return value === "" || value === null ? undefined : value;
}

/** The composition with control values written into its clips (and kept as the new defaults with `keep`). */
export function applyControls(comp, vals, { fps = 30, keep = false } = {}) {
  if (!comp.controls || !vals) return comp;
  const clips = { ...comp.clips };
  const touched = new Set();
  let controls = comp.controls;
  const before = Object.fromEntries(comp.controls.map((c) => [c.id, c.def]));
  const now = { ...before, ...vals };
  for (const ctl of comp.controls) {
    const own = vals[ctl.id] !== undefined;
    const v = now[ctl.id];
    if (v === undefined) continue;
    for (const [id, path, o] of ctl.targets) {
      if (!clips[id] || (!own && vals[o?.with] === undefined)) continue;
      const keys = path.split(".");
      clips[id] = setAt(clips[id], keys, targetValue(ctl, v, o, getAt(clips[id], keys), now, before));
      touched.add(id);
    }
    if (keep && own) controls = controls.map((c) => (c.id === ctl.id ? { ...c, def: v } : c));
  }
  const m = { width: comp.width, height: comp.height, fps };
  for (const id of touched) clips[id] = normalizeClip(m, clips[id]);
  return { ...comp, clips, controls };
}

const memo = new WeakMap(); // model.comps → Map("comp id|values" → comps with that composition filled in)
const texts = new WeakMap(); // vals → its JSON
/** The model in which composition clip `c` finds its composition with the clip's own values filled in. */
export function valuedModel(model, c) {
  const k = c.vals && model.comps[c.comp];
  if (!k?.controls) return model;
  let key = texts.get(c.vals);
  if (!key) texts.set(c.vals, (key = JSON.stringify(c.vals)));
  key = `${c.comp}|${key}`;
  let m = memo.get(model.comps);
  if (!m) memo.set(model.comps, (m = new Map()));
  let comps = m.get(key);
  if (!comps) {
    if (m.size > 200) m.clear();
    m.set(key, (comps = { ...model.comps, [c.comp]: applyControls(k, c.vals, { fps: model.fps }) }));
  }
  return { ...model, comps };
}

/** The value a control shows for clip `clip` (or for the composition itself). */
export function controlValue(comp, clip, ctl) {
  if (clip?.vals && clip.vals[ctl.id] !== undefined) return clip.vals[ctl.id];
  const plain = ctl.targets.find(([, , o]) => !o);
  const v = plain && comp.clips[plain[0]] ? getAt(comp.clips[plain[0]], plain[1].split(".")) : undefined;
  if (v !== undefined && !isTrack(v) && ctl.type !== "bool" && ctl.type !== "number") return ctl.type === "color" ? six(v) : v;
  if (ctl.def !== undefined) return ctl.def;
  if (ctl.type === "bool") return false;
  return isTrack(v) ? v.kf[v.kf.length - 1].v : v ?? "";
}

/** Checks a value for a control and brings it into the stored form. Throws an error that names what is allowed. */
export function checkValue(ctl, v, model = null, { loc = "en" } = {}) {
  const fail = (what) => {
    throw new Error(`“${ctl.id}” (${ctl.label}) ${what}`);
  };
  if (ctl.type === "text") return typeof v === "string" || typeof v === "number" ? String(v).slice(0, 5000) : fail("needs a text.");
  if (ctl.type === "color") return hexOr(v, null) ? six(v) : fail(`needs a color such as “#ff5500”, not “${v}”.`);
  if (ctl.type === "number") {
    const n = typeof v === "string" ? +v.trim().replace(",", ".") : v;
    if (typeof n !== "number" || !Number.isFinite(n) || v === "") fail(`needs a number, not “${v}”.`);
    if (ctl.min !== undefined && n < ctl.min) fail(`must be at least ${ctl.min}.`);
    if (ctl.max !== undefined && n > ctl.max) fail(`must be at most ${ctl.max}.`);
    return n;
  }
  if (ctl.type === "bool") {
    if (["true", "on", "yes", "1", true, 1].includes(v)) return true;
    return ["false", "off", "no", "0", false, 0].includes(v) ? false : fail("is on or off: use true or false.");
  }
  if (ctl.type === "choice") {
    const o = ctl.options?.find((x) => String(x.v) === String(v));
    return o ? o.v : fail(`must be one of: ${(ctl.options || []).map((x) => x.v).join(", ")}.`);
  }
  if (ctl.type === "data") {
    const rows = chartRows(v);
    return rows.length ? rows : fail("needs rows such as “Mon: 12”, one per line, or [{ l: \"Mon\", v: 12 }].");
  }
  if (ctl.type === "table") {
    const tb = typeof v === "string" ? parseTable(v, { loc }) : normTable(v);
    return tb || fail("needs a table with names in the first column and numbers after it: pasted cells, CSV, or { cols: [\"Month\", \"Sales\"], rows: [[\"Jan\", 12]] }.");
  }
  if (v && model && !["image", "video"].includes(model.media[v]?.kind)) fail(`needs the id of a picture or video in the media bin, not “${v}”.`);
  return v ? String(v) : "";
}

/** The controls of a composition clip with their current values. */
export function clipControls(model, seqId, clipId) {
  const c = sequence(model, seqId).clips[clipId];
  const k = c?.type === "comp" ? model.comps[c.comp] : null;
  return k?.controls ? k.controls.map((ctl) => ({ ...ctl, value: controlValue(k, c, ctl) })) : [];
}

/**
 * Sets controls of a composition clip. A composition that is used once takes the values itself, so opening it shows
 * the same; one that is used several times keeps them on the clip, so each use can differ.
 */
export function setControls(model, seqId, clipId, values, { loc } = {}) {
  const m = sequence(model, seqId);
  const c = m.clips[clipId];
  if (!c) throw new Error(`There is no clip “${clipId}”.`);
  const k = c.type === "comp" ? model.comps[c.comp] : null;
  if (!k?.controls) throw new Error(`Clip “${c.name || clipId}” has no controls: it is not made from a template.`);
  const clean = {};
  for (const [id, v] of Object.entries(values || {})) {
    const ctl = k.controls.find((x) => x.id === id);
    if (!ctl) throw new Error(`There is no control “${id}”. This template has: ${k.controls.map((x) => x.id).join(", ")}.`);
    clean[id] = checkValue(ctl, v, model, { loc });
  }
  if (!Object.keys(clean).length) return model;
  if (!c.vals && compUsage(model, k.id).length === 1) return { ...model, comps: { ...model.comps, [k.id]: applyControls(k, clean, { fps: model.fps, keep: true }) } };
  return commitSequence(model, seqId, { ...m, clips: { ...m.clips, [clipId]: { ...c, vals: normVals({ ...c.vals, ...clean }) } } });
}

/** Adds a control for one property of a composition's clip, or replaces the control with the same id. */
export function addControl(model, compId, ctl) {
  const k = model.comps[compId];
  if (!k) throw new Error(`There is no composition “${compId}”.`);
  const list = (k.controls || []).filter((x) => x.id !== ctl.id);
  return { ...model, comps: { ...model.comps, [compId]: { ...k, controls: [...list, ctl] } } };
}
export function removeControl(model, compId, id) {
  const { controls, ...k } = model.comps[compId];
  const list = (controls || []).filter((x) => x.id !== id);
  return { ...model, comps: { ...model.comps, [compId]: list.length ? { ...k, controls: list } : k } };
}
