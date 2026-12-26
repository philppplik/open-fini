// Levels as a graph: the histogram with black, midtone and white handles under it (see parts.js for the host).
import { t } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { iconButton, numField } from "../controls.js";
import { autoLevels } from "../../engine/pixel/histogram.js";
import { autoCorrectSuggestion, channelHistogram, displayCurve } from "../../engine/pixel/histogram-analysis.js";
import { levelsSets, levelsParams, editLevels, eyedropperLevels, gammaToMidPos, midPosToGamma, mapHistogram, levelsLUT } from "../../engine/pixel/tone-tools.js";
import { drawHistogram, seriesFor, fitCanvas, onResize } from "../histogram/draw.js";
import { TAB_CH, channelTabs, dropper } from "./parts.js";

const pct = (v) => `${v < 0.05 ? "0" : v.toFixed(1)}%`;

/** @param {import("./parts.js").GraphHost} host */
export function createLevels(host, { params, set }) {
  const { input } = host;
  let sets = levelsSets(params);
  let tab = "rgb";
  const canvas = h("canvas.of-lv__canvas", { role: "img", "aria-label": t("Input histogram with black, midtone and white points") });
  const strip = h("div.of-lv__strip");
  const outBar = h("div.of-lv__out");
  const clipInfo = h("div.of-hint.of-lv__clip", { "aria-live": "off", title: t("Filled = before, line = after") });
  const tabs = channelTabs(tab, (v) => {
    tab = v;
    refresh();
  });

  const commit = (next, final) => {
    sets = next;
    set(levelsParams(sets), final);
    refresh();
  };
  const cur = () => sets[tab];
  const edit = (patch, final = true) => commit({ ...sets, [tab]: editLevels(cur(), patch) }, final);

  const mkHandle = (cls, label, get, put, min, max) => {
    const el = h("button.of-lv__h", { type: "button", class: cls, role: "slider", "aria-label": label, "aria-valuemin": min, "aria-valuemax": max });
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.focus();
      el.setPointerCapture(e.pointerId);
      const host = el.parentElement.getBoundingClientRect();
      const mv = (ev) => put(Math.max(0, Math.min(1, (ev.clientX - host.left) / host.width)), false);
      const up = () => {
        el.removeEventListener("pointermove", mv);
        el.removeEventListener("pointerup", up);
        put(null, true);
      };
      el.addEventListener("pointermove", mv);
      el.addEventListener("pointerup", up);
    });
    el.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      put(get() + (d * (e.shiftKey ? 10 : 1)) / 255, true, true);
    });
    el.update = (v, text) => {
      el.style.left = `${v * 100}%`;
      el.setAttribute("aria-valuenow", String(text));
    };
    return el;
  };
  const finish = () => commit(sets, true);
  const abs = (x) => Math.round(x * 255);
  const hb = mkHandle("black", t("Input black point"), () => cur().inBlack / 255, (x, final) => (x == null ? finish() : edit({ inBlack: abs(x) }, final)), 0, 254);
  const hw = mkHandle("white", t("Input white point"), () => cur().inWhite / 255, (x, final) => (x == null ? finish() : edit({ inWhite: abs(x) }, final)), 1, 255);
  const hg = mkHandle("gray", "Midtone gamma", () => (cur().inBlack + (cur().inWhite - cur().inBlack) * gammaToMidPos(cur().gamma)) / 255, (x, final) => {
    if (x == null) return finish();
    const c = cur();
    edit({ gamma: midPosToGamma((x * 255 - c.inBlack) / (c.inWhite - c.inBlack)) }, final);
  }, 0, 255);
  strip.append(hb, hg, hw);
  const ob = mkHandle("black", "Output black", () => cur().outBlack / 255, (x, final) => (x == null ? finish() : edit({ outBlack: abs(x) }, final)), 0, 255);
  const ow = mkHandle("white", "Output white", () => cur().outWhite / 255, (x, final) => (x == null ? finish() : edit({ outWhite: abs(x) }, final)), 0, 255);
  outBar.append(ob, ow);

  const f = {
    inBlack: numField({ label: "Black", title: t("Input black point"), value: 0, min: 0, max: 254, precision: 0, onChange: (v) => edit({ inBlack: v }) }),
    gamma: numField({ label: "Midtones", title: t("Midtone gamma"), value: 1, min: 0.1, max: 5, step: 0.01, precision: 2, onChange: (v) => edit({ gamma: v }) }),
    inWhite: numField({ label: "White", title: t("Input white point"), value: 255, min: 1, max: 255, precision: 0, onChange: (v) => edit({ inWhite: v }) }),
    outBlack: numField({ label: "Black", title: t("Output black"), value: 0, min: 0, max: 255, precision: 0, onChange: (v) => edit({ outBlack: v }) }),
    outWhite: numField({ label: "White", title: t("Output white"), value: 255, min: 0, max: 255, precision: 0, onChange: (v) => edit({ outWhite: v }) }),
  };
  const pick = (kind) => (rgb) => commit(eyedropperLevels(sets, tab, kind, rgb), true);
  const auto = h("button.of-btn", { type: "button", title: t("Set black and white points (and midtones) from the histogram") }, t("Auto"));
  auto.addEventListener("click", () => {
    const g = input.get();
    if (!g) return;
    if (tab === "rgb") {
      const s = autoCorrectSuggestion(g.a, { clip: 0.1 }).levels;
      commit({ ...sets, rgb: editLevels(sets.rgb, { inBlack: s.inBlack, inWhite: s.inWhite, gamma: s.gamma }) }, true);
    } else {
      const c = autoLevels(g.a, { clip: 0.1 }).channels[tab];
      commit({ ...sets, [tab]: editLevels(sets[tab], c) }, true);
    }
  });
  const resetTab = iconButton({ icon: "arrow-counterclockwise", label: "Reset this channel" });
  resetTab.addEventListener("click", () => commit({ ...sets, [tab]: levelsSets({})[tab] }, true));

  function refresh() {
    tabs.set(tab);
    const c = cur();
    hb.update(c.inBlack / 255, c.inBlack);
    hw.update(c.inWhite / 255, c.inWhite);
    const mid = (c.inBlack + (c.inWhite - c.inBlack) * gammaToMidPos(c.gamma)) / 255;
    hg.update(mid, c.gamma.toFixed(2));
    ob.update(c.outBlack / 255, c.outBlack);
    ow.update(c.outWhite / 255, c.outWhite);
    outBar.style.setProperty("--a", `${(c.outBlack / 255) * 100}%`);
    outBar.style.setProperty("--b", `${(c.outWhite / 255) * 100}%`);
    for (const k of Object.keys(f)) f[k].set(c[k]);
    paint();
  }
  function paint() {
    const g = input.get();
    const size = fitCanvas(canvas);
    if (!g) return drawHistogram(canvas, { series: [], size });
    const ch = TAB_CH[tab];
    const c = cur();
    const lut = levelsLUT(c);
    const inH = channelHistogram(g.a, ch === "rgb" ? "rgb" : ch);
    const out = displayCurve(mapHistogram(inH, lut), { smooth: 12 }).values;
    drawHistogram(canvas, { series: seriesFor(g.a, ch), lines: [{ values: out }], size, guides: [c.inBlack, c.inBlack + (c.inWhite - c.inBlack) * gammaToMidPos(c.gamma), c.inWhite] });
    const total = inH.reduce((s, v) => s + v, 0) || 1;
    let lo = 0, hi = 0;
    for (let i = 0; i < 256; i++) {
      if (i <= cur().inBlack) lo += inH[i];
      if (i >= cur().inWhite) hi += inH[i];
    }
    clipInfo.textContent = t("Clips {shadows} shadows, {highlights} highlights.", { shadows: pct((lo / total) * 100), highlights: pct((hi / total) * 100) });
  }

  // rarely needed: folded in a low window, unless it is in use
  const touched = sets[tab].outBlack !== 0 || sets[tab].outWhite !== 255;
  const output = h("details.of-lv__fold", { open: touched || window.innerHeight >= 860 }, h("summary", t("Output levels")), outBar, h("div.of-row.of-lv__nums", f.outBlack.el, h("span.grow"), f.outWhite.el));
  const el = h("div.of-lv",
    tabs.el, canvas, strip,
    h("div.of-row.of-lv__nums", f.inBlack.el, f.gamma.el, f.inWhite.el),
    output,
    h("div.of-row.of-lv__tools", dropper(host, "black", t("Set black point: click a shadow in the image"), pick("black")), dropper(host, "gray", t("Set gray point: click something that should be neutral"), pick("gray")), dropper(host, "white", t("Set white point: click a highlight in the image"), pick("white")), h("span.grow"), auto, resetTab),
    clipInfo);
  onResize(canvas, () => el.isConnected && paint());
  requestAnimationFrame(refresh);
  return {
    el,
    update(p) {
      sets = levelsSets(p);
      refresh();
    },
    refreshInput: paint,
  };
}

