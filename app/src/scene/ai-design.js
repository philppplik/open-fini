// Scene Studio assistant: templates, single assets, named controls and the drawn layers (docs/scene-studio.md ▸
// Assistant). (model, args) → { model, result }; no DOM, also used by `ofini scene`; unit-tested in
// tests/scene/ai-design.test.js. The tool definitions are in vibe/tools/scene-design.js.
import * as M from "./model.js";
import { time, clipOf, clipLine, findTrack } from "./ai-ops.js";
import { TEMPLATE_LIST, ASSET_LIST, buildTemplate } from "./templates/index.js";
import { insertTemplate, lookOf } from "./templates/use.js";
import { addControl, applyControls, checkValue, clipControls, controlValue, removeControl, setControls } from "./controls.js";
import { withTextMotion } from "./text-motion.js";
import { TEXT_PRESETS } from "./type.js";
import { ANI_BY, ANI_ORDERS, CHART_TYPES, TABLE_CHARTS, TILE_MAP_IDS, CONTROL_TYPES, MATTE_MODES, REP_MODES, chartRows, hexOr, pathData } from "./extras.js";
import { applyEasing } from "./keyframes.js";
import { applyLook, normLook } from "./look.js";
import { STYLES, styleOf } from "./templates/styles.js";
import { NUMBER_FORMATS } from "./numfmt.js";
import { linkName, linkedTables, setLink } from "./links.js";
import { normTable, tableText } from "./table.js";

const r3 = (v) => Math.round(v * 1000) / 1000;
const num = (v) => (v === undefined || v === null || v === "" || !Number.isFinite(+v) ? undefined : +v);
const color = (v, what) => {
  if (v === undefined || v === null || v === "" || v === "none") return v === undefined ? undefined : null;
  if (!hexOr(v, null)) throw new Error(`${what} needs a color such as “#ff5500”, not “${v}”.`);
  return v;
};
const one = (v, list, what) => {
  if (v !== undefined && !list.includes(v)) throw new Error(`${what} is one of: ${list.join(", ")}. Not “${v}”.`);
  return v;
};
const place = (m, id) => ({ id, track: M.trackOf(m, m.clips[id].track).name, start: r3(m.clips[id].start), end: r3(M.clipEnd(m.clips[id])) });
// a long table is told by its size and its first rows: the values are in the film, not in the answer
const shortTable = (tb) => (tb?.rows ? { rows: tb.rows.length, columns: tb.cols.length, table: tableText({ cols: tb.cols, rows: tb.rows.slice(0, 12) }), ...(tb.rows.length > 12 ? { more: tb.rows.length - 12 } : {}) } : tb);
const show = (ctl) => ({ id: ctl.id, label: ctl.label, type: ctl.type, ...(ctl.lines ? { lines: true } : {}), ...(ctl.options ? { options: ctl.options.map((o) => o.v) } : {}), ...(ctl.min !== undefined ? { min: ctl.min } : {}), ...(ctl.max !== undefined ? { max: ctl.max } : {}), value: ctl.type === "table" ? shortTable(ctl.value) : ctl.value });

// ---------------------------------------------------------------------------------------------- templates


