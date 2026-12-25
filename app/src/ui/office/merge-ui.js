// Mail merge in the Document app: a bar above the page (data, fields, preview) and the Finish dialog. Loaded on first
// use by office.mailMerge (commands/office.js). The logic is in engine/office/merge.js.
//
// The data (addresses, names) stays outside the document: it is chosen per session and never saved in the .ofini file
// or sent to people the document is shared with. Open spreadsheets are read again for every preview and output.
//
// Public API
//   toggleMergeBar(app, ws)
//   sheetTable(doc, sheet?) → { name, headers, records }     an open spreadsheet as merge data (also for Vibe)
//   lettersDocument(app, ws, docs, name)                      opens all letters as one new document
import { t } from "../../i18n/index.js";
import { downloadName, h } from "../../core/util.js";
import * as M from "../../engine/office/model.js";
import * as G from "../../engine/office/merge.js";
import { iconButton } from "../controls.js";
import { openDialog } from "../dialogs.js";

const FILES = ["xlsx", "xlsm", "ods", "csv", "tsv"];

async function readWorkbook(model, calc, sheet) {
  const [SM, R, N] = await Promise.all([import("../../office/sheet/model.js"), import("../../office/sheet/render.js"), import("../../office/sheet/notation.js")]);
  const sh = (sheet && SM.sheetById(model, sheet)) || SM.activeSheet(model);
  const g = SM.usedRange(sh);
  const rows = [];
  const loc = N.notation();
  // what the cells show: dates, currencies and postal codes as formatted in the sheet
  for (let r = g ? g.r0 : 0; g && r <= Math.min(g.r1, g.r0 + 20000); r++) {
    const row = [];
    for (let c = g.c0; c <= Math.min(g.c1, g.c0 + 299); c++) row.push(R.cellLook(sh, calc, r, c, null, loc).text);
    rows.push(row);
  }
  return { sheet: sh.name, ...G.tableFrom(rows) };
}

export async function sheetTable(doc, sheet = null) {
  const { ensureModel, calcFor } = await import("../../office/sheet/app.js");
  const res = await readWorkbook(ensureModel(doc.office), calcFor(doc), sheet);
  return { name: doc.name, ...res };
}

async function fileTable(file) {
  const [{ default: impl }, { createCalc }, { normalizeWorkbook }] = await Promise.all([import("../../office/sheet/app.js"), import("../../office/sheet/formula.js"), import("../../office/sheet/model.js")]);
  const { model } = await impl.open(file.bytes, file.name, {});
  const wb = normalizeWorkbook(model);
  return { name: file.name, ...(await readWorkbook(wb, createCalc(wb), null)) };
}

export function lettersDocument(app, ws, docs, name) {
  return Promise.all([import("./open.js"), import("../../engine/office/pdf.js")]).then(([o, P]) => o.openOfficeModel(app, G.combineDocs(docs, (d) => P.pagesFor(d).pageOf), { name, saved: false }));
}

export function toggleMergeBar(app, ws) {
  if (ws.merge) return ws.merge.close();
  ws.merge = createBar(app, ws);
  ws.main.prepend(ws.merge.el);
  ws.editor.relayout();
}

