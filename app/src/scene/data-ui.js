// Scene Studio data dialog (docs/scene-studio.md ▸ Data): the table of a chart as cells to type in, to paste into, or to
// fill from a CSV file, an open spreadsheet or an address. Loaded on first use; the reading is in scene/links.js.
//   openDataDialog(ui, app, { clip, control })     refreshData(ui, app, places?) → reads linked tables again, one step
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { textOf } from "../core/text-encoding.js";
import { openDialog, confirmDialog } from "../ui/dialogs.js";
import * as M from "./model.js";
import { clipControls, setControls } from "./controls.js";
import { templateLang } from "./template-lang.js";
import { normTable, parseTable, tableText, cellNumber } from "./table.js";
import { confirmUrl, linkName, linkedTables, refreshTable, setLink, sheetTable, trusted, urlTable } from "./links.js";

const SHOWN = 200; // rows as cells; longer tables are edited in their source

export function openDataDialog(ui, app, { clip, control }) {
  const seq = ui.seq;
  const ctl = clipControls(ui.model(), seq, clip).find((c) => c.id === control);
  if (!ctl) return null;
  const de = templateLang() === "de";
  let table = ctl.value;
  let link = M.sequence(ui.model(), seq).clips[clip].links?.[control] || null;
  const status = h("p.of-scene-insp__hint", { role: "status" });
  const grid = h("div.of-scene-data__grid", { tabindex: "-1" });
  const say = (text, bad = false) => ((status.textContent = text), status.classList.toggle("is-bad", bad));
  const about = () => say(link ? t("From {source}. A change by hand cuts the link.", { source: linkName(link) }) : t("Names in the first column, numbers after it. Copied cells can be pasted into any field."));

  // the cells as they are typed; read() turns them into a table
  const rowsOf = () => [...grid.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll("input")].map((x) => x.value));
  const read = () => {
    const [cols, ...rows] = rowsOf();
    return normTable({ cols, rows: [...rows.filter((r) => r.some((c) => c.trim())).map((r) => [r[0], ...r.slice(1).map((c) => cellNumber(c, de))]), ...table.rows.slice(SHOWN)] });
  };
  const own = () => {
    if (link) (link = null), about();
  };
  const cell = (value, label, num) => h("input", { type: "text", value, "aria-label": label, ...(num ? { inputmode: "decimal", class: "is-num" } : {}) });
  const text = (v) => (v === null || v === undefined ? "" : de ? String(v).replace(".", ",") : String(v));
  function draw() {
    const n = table.cols.length;
    const line = (r, i) => h("tr", ...Array.from({ length: n }, (_, j) => h("td", cell(j ? text(r[j]) : r[0] ?? "", t("Row {r}, column {c}", { r: i + 1, c: j + 1 }), j > 0))));
    const body = table.rows.slice(0, SHOWN);
    grid.replaceChildren(h("table", h("thead", h("tr", ...table.cols.map((c, j) => h("th", cell(c, t("Name of column {c}", { c: j + 1 })))))), h("tbody", ...body.map(line), line([], body.length))));
    if (table.rows.length > SHOWN) grid.append(h("p.of-scene-insp__hint", t("{n, plural, one {# more row is not shown.} other {# more rows are not shown.}}", { n: table.rows.length - SHOWN })));
  }
  const take = (next, from = null) => {
    table = next;
    link = from;
    draw();
    about();
  };
  grid.addEventListener("input", (e) => {
    own();
    // the last row is always empty, so there is always one to write into
    const tr = e.target.closest("tr");
    if (tr.parentElement.tagName === "TBODY" && !tr.nextSibling && e.target.value) {
      const more = tr.cloneNode(true);
      for (const x of more.querySelectorAll("input")) (x.value = ""), x.removeAttribute("value");
      tr.after(more);
    }
  });
  grid.addEventListener("keydown", (e) => {
    if (!["Enter", "ArrowDown", "ArrowUp"].includes(e.key) || e.target.tagName !== "INPUT") return;
    const col = [...e.target.closest("tr").querySelectorAll("input")].indexOf(e.target);
    const all = [...grid.querySelectorAll("tr")];
    const to = all[all.indexOf(e.target.closest("tr")) + (e.key === "ArrowUp" ? -1 : 1)]?.querySelectorAll("input")[col];
    e.preventDefault();
    e.stopPropagation();
    to?.focus();
    to?.select();
  });
  grid.addEventListener("paste", (e) => {
    const src = e.clipboardData?.getData("text/plain") || "";
    if (!/[\t\n;]/.test(src.trim())) return;
    const next = parseTable(src, { loc: de ? "de" : "en" });
    if (!next) return;
    e.preventDefault();
    take(next);
  });
  const button = (label, run) => {
    const b = h("button.of-scene-insp__btn", { type: "button" }, t(label));
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        await run();
      } catch (err) {
        say(t(err.message), true);
      } finally {
        b.disabled = false;
      }
    });
    return b;
  };
  const resize = (by) => {
    const now = read() || table;
    const n = Math.max(2, Math.min(25, now.cols.length + by));
    own();
    table = { cols: Array.from({ length: n }, (_, i) => now.cols[i] ?? ""), rows: now.rows.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? null)) };
    draw();
  };
  const loc = de ? "de" : "en";
  const file = async () => {
    const [f] = await platform.openFiles({ accept: [{ description: "CSV", extensions: ["csv", "tsv", "txt", "json"] }] });
    if (!f) return;
    const { tableOf } = await import("./links.js");
    const next = tableOf(textOf(f.bytes), { loc });
    if (!next) throw new Error(N_("No table was found in this file. It should have names in the first column and numbers after it."));
    take(next);
  };
  const more = h("div.of-scene-data__more", { hidden: true });
  const panel = (...els) => {
    more.replaceChildren(...els);
    more.hidden = false;
    more.querySelector("input, select")?.focus();
  };
  const sheet = async () => {
    const docs = (app.docs || []).filter((d) => d.office?.kind === "sheet");
    if (!docs.length) throw new Error(N_("Open the spreadsheet in the Office Studio first, then choose it here."));
    const pick = h("select.of-scene-insp__sel", { "aria-label": t("Spreadsheet") }, docs.map((d) => h("option", { value: d.id }, d.name)));
    const range = h("input.of-scene-insp__text", { type: "text", placeholder: t("Range, e.g. A1:C13 (empty: everything)"), "aria-label": t("Range") });
    panel(pick, range, button(N_("Read"), async () => {
      const d = docs.find((x) => x.id === pick.value);
      const m = /^(?:'?(.+?)'?!)?(.*)$/.exec(range.value.trim());
      const r = await sheetTable(app, { doc: d.name, id: d.id, sheet: m[1] || "", range: m[2] || "" });
      take(r.table, { ...r.link, id: d.id });
      more.hidden = true;
    }));
  };
  const address = async () => {
    const url = h("input.of-scene-insp__text", { type: "url", placeholder: "https://…", value: link?.kind === "url" ? link.url : "", "aria-label": t("Address") });
    panel(url, button(N_("Read"), async () => {
      say(t("Reading…"));
      const r = await urlTable(app, url.value, { loc });
      take(r.table, r.link);
      more.hidden = true;
    }), h("p.of-scene-insp__hint", t("The app reads this address now and when you press Refresh, never by itself. The server sees your internet address. CSV and JSON work.")));
  };
  draw();
  about();
  return openDialog({
    title: N_("Chart Data"),
    width: 640,
    body: h("div.of-scene-data", h("div.of-scene-insp__btns", button(N_("CSV file…"), file), button(N_("Spreadsheet…"), sheet), button(N_("Address…"), address), h("span.of-scene-strip__grow"), button(N_("Add column"), () => resize(1)), button(N_("Remove column"), () => resize(-1))), more, grid, status),
    buttons: [
      { label: "Cancel", onClick: (close) => close() },
      {
        label: "Apply",
        variant: "primary",
        onClick: (close) => {
          const next = link ? table : read();
          if (!next) return say(t("At least one row needs a name and a number."), true);
          try {
            const m = setControls(ui.model(), seq, clip, { [control]: next });
            ui.commit("Chart Data", setLink(m, seq, clip, control, link));
            close();
          } catch (err) {
            say(t(err.message), true);
          }
        },
      },
    ],
  });
}