/** The library: templates and assets that match, or one of them with its controls. */
export async function library(a = {}, { w = 1920, h = 1080, lang = "en" } = {}) {
  const de = lang === "de" ? 1 : 0;
  const all = [...TEMPLATE_LIST, ...ASSET_LIST];
  if (a.id) {
    const x = all.find((t) => t.id === a.id);
    const comp = await buildTemplate(a.id, { w, h, lang });
    return { id: x.id, name: x.name[de], about: x.about[de], size: `${comp.width}×${comp.height}`, dur: x.dur, transparent: !!x.overlay, controls: comp.controls.map((c) => show({ ...c, value: controlValue(comp, null, c) })) };
  }
  const q = String(a.query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter((x) => (!a.kind || a.kind === "all" || (a.kind === "assets") === !!x.asset) && q.every((s) => [x.id, x.category, ...x.name, ...x.about].join(" ").toLowerCase().includes(s)));
  const line = (x) => `${x.id} — ${x.name[de]}: ${x.about[de]} (${x.dur} s${x.overlay && !x.asset ? ", over a video" : ""})`;
  return { templates: hits.filter((x) => !x.asset).map(line), assets: hits.filter((x) => x.asset).map(line), ...(hits.length ? {} : { note: `Nothing matches “${a.query}”. Leave query out to see everything.` }) };
}

/** Adds a template or an asset with values, optionally placed, scaled and given another length. */
export async function addTemplate(model, a, { lang = "en" } = {}) {
  const comp = await buildTemplate(a.id, { w: model.width, h: model.height, lang: a.lang || lang, ...lookOf(model) });
  const start = a.start === undefined ? M.duration(model) : time(model, a.start, "start time");
  const tk = a.track ? findTrack(model, a.track, "video") : null;
  const r = insertTemplate(model, "main", comp, { start, track: tk?.id || null, use: num(a.dur) === undefined ? TEMPLATE_LIST.find((x) => x.id === a.id)?.use : null });
  let m = a.values ? setControls(r.model, "main", r.id, a.values) : r.model;
  const dur = num(a.dur);
  if (dur !== undefined) {
    if (!(dur > 0)) throw new Error("dur is a length in seconds above 0.");
    if (!comp.stretch && dur > M.duration(comp) + 1e-6) throw new Error(`“${a.id}” has a fixed length of ${r3(M.duration(comp))} s: it can be shorter, not longer. Slow it down with scene_set_speed.`);
    m = M.trimClip(m, r.id, "end", start + dur);
  }
  const p = {};
  for (const [k, v] of [["x", a.x], ["y", a.y], ["sx", a.scale], ["sy", a.scale], ["rot", a.rot]]) if (num(v) !== undefined) p[k] = num(v);
  if (Object.keys(p).length) m = M.updateClip(m, r.id, p);
  return { model: m, result: { ...place(m, r.id), comp: r.comp, controls: clipControls(m, "main", r.id).map(show) } };
}

/** Reads (no values) or sets the controls of a template clip. */
export function controls(model, a) {
  const seq = a.seq || "main";
  const m = M.sequence(model, seq);
  const c = clipOf(m, a.id);
  if (c.type !== "comp" || !model.comps[c.comp]?.controls) throw new Error(`Clip “${c.name || c.id}” has no controls: it is not made from a template. Change it with scene_update_clips, or add controls to its composition with scene_make_control.`);
  const next = a.values && Object.keys(a.values).length ? setControls(model, seq, c.id, a.values) : model;
  return { model: next, result: { id: c.id, name: c.name, controls: clipControls(next, seq, c.id).map(show) } };
}

const TEST = { text: "Test text", color: "#13579b", number: 0.4321, bool: true, data: [{ l: "T", v: 7.5 }], table: { cols: ["", "T"], rows: [["T", 7.5]] } };
/** Gives a composition a named control for one or more properties of its clips, or removes one. */
export function makeControl(model, a) {
  const k = model.comps[a.comp];
  if (!k) throw new Error(`There is no composition “${a.comp}”. ${Object.keys(model.comps).length ? `There are: ${Object.values(model.comps).map((x) => `${x.id} (${x.name})`).join(", ")}.` : "Make one from clips with scene_precompose first."}`);
  const list = (m) => ({ comp: k.id, controls: (m.comps[k.id].controls || []).map((c) => show({ ...c, value: controlValue(m.comps[k.id], null, c) })) });
  if (a.action === "remove") {
    if (!k.controls?.some((c) => c.id === a.id)) throw new Error(`There is no control “${a.id}”.`);
    const next = removeControl(model, k.id, a.id);
    return { model: next, result: list(next) };
  }
  if (!/^[a-zA-Z][\w-]{0,40}$/.test(a.id || "")) throw new Error("id is a short name of letters, digits, - and _, such as “title”.");
  one(a.type, CONTROL_TYPES, "type");
  if (!a.type) throw new Error(`type is missing. It is one of: ${CONTROL_TYPES.join(", ")}.`);
  if (!Array.isArray(a.targets) || !a.targets.length) throw new Error("targets is missing: [{ clip, path }], for example { clip: \"c3\", path: \"text.text\" }.");
  if (a.type === "choice" && !a.options?.length) throw new Error("A choice needs options, for example [\"left\", \"right\"].");
  const targets = a.targets.map((t) => {
    if (!k.clips[t.clip]) throw new Error(`There is no clip “${t.clip}” in “${k.name}”. It has: ${Object.values(k.clips).slice(0, 30).map((c) => `${c.id} (${c.name || c.type})`).join(", ")}.`);
    const opts = Object.fromEntries(["k", "b", "inv", "map", "line", "word", "mix", "on", "pick", "col"].filter((q) => t[q] !== undefined).map((q) => [q, t[q]]));
    if (opts.mix) opts.k ??= 0.5;
    return [t.clip, String(t.path || ""), ...(Object.keys(opts).length ? [opts] : [])];
  });
  const ctl = { id: a.id, label: a.label || a.id, type: a.type, targets };
  for (const q of ["min", "max", "step", "options"]) if (a[q] !== undefined) ctl[q] = q === "options" ? a.options.map((o) => (typeof o === "object" ? o : { v: o, label: String(o) })) : a[q];
  ctl.def = a.value !== undefined ? checkValue(ctl, a.value, model) : controlValue({ ...k, controls: [ctl] }, null, ctl);
  // every target has to react, or the control would promise something it does not do
  for (const t of targets) {
    const probe = (v) => JSON.stringify(applyControls({ ...k, controls: [{ ...ctl, targets: [t] }] }, { [ctl.id]: v }, { fps: model.fps }).clips);
    const works = a.type === "media" || (a.type === "choice" ? new Set(ctl.options.map((o) => probe(o.v))).size > 1 : a.type === "bool" ? probe(true) !== probe(false) : a.type === "number" ? probe(TEST.number) !== probe(0.8765) : new Set([probe(TEST[a.type]), probe(a.type === "color" ? "#f4f1e8" : TEST[a.type]), JSON.stringify(k.clips)]).size > 1);
    if (!works) throw new Error(`“${t[1]}” of clip “${t[0]}” does not react to a ${a.type}. Typical paths: text.text, text.color, text.size, shape.fill, shape.stroke, shape.chart.data, shape.chart.table, color, x, y, sx, opacity, off.`);
  }
  let next = addControl(model, k.id, ctl);
  if (a.value !== undefined) next = { ...next, comps: { ...next.comps, [k.id]: applyControls(next.comps[k.id], { [ctl.id]: ctl.def }, { fps: model.fps, keep: true }) } };
  return { model: next, result: list(next) };
}

// ---------------------------------------------------------------------------------------------- look and data

/** One style and one brand for all templates that follow them; without arguments it tells what the film has. */
export async function look(model, a = {}) {
  const styles = Object.entries(STYLES).map(([id, s]) => `${id} — ${s.name[0]}: ${s.about[0]}`);
  if (a.style === undefined && a.brand === undefined) return { model, result: { look: normLook(model.look), styles, colors: colorsOf(model) } };
  one(a.style, Object.keys(STYLES), "style");
  let brand;
  if (a.brand === null || a.brand === "none") brand = null;
  else if (a.brand) {
    const { name, font, logo, ...colors } = a.brand;
    for (const [k, v] of Object.entries(colors)) if (!hexOr(v, null)) throw new Error(`brand.${k} needs a color such as “#0066cc”, not “${v}”.`);
    if (logo && model.media[logo]?.kind !== "image") throw new Error("brand.logo is the media id of a picture in this project (scene_import_media).");
    brand = { name: name || "Brand", colors, font, logo };
    if (!normLook({ brand })) throw new Error("A brand needs at least one color (back, ink, accent, up, down), a font or a logo.");
  }
  const r = await applyLook(model, { ...(a.style ? { style: a.style } : {}), ...(brand !== undefined ? { brand } : {}) });
  const c = colorsOf(r.model);
  const moved = ["up", "down"].filter((k) => brand?.colors?.[k] && brand.colors[k].toLowerCase() !== c[k].toLowerCase());
  return { model: r.model, result: { look: r.model.look, colors: c, changed: r.changed, ...(r.recolored ? { colorsOnly: r.recolored, why: "These templates were changed by hand, so their layers stay and only the colors follow." } : {}), ...(moved.length ? { note: `The accent is too close to the color for ${moved.join(" and ")}; another color is used so a gain never looks like a loss.` } : {}) } };
}
const colorsOf = (model) => {
  const s = styleOf(model.look?.style, model.look?.brand);
  return Object.fromEntries(["back", "ink", "accent", "up", "down"].map((k) => [k, s[k]]));
};

/** Puts a table read elsewhere into a control and remembers its source. */
export function setData(model, a, { table, link }) {
  const seq = a.seq || "main";
  const c = clipOf(M.sequence(model, seq), a.id);
  const ctl = clipControls(model, seq, c.id).find((x) => (a.control ? x.id === a.control : x.type === "table"));
  if (ctl?.type !== "table") throw new Error(`Clip “${c.name || c.id}” has no ${a.control ? `table “${a.control}”` : "chart data"}. scene_controls shows what it has.`);
  const m = setLink(setControls(model, seq, c.id, { [ctl.id]: table }), seq, c.id, ctl.id, link);
  return { model: m, result: { id: c.id, control: ctl.id, from: linkName(link), value: shortTable(table) } };
}
export const linked = (model) => linkedTables(model);

// ---------------------------------------------------------------------------------------------- text

/** Animates texts per letter, word or line, and lets a text count. */
export function textMotion(m, a) {
  one(a.edge, ["in", "out", "loop"], "edge");
  one(a.by, ANI_BY, "by");
  one(a.order, ANI_ORDERS, "order");
  if (!a.preset && !a.count && a.accent === undefined && a.caps === undefined) throw new Error(`Pass a preset (${Object.keys(TEXT_PRESETS).join(", ")}, or none), count, accent or caps.`);
  let next = m;
  const list = (a.ids || []).map((id) => clipOf(m, id));
  if (!list.length) throw new Error("Pass clip ids (from scene_describe).");
  const over = Object.fromEntries(["by", "dur", "step", "order", "at"].filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));
  for (const c of list) {
    if (c.type !== "text") throw new Error(`Clip “${c.id}” is a ${c.type} clip, not a text.`);
    if (a.preset) next = withTextMotion(next, c.id, a.edge || (TEXT_PRESETS[a.preset]?.loop ? "loop" : "in"), a.preset === "none" ? null : a.preset, over);
    const text = {};
    if (a.accent !== undefined) text.accent = color(a.accent, "accent") || undefined;
    if (a.caps !== undefined) text.caps = !!a.caps || undefined;
    if (a.count) {
      const { from = 0, to, dur = Math.min(2, c.dur * 0.6), delay = 0.2, dec, pre, post, grp } = a.count;
      if (num(to) === undefined) throw new Error("count needs to: the number at the end.");
      if (!c.text.text.includes("{n}")) text.text = "{n}";
      text.n = { kf: [{ t: +delay, v: +from, e: "easeInOut" }, { t: Math.min(c.dur, +delay + +dur), v: +to }] };
      Object.assign(text, Object.fromEntries(Object.entries({ dec, pre, post, grp }).filter(([, v]) => v !== undefined)));
    }
    if (Object.keys(text).length) next = M.updateClip(next, c.id, { text });
  }
  return { model: next, result: { clips: list.map((c) => clipLine(next, next.clips[c.id])) } };
}