function createBar(app, ws) {
  const ed = ws.editor;
  let data = null; // { name, headers, records, reload? }
  let at = 0;
  const source = h("select.of-oinput.of-omerge__data", { "aria-label": t("Data for the letters") });
  const field = h("select.of-oinput", { "aria-label": t("Insert field") });
  const show = h("button.of-btn.of-btn--default", { type: "button", "aria-pressed": "false" }, t("Preview"));
  const prev = iconButton({ icon: "chevron-left", label: "Previous letter", onClick: () => go(-1) });
  const next = iconButton({ icon: "chevron-right", label: "Next letter", onClick: () => go(1) });
  const count = h("span.of-ofind__count", { role: "status", "aria-live": "polite" });
  const finish = h("button.of-btn.of-btn--primary", { type: "button" }, t("Finish…"));
  const hint = h("p.of-hint.of-omerge__hint", { role: "status" });
  const el = h("div.of-ofind.of-omerge", { role: "group", "aria-label": t("Mail Merge") },
    h("div.of-ofind__row", h("strong", t("Mail Merge")), source, field, show, prev, count, next, finish, h("span.of-omerge__space"), iconButton({ icon: "x-lg", label: "Close", onClick: () => close() })), hint);

  const sheets = () => app.docs.filter((d) => d.office?.kind === "sheet");
  const fillSources = () => {
    source.replaceChildren(h("option", { value: "" }, t("Choose data…")),
      ...(data?.file ? [h("option", { value: "current" }, data.name)] : []),
      ...sheets().map((d) => h("option", { value: d.id }, d.name)),
      h("option", { value: "file" }, t("From a file…")));
    source.value = !data ? "" : data.file ? "current" : data.id;
  };
  const missing = () => (data ? G.fieldsIn(ws.prj.model).filter((n) => G.matchField(data.headers, n) < 0) : []);
  const update = () => {
    const n = data?.records.length || 0;
    at = Math.max(0, Math.min(at, n - 1));
    const on = !!ed.preview;
    field.replaceChildren(h("option", { value: "" }, t("Insert field…")), ...(data?.headers || []).map((x) => h("option", { value: x }, x)));
    field.disabled = !n || on;
    show.disabled = finish.disabled = !n;
    show.setAttribute("aria-pressed", String(on));
    show.classList.toggle("active", on);
    prev.hidden = next.hidden = !on;
    prev.disabled = at === 0;
    next.disabled = at >= n - 1;
    count.textContent = on ? t("{n} of {total}", { n: at + 1, total: n }) : n ? t("{n, plural, one {# letter} other {# letters}}", { n }) : "";
    const lost = missing();
    hint.classList.toggle("is-warning", !!lost.length);
    hint.textContent = !data ? t("Choose a spreadsheet or CSV file. Its first row names the fields, every other row becomes a letter.")
      : !n ? t("“{name}” has no rows below the first one.", { name: data.name })
      : lost.length ? t("Not in the data: {fields}. Change these fields or add the columns.", { fields: lost.map(G.fieldMark).join(", ") })
      : !G.fieldsIn(ws.prj.model, data.headers).length ? t("Put the cursor where a value belongs and pick a field.") : "";
    hint.hidden = !hint.textContent;
  };
  const refresh = async () => {
    if (data?.reload) data = { ...data, ...(await data.reload()) };
  };
  const use = (d) => {
    data = d;
    at = 0;
    // fields typed by hand before the data was chosen become real fields
    const m = ws.prj.model;
    const typed = G.addFields(m, G.fieldsIn(m, data.headers));
    if (typed !== m) ed.commit(typed, { label: "Mail Merge", sel: ed.sel });
  };
  source.addEventListener("change", async () => {
    const v = source.value;
    preview(false);
    try {
      if (v === "file") {
        const { platform } = await import("../../platform/index.js");
        const [f] = await platform.openFiles({ accept: [{ name: t("Spreadsheets and CSV"), extensions: FILES }] });
        if (f) use({ ...(await fileTable(f)), file: true });
      } else if (v && v !== "current") {
        const d = app.docs.find((x) => String(x.id) === v);
        const reload = () => sheetTable(d);
        use({ ...(await reload()), id: v, reload });
      } else if (!v) data = null;
    } catch (err) {
      app.toast(t("The data could not be read: {message}", { message: err?.message || String(err) }), "danger");
    }
    fillSources();
    update();
  });
  source.addEventListener("pointerdown", fillSources);
  field.addEventListener("change", () => {
    const name = field.value;
    field.value = "";
    if (!name) return;
    ed.insertMergeField(name);
    ed.focus();
  });
  function preview(on) {
    ed.setPreview(on && data?.records.length ? (m) => G.mergeDoc(m, data.headers, data.records[at]) : null);
  }
  const go = (d) => {
    at += d;
    preview(true);
    update();
  };
  show.addEventListener("click", async () => {
    const on = !ed.preview;
    if (on) await refresh();
    preview(on);
    update();
  });
  finish.addEventListener("click", async () => {
    await refresh();
    update();
    if (data?.records.length) finishDialog(app, ws, data, missing());
  });
  const off = ed.on((kind) => kind === "model" && update());
  const close = () => {
    off();
    ed.setPreview(null);
    el.remove();
    ws.merge = null;
    ed.relayout();
    ed.focus();
  };
  el.addEventListener("keydown", (e) => e.key === "Escape" && (e.stopPropagation(), close()));
  fillSources();
  update();
  return { el, close };
}

