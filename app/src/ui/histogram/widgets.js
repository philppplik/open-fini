// Connects the graphs (ui/graphs/) with a layer of Pixel: the picture below it, the picker on the picture, and a
// before / after histogram strip for the adjustments without a graph.
import { t } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { createAnalysis, accumulate, analyzeImage, channelHistogram, displayCurve } from "../../engine/pixel/histogram-analysis.js";
import { createLevels } from "../graphs/levels.js";
import { createCurves } from "../graphs/curves.js";
import { createWheels } from "../graphs/wheels.js";
import { createHueGraph } from "../graphs/hue.js";
import { dropper } from "../graphs/parts.js";
import { whiteBalanceFromColor } from "../../engine/pixel/adjustments.js";
import { itemsUpTo, samePartsList, renderItems } from "./source.js";
import { drawHistogram, seriesFor, fitCanvas, onResize } from "./draw.js";
import { AdjustPickerTool } from "./picker-tool.js";

const PROXY_PIXELS = 160_000;
const BAND = 16, BANDS = 24; // rows of the picture that are counted

/** The picture that enters an adjustment layer (everything below it) at a small size, with its histogram; cached while the layers below are unchanged. */
function createInput(app, node) {
  let parts = null, cached = null;
  return {
    get() {
      if (!node._parent || !app.page) return null;
      const u = itemsUpTo(app, node, false);
      if (cached && samePartsList(u.parts, parts) && cached.bg === u.page.bg) return cached;
      const s = Math.min(1, Math.sqrt(PROXY_PIXELS / (u.page.w * u.page.h)));
      const img = renderItems(u.page, u.items, { scale: s, bg: u.page.bg });
      parts = u.parts;
      const small = analyzeImage(img, { lab: false });
      let a = small;
      if (s < 1) {
        // the graphs show true values: a small picture mixes neighbors and loses the ends, so bands of it are counted
        a = createAnalysis();
        const W = Math.round(u.page.w), H = Math.round(u.page.h);
        for (let i = 0; i < BANDS; i++) accumulate(a, renderItems(u.page, u.items, { bg: u.page.bg, crop: { x: 0, y: Math.round(((i + 0.5) * H) / BANDS - BAND / 2), w: W, h: BAND }, width: W, height: BAND }), { lab: false });
      }
      cached = { img, scale: s, a, small, bg: u.page.bg };
      return cached;
    },
    /** RGB of the input picture at a page position (average of a square). */
    sample(e) {
      const page = node._page || app.page;
      const size = parseInt(app.prefs.infoSample || "1", 10);
      const u = itemsUpTo(app, node, false);
      const x = Math.floor(e.x), y = Math.floor(e.y);
      if (x < 0 || y < 0 || x >= page.w || y >= page.h) return null;
      const half = Math.floor(size / 2);
      const img = renderItems(page, u.items, { scale: 1, bg: page.bg, crop: { x: x - half, y: y - half, w: size, h: size }, width: size, height: size });
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3]) { r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++; }
      return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : null;
    },
  };
}

/** What the graphs need from Pixel (graphs/parts.js). */
export function createHost(app, node) {
  const input = createInput(app, node);
  return { input, pick: (cfg) => AdjustPickerTool.begin(app, { ...cfg, sample: (e) => input.sample(e) }) };
}

// ------------------------------------------------------------------ before / after

function createBeforeAfter(app, node, eff, { params }) {
  const input = createInput(app, node);
  let p = params;
  let raf = 0;
  const canvas = h("canvas.of-ba__canvas", { role: "img", "aria-label": t("Histogram before and after this adjustment") });
  const legend = h("div.of-hint.of-ba__legend", t("Filled = before, line = after"));
  function paint() {
    raf = 0;
    const g = input.get();
    const size = fitCanvas(canvas, 56);
    if (!g) return drawHistogram(canvas, { series: [], size });
    let after = null;
    try {
      const copy = { width: g.img.width, height: g.img.height, data: new Uint8ClampedArray(g.img.data) };
      const out = eff.apply(copy, { ...eff.defaults, ...p }, { scale: g.scale }) || copy;
      after = analyzeImage({ width: g.img.width, height: g.img.height, data: out.data || copy.data }, { lab: false });
    } catch {
      after = null;
    }
    const ch = "rgb";
    drawHistogram(canvas, { series: seriesFor(g.small, ch), lines: after ? [{ values: displayCurve(channelHistogram(after, "luma"), { smooth: 12 }).values }] : [], size });
    canvas.setAttribute("aria-label", after ? t("Histogram before (filled) and after (line) {label}", { label: t(eff.label) }) : t("Histogram before this adjustment"));
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(paint); };
  onResize(canvas, () => el.isConnected && schedule());
  const el = h("div.of-ba", canvas, legend);
  schedule();
  return { el, update(np) { p = np; schedule(); }, refreshInput: schedule };
}

/**
 * Builds the custom widget of an adjustment, or null when it has none.
 * @returns {{el: HTMLElement, replacesControls: boolean, update(params: object): void, refreshInput(): void}|null}
 */
export function createAdjustWidget(app, node, eff, ctx) {
  const graph = { levels: createLevels, curves: createCurves, "color-balance": createWheels, hsl: createHueGraph }[eff.id];
  if (graph) return { ...graph(createHost(app, node), ctx), replacesControls: true };
  if (node.effect.group === "adjustment" || node.effect.group === "develop") {
    const w = createBeforeAfter(app, node, eff, ctx);
    if (eff.id === "white-balance") w.el.append(dropper(createHost(app, node), null, t("Set gray point: click something that should be neutral"), (rgb) => ctx.set(whiteBalanceFromColor(...rgb), true)));
    return { ...w, replacesControls: false };
  }
  return null;
}