// ---------------------------------------------------------------------------------------------- drawn layers

function addShape(m, a, shape, name) {
  const start = time(m, a.start ?? 0, "start time");
  const dur = num(a.dur) ?? 5;
  if (!(dur > 0)) throw new Error("dur is a length in seconds above 0.");
  const tk = a.track ? findTrack(m, a.track, "video") : null;
  const r = M.addClip(m, { type: "shape", start, dur, track: tk?.id, name: a.name || name, x: num(a.x) ?? m.width / 2, y: num(a.y) ?? m.height / 2, shape });
  return { model: r.model, result: place(r.model, r.id) };
}

/** A free shape from SVG path data; it can draw itself, turn into a second path and leave again. */
export function drawPath(m, a) {
  const d = pathData(a.d);
  if (!d) throw new Error("d needs SVG path data such as “M0 0L100 50L0 100Z” (letters MLHVCSQTAZ and numbers).");
  if (a.morphTo !== undefined && !pathData(a.morphTo)) throw new Error("morphTo needs SVG path data with the same commands as d.");
  const [vw, vh] = Array.isArray(a.box) ? a.box.map(num) : [];
  if (!(vw > 0) || !(vh > 0)) throw new Error("box is missing: [width, height] of the coordinate system of d, for example [100, 100].");
  const w = num(a.width) ?? vw;
  const dur = num(a.dur) ?? 5;
  const stroke = color(a.stroke, "stroke");
  const fill = a.fill === undefined ? (stroke ? null : "#ffffff") : color(a.fill, "fill");
  const s = { kind: "path", d, vw, vh, w, h: num(a.height) ?? (w * vh) / vw, fill, stroke: stroke || null, strokeW: stroke ? num(a.strokeW) ?? 8 : 0 };
  const e = "easeInOut";
  if (num(a.drawIn) > 0) {
    if (!stroke) throw new Error("drawIn draws the outline: give the path a stroke color.");
    s.trimE = { kf: [{ t: 0, v: 0, e }, { t: Math.min(dur, +a.drawIn), v: 1 }] };
  }
  if (num(a.drawOut) > 0 && stroke) s.trimS = { kf: [{ t: Math.max(0, dur - +a.drawOut), v: 0, e }, { t: dur, v: 1 }] };
  if (a.morphTo) Object.assign(s, { d2: pathData(a.morphTo), morph: { kf: [{ t: num(a.morphAt) ?? dur * 0.3, v: 0, e }, { t: (num(a.morphAt) ?? dur * 0.3) + (num(a.morphDur) ?? 1), v: 1 }] } });
  return addShape(m, a, s, "Path");
}

