// Charts in the Document app. A chart is a picture in the text (SVG, drawn by the suite's chart renderer) that also
// remembers its data, so a double-click edits it. Word and LibreOffice files keep the picture, .ofini keeps both.
import { t } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import * as M from "../../engine/office/model.js";
import { tableText } from "../../engine/office/design.js";
import { addMedia } from "../../engine/office/media.js";
import { CHART_TYPES, PALETTE_IDS, chartFromPreset, dataToMatrix, matrixToData, normalizeChart } from "../../engine/layout/chart-data.js";
import { renderChart } from "../../engine/layout/chart-render.js";
import { displayListToSVG } from "../../engine/backends/svg.js";
import { parseNumber } from "../../engine/layout/format.js";
import { measurer } from "../../core/fonts.js";
import { createDataGrid } from "../data/data-grid.js";
import { openDialog } from "../dialogs.js";

/** The chart under a one-object selection: { p, path, offset, run } or null. */
export function selectedChart(ed) {
  const [a, b] = ed.range;
  const p = M.getBlock(ed.model, a.path);
  if (!p || !M.samePath(a.path, b.path) || b.offset - a.offset !== 1) return null;
  const run = M.sliceRuns(p.runs, a.offset, b.offset)[0];
  return run?.type === "image" && run.chart ? { p, path: a.path, offset: a.offset, run } : null;
}

const svgOf = (chart, w, hh) => displayListToSVG({ width: w, height: hh, items: renderChart(chart, chart.data, w, hh, measurer).items });

/** Chart data from the table at the caret, when it has numbers. */
function dataFromTable(ed) {
  const ctx = ed.tableContext();
  if (!ctx) return null;
  const rows = tableText(ctx.t);
  if (rows.length < 2 || !rows.slice(1).some((r) => r.slice(1).some((v) => Number.isFinite(parseNumber(v)) && v.trim()))) return null;
  return matrixToData(rows);
}

export function chartDialog(app, ws) {
  const ed = ws.editor;
  const old = selectedChart(ed);
  const ti = old ? -1 : (ed.tableContext()?.ti ?? -1);
  const own = old ? null : dataFromTable(ed);
  const font = ed.model.styles.Normal?.font || "Arial";
  let chart = old ? normalizeChart(old.run.chart) : chartFromPreset("grouped", { title: "", ...(own ? { data: own } : {}), options: { fontFamily: font } });
  const W = 600;
  const H = old ? Math.round((W * old.run.height) / old.run.width) : 340;

  const preview = h("div.of-ochart__preview", { role: "img", "aria-label": t("Chart preview") });
  const draw = () => {
    chart = normalizeChart(chart);
    try {
      preview.replaceChildren(document.importNode(new DOMParser().parseFromString(svgOf(chart, W, H), "image/svg+xml").documentElement, true));
    } catch {
      preview.textContent = t("Chart not available");
    }
  };
  const select = (list, value, set) => {
    const el = h("select.of-oinput", list.map(([v, label]) => h("option", { value: v, selected: v === value }, label)));
    el.addEventListener("change", () => (set(el.value), draw()));
    return el;
  };
  const field = (label, el) => h("label.of-ofield", h("span", label), el);
  const types = Object.entries(CHART_TYPES).filter(([, c]) => c.family !== "single").map(([id, c]) => [id, t(c.label)]);
  const type = select(types, chart.type, (v) => (chart.type = v));
  const colors = select(PALETTE_IDS.map((id) => [id, `${id[0].toUpperCase()}${id.slice(1)}`]), chart.options.palette, (v) => (chart.options.palette = v));
  const title = h("input.of-oinput", { type: "text", value: chart.title });
  title.addEventListener("input", () => ((chart.title = title.value), draw()));
  const labels = h("input", { type: "checkbox", checked: !!chart.options.dataLabels });
  labels.addEventListener("change", () => ((chart.options.dataLabels = labels.checked), draw()));
  const grid = createDataGrid({ matrix: dataToMatrix(chart.data), maxRows: 200, maxCols: 20, onChange: (m) => ((chart.data = matrixToData(m)), draw()) });
  draw();

  const apply = (close) => {
    const m = { ...ed.model, media: { ...ed.model.media } };
    const id = addMedia(m, { bytes: new TextEncoder().encode(svgOf(chart, W, H)), mime: "image/svg+xml", name: "chart.svg" });
    const alt = `${t(CHART_TYPES[chart.type].label)}${chart.title ? `: ${chart.title}` : ""}`;
    const def = { type: chart.type, title: chart.title, data: chart.data, options: chart.options };
    if (old) {
      const run = { ...old.run, media: id, chart: def, alt };
      const runs = [...M.sliceRuns(old.p.runs, 0, old.offset), run, ...M.sliceRuns(old.p.runs, old.offset + 1, Infinity)];
      ed.commit(M.setBlock(m, old.path, { ...old.p, runs }), { label: "Edit Chart", sel: ed.sel });
    } else {
      const width = Math.min(ed.textWidth(), W * 0.75);
      const run = { type: "image", media: id, width, height: Math.round((width * H) / W), alt, chart: def };
      if (ti >= 0) {
        // made from a table: in a paragraph of its own below it
        const blocks = m.blocks.slice();
        blocks.splice(ti + 1, 0, { ...M.para(""), runs: [run] });
        ed.commit({ ...m, blocks }, { label: "Insert Chart", sel: { path: [ti + 1], offset: 1 } });
      } else {
        const r = M.insertInline(m, ed.range[1], [run]);
        ed.commit(r.doc, { label: "Insert Chart", sel: r.pos });
      }
    }
    close();
    ed.focus();
  };
  openDialog({
    title: old ? t("Edit Chart") : t("Insert Chart"),
    body: h("div.of-oform.of-ochart",
      h("div.of-orow", field(t("Chart type"), type), field(t("Colors"), colors), field(t("Title"), title)),
      preview,
      h("label.of-orow", labels, h("span", t("Show values"))),
      grid.el,
      h("p.of-hint", own ? t("The data comes from the table at the caret.") : t("The first row names the series, the first column the categories. You can paste cells from a spreadsheet."))),
    width: 720,
    buttons: [{ label: t("Cancel"), onClick: (c) => c() }, { label: old ? t("Apply") : t("Insert"), variant: "primary", onClick: apply }],
  });
}
