// Curves as a graph over the histogram (see parts.js for the host). Drag the line, pull a point out to remove it.
import { t } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { iconButton, numField, selectField } from "../controls.js";
import { buildCurveFloat } from "../../engine/pixel/adjustments.js";
import { addCurvePoint, moveCurvePoint, removeCurvePoint, curvesFromPick, CURVE_PRESETS, curveIdentity, isIdentityCurve } from "../../engine/pixel/tone-tools.js";
import { drawHistogram, seriesFor, fitCanvas, onResize } from "../histogram/draw.js";
import { TABS, TAB_CH, channelTabs, dropper } from "./parts.js";

const CH_KEYS = { rgb: "master", red: "red", green: "green", blue: "blue" };

/** @param {import("./parts.js").GraphHost} host */
export function createCurves(host, { params, set }) {
  const { input } = host;
  let tab = "rgb";
  let cur = { ...params };
  let sel = -1;
  let drag = -1;
  let home = null; // the points when the drag began
  const cv = h("canvas.of-cv__canvas", { tabindex: 0, role: "application", "aria-label": t("Curve editor. Click to add a point, drag to move, Delete removes the selected point, arrow keys nudge it, [ and ] select the previous or next point, 0 to 9 set its output in steps of ten percent.") });
  const readout = h("div.of-hint.of-cv__readout", { "aria-live": "off" });
  const tabs = channelTabs(tab, (v) => {
    tab = v;
    sel = -1;
    refresh();
  });
  const pts = () => cur[CH_KEYS[tab]] || curveIdentity();
  const commit = (points, final) => {
    cur = { ...cur, [CH_KEYS[tab]]: points };
    set({ [CH_KEYS[tab]]: points }, final);
    refresh();
  };
  const fIn = numField({ label: "In", title: t("Input of the selected point (0-255)"), min: 0, max: 255, precision: 0, onChange: (v) => selected() && commit(moveCurvePoint(pts(), sel, v / 255, pts()[sel][1]), true) });
  const fOut = numField({ label: "Out", title: t("Output of the selected point (0-255)"), min: 0, max: 255, precision: 0, onChange: (v) => selected() && commit(moveCurvePoint(pts(), sel, pts()[sel][0], v / 255), true) });
  const selected = () => sel >= 0 && sel < pts().length;
  const presets = selectField({ name: "Preset", value: "", options: [{ value: "", label: t("Preset…") }, ...CURVE_PRESETS.map((p) => ({ value: p.id, label: p.label }))], onChange: (v) => {
    const p = CURVE_PRESETS.find((x) => x.id === v);
    if (p) commit(p.points.map((q) => [...q]), true);
    presets.set("");
  } });
  presets.select.setAttribute("aria-label", t("Curve preset"));
  const del = iconButton({ icon: "trash", label: "Delete point" });
  del.addEventListener("click", () => selected() && pts().length > 2 && (commit(removeCurvePoint(pts(), sel), true), (sel = -1), refresh()));
  const reset = iconButton({ icon: "arrow-counterclockwise", label: "Reset this channel's curve" });
  reset.addEventListener("click", () => {
    sel = -1;
    commit(curveIdentity(), true);
  });
  // a tone of the picture: the click adds its point, moving up or down drags it
  let from = 0;
  const tone = dropper(host, null, t("Click a tone in the picture and drag it up or down"), (rgb) => {
    const v = tab === "rgb" ? (77 * rgb[0] + 150 * rgb[1] + 29 * rgb[2] + 128) >> 8 : rgb[TABS.findIndex((x) => x.value === tab) - 1];
    const r = addCurvePoint(pts(), v / 255, buildCurveFloat(pts(), 256)[v]);
    sel = r.index;
    from = r.points[sel][1];
    commit(r.points, false);
  }, (up, final) => commit(moveCurvePoint(pts(), sel, pts()[sel][0], from + up / 200), final));
  const pickKind = (kind) => (rgb) => {
    const patch = curvesFromPick(cur, kind, rgb);
    cur = { ...cur, ...patch };
    sel = -1;
    set(patch, true);
    refresh();
  };

  const toXY = (e) => {
    const r = cv.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = 1 - (e.clientY - r.top) / r.height;
    const out = Math.max(-x, x - 1, -y, y - 1) * r.width; // px outside of the graph
    return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y)), out];
  };
  const hit = (x, y) => {
    const r = cv.getBoundingClientRect();
    let best = -1, bd = 9 / r.width;
    pts().forEach((p, i) => {
      const d = Math.hypot(p[0] - x, p[1] - y);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  cv.addEventListener("pointerdown", (e) => {
    if (e.button === 2) return;
    cv.focus();
    const [x, y] = toXY(e);
    let i = hit(x, y);
    if (i < 0) {
      const r = addCurvePoint(pts(), x, buildCurveFloat(pts(), 256)[Math.round(x * 255)]);
      i = r.index;
      cur = { ...cur, [CH_KEYS[tab]]: r.points };
      set({ [CH_KEYS[tab]]: r.points }, false);
    }
    sel = i;
    drag = i;
    home = pts().map((p) => [...p]);
    cv.setPointerCapture(e.pointerId);
    refresh();
  });
  cv.addEventListener("pointermove", (e) => {
    const [x, y, out] = toXY(e);
    readout.textContent = t("{input} → {output}", { input: Math.round(x * 255), output: Math.round(buildCurveFloat(pts(), 256)[Math.round(x * 255)] * 255) });
    if (drag < 0) return;
    // a point pulled out of the graph disappears; it comes back while the button is still down
    const inner = home && drag > 0 && drag < home.length - 1;
    const next = inner && out > 24 ? removeCurvePoint(home, drag) : moveCurvePoint(home || pts(), drag, x, y);
    sel = next.length < (home || pts()).length ? -1 : drag;
    cur = { ...cur, [CH_KEYS[tab]]: next };
    set({ [CH_KEYS[tab]]: next }, false);
    refresh();
  });
  cv.addEventListener("pointerleave", () => (readout.textContent = ""));
  cv.addEventListener("pointerup", () => {
    if (drag >= 0) set({ [CH_KEYS[tab]]: pts() }, true);
    drag = -1;
  });
  const removeSel = () => selected() && pts().length > 2 && (commit(removeCurvePoint(pts(), sel), true), (sel = -1), refresh());
  cv.addEventListener("dblclick", (e) => {
    const i = hit(...toXY(e));
    if (i >= 0) {
      sel = i;
      removeSel();
    }
  });
  cv.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const i = hit(...toXY(e));
    if (i >= 0) {
      sel = i;
      removeSel();
    }
  });
  cv.addEventListener("keydown", (e) => {
    const p = pts();
    const step = (e.shiftKey ? 10 : 1) / 255;
    if (e.key === "Delete" || e.key === "Backspace") removeSel();
    else if (e.key === "[" || e.key === "]") {
      sel = selected() ? (sel + (e.key === "]" ? 1 : -1) + p.length) % p.length : 0;
      refresh();
    } else if (selected() && e.key.startsWith("Arrow")) {
      const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
      const dy = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;
      commit(moveCurvePoint(p, sel, p[sel][0] + dx, p[sel][1] + dy), true);
    } else if (selected() && /^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey) commit(moveCurvePoint(p, sel, p[sel][0], e.key === "0" ? (p[sel][1] === 0 ? 1 : 0) : e.key / 10), true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  function paint() {
    const g = input.get();
    const { W, H, dpr, css } = fitCanvas(cv);
    const ctx = cv.getContext("2d");
    // histogram backdrop (fills the whole square, curve and points go on top)
    drawHistogram(cv, { scale: 0.6, series: g ? seriesFor(g.a, TAB_CH[tab]) : [], size: { W, H, dpr, css }, grid: false });
    const cs = (n, fb) => css.getPropertyValue(n).trim() || fb;
    ctx.strokeStyle = cs("--of-border", "#444");
    ctx.lineWidth = dpr;
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      const v = Math.round((i * W) / 4) + 0.5;
      ctx.moveTo(v, 0); ctx.lineTo(v, H); ctx.moveTo(0, v); ctx.lineTo(W, v);
    }
    ctx.stroke();
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(W, 0); ctx.stroke();
    ctx.setLineDash([]);
    const f = buildCurveFloat(pts(), 256);
    const chCol = { rgb: cs("--of-text", "#fff"), red: "#ef4444", green: "#22c55e", blue: "#3b82f6" }[tab];
    ctx.strokeStyle = chCol;
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    for (let i = 0; i < 256; i++) ctx[i ? "lineTo" : "moveTo"]((i / 255) * W, (1 - f[i]) * H);
    ctx.stroke();
    pts().forEach((p, i) => {
      ctx.beginPath();
      const r = 6 * dpr; // the ends stay whole
      ctx.arc(Math.max(r, Math.min(W - r, p[0] * W)), Math.max(r, Math.min(H - r, (1 - p[1]) * H)), (i === sel ? 5 : 4) * dpr, 0, 7);
      ctx.fillStyle = i === sel ? cs("--of-accent", "#8b7cf6") : cs("--of-bg-raised", "#fff");
      ctx.fill();
      ctx.strokeStyle = chCol;
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
    });
  }
  function refresh() {
    tabs.set(tab);
    const p = pts();
    if (selected()) {
      fIn.set(Math.round(p[sel][0] * 255));
      fOut.set(Math.round(p[sel][1] * 255));
    }
    fIn.disable(!selected());
    fOut.disable(!selected());
    del.disabled = !selected() || p.length <= 2;
    reset.disabled = isIdentityCurve(p);
    cv.setAttribute("aria-description", selected() ? t("Selected point {sel} of {n}: input {input}, output {output}", { sel: sel + 1, n: p.length, input: Math.round(p[sel][0] * 255), output: Math.round(p[sel][1] * 255) }) : t("{n} points", { n: p.length }));
    paint();
  }
  const el = h("div.of-cv", tabs.el, h("div.of-cv__box", cv, readout), h("div.of-row.of-lv__nums", fIn.el, fOut.el, del, reset),
    h("div.of-row.of-lv__tools", dropper(host, "black", t("Set black point: click a shadow in the image"), pickKind("black")), dropper(host, "gray", t("Set gray point: click something that should be neutral"), pickKind("gray")), dropper(host, "white", t("Set white point: click a highlight in the image"), pickKind("white")), tone, presets.el));
  onResize(cv, () => el.isConnected && paint());
  requestAnimationFrame(refresh);
  return {
    el,
    update(p) {
      cur = { ...p };
      refresh();
    },
    refreshInput: paint,
  };
}