/** Reads linked tables again (all of the film, or `places`) and stores what changed as one step. */
export async function refreshData(ui, app, places = linkedTables(ui.model())) {
  const loc = templateLang();
  let m = ui.model();
  let n = 0;
  const failed = [];
  for (const p of places) {
    if (p.link.kind === "url" && !trusted(p.link.url)) {
      const ok = await confirmDialog({ title: N_("Read This Address?"), message: t("The film takes numbers from {address}. The server sees your internet address when the app reads it.", { address: p.link.url }), ok: "Read" });
      if (!ok) continue;
      confirmUrl(p.link.url);
    }
    try {
      const table = await refreshTable(app, p.link, { loc });
      const old = clipControls(m, p.seq, p.clip).find((c) => c.id === p.control)?.value;
      if (!old || tableText(old) === tableText(table)) continue;
      m = setControls(m, p.seq, p.clip, { [p.control]: table });
      n++;
    } catch (err) {
      failed.push(`${linkName(p.link)}: ${t(err.message)}`);
    }
  }
  if (n) ui.commit("Refresh Data", m);
  if (failed.length) app.toast(failed.join("\n"), "warning", 8000);
  else app.toast(n ? t("{n, plural, one {# table has new numbers.} other {# tables have new numbers.}}", { n }) : t("The numbers are up to date."), "success");
  return n;
}

/** Tells when an open spreadsheet has other numbers than the film; the user decides whether they are taken over. */
const told = new WeakMap(); // document → what was already said
export async function lookForNewData(ui, app) {
  const places = linkedTables(ui.model()).filter((p) => p.link.kind === "sheet" && (app.docs || []).some((d) => d.office?.kind === "sheet" && (p.link.id ? d.id === p.link.id : d.name === p.link.doc)));
  const changed = [];
  for (const p of places) {
    try {
      const old = clipControls(ui.model(), p.seq, p.clip).find((c) => c.id === p.control)?.value;
      const now = tableText(await refreshTable(app, p.link, {}));
      if (old && tableText(old) !== now) changed.push({ p, now });
    } catch {
      /* a range that is gone is reported by Refresh */
    }
  }
  const key = changed.map((c) => `${c.p.clip}${c.now}`).join();
  if (!changed.length || told.get(ui.doc) === key) return;
  told.set(ui.doc, key);
  app.toast(t("The spreadsheet has other numbers than this film."), "primary", 10000, { label: t("Take over"), run: () => refreshData(ui, app, changed.map((c) => c.p)) });
}