export function addChart(m, a) {
  one(a.type, [...CHART_TYPES, ...TABLE_CHARTS], "type");
  one(a.format, NUMBER_FORMATS, "format");
  one(a.map, TILE_MAP_IDS, "map");
  one(a.rise, ["good", "bad", "neutral"], "rise");
  // several columns, or a chart that only exists for tables, are drawn from a table
  const table = a.table !== undefined ? checkValue({ id: "table", label: "Table", type: "table" }, a.table, null, { loc: a.numbers }) : TABLE_CHARTS.includes(a.type) || a.format || a.live ? normTable(a.data) : null;
  if (TABLE_CHARTS.includes(a.type) && !table) throw new Error(`A ${a.type} chart needs table: pasted cells or CSV with names in the first column.`);
  if (a.type === "candles" && table.cols.length < 5) throw new Error("Candles need five columns: day, open, high, low, close.");
  const data = table ? [] : chartRows(a.data);
  if (!table && !data.length) throw new Error("data needs rows such as “Mon: 12”, one per line, or [{ l: \"Mon\", v: 12 }].");
  const dur = num(a.dur) ?? 6;
  const build = Math.min(dur, num(a.build) ?? 1.6);
  const k = { type: a.type || "bar", data, ink: color(a.ink, "ink") || "#ffffff", size: num(a.fontSize) ?? Math.round(Math.min(m.width, m.height) * 0.034) };
  if (table) {
    const back = color(a.background, "background") || "#0f1715";
    Object.assign(k, { table, paper: back, fmt: a.format || "", loc: a.numbers === "de" ? "de" : "en", least: Math.round(m.height * (m.height > m.width * 1.3 ? 0.02 : 0.027)) });
    if (a.live) k.run = "live";
    if (a.rise) k.rise = a.rise;
    if (a.map) k.map = a.map;
    if (num(a.goal) !== undefined) k.ref = num(a.goal);
    if (a.goalName) k.refl = a.goalName;
  }
  if (a.highlight !== undefined) k.hi = color(a.highlight, "highlight") || undefined;
  for (const [from, to] of [["prefix", "pre"], ["suffix", "post"], ["decimals", "dec"], ["max", "max"], ["palette", "pal"], ["grid", "grid"]]) if (a[from] !== undefined) k[to] = a[from];
  return addShape(m, { ...a, dur }, { kind: "chart", w: num(a.width) ?? Math.round(m.width * 0.7), h: num(a.height) ?? Math.round(m.height * 0.6), fill: color(a.color, "color") || "#ff5a36", p: build > 0 ? { kf: [{ t: 0, v: 0, e: "easeInOut" }, { t: build, v: 1 }] } : 1, chart: k }, "Chart");
}

