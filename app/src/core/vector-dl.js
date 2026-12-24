// Prepares a page's display list for the vector writers (SVG, PDF): what they cannot express becomes a picture, everything
// else stays shapes and real text.
//
//   prepareVectorDL(dl, { rasterScale, bg, bleed }) → { width, height, items, warnings }
//
// * Layer effects and masks: the layer becomes a picture.
// * An adjustment or live filter changes what lies below it on the page: everything up to the topmost one becomes one
//   picture, what lies above stays vector. When all of them have a mask, only the layers in the masked area do (never
//   as vectors under the picture: a pixelated name must not stay readable in the file).
// * An adjustment inside an isolated layer or group (opacity, blend mode, "selected layer only") stays inside it.
import { createCanvas, ctx2d } from "./doc.js";
import { uid } from "./util.js";
import { invert, mul, ident, rectUnion } from "./math.js";
import { t } from "../i18n/index.js";
import { renderToCanvas, itemBounds, interiorBounds, rectOfTransformed, dlHasAdjust } from "../engine/backends/canvas.js";

export const MAX_SIDE = 16384;
export const MAX_PIXELS = 140e6;

const isGroup = (it) => it.t === "group";
const isolated = (g) => !!(g.isolate || g.fx || g.mask || g.opacity !== 1 || g.blend !== "normal");
/** Is this an adjustment of the list it stands in (also inside plain groups, which are no boundary)? */
const reaches = (it) => it.t === "adjust" || (isGroup(it) && !isolated(it) && it.items.some(reaches));
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const grown = (r, n) => ({ x: r.x - n, y: r.y - n, w: r.w + 2 * n, h: r.h + 2 * n });
const plain = (items, m = ident()) => ({ t: "group", items, m, opacity: 1, blend: "normal", isolate: false, fx: null, mask: null, clip: null });
/** A copy of a group with other content, without the values cached for the old one. */
const withItems = (g, items) => ({ ...g, items, _p2d: undefined, _bb: undefined, _ib: undefined, _ha: undefined });

export function ensureRgba(ref) {
  if (ref.rgba || !ref.source) return;
  const c = createCanvas(ref.width, ref.height);
  const ctx = ctx2d(c);
  ctx.drawImage(ref.source, 0, 0);
  ref.rgba = ctx.getImageData(0, 0, ref.width, ref.height).data;
}

/** Splits a list after its topmost adjustment; a plain group around it is split as well. */
function splitList(items) {
  const i = items.findLastIndex(reaches);
  if (i < 0) return { lower: [], upper: items };
  const it = items[i];
  if (it.t === "adjust") return { lower: items.slice(0, i + 1), upper: items.slice(i + 1) };
  const s = splitList(it.items);
  return { lower: [...items.slice(0, i), withItems(it, s.lower)], upper: [...(s.upper.length ? [withItems(it, s.upper)] : []), ...items.slice(i + 1)] };
}

/** The page areas of the masks of all adjustments, or null when one of them has no mask. */
function maskAreas(items, m = ident(), out = []) {
  for (const it of items) {
    if (it.t === "adjust") {
      if (!it.mask) return null;
      const at = mul(m, it.m);
      for (const k of it.mask) {
        const b = itemBounds(k);
        if (b) out.push(grown(rectOfTransformed(b, at), 1));
      }
    } else if (reaches(it) && !maskAreas(it.items, mul(m, it.m), out)) return null;
  }
  return out;
}

const blends = (items) => items.some((it) => isGroup(it) && ((it.blend && it.blend !== "normal") || (!isolated(it) && blends(it.items))));

/**
 * @param {{width:number,height:number,items:any[]}} dl
 * @param {{rasterScale?:number, bg?:string|null, bleed?:number}} [o] `bg`: page color painted below the result, `bleed`:
 *   page pixels around the page that are exported too
 */
