// Data merge in the Data panel: load a list, click its fields into the text, look at each record on the page, export one
// PDF with a copy per record. The list and its checks: engine/layout/merge-source.js (it is saved with the document).
//   createMergeSection(app) → { el, sync() }        openMerge(app): the command "Data Merge…"
import { t } from "../../i18n/index.js";
import { h, empty, downloadName } from "../../core/util.js";
import { button, iconButton, numField, switchField, section } from "../controls.js";
import { platform } from "../../platform/index.js";
import { textOf } from "../../core/text-encoding.js";
import { addTextNode } from "../../core/text-ops.js";
import * as T from "../../engine/layout/text-model.js";
import { sourceOf, setSource, clearSource, checkMerge, showRecord, currentIndex } from "../../engine/layout/merge-source.js";

const N_ = (s) => s; // marks texts for the i18n catalog
const norm = (s) => s.trim().toLowerCase();

/** Shows the section in the Data panel, for the menu entry. */
export async function openMerge(app) {
  app.clearSelection();
  await app.dock?.showPanel("data");
  for (let i = 0; i < 40; i++) {
    const el = document.querySelector(".of-merge");
    if (el) {
      el.closest("details").open = true;
      el.scrollIntoView({ block: "start" });
      return el.querySelector("button")?.focus();
    }
    await new Promise((r) => setTimeout(r, 25)); // the panel loads on demand
  }
}