function finishDialog(app, ws, data, missing) {
  const n = data.records.length;
  const f = (label, input) => h("label.of-ofield", h("span", label), input);
  const select = (list, props = {}) => h("select.of-oinput", props, list.map(([v, label]) => h("option", { value: v }, t(label))));
  const out = select([["pdf", t("One PDF, ready to print")], ["doc", t("One new document to edit")], ["pdfs", t("A PDF for each letter (ZIP)")], ["docx", t("A Word document for each letter (ZIP)")]]);
  const from = h("input.of-oinput", { type: "number", min: 1, max: n, value: 1 });
  const to = h("input.of-oinput", { type: "number", min: 1, max: n, value: n });
  const by = select(data.headers.map((x) => [x, x]));
  const byRow = f(t("Name the files by"), by);
  const info = h("p.of-hint");
  const m = ws.prj.model;
  const update = () => {
    byRow.hidden = out.value !== "pdfs" && out.value !== "docx";
    // one document has one header for all letters
    const header = M.HF_KEYS.some((k) => m[k]?.length && G.fieldsIn({ blocks: m[k], footnotes: {} }, m.mergeFields).length);
    info.textContent = out.value === "doc" && header ? t("The header and footer of the first letter appear on all pages. Choose PDF to give each letter its own.") : "";
    info.hidden = !info.textContent;
  };
  out.addEventListener("change", update);
  update();
  openDialog({
    title: t("Finish Mail Merge"),
    body: h("div.of-oform", missing.length ? h("p.of-hint.is-warning", t("Not in the data: {fields}. Change these fields or add the columns.", { fields: missing.map(G.fieldMark).join(", ") })) : null,
      f(t("Result"), out), h("div.of-orow", f(t("From letter"), from), f(t("To letter"), to)), byRow, info),
    width: 480,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      {
        label: t("Create"),
        variant: "primary",
        onClick: async (c) => {
          const a = Math.max(1, Math.min(n, Math.round(Number(from.value)) || 1));
          const b = Math.max(a, Math.min(n, Math.round(Number(to.value)) || n));
          c();
          try {
            await produce(app, ws, data, data.records.slice(a - 1, b), out.value, by.value);
          } catch (err) {
            console.error(err);
            app.toast(t("The letters could not be created: {message}", { message: err?.message || String(err) }), "danger");
          } finally {
            app.status("");
          }
        },
      },
    ],
  });
}

async function produce(app, ws, data, records, kind, by) {
  const base = String(ws.doc.name || t("Letters")).replace(/\.[a-z0-9]{2,5}$/i, "");
  const model = ws.prj.model;
  let seen = 0;
  const each = async (fn) => {
    const list = [];
    for (const [i, r] of records.entries()) {
      // the window stays responsive with hundreds of letters
      if (performance.now() - seen > 60) {
        app.status(t("Creating letter {n} of {total}…", { n: i + 1, total: records.length }));
        await new Promise((res) => setTimeout(res));
        seen = performance.now();
      }
      list.push(await fn(G.mergeDoc(model, data.headers, r), r, i));
    }
    return list;
  };
  if (kind === "doc") return void (await lettersDocument(app, ws, await each((d) => d), t("{name} (letters)", { name: base })));
  const { platform } = await import("../../platform/index.js");
  const { rasterize } = await import("./dialogs.js");
  const P = await import("../../engine/office/pdf.js");
  const images = kind === "docx" ? null : await rasterize(model.media, { rgba: true });
  let file;
  if (kind === "pdf") file = { bytes: P.exportPdfs(await each((d) => d), { images, title: base }), ext: "pdf", mime: "application/pdf", label: "PDF" };
  else {
    const ext = kind === "docx" ? "docx" : "pdf";
    const col = G.matchField(data.headers, by);
    const names = new Set();
    const { default: impl } = ext === "docx" ? await import("../../office/document/app.js") : {};
    const files = await each(async (d, r, i) => {
      const own = String(r[col] || "").replace(/[\u0000-\u001f\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim().slice(0, 80) || `${base} ${i + 1}`;
      let name = own;
      for (let k = 2; names.has(name.toLowerCase()); k++) name = `${own} ${k}`;
      names.add(name.toLowerCase());
      return [`${name}.${ext}`, ext === "pdf" ? P.exportPdf(d, { images, title: name }) : (await impl.save(d, "docx", { title: name })).bytes];
    });
    const { writeZip } = await import("../../engine/office/zip.js");
    file = { bytes: writeZip(files), ext: "zip", mime: "application/zip", label: "ZIP" };
  }
  const res = await platform.saveFile({ suggestedName: downloadName(base, file.ext), bytes: file.bytes, mime: file.mime, filters: [{ name: file.label, extensions: [file.ext] }] });
  if (res) app.toast(t("Exported {name}.", { name: res.name }), "success");
}
