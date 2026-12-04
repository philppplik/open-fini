// Proto Studio assistant generators and checks (docs/proto-studio.md ▸ Assistant, concept §7, 1.3.x follow-up of
// T11): the pure part of the design-level Vibe tools of group "Proto" (vibe/tools/proto.js). Pure: no DOM, no app;
// tests drive it with plain models (tests/proto/ai-design.test.js).
//
// Every generator returns operations for engine/proto/ops.js that the caller applies as ONE batch (one undo step) on
// the model it was computed for: ids are assigned here (proto/templates/builder.js records explicit ids), so the
// result can name what it made.
//
// Generators
//   designSystemOps(model, { brand, neutral, font, headingFont, radius, components, page }) → { ops, result }
//       the design system of proto/templates/system.js; tokens, styles and pages that exist by name are reused
//       (merge), components that exist by name are skipped
//   appOps(model, { screens, links, flow, system, page }) → { ops, result }    a multi-screen app from a brief
//   restyleOps(model, { brand, neutral, font, headingFont, radius, brandName, apply, mode, modes }) → { ops, result }
//   responsiveVariantOps(model, id, { targets, measurer }) → { ops, result }   tablet / phone copies of a frame
//   findRepeats(model, { ids, page }) → [candidate]  /  extractOps(model, { ids, page, candidates, name }) → { ops, result }
//   copyList(model, { ids, page }) → [text]  /  copyOps(model, texts) → { ops, result }
// Checks
//   a11yAudit(model, { ids, page, rules, minTarget, measurer }) → { issues, counts }  /  a11yFixOps(issues, { ids, rules })
//   critiqueReport(model, { ids, page, measurer }) → { frames, rubric }
// Pictures
//   segment(rgba, w, h) → { width, height, background, bands: [{ x, y, w, h, color, filled, blocks: [block] }] }
//   skeleton(seg, { width, ocrLines }) → { spec, texts, fromOcr }   an auto layout spec for proto_create
import { createBuilder } from "./templates/builder.js";
import { designSystem, palette, contrast, toHsl, fromHsl, ALL_COMPONENTS } from "./templates/system.js";
import { names, responsive, hexColor } from "./ai-ops.js";
import { apply } from "../engine/proto/ops.js";
import { newId } from "../engine/proto/ids.js";
import { indexOf, pageList, pageKey, ancestors } from "../engine/proto/tree.js";
import { createResolver, walkResolved } from "../engine/proto/resolve.js";
import { layout } from "../engine/proto/layout.js";
import { textStyleOf } from "../engine/proto/css.js";
import { isBinding, variableValue, modesAtNode, canBind, applyStyleRefs } from "../engine/proto/variables.js";
import { propsOfTarget } from "../engine/proto/components.js";
import { lint, suggestName, suggestTag } from "../engine/proto/lint.js";
import { keyBetween } from "../collab/fractional.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const clone = (v) => (v === undefined ? v : structuredClone(v));
const textOf = (n) => (Array.isArray(n?.text?.runs) ? n.text.runs.map((r) => (typeof r?.t === "string" ? r.t : "")).join("") : "");
const stable = (v) => JSON.stringify(v, (k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
const round4 = (v) => Math.round(v / 4) * 4;
const DEFAULT_NAME = /^(Frame|Rectangle|Ellipse|Line|Vector|Text|Image|Instance|Component|Component Set|Slot|Group)( \d+)?$/;

/** Frame sizes of the device presets. */
export const DEVICES = Object.freeze({ desktop: Object.freeze({ w: 1440, h: 1024 }), tablet: Object.freeze({ w: 834, h: 1194 }), phone: Object.freeze({ w: 390, h: 844 }) });

const topLevel = (model, page) => indexOf(model).get(pageKey(page)).map((id) => model.nodes[id]).filter(Boolean);
const rightEdge = (model, page) => {
  let x = null;
  for (const n of topLevel(model, page)) x = Math.max(x ?? -Infinity, (typeof n.x === "number" ? n.x : 0) + (n.w?.mode === "fixed" && typeof n.w.value === "number" ? n.w.value : 400));
  return x;
};
const pageByName = (model, name) => pageList(model).find((p) => String(p.name).toLowerCase() === String(name).toLowerCase())?.id || null;
const subtreeIds = (model, id) => {
  const ix = indexOf(model);
  const out = [];
  const visit = (x) => {
    out.push(x);
    for (const k of ix.get(x)) visit(k);
  };
  visit(id);
  return out;
};
/** Stored layers in scope: ids and their subtrees, else a page, else every page. */
function scopeIds(model, { ids = null, page = null } = {}) {
  if (ids?.length) {
    for (const id of ids) if (!model.nodes[id]) throw new Error(`There is no layer “${id}”. Call proto_describe for the ids.`);
    return [...new Set(ids.flatMap((id) => subtreeIds(model, id)))];
  }
  const pages = page ? [page] : pageList(model).map((p) => p.id);
  return pages.flatMap((p) => topLevel(model, p).flatMap((n) => subtreeIds(model, n.id)));
}
const insideComponentish = (model, id) => ancestors(model, id).some((a) => ["component", "componentSet", "instance"].includes(model.nodes[a]?.type));
const fixedW = (n) => (n?.w?.mode === "fixed" && typeof n.w.value === "number" ? n.w.value : null);
const fixedH = (n) => (n?.h?.mode === "fixed" && typeof n.h.value === "number" ? n.h.value : null);
const colorVarsOf = (model) => Object.entries(model.vars?.items || {}).filter(([, v]) => isObj(v) && v.type === "color");
export const hasColorSystem = (model) => colorVarsOf(model).length > 0;

// ------------------------------------------------------------------------------------------------- design system

/**
 * A builder that reuses what exists by name: collections (not brands), variables, styles and pages; new variables
 * of an existing collection get a value for each of its modes.
 */
function mergingBuilder(b, report) {
  const p = Object.create(b);
  p.collection = (name, modes, o = {}) => {
    const hit = Object.entries(b.model.vars?.collections || {}).find(([, c]) => c?.name === name && !c.extends);
    if (!hit || o.extends) {
      report.created.collections.push(name);
      return b.collection(name, modes, o);
    }
    report.reused.collections.push(name);
    return { id: hit[0], modes: Object.fromEntries((hit[1].modes || []).map((x) => [x.name, x.id])) };
  };
  p.vars = (coll, list) => {
    const out = {};
    const c = b.model.vars.collections[coll];
    const modeNames = (c?.modes || []).map((x) => x.name);
    for (const v of list) {
      const items = Object.entries(b.model.vars?.items || {});
      const hit = items.find(([, x]) => x?.coll === coll && x.name === v.name) || items.find(([, x]) => x?.name === v.name);
      if (hit) {
        out[v.name] = hit[0];
        report.reused.variables++;
        continue;
      }
      let item = v;
      if (isObj(v.values) && Object.keys(v.values).some((k) => !modeNames.includes(k))) {
        const given = Object.values(v.values);
        item = { ...v, values: Object.fromEntries(modeNames.map((nm) => [nm, v.values[nm] ?? (/dark/i.test(nm) && given.length > 1 ? given[1] : given[0])])) };
      }
      Object.assign(out, b.vars(coll, [item]));
      report.created.variables++;
    }
    return out;
  };
  p.style = (name, kind, value) => {
    const hit = Object.entries(b.model.styles || {}).find(([, s]) => s?.name === name && s.kind === kind);
    if (hit) {
      report.reused.styles++;
      return hit[0];
    }
    report.created.styles++;
    return b.style(name, kind, value);
  };
  p.page = (name, o) => {
    const hit = pageByName(b.model, name);
    if (hit) {
      report.reused.pages.push(name);
      return hit;
    }
    return b.page(name, o);
  };
  return p;
}

const componentNames = (model) => new Map(Object.values(model.nodes).filter((n) => n?.type === "componentSet" || (n?.type === "component" && model.nodes[n.parent]?.type !== "componentSet")).map((n) => [String(n.name).toLowerCase(), n.id]));

/** Runs designSystem on builder `b` with merging; returns the summary. */
function buildSystem(b, o = {}) {
  const report = { reused: { collections: [], variables: 0, styles: 0, pages: [] }, created: { collections: [], variables: 0, styles: 0 } };
  const existing = componentNames(b.model);
  const wanted = (o.components?.length ? o.components : ALL_COMPONENTS).map((c) => {
    const hit = ALL_COMPONENTS.find((x) => x.toLowerCase() === String(c).toLowerCase());
    if (!hit) throw new Error(`Unknown component “${c}”; choose from ${ALL_COMPONENTS.join(", ")}.`);
    return hit;
  });
  const skipped = wanted.filter((c) => existing.has(c.toLowerCase()));
  const build = wanted.filter((c) => !skipped.includes(c));
  const pageName = o.page || "Components";
  const pageBefore = pageByName(b.model, pageName);
  const before = new Set(Object.keys(b.model.nodes));
  const out = designSystem(mergingBuilder(b, report), { brand: o.brand ? hexColor(o.brand) : undefined, neutral: o.neutral, font: o.font, headingFont: o.headingFont, radius: o.radius, components: build, page: build.length ? pageName : false });
  // components added to a page that had layers already go to the right of them
  if (pageBefore && build.length) {
    const old = topLevel(b.model, pageBefore).filter((n) => before.has(n.id));
    if (old.length) {
      const dx = Math.max(...old.map((n) => (n.x || 0) + (fixedW(n) ?? 400))) + 160;
      for (const n of topLevel(b.model, pageBefore)) if (!before.has(n.id)) b.op({ op: "node.update", id: n.id, set: { x: (n.x || 0) + dx } });
    }
  }
  return {
    page: build.length ? out.page : null,
    components: out.components,
    skipped,
    collections: { color: b.model.vars.collections[out.colorCollection.id]?.name, space: b.model.vars.collections[out.spaceCollection.id]?.name },
    created: report.created,
    reused: report.reused,
  };
}

/** The design system of proto/templates/system.js as operations (see the header). */
export function designSystemOps(model, o = {}, { random = Math.random } = {}) {
  const b = createBuilder(model, { random });
  const r = buildSystem(b, o);
  const notes = [];
  if (r.reused.collections.length) notes.push(`The design already has the collection${r.reused.collections.length > 1 ? "s" : ""} ${r.reused.collections.join(", ")}: its variables are reused by name (values unchanged; use proto_restyle to change brand colors, fonts or radius) and only missing ones were added.`);
  if (r.skipped.length) notes.push(`Components that exist already were kept: ${r.skipped.join(", ")}.`);
  if (!b.ops.length) notes.push("Nothing was missing; nothing changed.");
  return { ops: b.ops, result: { ...r, notes } };
}

// ------------------------------------------------------------------------------------------------- app from a brief

const TRANSITION = { type: "dissolve", dur: 250, ease: "ease-out" };

/** A multi-screen app or site (see the header). */
export function appOps(model, { screens = [], links = [], flow = null, flowStart = null, system = {}, page = null, gap = 120 } = {}, { random = Math.random } = {}) {
  if (!Array.isArray(screens) || !screens.length) throw new Error("Pass screens: [{ name, device or width/height, spec: { children: [...] } }].");
  const seen = new Set();
  for (const s of screens) {
    if (!isObj(s) || !s.name) throw new Error("Every screen needs a name.");
    const k = String(s.name).toLowerCase();
    if (seen.has(k)) throw new Error(`Two screens are named “${s.name}”; screen names must be unique (links use them).`);
    seen.add(k);
  }
  const b = createBuilder(model, { random });
  let sys = null;
  if (system !== false && !hasColorSystem(model)) sys = buildSystem(b, isObj(system) ? system : {});
  let pg = page;
  if (pg && !b.model.pages[pg]) throw new Error(`There is no page “${pg}”.`);
  if (!pg) pg = pageByName(b.model, "Screens") || b.page("Screens");
  const N = names(b.model);
  const hasVar = (n) => {
    try {
      return N.variable(n);
    } catch {
      return null;
    }
  };
  const bg = hasVar("color/bg") ? { $var: "color/bg" } : "#ffffff";
  const colorColl = Object.entries(b.model.vars?.collections || {}).find(([, c]) => c?.name === "Color" && !c.extends)?.[0] || null;
  let x = rightEdge(b.model, pg);
  x = x == null ? 0 : x + gap;
  const out = [];
  for (const s of screens) {
    const dev = DEVICES[s.device] || (s.width == null ? DEVICES.desktop : null);
    const w = s.width ?? dev.w;
    const h = s.height ?? dev?.h ?? "hug";
    const spec = Array.isArray(s.spec) ? { children: s.spec } : isObj(s.spec) ? s.spec : { children: s.children || [] };
    const { children = [], type: _t, x: _x, y: _y, name: _n, ...frameFields } = spec;
    const root = { type: "frame", layout: { type: "flex", dir: "column" }, fill: bg, clip: true, ...frameFields, name: String(s.name).slice(0, 256), x, y: 0, w, h, children };
    const r = b.create([root], { page: pg });
    if (s.mode) {
      const coll = s.collection ? names(b.model).collection(s.collection) : colorColl;
      if (!coll) throw new Error(`Screen “${s.name}”: mode needs a variable collection (none named Color).`);
      b.mode(r.root, coll, names(b.model).mode(coll, s.mode));
    }
    out.push({ name: s.name, id: r.root, refs: r.refs, size: `${w} × ${h}` });
    x += (typeof w === "number" ? w : 400) + gap;
  }
  const screenOf = (k) => out.find((s) => s.id === k) || out.find((s) => String(s.name).toLowerCase() === String(k).toLowerCase());
  const linked = [];
  for (const l of links || []) {
    if (!isObj(l)) throw new Error("A link is { from: screen, ref: layer ref or name, to: screen, transition? }.");
    let from = screenOf(l.from);
    let ref = l.ref;
    if (!from && typeof l.from === "string" && l.from.includes("/")) {
      const at = l.from.indexOf("/");
      from = screenOf(l.from.slice(0, at));
      ref ??= l.from.slice(at + 1);
    }
    if (!from) throw new Error(`Link from “${l.from}”: there is no screen of that name in this call.`);
    const to = screenOf(l.to) || topLevel(b.model, pg).find((n) => String(n.name).toLowerCase() === String(l.to).toLowerCase());
    if (!to) throw new Error(`Link to “${l.to}”: there is no screen of that name.`);
    let layer = from.id;
    if (ref != null && ref !== "") {
      layer = from.refs[ref] || subtreeIds(b.model, from.id).find((id) => String(b.model.nodes[id]?.name).toLowerCase() === String(ref).toLowerCase());
      if (!layer) throw new Error(`Link from “${from.name}”: no layer with ref or name “${ref}” (refs: ${Object.keys(from.refs).join(", ") || "none"}).`);
    }
    const tr = typeof l.transition === "string" ? { ...TRANSITION, type: l.transition } : isObj(l.transition) ? l.transition : TRANSITION;
    b.connect(layer, to.id, tr, l.trigger || "click");
    linked.push(`${from.name}/${ref ?? "(screen)"} → ${to.name}`);
  }
  let flowId = null;
  if (flow !== false && (flow || linked.length)) {
    const start = flowStart ? screenOf(flowStart) : out[0];
    if (!start) throw new Error(`flowStart “${flowStart}” is not a screen of this call.`);
    flowId = b.flow(start.id, typeof flow === "string" && flow ? flow : "Main flow", pg);
  }
  return { ops: b.ops, result: { page: pg, screens: out, links: linked, flow: flowId, system: sys } };
}

// ------------------------------------------------------------------------------------------------- restyle

const BRAND_KEYS = new Set(["color/brand", "color/brand-hover", "color/brand-subtle", "color/brand-text", "color/on-brand", "color/focus"]);
const NEUTRAL_KEYS = new Set(["color/bg", "color/surface", "color/surface-raised", "color/surface-muted", "color/border", "color/border-strong", "color/text", "color/text-muted", "color/text-subtle"]);
const HEADING_STYLE = /^(display|heading|h[1-6]\b|title)/i;

function colorCollectionOf(model, name) {
  const colls = model.vars?.collections || {};
  if (name) return names(model).collection(name);
  const items = Object.values(model.vars?.items || {});
  const named = Object.entries(colls).find(([, c]) => c?.name === "Color" && !c.extends)?.[0];
  if (named) return named;
  const brand = items.find((v) => v?.type === "color" && /brand|primary/.test(v.name))?.coll;
  if (brand && !colls[brand]?.extends) return brand;
  return items.find((v) => v?.type === "color" && !colls[v.coll]?.extends)?.coll || null;
}

/** Rebranding and restyling through variables, modes and styles (see the header). */
export function restyleOps(model, o = {}, { random = Math.random } = {}) {
  const b = createBuilder(model, { random });
  const changes = [];
  const notes = [];
  const colls = model.vars?.collections || {};
  const items = model.vars?.items || {};
  let result = {};
  const wantsColor = o.brand != null || o.neutral != null || o.brandName;
  const cid = wantsColor || o.modes?.length ? colorCollectionOf(model, o.collection) : null;
  if (wantsColor) {
    if (!cid) throw new Error("The design has no color variables. Create a design system first (proto_design_system), or create variables with proto_variables.");
    const coll = colls[cid];
    const light = (coll.modes || []).find((m) => /light/i.test(m.name)) || coll.modes[0];
    const dark = (coll.modes || []).find((m) => /dark/i.test(m.name) && m.id !== light.id) || null;
    const byName = (nm) => Object.entries(items).find(([, v]) => v?.coll === cid && v.name === nm)?.[0];
    const brandNow = byName("color/brand") ? variableValue(model, byName("color/brand"), { [cid]: light.id }) : null;
    const brand = o.brand != null ? hexColor(o.brand) : typeof brandNow === "string" ? brandNow.slice(0, 7) : "#4f46e5";
    const pal = palette(brand, o.neutral || "slate");
    const keys = Object.keys(pal.light).filter((k) => ((o.brand != null || (o.brandName && o.neutral == null)) && BRAND_KEYS.has(k)) || (o.neutral != null && NEUTRAL_KEYS.has(k)));
    const missing = keys.filter((k) => !byName(k));
    let target = null;
    if (o.brandName) {
      const hit = Object.entries(colls).find(([, c]) => c?.name === o.brandName);
      if (hit && hit[1].extends !== cid) throw new Error(`A collection named “${o.brandName}” exists and is not a brand of “${coll.name}”.`);
      target = hit ? hit[0] : b.collection(String(o.brandName).slice(0, 100), null, { extends: cid }).id;
      changes.push(hit ? `brand collection “${o.brandName}” updated` : `brand collection “${o.brandName}” created (extends “${coll.name}”)`);
    }
    for (const k of keys) {
      const vid = byName(k);
      if (!vid) continue;
      const set = {};
      const prefix = target ? `ext.${target}.` : "values.";
      set[`${prefix}${light.id}`] = pal.light[k];
      if (dark) set[`${prefix}${dark.id}`] = pal.dark[k];
      b.op({ op: "var.update", id: vid, set });
      changes.push(`${k}: ${pal.light[k]}${dark ? ` / ${pal.dark[k]}` : ""}`);
    }
    if (missing.length) notes.push(`No variables named ${missing.join(", ")} in “${coll.name}”; rename yours or set them with proto_variables.`);
    if (target && o.apply) {
      const ids = o.apply === "all" ? pageList(b.model).flatMap((p) => topLevel(b.model, p.id).filter((n) => n.type === "frame").map((n) => n.id)) : [].concat(o.apply);
      const mode = o.mode ? names(b.model).mode(target, o.mode) : light.id;
      for (const id of ids) {
        if (!b.model.nodes[id] && !b.model.pages[id]) throw new Error(`There is no layer or page “${id}”.`);
        b.mode(id, target, mode);
        changes.push(`${b.model.nodes[id]?.name || b.model.pages[id]?.name}: brand ${o.brandName}`);
      }
    }
    result = { collection: coll.name, ...(target ? { brandCollection: target } : {}) };
  }
  if (o.font || o.headingFont) {
    let n = 0;
    for (const [sid, s] of Object.entries(model.styles || {})) {
      if (s?.kind !== "text" || !isObj(s.value)) continue;
      const heading = HEADING_STYLE.test(s.name) || /\/h[1-6]$/i.test(s.name);
      const font = heading ? o.headingFont || o.font : o.font;
      if (!font || s.value.font === font) continue;
      b.op({ op: "style.update", id: sid, set: { "value.font": font } });
      n++;
    }
    let t = 0;
    if (o.texts !== false)
      for (const node of Object.values(model.nodes)) {
        if (node?.type !== "text" || node.style?.text || typeof node.text?.style?.font !== "string") continue;
        const size = typeof node.text.style.size === "number" ? node.text.style.size : 16;
        const font = size >= 24 ? o.headingFont || o.font : o.font;
        if (!font || node.text.style.font === font) continue;
        b.op({ op: "node.update", id: node.id, set: { "text.style.font": font } });
        t++;
      }
    changes.push(`fonts: ${n} text style${n === 1 ? "" : "s"}, ${t} text layer${t === 1 ? "" : "s"} without a style`);
  }
  if (o.radius != null) {
    const R = Math.max(0, Number(o.radius) || 0);
    const scale = { "radius/sm": Math.max(R ? 2 : 0, Math.round(R / 2)), "radius/md": R, "radius/lg": Math.round(R * 1.5), "radius/xl": R * 2 };
    let n = 0;
    for (const [vid, v] of Object.entries(items)) {
      if (v?.type !== "number" || scale[v.name] === undefined) continue;
      const set = Object.fromEntries((colls[v.coll]?.modes || []).map((m) => [`values.${m.id}`, scale[v.name]]));
      b.op({ op: "var.update", id: vid, set });
      n++;
    }
    if (n) changes.push(`radius scale: sm ${scale["radius/sm"]}, md ${R}, lg ${scale["radius/lg"]}, xl ${scale["radius/xl"]}`);
    else notes.push("No variables named radius/sm, radius/md, radius/lg or radius/xl; set radius on the layers with proto_update.");
  }
  for (const m of o.modes || []) {
    if (!isObj(m) || !m.id) throw new Error("modes takes [{ id: frame or page id, mode: \"Dark\", collection? }].");
    const coll = m.collection ? names(b.model).collection(m.collection) : cid;
    if (!coll) throw new Error("No color collection to set a mode of.");
    if (!b.model.nodes[m.id] && !b.model.pages[m.id]) throw new Error(`There is no layer or page “${m.id}”.`);
    b.mode(m.id, coll, names(b.model).mode(coll, m.mode));
    changes.push(`${b.model.nodes[m.id]?.name || b.model.pages[m.id]?.name}: ${m.mode}`);
  }
  if (!b.ops.length && !notes.length) notes.push("Nothing to change: pass brand, neutral, brandName, font, headingFont, radius or modes.");
  return { ops: b.ops, result: { ...result, changes, notes } };
}

// ------------------------------------------------------------------------------------------------- responsive variants

const scaleFactor = (W) => (W < 600 ? { space: 0.5, text: 0.65, minCol: 280 } : W < 1100 ? { space: 0.75, text: 0.85, minCol: 220 } : { space: 0.9, text: 0.95, minCol: 220 });

/** Copies of a subtree with new ids (main components inside become instances of themselves). */
function cloneTree(model, id, taken, random) {
  const map = new Map();
  const order = [];
  const visit = (x) => {
    map.set(x, newId("n", (k) => !!model.nodes[k] || taken.has(k), random));
    taken.add(map.get(x));
    order.push(x);
    const n = model.nodes[x];
    if (x !== id && (n.type === "component" || n.type === "componentSet")) return;
    for (const k of indexOf(model).get(x)) visit(k);
  };
  visit(id);
  const m = (v) => (typeof v === "string" && map.has(v) ? map.get(v) : v);
  const remapActs = (list) => (Array.isArray(list) ? list.map((a) => (isObj(a) ? { ...a, ...(typeof a.to === "string" ? { to: m(a.to) } : {}), ...(Array.isArray(a.then) ? { then: remapActs(a.then) } : {}), ...(Array.isArray(a.else) ? { else: remapActs(a.else) } : {}) } : a)) : list);
  return order.map((x) => {
    const src = model.nodes[x];
    if (x !== id && (src.type === "component" || src.type === "componentSet")) {
      const inst = { id: map.get(x), type: "instance", name: src.name, page: src.page, parent: m(src.parent), ord: src.ord, of: src.id };
      for (const k of ["x", "y", "pos", "cx", "cy", "cell"]) if (src[k] !== undefined) inst[k] = clone(src[k]);
      return inst;
    }
    const n = clone(src);
    n.id = map.get(x);
    if (x !== id) n.parent = m(n.parent);
    if (isObj(n.bind)) n.bind = Object.fromEntries(Object.entries(n.bind).map(([k, v]) => [k.replace(/^[^.]+/, (s) => m(s)), v]));
    if (Array.isArray(n.proto)) n.proto = n.proto.map((it) => (isObj(it) && Array.isArray(it.do) ? { ...it, do: remapActs(it.do) } : it));
    return n;
  });
}

/** Nearest number variable of the spacing scale to `v` (bound spacing steps down along its own scale). */
function nearestSpace(model, vid, target) {
  const items = model.vars?.items || {};
  const own = items[vid];
  if (!own) return vid;
  const list = Object.entries(items).filter(([, x]) => x?.type === "number" && x.coll === own.coll && /space|spacing|gap|pad/i.test(x.name)).map(([id]) => [id, variableValue(model, id, {})]).filter(([, x]) => typeof x === "number");
  let best = vid;
  let d = Infinity;
  for (const [id, x] of list) if (x <= target + 0.5 && target - x < d) [best, d] = [id, target - x];
  return best;
}

/** Adapts the copied nodes for width W (static rules; see responsiveVariantOps). */
function adapt(model, nodes, W, W0, deviceH, changes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const root = nodes[0];
  const f = scaleFactor(W);
  const k = W / W0;
  const textStyles = Object.entries(model.styles || {}).filter(([, s]) => s?.kind === "text" && typeof s.value?.size === "number").map(([id, s]) => [id, s.value.size]);
  const space = (v, min) => {
    if (typeof v === "number") return v <= min ? v : Math.max(min, round4(v * f.space));
    if (isBinding(v)) {
      const cur = variableValue(model, v.$var, {});
      if (typeof cur === "number" && cur > min) return { $var: nearestSpace(model, v.$var, Math.max(min, cur * f.space)) };
    }
    return v;
  };
  root.w = { mode: "fixed", value: W };
  if (root.layout?.type === "flex" || root.layout?.type === "grid") {
    if (fixedH(root) != null) root.h = deviceH ? { mode: "hug", min: deviceH } : { mode: "hug" };
  } else if (fixedH(root) != null && deviceH) root.h = { mode: "fixed", value: Math.max(deviceH, Math.round(root.h.value)) };
  for (const n of nodes) {
    const P = n === root ? null : byId.get(n.parent);
    const L = n.layout;
    if (isObj(L) && (L.type === "flex" || L.type === "grid")) {
      const next = { ...L };
      if (Array.isArray(L.pad)) next.pad = L.pad.map((v) => space(v, 16));
      if (L.gap !== undefined) next.gap = space(L.gap, 12);
      if (L.rowGap !== undefined) next.rowGap = space(L.rowGap, 12);
      if (L.type === "grid" && Array.isArray(L.grid?.cols)) {
        const c = L.grid.cols.length;
        const padH = Array.isArray(next.pad) ? (typeof next.pad[1] === "number" ? next.pad[1] : 16) + (typeof next.pad[3] === "number" ? next.pad[3] : 16) : 0;
        const avail = Math.min(W, fixedW(n) ?? W) - padH;
        const cols = Math.max(1, Math.min(c, Math.floor(avail / f.minCol)));
        if (cols < c) {
          next.grid = { ...L.grid, cols: Array.from({ length: cols }, () => ({ fr: 1 })) };
          delete next.grid.rows;
          for (const kid of nodes) if (kid.parent === n.id && kid.cell != null) delete kid.cell;
          changes.push(`${n.name || n.id}: grid ${c} → ${cols} columns`);
        }
      }
      if (stable(next) !== stable(L)) n.layout = next;
    }
    if (n === root) continue;
    const flowing = P && (P.layout?.type === "flex" || P.layout?.type === "grid") && n.pos !== "abs";
    const w = fixedW(n);
    if (w != null && w > W * 0.85) {
      if (flowing) {
        if (n.type === "image" || (n.type === "rect" && fixedH(n) != null)) n.h = { ...n.h, value: Math.round(n.h.value * Math.min(1, (W - 32) / w)) };
        n.w = { mode: "fill" };
        if (n.type === "text" && (n.text?.autoSize || "width") === "width") n.text = { ...n.text, autoSize: "height" };
      } else {
        n.w = { ...n.w, value: Math.round(w * k) };
        if (typeof n.x === "number") n.x = Math.round(n.x * k);
      }
      changes.push(`${n.name || n.id}: width ${w} → ${flowing ? "fill" : Math.round(w * k)}`);
    } else if (!flowing && P === root && typeof n.x === "number" && n.x + (w ?? 0) > W) n.x = Math.round(n.x * k);
    if (isObj(n.w) && typeof n.w.min === "number" && n.w.min > W) {
      n.w = { ...n.w };
      delete n.w.min;
    }
    if (n.type === "text") {
      const s = textStyleOf(applyStyleRefs(model, n));
      const size = typeof s.size === "number" ? s.size : 16;
      if (size >= 24) {
        const want = Math.max(size >= 32 ? 24 : 20, Math.round(size * f.text));
        const sid = n.style?.text;
        if (sid) {
          const pick = textStyles.filter(([, sz]) => sz <= want && sz >= 18).sort((a, c) => c[1] - a[1])[0];
          if (pick && pick[0] !== sid) {
            n.style = { ...n.style, text: pick[0] };
            changes.push(`${n.name || n.id}: text style ${model.styles[sid]?.name} → ${model.styles[pick[0]].name}`);
          }
        } else if (typeof n.text?.style?.size === "number" && want < size) {
          n.text = { ...n.text, style: { ...n.text.style, size: want } };
          changes.push(`${n.name || n.id}: text ${size} → ${want} px`);
        }
      }
      // a long text that never wraps gets the width of its container
      if (flowing && n.w?.mode === "hug" && (n.text?.autoSize || "width") === "width" && textOf(n).length * size * 0.5 > W - 32) {
        n.w = { mode: "fill" };
        n.text = { ...n.text, autoSize: "height" };
      }
    }
  }
}

/** Rows that run past their box at the new width wrap (similar items) or stack (anything else). */
function overflowFixes(model, rootId, measurer) {
  const res = createResolver(model);
  const tree = res.tree(rootId);
  let boxes;
  try {
    boxes = layout(tree, { measurer, origin: true }).boxes;
  } catch {
    return [];
  }
  const ops = [];
  const limit = new Map(); // key → the right edge of its content box (the tightest of its ancestors')
  walkResolved(tree, (r, parent) => {
    if (r.key.includes("/") || r.type === "instance") return false;
    const n = model.nodes[r.id];
    const box = boxes.get(r.key);
    if (!n || !box) return false;
    const L = n.layout;
    const padR = isObj(L) && Array.isArray(L.pad) && typeof L.pad[1] === "number" ? L.pad[1] : 0;
    const outer = parent ? limit.get(parent.key) ?? Infinity : Infinity;
    const own = n.w?.mode === "hug" ? Infinity : box.x + box.w - padR;
    limit.set(r.key, Math.min(outer, own));
    if (!isObj(L) || L.type !== "flex" || L.dir !== "row" || L.wrap) return;
    const kids = r.children.map((c) => [c, boxes.get(c.key)]).filter(([, bx]) => bx);
    if (kids.length < 2) return;
    const right = Math.max(...kids.map(([, bx]) => bx.x + bx.w));
    if (right <= limit.get(r.key) + 1) return;
    const widths = kids.map(([, bx]) => bx.w);
    const similar = kids.every(([c]) => c.type === kids[0][0].type) && Math.max(...widths) <= Math.min(...widths) * 1.15;
    const fill = n.w?.mode === "hug" && parent ? { w: { mode: "fill" } } : {};
    if (similar) ops.push({ op: "node.update", id: r.id, set: { "layout.wrap": true, ...(L.rowGap === undefined && L.gap !== undefined ? { "layout.rowGap": L.gap } : {}), ...fill }, why: `${n.name || n.id}: the row wraps` });
    else {
      ops.push({ op: "node.update", id: r.id, set: { "layout.dir": "column", "layout.align": "stretch", ...fill }, why: `${n.name || n.id}: the row becomes a column` });
      for (const [c] of kids) {
        const kn = model.nodes[c.id];
        if (kn && !c.key.includes("/") && fixedW(kn) != null && fixedW(kn) > box.w) ops.push({ op: "node.update", id: kn.id, set: { w: { mode: "fill" } } });
      }
    }
    return false;
  });
  return ops;
}

/**
 * Tablet and phone copies of a desktop frame (the same name, so code export merges them into one responsive screen):
 * fixed widths wider than the target fill, grids lose columns, large text steps down (to a smaller text style when it
 * uses one), padding and gaps shrink (bound values step down their spacing scale), rows that overflow wrap or stack.
 * Returns the remaining overflow per variant (ai-ops ▸ responsive).
 */
export function responsiveVariantOps(model, id, { targets = ["tablet", "phone"], measurer, random = Math.random, gap = 100 } = {}) {
  const src = model.nodes[id];
  if (!src) throw new Error(`There is no layer “${id}”. Call proto_describe for the ids.`);
  if (src.parent != null || src.type !== "frame") throw new Error("Pass a top-level frame (a screen).");
  const W0 = fixedW(src);
  if (W0 == null) throw new Error("The frame needs a fixed width to derive smaller variants from.");
  const list = (targets || []).map((t) => (typeof t === "number" ? { label: `${t}`, w: t, h: null } : DEVICES[t] ? { label: t, ...DEVICES[t] } : null));
  if (list.some((x) => !x)) throw new Error("targets are tablet, phone or widths in px.");
  const todo = list.filter((t) => t.w < W0);
  if (!todo.length) throw new Error(`The frame is ${W0} px wide; pass narrower targets (tablet 834, phone 390).`);
  let m = model;
  const ops = [];
  const variants = [];
  const taken = new Set();
  for (const t of todo) {
    const nodes = cloneTree(m, id, taken, random);
    const changes = [];
    adapt(m, nodes, t.w, W0, t.h, changes);
    const root = nodes[0];
    const tops = indexOf(m).get(pageKey(src.page));
    root.ord = keyBetween(m.nodes[tops[tops.length - 1]]?.ord ?? null, null);
    root.x = (rightEdge(m, src.page) ?? 0) + gap;
    root.y = typeof src.y === "number" ? src.y : 0;
    const op = { op: "node.insert", nodes };
    m = apply(m, op, { random }).model;
    ops.push(op);
    for (let pass = 0; pass < 3; pass++) {
      const fix = overflowFixes(m, root.id, measurer);
      if (!fix.length) break;
      for (const { why, ...o } of fix) {
        m = apply(m, o, { random }).model;
        ops.push(o);
        if (why) changes.push(why);
      }
    }
    const rep = responsive(m, root.id, { widths: [t.w], measurer })[0];
    variants.push({ id: root.id, name: root.name, width: t.w, device: t.label, changes: changes.slice(0, 60), overflow: rep.overflow, clipped: rep.clipped, ok: rep.ok });
  }
  return { ops, result: { source: id, variants } };
}

// ------------------------------------------------------------------------------------------------- repeated structures

function signature(model, id, depth = 0) {
  const n = model.nodes[id];
  if (!n || depth > 8) return "?";
  let s = n.type;
  const L = n.layout;
  if (isObj(L) && L.type !== "none") s += `[${L.type}${L.type === "flex" ? `:${L.dir || "row"}${L.wrap ? "w" : ""}` : `:${L.grid?.cols?.length || 1}`}]`;
  if (n.type === "instance") s += `<${n.of}>`;
  const kids = indexOf(model).get(id);
  if (kids.length && n.type !== "instance") s += `(${kids.map((k) => signature(model, k, depth + 1)).join(",")})`;
  return s;
}

const baseName = (n) => String(n?.name || "").replace(/[\s_-]*\d+$/, "").trim();

/**
 * Repeated structures: frames (not screens, not inside components or instances) with the same structural signature
 * (types, layout and child structure), at least `min` times. Outer repeats win over repeats inside them, except when
 * the outer ones only hold the inner ones (a row of cards: the cards are the candidate).
 */
export function findRepeats(model, { ids = null, page = null, min = 2 } = {}) {
  const groups = new Map();
  for (const id of scopeIds(model, { ids, page })) {
    const n = model.nodes[id];
    if (n?.type !== "frame" || n.parent == null || insideComponentish(model, id) || !indexOf(model).get(id).length) continue;
    const sig = signature(model, id);
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(id);
  }
  let list = [...groups.entries()].filter(([, g]) => g.length >= min).map(([sig, g]) => ({ sig, ids: g, size: subtreeIds(model, g[0]).length }));
  const memberOf = new Map();
  list.forEach((g, i) => g.ids.forEach((id) => memberOf.set(id, i)));
  // an outer group whose members only hold members of one inner group is a container, not a component
  list = list.filter((g) => !g.ids.every((id) => {
    const kids = indexOf(model).get(id);
    const own = memberOf.get(id);
    return kids.length >= 2 && kids.every((k) => memberOf.has(k) && memberOf.get(k) !== own && memberOf.get(k) === memberOf.get(kids[0]));
  }));
  list.sort((a, b) => b.size - a.size || b.ids.length - a.ids.length);
  const covered = new Set();
  const out = [];
  for (const g of list) {
    const ok = g.ids.filter((id) => !covered.has(id) && !ancestors(model, id).some((a) => covered.has(a)));
    if (ok.length < min) continue;
    for (const id of ok) covered.add(id);
    const first = model.nodes[ok[0]];
    const nm = !DEFAULT_NAME.test(first.name || "") && baseName(first) ? baseName(first) : suggestName(model, ok[0])?.replace(/\s+(stack|row|group)$/i, "") || "Component";
    out.push({ index: out.length, name: nm.slice(0, 80), count: ok.length, ids: ok, layers: g.size, texts: subtreeIds(model, ok[0]).filter((x) => model.nodes[x]?.type === "text").map((x) => textOf(model.nodes[x]).slice(0, 60)) });
  }
  return out;
}

const OVERRIDE_FIELDS = ["fills", "strokes", "effects", "opacity", "visible", "radius", "d", "alt"];
const PROP_RE = /^[A-Za-z_][A-Za-z0-9_ -]{0,63}$/;

/** Turns repeated structures into a component and instances (see findRepeats). */
export function extractOps(model, { ids = null, page = null, candidates = null, name = null } = {}, { random = Math.random } = {}) {
  const all = findRepeats(model, { ids, page });
  const pick = Array.isArray(candidates) && candidates.length ? candidates.map((i) => all.find((c) => c.index === i) || (() => { throw new Error(`There is no candidate ${i} (candidates: ${all.map((c) => c.index).join(", ") || "none"}).`); })()) : all;
  if (!pick.length) return { ops: [], result: { extracted: [], candidates: all, notes: ["No repeated structures found (two or more frames with the same layers)."] } };
  const taken = new Set();
  const fresh = () => {
    const id = newId("n", (x) => !!model.nodes[x] || taken.has(x), random);
    taken.add(id);
    return id;
  };
  const used = new Set(componentNames(model).keys());
  const ops = [];
  const extracted = [];
  for (const c of pick) {
    const [first, ...rest] = c.ids;
    let nm = (pick.length === 1 && name) || c.name;
    for (let i = 2; used.has(nm.toLowerCase()); i++) nm = `${c.name} ${i}`;
    used.add(nm.toLowerCase());
    ops.push({ op: "component.create", ids: [first], name: nm });
    const srcIds = subtreeIds(model, first);
    const texts = srcIds.filter((x) => model.nodes[x]?.type === "text");
    const propNames = [];
    for (const [i, t] of texts.entries()) {
      let p = String(model.nodes[t].name || "").replace(/[^A-Za-z0-9_ -]+/g, " ").trim().slice(0, 40);
      if (!PROP_RE.test(p) || DEFAULT_NAME.test(p) || p.length > 30) p = `text ${i + 1}`;
      p = p.toLowerCase();
      for (let j = 2; propNames.includes(p); j++) p = `${p.replace(/ \d+$/, "")} ${j}`;
      propNames.push(p);
      ops.push({ op: "prop.define", id: first, name: p, def: { type: "text", default: textOf(model.nodes[t]) } });
      ops.push({ op: "prop.bind", id: first, layer: t, field: "text", prop: p });
    }
    const instances = [];
    for (const other of rest) {
      const o = model.nodes[other];
      const oIds = subtreeIds(model, other);
      const props = {};
      const over = {};
      oIds.forEach((x, i) => {
        const a = model.nodes[srcIds[i]];
        const b = model.nodes[x];
        if (!a || !b || i === 0) return;
        if (b.type === "text") {
          const at = texts.indexOf(srcIds[i]);
          if (at >= 0 && textOf(b) !== textOf(a)) props[propNames[at]] = textOf(b);
        }
        const set = {};
        for (const f of OVERRIDE_FIELDS) if (stable(a[f]) !== stable(b[f]) && b[f] !== undefined) set[f] = clone(b[f]);
        if (Object.keys(set).length) over[srcIds[i]] = set;
      });
      const fields = { name: o.name };
      for (const f of ["x", "y", "pos", "cx", "cy", "cell", "sticky", "w", "h", "modes", "proto", "a11y", "tag"]) if (o[f] !== undefined) fields[f] = clone(o[f]);
      for (const f of OVERRIDE_FIELDS) if (stable(o[f]) !== stable(model.nodes[first][f]) && o[f] !== undefined) fields[f] = clone(o[f]);
      if (Object.keys(over).length) fields.over = over;
      const id = fresh();
      ops.push({ op: "instance.create", of: first, parent: o.parent, page: o.page, before: other, id, fields, ...(Object.keys(props).length ? { props } : {}) });
      ops.push({ op: "node.delete", ids: [other] });
      instances.push(id);
    }
    extracted.push({ component: first, name: nm, instances, props: propNames });
  }
  return { ops, result: { extracted } };
}

// ------------------------------------------------------------------------------------------------- accessibility

const A11Y_RULES = Object.freeze(["contrast", "touch-target", "alt-text", "icon-button-name", "heading", "small-text"]);
export { A11Y_RULES };
const INTERACTIVE_TAGS = new Set(["button", "a", "input", "select", "textarea", "summary"]);
const INTERACTIVE_ROLES = new Set(["button", "link", "checkbox", "switch", "tab", "menuitem", "radio", "option"]);
const INTERACTIVE_NAME = /\b(button|btn|link|toggle|checkbox|switch|tab|cta)\b/i;
const isInteractive = (n, model) => INTERACTIVE_TAGS.has(n.tag) || INTERACTIVE_ROLES.has(n.a11y?.role) || (Array.isArray(n.proto) && n.proto.some((p) => ["click", "press", "doubleClick"].includes(p?.on?.type))) || (["frame", "instance", "component"].includes(n.type) && INTERACTIVE_NAME.test(`${n.name || ""} ${n.type === "instance" ? model.nodes[n.of]?.name || "" : ""}`));

const rgb = (hex) => {
  const v = parseInt(String(hex).slice(1, 7), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};
const dist = (a, b) => {
  const [x, y] = [rgb(a), rgb(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
/** The color nearest to `fg` (same hue, other lightness) that reaches `need`:1 on `bg`. */
export function passingColor(fg, bg, need) {
  const base = String(fg).slice(0, 7);
  const hsl = toHsl(base);
  const darker = contrast("#000000", bg) >= contrast("#ffffff", bg);
  for (let i = 1; i <= 50; i++) {
    const l = darker ? hsl.l - i * 2 : hsl.l + i * 2;
    const c = fromHsl({ ...hsl, l });
    if (contrast(c, bg) >= need + 0.05) return c;
    if (l <= 0 || l >= 100) break;
  }
  return darker ? "#000000" : "#ffffff";
}

const headingLevel = (model, n) => {
  const sname = model.styles?.[n.style?.text]?.name || "";
  if (/display/i.test(sname)) return 1;
  const m = /\bh([1-6])\b/i.exec(sname);
  if (m) return Number(m[1]);
  if (/heading|title/i.test(sname)) return 2;
  const tag = suggestTag(model, n.id);
  return /^h[1-3]$/.test(tag || "") ? Number(tag[1]) : 0;
};

/**
 * Accessibility audit: contrast (fix: the passing color variable nearest to the current color, else the same hue
 * darker or lighter), touch targets (minimum size 44 or 24 px), images without alternative text, icon-only buttons
 * without an accessible name, heading tags from text styles and the heading outline, text under 12 px.
 */
export function a11yAudit(model, { ids = null, page = null, rules = null, minTarget = 44, measurer } = {}) {
  const on = (r) => !rules || rules.includes(r);
  const issues = [];
  const add = (rule, severity, layer, message, fix = null) => issues.push({ id: `${rule}:${layer}`, rule, severity, layer, message, ...(fix ? { fix } : {}) });
  const L = on("contrast") || on("touch-target") ? lint(model, { ids, page, rules: ["contrast", "touch-target"], measurer }) : { issues: [] };
  const colorVars = colorVarsOf(model);
  for (const i of L.issues) {
    const n = model.nodes[i.node];
    if (i.rule === "contrast" && on("contrast")) {
      const m = /\((#[0-9a-fA-F]{6,8}) on (#[0-9a-fA-F]{6})\) is below ([\d.]+):1/.exec(i.message);
      let fix = null;
      if (m && n && !(n.text?.runs || []).some((r) => r?.s?.color)) {
        const [, fg, bg, need] = m;
        const modes = modesAtNode(model, n.id);
        let best = null;
        for (const [vid, v] of colorVars) {
          const val = variableValue(model, vid, modes);
          if (typeof val !== "string" || !canBind(v, "text.style.color") || contrast(val.slice(0, 7), bg) < Number(need)) continue;
          const d = dist(val, fg);
          if (!best || d < best.d) best = { vid, d, val };
        }
        if (best) fix = { label: `Bind the text color to ${model.vars.items[best.vid].name} (${best.val})`, ops: [{ op: "node.bind", id: n.id, path: "text.style.color", var: best.vid }] };
        else {
          const c = passingColor(fg, bg, Number(need));
          fix = { label: `Set the text color to ${c}`, ops: [{ op: "node.update", id: n.id, set: { "text.style.color": c } }] };
        }
      }
      add("contrast", i.severity, i.node, i.message, fix);
    }
    if (i.rule === "touch-target" && on("touch-target")) {
      const m = /Touch target (\d+) × (\d+) px/.exec(i.message);
      if (!m) continue;
      const [w, h] = [Number(m[1]), Number(m[2])];
      // lint rounds the size in its message: below 44 px it flags 43.6 as "44"
      if (minTarget < 44 && w >= minTarget && h >= minTarget) continue;
      let fix = null;
      if (n) {
        const set = {};
        for (const [ax, v] of [["w", w], ["h", h]]) {
          if (v >= minTarget) continue;
          const s = n[ax];
          if (isObj(s) && s.mode !== "fixed") set[`${ax}.min`] = minTarget;
          else set[ax] = { ...(isObj(s) ? s : {}), mode: "fixed", value: minTarget };
        }
        fix = { label: `Make it at least ${minTarget} × ${minTarget} px`, ops: [{ op: "node.update", id: n.id, set }] };
      }
      add("touch-target", w < 24 || h < 24 ? "warning" : "info", i.node, `${i.message.replace(/ is .*$/, "")} is under ${minTarget} px.`, fix);
    }
  }
  const scope = scopeIds(model, { ids, page }).filter((id) => !insideComponentish(model, id) || model.nodes[id]?.type === "instance");
  const res = createResolver(model);
  const hidden = (id) => [id, ...ancestors(model, id)].some((a) => model.nodes[a]?.visible === false);
  for (const id of scope) {
    const n = model.nodes[id];
    if (!n || hidden(id)) continue;
    if (on("alt-text") && (n.type === "image" || (n.fills || []).some((f) => f?.type === "image" && f.visible !== false)) && !String(n.alt || n.a11y?.label || "").trim()) {
      const nm = String(n.name || "");
      const meaningful = nm && !DEFAULT_NAME.test(nm) && !/^(image|photo|picture|img)\s*\d*$/i.test(nm) && !/\.(png|jpe?g|gif|webp|svg)$/i.test(nm);
      add("alt-text", "warning", id, `The image “${nm || id}” has no alternative text.`, meaningful && n.type === "image" ? { label: `Set alt to “${nm}”`, ops: [{ op: "node.update", id, set: { alt: nm.slice(0, 500) } }] } : null);
    }
    if (on("icon-button-name") && ["frame", "instance", "component"].includes(n.type) && isInteractive(n, model) && !String(n.a11y?.label || "").trim()) {
      let hasText = false;
      let icon = null;
      walkResolved(res.tree(id), (r) => {
        if (r.type === "text" && textOf(r.node).trim()) hasText = true;
        if ((r.type === "vector" || r.type === "image") && !icon) icon = r.node.a11y?.label || r.node.alt || r.node.name;
        return hasText ? false : undefined;
      });
      if (!hasText && icon !== null) {
        const nm = String(n.name || "");
        const fromName = nm && !DEFAULT_NAME.test(nm) && !/^(icon ?)?(button|btn)$/i.test(nm) ? nm.replace(/\b(icon ?)?(button|btn)\b/gi, "").trim() : "";
        const fromIcon = String(icon || "").replace(/^icon\//i, "").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
        const label = (fromName || fromIcon).replace(/^./, (c) => c.toUpperCase());
        add("icon-button-name", "warning", id, `The icon-only button “${nm || id}” has no accessible name.`, label && !DEFAULT_NAME.test(label) ? { label: `Set the accessible name “${label}”`, ops: [{ op: "node.update", id, set: { a11y: { ...(isObj(n.a11y) ? n.a11y : {}), label: label.slice(0, 200) } } }] } : null);
      }
    }
    if (n.type === "text" && textOf(n).trim() && !insideComponentish(model, id)) {
      const s = textStyleOf(applyStyleRefs(model, n));
      const size = typeof s.size === "number" ? s.size : isBinding(s.size) ? variableValue(model, s.size.$var, modesAtNode(model, id)) : 16;
      if (on("small-text") && typeof size === "number" && size < 12) add("small-text", "warning", id, `Text at ${size} px is hard to read; use 12 px or more.`, !n.style?.text && typeof n.text?.style?.size === "number" ? { label: "Set the size to 12 px", ops: [{ op: "node.update", id, set: { "text.style.size": 12 } }] } : null);
      if (on("heading") && !n.tag) {
        const lvl = headingLevel(model, n);
        if (lvl) add("heading", "info", id, `“${textOf(n).slice(0, 40)}” looks like a level ${lvl} heading but has no heading tag.`, { label: `Tag it h${lvl}`, ops: [{ op: "node.update", id, set: { tag: `h${lvl}` } }] });
      }
    }
  }
  // the heading outline of each screen: one h1, no skipped levels
  if (on("heading")) {
    const planned = new Map(issues.filter((i) => i.rule === "heading").map((i) => [i.layer, Number(i.fix.ops[0].set.tag[1])]));
    const screens = ids?.length ? ids.filter((x) => model.nodes[x]?.parent == null) : (page ? [page] : pageList(model).map((p) => p.id)).flatMap((p) => topLevel(model, p).map((n) => n.id));
    for (const sid of screens) {
      const levels = subtreeIds(model, sid).map((x) => planned.get(x) ?? (/^h([1-6])$/.exec(model.nodes[x]?.tag || "") ? Number(model.nodes[x].tag[1]) : 0)).filter(Boolean);
      if (!levels.length) continue;
      const ones = levels.filter((l) => l === 1).length;
      if (ones > 1) add("heading", "info", sid, `“${model.nodes[sid].name}” has ${ones} level 1 headings; use one per screen.`);
      for (let i = 1; i < levels.length; i++)
        if (levels[i] > levels[i - 1] + 1) {
          add("heading", "info", `${sid}:outline`, `“${model.nodes[sid].name}” skips from h${levels[i - 1]} to h${levels[i]}.`);
          break;
        }
    }
  }
  const counts = { error: 0, warning: 0, info: 0 };
  for (const i of issues) counts[i.severity]++;
  return { issues, counts };
}

/** The operations of the chosen fixes (issue ids or rules; default every fix). */
export function a11yFixOps(issues, { ids = null, rules = null } = {}) {
  const ops = [];
  const fixed = [];
  for (const i of issues) {
    if (!i.fix || (ids && !ids.includes(i.id)) || (rules && !rules.includes(i.rule))) continue;
    ops.push(...i.fix.ops);
    fixed.push(`${i.id}: ${i.fix.label}`);
  }
  return { ops, fixed };
}

// ------------------------------------------------------------------------------------------------- copy

const PLACEHOLDER = /^\s*(lorem ipsum.*|text|text \d+|button|label|title|heading|subtitle|subheading|description|placeholder|your (text|title|headline) here|card title|list item title|secondary line|body text|caption|link|tag|name|value)\s*$/i;
const isPlaceholder = (t) => PLACEHOLDER.test(t) || /lorem ipsum|dolor sit amet/i.test(t) || !t.trim();

function roleOf(model, n) {
  const s = textStyleOf(applyStyleRefs(model, n));
  const size = typeof s.size === "number" ? s.size : 16;
  const weight = typeof s.weight === "number" ? s.weight : 400;
  const sname = model.styles?.[n.style?.text]?.name || "";
  if (/^h[1-6]$/.test(n.tag || "") || /display|heading|^h[1-6]/i.test(sname)) return "heading";
  const up = ancestors(model, n.id).map((a) => model.nodes[a]).filter(Boolean);
  if (up.slice(0, 3).some((a) => a.tag === "button" || a.tag === "a" || a.a11y?.role === "button" || /\b(button|btn|cta|link)\b/i.test(a.name || ""))) return "button";
  if (n.tag === "label" || /label/i.test(`${n.name} ${sname}`)) return "label";
  if (up.slice(0, 2).some((a) => /\b(field|input)\b/i.test(a.name || ""))) return "input";
  if (/caption|overline/i.test(sname) || size <= 12) return "caption";
  if (size >= 20 || (size >= 18 && weight >= 600)) return "heading";
  return "body";
}
const pathOf = (model, id) => [...ancestors(model, id).reverse(), id].map((a) => model.nodes[a]?.name || a).join("/");

/** Text layers and instance text properties with role, text and a placeholder flag. */
export function copyList(model, { ids = null, page = null, limit = 400 } = {}) {
  const out = [];
  for (const id of scopeIds(model, { ids, page })) {
    const n = model.nodes[id];
    if (!n || insideComponentish(model, id)) continue;
    if (n.type === "text") {
      const t = textOf(n);
      out.push({ id, path: pathOf(model, id), role: roleOf(model, n), text: t, ...(isPlaceholder(t) ? { placeholder: true } : {}) });
    } else if (n.type === "instance") {
      const defs = propsOfTarget(model, n.of) || {};
      const comp = model.nodes[n.of]?.name || "";
      for (const [p, d] of Object.entries(defs)) {
        if (d?.type !== "text") continue;
        const t = String(n.props?.[p] ?? d.default ?? "");
        out.push({ id: `${id}#${p}`, path: `${pathOf(model, id)}#${p}`, role: /button|cta|link|tab|nav/i.test(comp) ? "button" : /badge|tag|chip/i.test(comp) ? "label" : /title|heading/i.test(p) ? "heading" : /label/i.test(p) ? "label" : "body", text: t, component: comp, ...(isPlaceholder(t) || t === String(d.default ?? "") ? { placeholder: true } : {}) });
      }
    }
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Bulk text changes: keys are text layer ids, "<instance>#<property>" (text properties), "<instance>/<source id>"
 * (an override of a text inside an instance) or a path of layer names ("Login/Title"). Run styles of the first run
 * stay.
 */
export function copyOps(model, texts) {
  if (!isObj(texts) || !Object.keys(texts).length) throw new Error("Pass texts: { id, \"instance#prop\" or name path: text }.");
  const ops = [];
  const set = [];
  const unknown = [];
  const props = new Map();
  const byPath = (key) => {
    const parts = String(key).split("/");
    for (const p of pageList(model)) {
      let cur = topLevel(model, p.id);
      let hit = null;
      for (const part of parts) {
        hit = cur.find((x) => String(x.name).toLowerCase() === part.toLowerCase());
        if (!hit) break;
        cur = indexOf(model).get(hit.id).map((x) => model.nodes[x]);
      }
      if (hit) return hit.id;
    }
    return null;
  };
  for (const [key, raw] of Object.entries(texts)) {
    const value = String(raw ?? "");
    const hash = key.indexOf("#");
    if (hash > 0 && model.nodes[key.slice(0, hash)]?.type === "instance") {
      const id = key.slice(0, hash);
      const p = key.slice(hash + 1);
      const defs = propsOfTarget(model, model.nodes[id].of) || {};
      if (defs[p]?.type !== "text") {
        unknown.push(`${key} (text properties: ${Object.keys(defs).filter((k) => defs[k]?.type === "text").join(", ") || "none"})`);
        continue;
      }
      if (!props.has(id)) props.set(id, {});
      props.get(id)[p] = value;
      set.push(`${key}: ${JSON.stringify(value)}`);
      continue;
    }
    const slash = key.indexOf("/");
    if (slash > 0 && model.nodes[key.slice(0, slash)]?.type === "instance" && model.nodes[key.split("/").pop()]?.type === "text") {
      const id = key.slice(0, slash);
      const src = model.nodes[key.split("/").pop()];
      const s0 = isObj(src.text?.runs?.[0]?.s) ? src.text.runs[0].s : {};
      ops.push({ op: "instance.override", id, path: key.slice(slash + 1), set: { text: { ...clone(src.text), runs: [{ t: value, s: s0 }] } } });
      set.push(`${key}: ${JSON.stringify(value)}`);
      continue;
    }
    const id = model.nodes[key] ? key : byPath(key);
    const n = model.nodes[id];
    if (!n || n.type !== "text") {
      unknown.push(key);
      continue;
    }
    const s0 = isObj(n.text?.runs?.[0]?.s) ? n.text.runs[0].s : {};
    ops.push({ op: "node.update", id, set: { "text.runs": [{ t: value, s: clone(s0) }] } });
    set.push(`${id}: ${JSON.stringify(value)}`);
  }
  if (unknown.length) throw new Error(`Not a text layer or text property: ${unknown.slice(0, 10).join(", ")}. Use the ids from proto_copy action list.`);
  for (const [id, p] of props) ops.push({ op: "instance.set", id, props: p });
  return { ops, result: { set } };
}

// ------------------------------------------------------------------------------------------------- critique

const SPACE_SCALE = new Set([0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 72, 80, 96, 112, 128, 160]);

/** The rubric the model fills in when it writes the critique. */
export const CRITIQUE_RUBRIC = Object.freeze([
  "Hierarchy: is the most important thing the most visible? (largest text vs body, weight, color, position)",
  "Layout and alignment: a clear grid, consistent edges, related things grouped, enough whitespace",
  "Spacing rhythm: gaps and padding on one scale (4 px steps), the same distance for the same relationship",
  "Typography: few sizes and weights with clear roles; line length and line height; text styles used",
  "Color: a small palette bound to variables; contrast of text; brand color used for actions, not decoration",
  "Consistency and components: repeated things are instances of components, not copies",
  "Accessibility: contrast, touch targets, alternative text, names of icon buttons, heading outline",
  "Content: real copy instead of placeholders; clear labels and calls to action",
  "Verdict: three strengths, the three most important problems with layer ids, and the concrete fix for each (which tool and values)",
]);

/** Heuristic facts for a design critique of frames (see the header). */
export function critiqueReport(model, { ids = null, page = null, measurer } = {}) {
  const frames = ids?.length ? ids : (page ? [page] : pageList(model).slice(0, 1).map((p) => p.id)).flatMap((p) => topLevel(model, p).filter((n) => n.type === "frame").map((n) => n.id));
  const res = createResolver(model);
  const out = [];
  for (const fid of frames.slice(0, 20)) {
    if (!model.nodes[fid]) throw new Error(`There is no layer “${fid}”.`);
    const tree = res.tree(fid);
    let boxes = new Map();
    try {
      boxes = layout(tree, { measurer, origin: true }).boxes;
    } catch {
      /* no boxes */
    }
    const sizes = new Map();
    const weights = new Set();
    const fonts = new Set();
    const colors = new Set();
    let leaves = 0;
    let leafArea = 0;
    walkResolved(tree, (r) => {
      if (r.node.visible === false) return false;
      const n = r.node;
      for (const f of n.fills || []) if (f?.type === "solid" && typeof f.color === "string" && f.visible !== false) colors.add(f.color.slice(0, 7).toLowerCase());
      if (r.type === "text" && textOf(n).trim()) {
        const s = textStyleOf(n);
        if (typeof s.size === "number") sizes.set(s.size, (sizes.get(s.size) || 0) + textOf(n).length);
        weights.add(s.weight);
        fonts.add(s.font);
        if (typeof s.color === "string") colors.add(s.color.slice(0, 7).toLowerCase());
      }
      if (!r.children.length && r !== tree) {
        leaves++;
        const b = boxes.get(r.key);
        if (b) leafArea += b.w * b.h;
      }
    });
    // stored layers: bound vs literal values, spacing off the scale, edges off by a few px
    let litColor = 0;
    let boundColor = 0;
    let litSpace = 0;
    let boundSpace = 0;
    const offScale = new Set();
    const misaligned = [];
    const ix = indexOf(model);
    for (const id of subtreeIds(model, fid)) {
      const n = model.nodes[id];
      if (!n || insideComponentish(model, id)) continue;
      for (const f of [...(n.fills || []), ...(n.strokes || [])]) if (f?.color !== undefined) isBinding(f.color) ? boundColor++ : litColor++;
      if (n.type === "text" && n.text?.style?.color !== undefined && !n.style?.text) isBinding(n.text.style.color) ? boundColor++ : litColor++;
      const L = n.layout;
      if (isObj(L) && L.type !== "none") {
        for (const v of [L.gap, L.rowGap, ...(Array.isArray(L.pad) ? L.pad : [])]) {
          if (v === undefined) continue;
          if (isBinding(v)) boundSpace++;
          else if (typeof v === "number") {
            litSpace++;
            if (!SPACE_SCALE.has(v)) offScale.add(v);
          }
        }
      } else {
        const kids = ix.get(id).map((k) => [k, boxes.get(k)]).filter(([, b]) => b);
        for (let i = 0; i < kids.length; i++)
          for (let j = i + 1; j < kids.length; j++) {
            const d = Math.abs(kids[i][1].x - kids[j][1].x);
            if (d >= 1 && d <= 3 && misaligned.length < 20) misaligned.push(`${kids[i][0]} and ${kids[j][0]}: left edges ${Math.round(d)} px apart`);
          }
      }
    }
    const lintR = lint(model, { ids: [fid], rules: ["contrast", "touch-target"], measurer });
    const repeats = findRepeats(model, { ids: [fid] });
    const bySize = [...sizes.entries()].sort((a, b) => b[1] - a[1]);
    const body = bySize[0]?.[0] ?? null;
    const largest = sizes.size ? Math.max(...sizes.keys()) : null;
    const fb = boxes.get(fid);
    const area = fb ? fb.w * fb.h : 0;
    out.push({
      id: fid,
      name: model.nodes[fid].name,
      size: fb ? `${Math.round(fb.w)} × ${Math.round(fb.h)}` : null,
      typography: { sizes: [...sizes.keys()].sort((a, b) => b - a), weights: [...weights].sort(), fonts: [...fonts], body, largest, hierarchy: body && largest ? Math.round((largest / body) * 100) / 100 : null },
      colors: { distinct: colors.size, list: [...colors].slice(0, 24) },
      tokens: { literalColors: litColor, boundColors: boundColor, literalSpacing: litSpace, boundSpacing: boundSpace, unboundRatio: litColor + boundColor + litSpace + boundSpace ? Math.round(((litColor + litSpace) / (litColor + boundColor + litSpace + boundSpace)) * 100) / 100 : 0 },
      spacing: { offScale: [...offScale].sort((a, b) => a - b) },
      alignment: misaligned,
      accessibility: { contrast: lintR.issues.filter((i) => i.rule === "contrast").length, touchTargets: lintR.issues.filter((i) => i.rule === "touch-target").length },
      components: { repeatedNotComponents: repeats.map((c) => `${c.count}× ${c.name} (${c.ids.slice(0, 3).join(", ")}${c.ids.length > 3 ? ", …" : ""})`) },
      density: { layers: leaves, perMegapixel: area ? Math.round((leaves / area) * 1e6) : null, coverage: area ? Math.round((leafArea / area) * 100) / 100 : null },
    });
  }
  const hints = [];
  for (const f of out) {
    if (f.typography.sizes.length > 6) hints.push(`${f.name}: ${f.typography.sizes.length} font sizes; a scale of 4 to 6 reads calmer.`);
    if (f.typography.hierarchy != null && f.typography.hierarchy < 1.5) hints.push(`${f.name}: the largest text is only ${f.typography.hierarchy}× the body size; the hierarchy is weak.`);
    if (f.colors.distinct > 12) hints.push(`${f.name}: ${f.colors.distinct} distinct colors.`);
    if (f.tokens.unboundRatio > 0.5) hints.push(`${f.name}: ${Math.round(f.tokens.unboundRatio * 100)} % of colors and spacing are literal values, not variables.`);
    if (f.spacing.offScale.length) hints.push(`${f.name}: spacing off the scale: ${f.spacing.offScale.join(", ")} px.`);
    if (f.alignment.length) hints.push(`${f.name}: ${f.alignment.length} near-miss alignments.`);
    if (f.components.repeatedNotComponents.length) hints.push(`${f.name}: repeated structures that are not components (proto_extract_components).`);
  }
  return { frames: out, hints, rubric: CRITIQUE_RUBRIC };
}

// ------------------------------------------------------------------------------------------------- pictures

const hex3 = (c) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
const qkey = (d, i) => ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);

/** Dominant colors of a region: [{ color, share }] (quantized to 4 bits per channel, averaged inside a bucket). */
function regionColors(d, w, x0, y0, x1, y1, step = 1) {
  const m = new Map();
  let total = 0;
  for (let y = y0; y <= y1; y += step)
    for (let x = x0; x <= x1; x += step) {
      const i = (y * w + x) * 4;
      const k = qkey(d, i);
      let e = m.get(k);
      if (!e) m.set(k, (e = [0, 0, 0, 0]));
      e[0] += d[i];
      e[1] += d[i + 1];
      e[2] += d[i + 2];
      e[3]++;
      total++;
    }
  return [...m.values()].sort((a, b) => b[3] - a[3]).map((e) => ({ rgb: [e[0] / e[3], e[1] / e[3], e[2] / e[3]], share: e[3] / Math.max(1, total) }));
}
const diffRgb = (d, i, c) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]);

function runs(profile, min, gapTol) {
  const out = [];
  let start = -1;
  let last = -1;
  for (let i = 0; i < profile.length; i++) {
    if (profile[i] >= min) {
      if (start < 0) start = i;
      else if (i - last - 1 > gapTol) {
        out.push([start, last]);
        start = i;
      }
      last = i;
    }
  }
  if (start >= 0) out.push([start, last]);
  return out;
}

/**
 * Splits a picture (RGBA bytes, w × h) into horizontal bands and blocks: the background color (border pixels), bands
 * of rows that differ from it (full-width bands of another color are `filled`), and blocks of columns inside each band
 * with their box, dominant color, a foreground color, edge density and a kind: text (dense small edges), box (one
 * color; `label` when it holds text in another color, `radius` estimated from its corner), image (many colors) or
 * shape.
 */
export function segment(data, w, h, { threshold = 48 } = {}) {
  if (!w || !h || data.length < w * h * 4) throw new Error("segment needs RGBA pixels of w × h.");
  // background: the most common color of the border
  const border = new Map();
  const addB = (x, y) => {
    const i = (y * w + x) * 4;
    const k = qkey(data, i);
    const e = border.get(k) || [0, 0, 0, 0];
    e[0] += data[i];
    e[1] += data[i + 1];
    e[2] += data[i + 2];
    e[3]++;
    border.set(k, e);
  };
  for (let x = 0; x < w; x++) {
    addB(x, 0);
    addB(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    addB(0, y);
    addB(w - 1, y);
  }
  const be = [...border.values()].sort((a, b) => b[3] - a[3])[0];
  const bg = [be[0] / be[3], be[1] / be[3], be[2] / be[3]];
  const rowCount = new Array(h).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (diffRgb(data, (y * w + x) * 4, bg) > threshold) rowCount[y]++;
  const bands = [];
  for (const [y0, y1] of runs(rowCount, Math.max(1, Math.round(w * 0.004)), Math.max(2, Math.round(h * 0.006)))) {
    const cols = regionColors(data, w, 0, y0, w - 1, y1, Math.max(1, Math.round((y1 - y0 + 1) * w / 40000)));
    const top = cols[0];
    const rows = rowCount.slice(y0, y1 + 1);
    const filled = !!top && top.share > 0.55 && Math.abs(top.rgb[0] - bg[0]) + Math.abs(top.rgb[1] - bg[1]) + Math.abs(top.rgb[2] - bg[2]) > threshold && rows.reduce((a, c) => a + c, 0) / rows.length > w * 0.7;
    const bandBg = filled ? top.rgb : bg;
    const colCount = new Array(w).fill(0);
    for (let y = y0; y <= y1; y++) for (let x = 0; x < w; x++) if (diffRgb(data, (y * w + x) * 4, bandBg) > threshold) colCount[x]++;
    const blocks = [];
    for (const [x0, x1] of runs(colCount, 1, Math.max(4, Math.round(w * 0.015)))) {
      let by0 = y1;
      let by1 = y0;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++)
          if (diffRgb(data, (y * w + x) * 4, bandBg) > threshold) {
            if (y < by0) by0 = y;
            if (y > by1) by1 = y;
            break;
          }
      if (by1 < by0) continue;
      const bw = x1 - x0 + 1;
      const bh = by1 - by0 + 1;
      let fgPx = 0;
      let edges = 0;
      for (let y = by0; y <= by1; y++)
        for (let x = x0; x <= x1; x++) {
          const i = (y * w + x) * 4;
          if (diffRgb(data, i, bandBg) > threshold) fgPx++;
          if (x > x0 && diffRgb(data, i, [data[i - 4], data[i - 3], data[i - 2]]) > 96) edges++;
        }
      const coverage = fgPx / (bw * bh);
      const colors = regionColors(data, w, x0, by0, x1, by1, Math.max(1, Math.round(Math.sqrt((bw * bh) / 20000)))).filter((c) => Math.abs(c.rgb[0] - bandBg[0]) + Math.abs(c.rgb[1] - bandBg[1]) + Math.abs(c.rgb[2] - bandBg[2]) > threshold);
      const main = colors[0]?.rgb || bandBg;
      // share of the most common color among the block's own pixels: one color (box) or many (image)
      const topShare = colors.length ? colors[0].share / Math.max(0.01, colors.reduce((a, c) => a + c.share, 0)) : 0;
      const density = edges / (bw * bh);
      let kind = "shape";
      const block = { x: x0, y: by0, w: bw, h: bh, color: hex3(main), coverage: Math.round(coverage * 100) / 100, edges: Math.round(density * 1000) / 1000 };
      if (coverage > 0.75 && topShare > 0.6) {
        kind = "box";
        // a second color inside a box (away from its rounded corners): a label (button)
        let inner = 0;
        const fgc = [];
        const inset = Math.max(2, Math.round(Math.min(bw, bh) * 0.2));
        for (let y = by0 + inset; y <= by1 - inset; y++)
          for (let x = x0 + inset; x <= x1 - inset; x++) {
            const i = (y * w + x) * 4;
            if (diffRgb(data, i, main) > threshold) {
              inner++;
              if (fgc.length < 4000) fgc.push(i);
            }
          }
        if (inner / (bw * bh) > 0.02 && fgc.length) {
          const avg = [0, 1, 2].map((c) => fgc.reduce((s, i) => s + data[i + c], 0) / fgc.length);
          block.label = hex3(avg);
        }
        let dgn = 0;
        while (dgn < Math.min(bw, bh) / 2 && diffRgb(data, ((by0 + dgn) * w + x0 + dgn) * 4, main) > threshold) dgn++;
        if (dgn) block.radius = Math.min(Math.round(bh / 2), Math.round(dgn / 0.29));
      } else if (coverage > 0.6 && topShare < 0.35) kind = "image";
      else if (density > 0.06 && bh <= Math.max(60, h * 0.12)) {
        kind = "text";
        block.color = hex3(colors.sort((a, b) => b.share - a.share)[0]?.rgb || main);
      }
      block.kind = kind;
      blocks.push(block);
    }
    bands.push({ x: blocks.length ? Math.min(...blocks.map((b) => b.x)) : 0, y: y0, w: blocks.length ? Math.max(...blocks.map((b) => b.x + b.w)) - Math.min(...blocks.map((b) => b.x)) : w, h: y1 - y0 + 1, color: hex3(bandBg), filled, blocks });
  }
  return { width: w, height: h, background: hex3(bg), bands };
}

const median = (list) => {
  if (!list.length) return 0;
  const s = list.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * A suggested auto layout skeleton of a segmented picture for proto_create: a column frame (the background) with
 * one row per band and one layer per block (text layers for text, frames for boxes with a label text inside,
 * rectangles for images), scaled to `width`. `ocrLines`, when their count matches the text blocks, become the texts.
 */
export function skeleton(seg, { width = seg.width, ocrLines = null, name = "Rebuilt screen" } = {}) {
  const k = width / seg.width;
  const px = (v) => Math.max(0, Math.round(v * k));
  const textBlocks = seg.bands.flatMap((b) => b.blocks.filter((x) => x.kind === "text" || x.label));
  const lines = Array.isArray(ocrLines) ? ocrLines.map((s) => String(s).trim()).filter(Boolean) : [];
  const fromOcr = lines.length > 0 && lines.length === textBlocks.length;
  let ti = 0;
  const nextText = () => (fromOcr ? lines[ti++] : `Text ${++ti}`);
  const textSpec = (b, color, hpx) => {
    const multi = hpx > 44;
    return { type: "text", text: nextText(), size: multi ? 16 : Math.max(10, Math.min(72, Math.round(hpx * 0.72))), color, ...(multi ? { w: px(b.w), autoSize: "height" } : {}) };
  };
  const children = seg.bands.map((band, i) => {
    const blocks = band.blocks;
    const gaps = blocks.slice(1).map((b, j) => b.x - (blocks[j].x + blocks[j].w));
    const left = blocks.length ? blocks[0].x : 0;
    const right = blocks.length ? seg.width - (blocks[blocks.length - 1].x + blocks[blocks.length - 1].w) : 0;
    const spread = blocks.length >= 2 && Math.abs(left - right) <= seg.width * 0.05 && Math.max(...gaps) > seg.width * 0.15;
    return {
      type: "frame",
      name: `Section ${i + 1}`,
      w: "fill",
      h: px(band.h),
      layout: { type: "flex", dir: "row", align: "center", gap: px(median(gaps)), pad: [0, px(spread ? right : 0), 0, px(left)], ...(spread ? { justify: "space-between" } : {}) },
      ...(band.filled ? { fill: band.color } : {}),
      children: blocks.map((b) => {
        if (b.kind === "text") return textSpec(b, b.color, px(b.h));
        if (b.kind === "box") return { type: "frame", name: b.label ? "Button" : "Box", w: px(b.w), h: px(b.h), fill: b.color, ...(b.radius ? { radius: px(b.radius) } : {}), layout: { type: "flex", dir: "row", align: "center", justify: "center" }, children: b.label ? [{ ...textSpec(b, b.label, px(b.h) * 0.36), w: undefined, autoSize: undefined }] : [] };
        if (b.kind === "image") return { type: "rect", name: "Image", w: px(b.w), h: px(b.h), fill: b.color };
        return { type: "frame", name: "Shape", w: px(b.w), h: px(b.h), fill: b.color };
      }),
    };
  });
  const bandGaps = seg.bands.slice(1).map((b, j) => b.y - (seg.bands[j].y + seg.bands[j].h));
  const spec = { type: "frame", name, w: px(seg.width), h: px(seg.height), fill: seg.background, layout: { type: "flex", dir: "column", gap: px(median(bandGaps)), pad: [px(seg.bands[0]?.y || 0), 0, 0, 0] }, children };
  // drop undefined keys (label texts)
  const clean = (s) => (Array.isArray(s) ? s.map(clean) : isObj(s) ? Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined).map(([kk, v]) => [kk, clean(v)])) : s);
  return { spec: clean(spec), texts: textBlocks.length, fromOcr };
}
