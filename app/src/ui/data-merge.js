// Data Merge dialog: load a CSV file, preview records in the document, export one PDF with a copy of the
// document per record. `<<Field Name>>` markers in any text are replaced by the record's values.
import { t as tr } from "../i18n/index.js";
import { h, empty, downloadName } from "../core/util.js";
import { openDialog } from "./dialogs.js";
import { button, numField } from "./controls.js";
import { parseCSV, mergeFields, mergeText, listFields, listTextFields } from "../engine/layout/data-merge.js";
import { textOf } from "../core/text-encoding.js";
import { platform } from "../platform/index.js";
import { pdfPageLists, writePdf } from "../core/export-vector.js";

export function dataMergeDialog(app) {
  const doc = app.doc;
  const st = { table: null, index: 0, delimiter: "auto" };
  const originals = new Map(); // storyId → original story (to restore after previews/exports)
  const tableOriginals = new Map(); // table node → original cell texts (tables merge their cell text too)
  const tables = () => {
    const out = [];
    doc.walkAll((n) => {
      if (n.type === "table") out.push(n);
    }, { masters: true });
    return out;
  };

  function collectStories() {
    const ids = new Set();
    doc.walkAll((n) => void (n.type === "text" && n.storyId && ids.add(n.storyId)), { masters: true });
    return ids;
  }
  function docFields() {
    const out = new Set();
    for (const id of collectStories()) for (const f of listFields(doc.stories[id].story)) out.add(f);
    for (const t of tables()) for (const row of t.cells) for (const c of row) for (const f of listTextFields(c.v)) out.add(f);
    return [...out];
  }

  function applyRecord(rec) {
    for (const id of collectStories()) {
      const entry = doc.stories[id];
      if (!originals.has(id)) originals.set(id, entry.story);
      entry.story = mergeFields(originals.get(id), rec, { missing: "keep" });
      for (const f of doc.framesOfStory(id)) doc.touch(f);
    }
    for (const t of tables()) {
      if (!tableOriginals.has(t)) tableOriginals.set(t, t.cells.map((r) => r.map((c) => c.v)));
      const orig = tableOriginals.get(t);
      t.cells.forEach((row, r) => row.forEach((c, i) => (c.v = mergeText(orig[r][i], rec))));
      doc.touch(t);
    }
    app.requestRender();
  }
  function restore() {
    for (const [id, story] of originals) {
      if (doc.stories[id]) {
        doc.stories[id].story = story;
        for (const f of doc.framesOfStory(id)) doc.touch(f);
      }
    }
    originals.clear();
    for (const [t, texts] of tableOriginals) {
      t.cells.forEach((row, r) => row.forEach((c, i) => texts[r] && (c.v = texts[r][i])));
      doc.touch(t);
    }
    tableOriginals.clear();
    app.requestRender();
  }

  const info = h("div.of-hint");
  const fieldsBox = h("div.of-fieldchips");
  const recBox = h("div.of-form");
  const status = h("div.of-hint");

  function render() {
    empty(recBox);
    empty(fieldsBox);
    const used = docFields();
    info.textContent = used.length ? tr("The document uses {n, plural, one {# merge field} other {# merge fields}}. Type <<Field Name>> into any text to add more.", { n: used.length }) : tr("Add markers like <<First Name>> to your text first, then load a CSV file with matching column names.");
    for (const f of used) fieldsBox.append(h("span.of-fieldchip", { class: st.table && !st.table.headers.includes(f) ? "missing" : "" }, `<<${f}>>`));
    if (!st.table) return;
    const t = st.table;
    status.textContent = tr("{n, plural, one {# record} other {# records}} · columns: {headers}", { n: t.records.length, headers: t.headers.join(", ") });
    const idx = numField({ label: tr("Preview record"), value: st.index + 1, min: 1, max: Math.max(1, t.records.length), precision: 0, wide: true, onChange: (v) => {
      st.index = Math.round(v) - 1;
      applyRecord(t.records[st.index]);
    } });
    recBox.append(idx.el, h("div.of-row", button(tr("Reset preview"), restore)));
  }

  const loadBtn = button(tr("Load CSV file…"), async () => {
    const files = await platform.openFiles({ accept: [{ name: "Data files", extensions: ["csv", "tsv", "txt"] }], multiple: false });
    if (!files.length) return;
    const text = textOf(files[0].bytes);
    try {
      st.table = parseCSV(text, { delimiter: "auto" });
      st.index = 0;
      if (!st.table.records.length) throw new Error("The file has no data rows.");
      applyRecord(st.table.records[0]);
      render();
    } catch (err) {
      app.toast(err.message, "danger");
    }
  });

  async function exportAll(close) {
    if (!st.table?.records.length) return app.toast(tr("Load a CSV file first."), "warning");
    close();
    app.status(tr("Merging…"));
    try {
      const all = [];
      for (const rec of st.table.records) {
        applyRecord(rec);
        all.push(...pdfPageLists(app, doc.pages));
      }
      restore();
      const bytes = await writePdf(app, all, {});
      const r = await platform.saveFile({ suggestedName: downloadName(`${doc.name}-merged`, "pdf"), bytes, mime: "application/pdf", filters: [{ name: "PDF", extensions: ["pdf"] }] });
      if (r) app.toast(tr("Exported {n} merged copies to {name}.", { n: st.table.records.length, name: r.name }), "success");
    } catch (err) {
      restore();
      app.toast(err.message || tr("Merge export failed."), "danger", 6000);
    } finally {
      app.status("");
    }
  }

  render();
  openDialog({
    title: tr("Data Merge"),
    width: 540,
    body: h("div.of-form", info, fieldsBox, loadBtn, status, recBox),
    onClose: restore,
    buttons: [
      { label: "Close", onClick: (c) => c() },
      { label: tr("Export merged PDF"), variant: "primary", onClick: (close) => exportAll(close) },
    ],
  });
}
