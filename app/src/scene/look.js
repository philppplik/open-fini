// Scene Studio look of a film (docs/scene-studio.md ▸ Styles and brands): one style and one brand for all templates of
// a project, and the brands saved on this computer. The model part is pure; tested in tests/scene/look.test.js.
//   model.look { style, brand? { name, colors { back, ink, accent, up, down }, font, logo (media id) } }
//   await applyLook(model, { style, brand }) → { model, changed, recolored }   every template of the film follows
//   normBrand(any) → brand or null     brandFile(brand) / readBrandFile(text)     listBrands() / saveBrand() / deleteBrand()
// Invariant: words, numbers and tables stay. A template whose layers were changed by hand is not drawn again: it takes
// the colors only (`recolored`).
import * as M from "./model.js";
import { applyControls, controlValue } from "./controls.js";
import { STYLES, LOOK_CONTROLS, styleOf } from "./templates/styles.js";
import { buildTemplate } from "./templates/index.js";
import { kvGet, kvSet } from "../core/storage.js";

const HEX = /^#[0-9a-f]{6}$/i;
const LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);/;
/** A brand in its stored form. `logo` is a data URL in a saved brand and a media id in a film. */
const N_ = (s) => s; // translated by the dialog
export function normBrand(b) {
  if (!b || typeof b !== "object") return null;
  const colors = Object.fromEntries(LOOK_CONTROLS.filter((k) => HEX.test(b.colors?.[k] || "")).map((k) => [k, b.colors[k].toLowerCase()]));
  const font = String(b.font || "").replace(/["\\]/g, "").trim().slice(0, 100);
  const logo = typeof b.logo === "string" && (M.isId(b.logo) || (LOGO.test(b.logo) && b.logo.length < 4e6)) ? b.logo : "";
  if (!Object.keys(colors).length && !font && !logo) return null;
  return { name: String(b.name || "").trim().slice(0, 80) || "Brand", colors, ...(font ? { font } : {}), ...(logo ? { logo } : {}) };
}
export function normLook(l) {
  if (!l || typeof l !== "object") return null;
  const brand = normBrand(l.brand);
  if (brand?.logo && !M.isId(brand.logo)) delete brand.logo;
  const style = STYLES[l.style] ? l.style : null;
  return style || brand ? { style: style || "night", ...(brand ? { brand } : {}) } : null;
}

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : typeof v === "number" ? Math.round(v * 1e4) / 1e4 : typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v) ? v.toLowerCase() : v);
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const valuesOf = (comp) => Object.fromEntries((comp.controls || []).map((c) => [c.id, controlValue(comp, null, c)]));

/** The template composition drawn new in a style, with its content; null when its layers were changed by hand. */
async function redraw(comp, { style, brand, fps }) {
  const size = { w: comp.width, h: comp.height, lang: comp.lang || "en" };
  const clean = (k) => M.normalizeScene({ fps, comps: { k } }).comps.k;
  const vals = valuesOf(comp);
  const was = clean(applyControls(clean(await buildTemplate(comp.tpl, { ...size, style: comp.style, brand: comp.font ? { font: comp.font } : null })), vals, { fps, keep: true }));
  if (!same(was.clips, clean(comp).clips)) return null;
  const next = clean(await buildTemplate(comp.tpl, { ...size, style, brand }));
  const content = Object.fromEntries(Object.entries(vals).filter(([id]) => !LOOK_CONTROLS.includes(id) && !(id === "logo" && brand?.logo) && next.controls.some((c) => c.id === id)));
  return { ...applyControls(next, content, { fps, keep: true }), id: comp.id, name: comp.name, markers: comp.markers };
}

export async function applyLook(model, look) {
  const next = normLook({ ...model.look, ...look }) || { style: "night" };
  const { style, brand = null } = next;
  const colors = styleOf(style, brand);
  let out = { ...model, look: next };
  let [changed, recolored] = [0, 0];
  for (const comp of Object.values(model.comps)) {
    if (!comp.tpl || !comp.style) continue;
    const uses = M.compUsage(model, comp.id);
    if (!uses.length) continue;
    const drawn = await redraw(comp, { style, brand, fps: model.fps });
    const own = Object.fromEntries(LOOK_CONTROLS.map((k) => [k, colors[k]]));
    const has = Object.fromEntries((comp.controls || []).filter((c) => own[c.id]).map((c) => [c.id, own[c.id]]));
    const k = drawn || applyControls(comp, has, { fps: model.fps, keep: true });
    drawn ? changed++ : recolored++;
    out = { ...out, comps: { ...out.comps, [comp.id]: k } };
    // places with values of their own keep the content and lose the old colors
    const strip = (clips) => {
      let n = clips;
      for (const c of Object.values(clips)) {
        if (c.comp !== comp.id || !c.vals) continue;
        const vals = Object.fromEntries(Object.entries(c.vals).filter(([id]) => !LOOK_CONTROLS.includes(id) && !(id === "logo" && brand?.logo)));
        const { vals: _old, ...rest } = c;
        n = { ...n, [c.id]: Object.keys(vals).length ? { ...rest, vals } : rest };
      }
      return n;
    };
    out = { ...out, clips: strip(out.clips), comps: Object.fromEntries(Object.entries(out.comps).map(([id, q]) => [id, strip(q.clips) === q.clips ? q : { ...q, clips: strip(q.clips) }])) };
  }
  return { model: out, changed, recolored };
}

// ---------------------------------------------------------------------------------------------- saved brands
const KEY = "scene.brands";
const FILE = "openfini-brand";
export const brandFile = (b) => JSON.stringify({ kind: FILE, version: 1, brand: b }, null, 1);
export function readBrandFile(text) {
  let raw = null;
  try {
    raw = JSON.parse(text);
  } catch {
    /* reported below */
  }
  const b = raw?.kind === FILE ? normBrand(raw.brand) : null;
  if (!b) throw new Error(N_("This is not a brand file."));
  return b;
}
export const listBrands = async () => ((await kvGet(KEY)) || []).map(normBrand).filter(Boolean);
export async function deleteBrand(name) {
  const list = (await listBrands()).filter((b) => b.name !== name);
  await kvSet(KEY, list);
  return list;
}
/** Saves a brand under its name; a brand with the same name (or `was`, its former name) is replaced. */
export async function saveBrand(b, was = b.name) {
  const brand = normBrand(b);
  if (!brand) throw new Error(N_("A brand needs at least one color, a font or a logo."));
  const list = [...(await listBrands()).filter((x) => x.name !== brand.name && x.name !== was), brand].sort((x, y) => x.name.localeCompare(y.name)).slice(-50);
  await kvSet(KEY, list);
  return list;
}
