// The Data panel of Layout by hand. Data merge: load a list, click fields into a text, look at records on the page,
// understand what is missing, save and reopen. Charts and tables: every kind of setting does what it says.
import { newLayout, openTab, reopen } from "./layout-lib.mjs";

const CSV = "Vorname;Firma\nAda;Alpha\nBen;\nCem;Gamma\n";
/** What the first text frame shows on the page: the runs the canvas draws. */
const shown = (j) => j.eval(async () => {
  const { getStoryLayout } = await import("/src/engine/dl.js");
  const app = window.openfini;
  const n = app.page.root.children.find((x) => x.type === "text");
  return getStoryLayout(app.doc, n).result.frames[0].lines.flatMap((l) => l.runs.map((r) => r.text)).join("");
});
const files = (j, name, text) => j.eval(async (n, s) => {
  const { platform } = await import("/src/platform/index.js");
  platform.openFiles = async () => [{ name: n, bytes: new TextEncoder().encode(s) }];
  platform.saveFile = async (o) => ((window.saved = o), { name: o.suggestedName });
}, name, text);
const merge = (j) => j.eval(() => document.querySelector(".of-merge").innerText.replace(/\s+/g, " "));

export const journeys = [{
  name: "layout-data-merge",
  options: { studio: "layout", lang: "de" },
  async run(j) {
    await newLayout(j, 1);
    await files(j, "gaeste.csv", CSV);
    await j.run("layout.dataMerge");
    await j.until(() => !!document.querySelector(".of-merge"), "the menu entry opens the panel");
    j.ok((await merge(j)).includes("Eine Vorlage, viele Exemplare"), "the panel says what it is for");
    j.ok(!(await j.eval(() => !!window.jt.dialog())), "no dialog covers the page");
    await j.click("text=Liste laden (CSV)…");
    await j.until(() => /3 Datensätze/.test(document.querySelector(".of-merge").textContent), "the list is loaded");
    await j.shot("list");

    // a field goes where the person types
    await j.key("T");
    await j.drag(await j.point(60, 80), await j.point(540, 300));
    await j.until(() => !!window.openfini.tool.pending, "the new frame waits for text");
    await j.click('.of-fieldchip[aria-label="Vorname einfügen"]');
    j.equal(await shown(j), "<<Vorname>>", "a field goes into the frame that was just drawn");
    await j.key("Home");
    await j.type("Hallo ");
    await j.key("End");
    await j.type(" von ");
    await j.click('.of-fieldchip[aria-label="Firma einfügen"]');
    j.equal(await shown(j), "Hallo <<Vorname>> von <<Firma>>", "the fields are in the text, typing goes on behind them");
    await j.key("Escape");
    await j.key("V");

    const saved = () => j.eval(() => JSON.stringify(window.openfini.doc.stories));
    const before = await saved();
    await j.click("text=Datensatz auf der Seite zeigen");
    j.equal(await shown(j), "Hallo Ada von Alpha", "the first record on the page");
    await j.click('[aria-label="Nächster Datensatz"]');
    j.equal(await shown(j), "Hallo Ben von ", "the second record");
    j.ok((await merge(j)).includes("Datensatz 2 hat keinen Wert für: Firma"), "the gap is named");
    await j.shot("record");
    j.equal(await saved(), before, "the preview does not change the document");

    // typing shows the template again
    const at = await j.point(120, 105);
    await j.click(at, { count: 2 });
    await j.until(() => !!window.openfini.textEditor, "a double-click starts typing");
    j.equal(await shown(j), "Hallo <<Vorname>> von <<Firma>>", "typing happens in the template");
    await j.key("Escape");
    await j.key("Escape");

    await reopen(j);
    await openTab(j, "data");
    await j.until(() => /gaeste\.csv/.test(document.querySelector(".of-merge")?.textContent || ""), "the list is still there after reopening");
    j.equal(await j.eval(() => document.querySelector(".of-merge__nav input").value), "2", "and the record");
    await j.click("text=Datensatz auf der Seite zeigen");
    j.equal(await shown(j), "Hallo Ben von ", "the fields are still linked");

    // a list with another column name: the error names it and offers the repair
    await files(j, "neu.csv", "Vornamen;Firma\nDora;Delta\n");
    await j.click('[aria-label="Andere Liste laden"]');
    await j.until(() => /Meintest du „Vornamen“/.test(document.querySelector(".of-merge").textContent), "the unknown field is explained");
    await j.shot("unknown");
    await j.click("text=„Vornamen“ verwenden");
    j.equal(await shown(j), "Hallo Dora von Delta", "repaired in the text");
    await j.key("Mod+Z");
    await j.key("Mod+Z");
    await j.until(() => /gaeste\.csv/.test(document.querySelector(".of-merge").textContent), "undo brings the first list back");

    await j.click("text=Als ein PDF exportieren…");
    await j.until(() => !!window.jt.dialog(), "the export asks because a value is missing");
    await j.click("text=Trotzdem exportieren", { within: "sl-dialog[open]" });
    await j.until(() => !!window.saved, "a PDF is written");
    j.equal(await j.eval(async () => {
      const { PDFDocument } = await import("pdf-lib").catch(() => ({}));
      const text = new TextDecoder("latin1").decode(window.saved.bytes);
      return PDFDocument ? (await PDFDocument.load(window.saved.bytes)).getPageCount() : (text.match(/\/Type\s*\/Page\b/g) || []).length;
    }), 3, "one page per record");
  },
}, {
  name: "layout-data-settings",
  options: { studio: "layout", lang: "en" },
  async run(j) {
    await newLayout(j, 1);
    await j.eval(() => window.jt.tool("add_chart", { type: "column", title: "Sales", data: [["", "Q1", "Q2"], ["North", 12, 15], ["South", 9, 11]], x: 40, y: 60, w: 400, h: 240 }));
    await openTab(j, "data");
    await j.until(() => !!document.querySelector(".of-data sl-select"), "the settings of the chart");
    await j.eval(() => document.querySelectorAll(".of-data details").forEach((d) => (d.open = true)));
    const chart = () => j.eval(() => window.openfini.selection[0].chart);
    const undoes = async (what) => {
      await j.key("Mod+Z");
      const c = await chart();
      j.equal([c.title, c.type, c.options.gridlines, c.options.legend], start, `${what}: one undo`);
    };
    const c0 = await chart();
    const start = [c0.title, c0.type, c0.options.gridlines, c0.options.legend];

    await j.click('.of-data input[aria-label="Title"]');
    await j.until(() => document.activeElement?.getAttribute("aria-label") === "Title", "the title can be typed");
    await j.key("Ctrl+A");
    await j.type("Turnover");
    await j.key("Enter");
    j.equal((await chart()).title, "Turnover", "the title changes");
    await j.eval(() => document.activeElement?.blur());
    await undoes("title");
    for (const [label, value, read] of [["Type", "line", (c) => c.type], ["Legend", "right", (c) => c.options.legend]]) {
      await j.eval((l, v) => {
        const s = [...document.querySelectorAll(".of-data .of-select")].find((x) => x.textContent.trim().startsWith(l)).querySelector("sl-select");
        s.value = v;
        s.dispatchEvent(new CustomEvent("sl-change", { bubbles: true }));
      }, label, value);
      j.equal(read(await chart()), value, `${label} changes`);
      await undoes(label);
    }
    await j.click("text=Gridlines");
    j.equal((await chart()).options.gridlines, false, "gridlines can be switched off");
    await j.shot("chart");
    await undoes("gridlines");

    await j.eval(() => window.jt.tool("add_table", { data: [["Region", "Q1"], ["South", 9]], x: 40, y: 400, w: 300 }));
    await j.until(() => document.querySelector(".of-data").textContent.includes("Rows grow with their text"), "the settings of the table");
    await j.click("text=Rows grow with their text");
    j.equal(await j.eval(() => window.openfini.selection[0].autoHeight), false, "the row height can be fixed");
  },
}];