export function prepareVectorDL(dl, { rasterScale = 2, bg = null, bleed = 0 } = {}) {
  const warnings = new Set();
  const noted = () => warnings.add(t("Adjustments and live filters are exported as a picture together with the layers below them. Text in it can no longer be edited or selected."));

  /** Renders `items` (their space → page: `m`) and returns the `area` (page) as an image item in the page's space. */
  const picture = (items, m, area, { cut = area, matte = null } = {}) => {
    const k = Math.min(rasterScale, MAX_SIDE / area.w, MAX_SIDE / area.h, Math.sqrt(MAX_PIXELS / (area.w * area.h)));
    const w = Math.max(1, Math.ceil(area.w * k - 1e-6));
    const h = Math.max(1, Math.ceil(area.h * k - 1e-6));
    let c = renderToCanvas({ width: dl.width, height: dl.height, items: [plain(items, m)] }, { crop: area, width: w, height: h, bg: null });
    let x = 0;
    let y = 0;
    if (cut !== area) {
      // whole pixels of the full picture: filters see the same neighbors and the same page size as on the canvas
      x = Math.max(0, Math.floor(((cut.x - area.x) * w) / area.w));
      y = Math.max(0, Math.floor(((cut.y - area.y) * h) / area.h));
      const x1 = Math.min(w, Math.ceil(((cut.x + cut.w - area.x) * w) / area.w));
      const y1 = Math.min(h, Math.ceil(((cut.y + cut.h - area.y) * h) / area.h));
      if (x1 <= x || y1 <= y) return null;
      const part = createCanvas(x1 - x, y1 - y);
      ctx2d(part).drawImage(c, -x, -y);
      c = part;
    }
    const ctx = ctx2d(c);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let empty = true;
    for (let i = 3; i < d.length && empty; i += 4) empty = d[i] === 0;
    if (empty) return null;
    if (matte) {
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = matte;
      ctx.fillRect(0, 0, c.width, c.height);
    }
    const ref = { id: uid("r"), width: c.width, height: c.height, source: c, flat: true };
    if (matte) ensureRgba(ref);
    else ref.rgba = d;
    return { t: "image", img: ref, m: [area.w / w, 0, 0, area.h / h, area.x + (x * area.w) / w, area.y + (y * area.h) / h], smooth: true };
  };
  /** The same in the space of a parent with the page matrix `m`. */
  const within = (pic, m) => {
    const inv = pic && invert(m);
    return inv ? { ...pic, m: mul(inv, pic.m) } : null;
  };

  const walk = (items, m) =>
    items
      .map((it) => {
        if (it.t === "image") {
          ensureRgba(it.img);
          return it;
        }
        if (!isGroup(it)) return it;
        const at = mul(m, it.m);
        if (it.fx || it.mask) {
          const b = itemBounds(it);
          if (!b || b.w < 0.5 || b.h < 0.5) return null;
          const area = rectOfTransformed(b, m);
          if (!(area.w > 0 && area.h > 0)) return null;
          if (dlHasAdjust(it.items)) noted();
          const blend = it.blend && it.blend !== "normal";
          const pic = within(picture([blend ? { ...it, blend: "normal" } : it], m, area), m);
          return pic && blend ? { ...plain([pic]), blend: it.blend, isolate: true } : pic;
        }
        if (!it.items.some(reaches)) return withItems(it, walk(it.items, at));
        const inside = interiorBounds(it);
        if (!inside) return null;
        const area = grown(rectOfTransformed(inside, at), 2);
        const { lower, upper } = splitList(it.items);
        const pic = within(picture([{ ...plain(lower), isolate: true, _ib: inside }], at, area), at);
        if (pic) noted();
        const rest = walk(upper, at);
        return pic || rest.length ? withItems(it, pic ? [pic, ...rest] : rest) : null;
      })
      .filter(Boolean);

  const { lower, upper } = splitList(dl.items);
  let items;
  if (!lower.length) items = walk(dl.items, ident());
  else {
    const area = grown({ x: 0, y: 0, w: dl.width, h: dl.height }, bleed);
    const masks = maskAreas(lower);
    let below = lower;
    let kept = [];
    let cut = area;
    if (masks) {
      // only the layers the masks reach, and the layers those overlap
      const inPicture = new Set(lower.filter(reaches));
      const boxes = lower.map((it) => itemBounds(it));
      cut = masks.reduce((a, b) => rectUnion(a, b), null);
      lower.forEach((it, i) => inPicture.has(it) && boxes[i] && (cut = rectUnion(cut, grown(boxes[i], 1))));
      for (let more = !!cut; more; ) {
        more = false;
        lower.forEach((it, i) => {
          if (inPicture.has(it) || !boxes[i] || !overlaps(boxes[i], cut)) return;
          inPicture.add(it);
          cut = rectUnion(cut, grown(boxes[i], 1));
          more = true;
        });
      }
      below = lower.filter((it) => inPicture.has(it));
      kept = walk(lower.filter((it) => !inPicture.has(it)), ident());
    }
    // on the canvas a page with adjustments is one picture of its own on the paper: blend modes do not see the page color
    const alone = blends(dl.items);
    const pic = cut && picture(masks ? lower : below, ident(), area, { cut, matte: alone ? null : bg });
    if (pic) noted();
    items = [...kept, ...(pic ? [pic] : []), ...walk(upper, ident())];
    if (alone && items.length) items = [{ ...plain(items), isolate: true }];
  }
  return { width: dl.width, height: dl.height, items, warnings: [...warnings] };
}