export function createMergeSection(app, { open = true } = {}) {
  const body = h("div.of-form.of-merge");
  const el = section(t("Data merge"), body, { open });
  const doc = () => app.doc;
  let key = "";

  async function load() {
    const files = await platform.openFiles({ accept: [{ name: t("Lists (CSV)"), extensions: ["csv", "tsv", "txt"] }], multiple: false });
    if (files.length) take(files[0].name, textOf(files[0].bytes));
  }
  function take(name, text) {
    try {
      setSource(doc(), { name, text });
    } catch (err) {
      app.toast(err.message, "danger", 7000);
    }
  }
  const example = () => take(t("Example list"), [[t("First name"), t("Last name"), t("City")], ["Ada", "Beispiel", "Bonn"], ["Ben", "Muster", "Wien"], ["Cem", "Probe", "Basel"]].map((r) => r.join(";")).join("\n"));

  /** Puts a field where the person types, behind the selected text, or into a new text frame. */
  function insert(name) {
    const mark = `<<${name}>>`;
    app.tool?.startPending?.(); // a frame was just drawn
    const ed = app.textEditor;
    const d = doc();
    d.mergeView?.off();
    if (ed) {
      const { story } = d.stories[ed.node.storyId];
      const at = Math.min(ed.caret, ed.anchor);
      d.setStory(ed.node.storyId, T.insertText(T.deleteRange(story, at, Math.max(ed.caret, ed.anchor)), at, mark), "Insert Field");
      ed.caret = ed.anchor = at + mark.length;
      app.emit("textcaret");
      return;
    }
    const n = app.selection.length === 1 && app.selection[0].type === "text" ? app.selection[0] : null;
    if (n) {
      const { story } = d.stories[n.storyId];
      const end = T.storyLength(story);
      const gap = end && !/\s$/.test(T.plainText(story)) ? " " : "";
      d.setStory(n.storyId, T.insertText(story, end, gap + mark), "Insert Field");
      return;
    }
    const { w, h: ph } = app.page;
    addTextNode(app, { text: mark, x: w * 0.2, y: ph * 0.4, w: w * 0.6, h: ph * 0.1, label: "Insert Field" });
  }

  /** Writes the right name into every placeholder with a wrong one. */
  function rename(from, to) {
    const d = doc();
    const re = new RegExp(`<<\\s*${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*>>`, "gi");
    d.tx("Rename Field", () => {
      for (const id of Object.keys(d.stories)) {
        let { story } = d.stories[id];
        for (let m; (m = [...T.plainText(story).matchAll(re)].at(-1)); ) {
          const attrs = T.getAttrsAt(story, m.index + 1);
          story = T.insertText(T.deleteRange(story, m.index, m.index + m[0].length), m.index, `<<${to}>>`, attrs);
          if (norm(from) === norm(to)) break;
        }
        if (story !== d.stories[id].story) d.setStory(id, story, "Rename Field");
      }
      d.walkAll((n) => {
        if (n.type !== "table" || !n.cells.some((r) => r.some((c) => re.test(c.v) || (re.lastIndex = 0)))) return;
        d.set(n, { cells: n.cells.map((r) => r.map((c) => ({ ...c, v: String(c.v).replace(re, `<<${to}>>`) }))) });
      }, { masters: true });
    });
  }

  function go(i) {
    const m = sourceOf(doc());
    m.index = Math.min(Math.max(0, i), m.rows.length - 1); // where you are in the list is not a step to undo
    if (doc().mergeView) preview(true);
    sync();
  }
  function preview(on) {
    showRecord(doc(), on ? currentIndex(sourceOf(doc())) : null, sync);
    app.requestRender();
  }

  async function exportPdf() {
    const d = doc();
    const m = sourceOf(d);
    const c = checkMerge(d);
    if (!c.used.length) return app.toast(t("No text of this document contains a field yet. Click a field to insert it."), "warning", 6000);
    if (c.unknown.length || c.empty.length) {
      const { confirmDialog } = await import("../dialogs.js");
      const lines = [
        c.unknown.length ? t("Not in the list: {fields}. These placeholders are printed as they are.", { fields: c.unknown.map((x) => `<<${x.field}>>`).join(", ") }) : "",
        c.empty.length ? t("{n, plural, one {# record has} other {# records have}} an empty value.", { n: c.empty.length }) : "",
      ];
      if (!(await confirmDialog({ title: t("Export anyway?"), message: lines.filter(Boolean).join(" "), ok: t("Export anyway") }))) return;
    }
    const before = d.mergeView ? d.mergeView.index : null;
    app.status(t("Merging…"));
    try {
      const { pdfPageLists, writePdf } = await import("../../core/export-vector.js");
      const all = [];
      m.rows.forEach((_, i) => {
        showRecord(d, i);
        all.push(...pdfPageLists(app, d.pages));
      });
      const bytes = await writePdf(app, all, {});
      const r = await platform.saveFile({ suggestedName: downloadName(`${d.name}-merged`, "pdf"), bytes, mime: "application/pdf", filters: [{ name: "PDF", extensions: ["pdf"] }] });
      if (r) app.toast(t("Exported {n} merged copies to {name}.", { n: m.rows.length, name: r.name }), "success");
    } catch (err) {
      app.toast(err.message || t("Merge export failed."), "danger", 6000);
    } finally {
      showRecord(d, before, sync);
      app.requestRender();
      app.status("");
    }
  }

  const step = (n, title, ...rest) => h("div.of-merge__step", { role: "group", "aria-label": title }, h("strong", `${n}. ${title}`), ...rest);

  function draw(m, c) {
    empty(body);
    body.append(h("p.of-hint", t("One template, many copies: name badges, certificates, invitations. Each row of your list becomes one copy of the document.")));
    if (!m) {
      body.append(step(1, t("Choose a list"), h("div.of-btnrow", button(t("Load list (CSV)…"), load, { variant: "primary" }), button(t("Try an example"), example)), h("p.of-hint", t("In Excel or Numbers, save or export the table as CSV. The first row holds the column names."))));
      if (c.used.length) body.append(h("p.of-hint", t("This document already contains fields: {fields}", { fields: c.used.map((f) => `<<${f}>>`).join(", ") })));
      return;
    }
    const used = new Set(c.used.map(norm));
    body.append(
      step(1, t("Choose a list"),
        h("div.of-merge__source", h("span", { title: m.name }, m.name || t("List")), h("span.of-hint", t("{n, plural, one {# record} other {# records}}", { n: m.rows.length })), iconButton({ icon: "arrow-repeat", label: "Load another list", onClick: load }), iconButton({ icon: "trash3", label: "Remove list", onClick: () => clearSource(doc()) })),
        h("p.of-hint", t("The list is saved in this document. Whoever gets the file can read it."))),
      step(2, t("Click a field to put it into your text"),
        h("div.of-fieldchips", m.headers.map((name) => {
          const on = used.has(norm(name));
          const b = h("button.of-fieldchip", { type: "button", title: on ? t("Used in the document. Click to insert it again.") : t("Insert this field"), "aria-label": on ? t("Insert {name}, already used", { name }) : t("Insert {name}", { name }) }, on ? "✓ " : "", name);
          b.addEventListener("pointerdown", (e) => e.preventDefault()); // the caret stays in the text
          b.addEventListener("click", () => insert(name));
          return b;
        })),
        c.unknown.map(({ field, meant }) => h("div.of-merge__problem", { role: "alert" }, h("span", meant ? t("The list has no column “{field}”. Did you mean “{meant}”?", { field, meant }) : t("The list has no column “{field}”. Change the name in the text or load another list.", { field })), meant && button(t("Use “{name}”", { name: meant }), () => rename(field, meant), { cls: "of-btn--small" })))),
      step(3, t("Look at the result"), pv.el, h("div.of-merge__nav", prev, rec.el, next), missing),
      button(t("Export as one PDF…"), exportPdf, { variant: "primary" }),
    );
  }

  const pv = switchField({ label: N_("Show a record on the page"), value: false, onChange: (v) => (preview(v), sync()) });
  const rec = numField({ label: N_("Record number"), value: 1, min: 1, precision: 0, wide: true, onChange: (v) => go(Math.round(v) - 1) });
  const prev = iconButton({ icon: "chevron-left", label: "Previous record", onClick: () => go(currentIndex(sourceOf(doc())) - 1) });
  const next = iconButton({ icon: "chevron-right", label: "Next record", onClick: () => go(currentIndex(sourceOf(doc())) + 1) });
  const missing = h("div.of-merge__problem", { role: "status" });

  function sync() {
    const d = doc();
    if (!d) return;
    const m = sourceOf(d);
    const c = checkMerge(d);
    if (d.mergeView && !m) preview(false); // the list was removed or undone
    const k = JSON.stringify([d.id, m?.name, m?.rows.length, m?.headers, c.used, c.unknown]);
    if (k !== key || !body.childNodes.length) {
      key = k;
      if (d.mergeView && m) preview(true); // another list, or other fields
      draw(m, c);
    }
    if (!m) return;
    const i = currentIndex(m);
    pv.set(!!d.mergeView);
    rec.set(i + 1);
    prev.disabled = i <= 0;
    next.disabled = i >= m.rows.length - 1;
    empty(missing);
    const here = c.empty.find((x) => x.record === i);
    if (here) missing.append(h("span", t("Record {n} has no value for: {fields}. That place stays empty.", { n: i + 1, fields: here.fields.join(", ") })));
    const other = c.empty.find((x) => x.record > i) || c.empty.find((x) => x.record < i);
    if (other) missing.append(button(t("Next gap: record {n}", { n: other.record + 1 }), () => go(other.record), { cls: "of-btn--small" }));
    missing.hidden = !missing.childNodes.length;
  }
  return { el, sync };
}