/** Repeats a layer in a line, a grid or a circle; `off` removes the repeater. */
export function repeat(m, a) {
  const c = clipOf(m, a.id);
  if (c.type === "audio" || c.type === "adjustment") throw new Error(`An ${c.type} clip cannot be repeated.`);
  if (a.off) return { model: M.updateClip(m, c.id, { rep: null }), result: { id: c.id, repeat: null } };
  one(a.mode, REP_MODES, "mode");
  const n = num(a.n) ?? c.rep?.n;
  if (!(n >= 2 && n <= 400)) throw new Error("n is the number of copies, 2 to 400.");
  const map = { n: "n", mode: "mode", dx: "x", dy: "y", turn: "rot", scale: "s", opacity: "o", radius: "r", delay: "dt", columns: "cols", scatterX: "jx", scatterY: "jy", scatterTurn: "jr", scatterSize: "js", scatterTime: "jt", seed: "seed", colors: "pal" };
  const rep = { ...(c.rep || { mode: "line", x: 80, y: 0 }), n };
  for (const [from, to] of Object.entries(map)) if (a[from] !== undefined) rep[to] = a[from];
  const next = M.updateClip(m, c.id, { rep });
  return { model: next, result: { id: c.id, repeat: next.clips[c.id].rep } };
}

/** Shows a layer only where another one covers (or is bright). */
export function matte(m, a) {
  const c = clipOf(m, a.id);
  if (a.off) return { model: M.updateClip(m, c.id, { matte: null }), result: { id: c.id, matte: null } };
  const by = clipOf(m, a.by);
  if (by.id === c.id) throw new Error("A layer cannot be its own matte.");
  if (by.type === "audio" || by.type === "adjustment") throw new Error(`Clip “${by.id}” has no picture to use as a matte.`);
  one(a.mode, MATTE_MODES, "mode");
  if (M.clipEnd(by) <= c.start || by.start >= M.clipEnd(c)) throw new Error("The two clips never show at the same time, so nothing would be left. Move one of them.");
  const next = M.updateClip(m, c.id, { matte: { clip: by.id, mode: a.mode || "alpha" } });
  return { model: next, result: { id: c.id, matte: next.clips[c.id].matte } };
}

/** Moves a layer along a path that starts where the layer is. */
export function motionPath(m, a) {
  const c = clipOf(m, a.id);
  if (c.type === "audio" || c.type === "adjustment") throw new Error(`An ${c.type} clip cannot move along a path.`);
  if (a.off) return { model: M.updateClip(m, c.id, { mp: null }), result: { id: c.id, path: null } };
  const d = pathData(a.d);
  if (!d) throw new Error("d needs SVG path data in pixels, for example “M0 0C300 -200 600 200 900 0”. It starts where the layer is.");
  const t0 = num(a.from) ?? 0;
  const t1 = num(a.to) ?? c.dur;
  if (!(t1 > t0)) throw new Error("to must be later than from (seconds from the start of the clip).");
  const next = M.updateClip(m, c.id, { mp: { d, p: applyEasing({ kf: [{ t: t0, v: 0 }, { t: t1, v: 1 }] }, [0, 1], a.easing || "easyEase"), orient: a.orient || undefined } });
  return { model: next, result: { id: c.id, from: r3(t0), to: r3(t1) } };
}
