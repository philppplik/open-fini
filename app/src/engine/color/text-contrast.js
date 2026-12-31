// Contrast of the text on a page, judged on what is drawn: it reads the display list, so it sees the same colors as the
// canvas and every export, no matter whether a color comes from the layer, a style, the text itself or the page below.
//
//   textContrast(doc, page) → Map(node id → { text, spots, unsure })
//     spots   [{ text, color, background, ratio, need, alpha, backdrop }], one per place where a run stands on another background
//     unsure  true when part of the text stands on a picture, gradient, effect or blend mode: nothing is claimed about it
//   contrastFix(entry) → "#rrggbb" that reads well everywhere, or null when one color cannot do that safely
//
// Limits: strokes and shadows of the text are not counted; the background is sampled at three places of each run.
import { buildPageDL } from "../dl.js";
import { dataToPath, pathBBox } from "../vector/path.js";
import { insidePath } from "../../core/path-ops.js";
import { mul, invert, apply, det, ident } from "../../core/math.js";
import { walk } from "../../core/nodes.js";
import { pageBounds } from "../../core/transform.js";

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const over = (below, color, alpha) => below.map((v, i) => v + (color[i] - v) * alpha);
const lum = (c) => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratioOf = (a, b) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** Tests page points against a path; `m` maps the path to the page. */
function area(d, m) {
  const path = dataToPath(d);
  const box = pathBBox(path);
  const inv = invert(m);
  return (x, y) => {
    if (!inv || !box) return false;
    const [px, py] = apply(inv, x, y);
    return px >= box.x && py >= box.y && px <= box.x + box.w && py <= box.y + box.h && insidePath(path, px, py);
  };
}

/** The display list as a flat list from bottom to top: { has(x, y), color?, alpha } or { runs }. No color: unknown. */
function flatten(items, m, state, out) {
  for (const it of items) {
    const im = it.m ? mul(m, it.m) : m;
    if (it.t === "group") {
      const clips = it.clip ? [...state.clips, area(it.clip.d, it.clip.m ? mul(im, it.clip.m) : im)] : state.clips;
      const odd = state.odd || (it.blend && it.blend !== "normal") || !!it.mask || !!it.fx?.length;
      flatten(it.items, im, { alpha: state.alpha * (it.opacity ?? 1), clips, odd }, out);
    } else if (it.t === "text") {
      out.push({ runs: it.runs, id: it.node, m: im, alpha: state.alpha, odd: state.odd });
    } else if (it.t === "path") {
      const inside = area(it.d, im);
      const has = (x, y) => inside(x, y) && state.clips.every((c) => c(x, y));
      if (it.fill) out.push(it.fill.type === "solid" && !state.odd ? { has, id: it.node, color: rgb(it.fill.color), alpha: (it.fill.alpha ?? 1) * state.alpha } : { has, alpha: state.alpha });
    } else if (it.t === "adjust") {
      out.push({ has: () => true, alpha: 1 }); // changes everything below it
    } else {
      const inv = invert(im);
      const w = it.img?.width ?? Infinity;
      const h = it.img?.height ?? Infinity;
      out.push({ alpha: 1, has: (x, y) => {
        if (!inv) return false;
        const [px, py] = apply(inv, x, y);
        return px >= 0 && py >= 0 && px <= w && py <= h && state.clips.every((c) => c(x, y));
      } });
    }
  }
  return out;
}

export function textContrast(doc, page) {
  const out = new Map();
  let list;
  try {
    list = flatten(buildPageDL(doc, page).items, ident(), { alpha: 1, clips: [], odd: false }, []);
  } catch {
    // a host without fonts cannot lay text out: say that nothing was checked
    walk(page.root, (n) => void (n.type === "text" && out.set(n.id, { text: "", spots: [], unsure: true })));
    return out;
  }
  // pictures that are not decoded yet (or never, without a window) are missing in the display list
  const pending = [];
  walk(page.root, (n) => {
    if (n.visible === false) return false;
    if ((n.type === "image" && !doc.assets[n.assetId]?._bitmap) || n.type === "pixel") pending.push(pageBounds(n));
    return true;
  });
  const paper = rgb(/^#[0-9a-f]{6}/i.test(page.bg || "") ? page.bg : "#ffffff");
  list.forEach((item, at) => {
    if (!item.runs || !item.id) return;
    const entry = out.get(item.id) || { text: "", spots: [], unsure: false };
    out.set(item.id, entry);
    const scale = Math.sqrt(Math.abs(det(item.m))) || 1;
    for (const run of item.runs) {
      entry.text += run.text;
      if (!run.text.trim()) continue;
      if (item.odd || run.fill?.type !== "solid") {
        entry.unsure = true;
        continue;
      }
      const alpha = (run.fill.alpha ?? 1) * item.alpha;
      const pt = (run.font.size * scale * 72) / (doc.dpi || 96);
      const need = pt >= 18 || (pt >= 14 && run.font.weight >= 700) ? 3 : 4.5; // WCAG: large text
      const seen = new Set();
      for (const f of [0.1, 0.5, 0.9]) {
        const [x, y] = apply(item.m, run.x + run.width * f, run.y - run.font.size * 0.3);
        let bg = paper;
        let backdrop = "page";
        let known = !pending.some((b) => b && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h);
        for (let i = 0; i < at; i++) {
          const p = list[i];
          if (!p.has || !p.has(x, y)) continue;
          if (!p.color) known = false;
          else {
            bg = over(bg, p.color, p.alpha);
            backdrop = p.id || backdrop;
            if (p.alpha >= 0.999) known = true; // covers whatever was below
          }
        }
        if (!known) entry.unsure = true;
        else if (!seen.has(hex(bg))) {
          seen.add(hex(bg));
          const shown = over(bg, rgb(run.fill.color), alpha);
          entry.spots.push({ text: run.text, color: run.fill.color, background: hex(bg), ratio: Math.round(ratioOf(shown, bg) * 100) / 100, need, alpha: item.alpha, backdrop });
        }
      }
    }
  });
  return out;
}

export function contrastFix(entry, propose) {
  const { spots } = entry;
  const bad = spots.filter((s) => s.ratio < s.need);
  // one call colors the whole text: leave it alone when a part is readable in its own color or nothing is known about it
  if (!bad.length || entry.unsure || new Set(spots.map((s) => s.color)).size > 1) return null;
  const reads = (c) => spots.every((s) => ratioOf(over(rgb(s.background), rgb(c), s.alpha), rgb(s.background)) >= s.need);
  return [...bad.map((s) => propose(s.color, s.background, s.need)), "#111111", "#ffffff"].find(reads) || null;
}
