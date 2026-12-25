// Tables in a Document, used like in Word: insert, fill with Tab, select with the bars, drag borders, add and delete
// rows and columns, clear and type over cells, and always a way to write above the table.
import { installState, officeFixture } from "./lib.mjs";

const look = () => {
  const ed = window.openfini.officeUI.editor;
  const ti = ed.model.blocks.findIndex((b) => b.type === "table");
  const T = ed.model.blocks[ti];
  const el = ed.flow.querySelector(".of-oed__table");
  const r = el?.getBoundingClientRect();
  const page = ed.flow.getBoundingClientRect();
  return {
    blocks: ed.model.blocks.map((b) => b.type).join(" "),
    text: T?.rows.map((row) => row.cells.map((c) => c.blocks.map((p) => p.runs.map((x) => x.text || "").join("")).join("/")).join("|")),
    cols: T?.cols.map(Math.round),
    total: T && Math.round(T.cols.reduce((a, b) => a + b, 0)),
    room: Math.round(ed.textWidth()),
    heights: T?.rows.map((row) => row.height || 0),
    header: !!T?.rows[0].header,
    marked: ed.flow.querySelectorAll(".is-cell").length,
    bars: document.querySelectorAll(".of-tt:not([hidden]) .of-tt__seg").length,
    toolbar: !!document.querySelector(".of-tt__bar"),
    clipped: r ? r.right > page.right + 6 : null,
    edges: r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, rows: [...el.rows].map((x) => x.getBoundingClientRect().bottom), c0: el.rows[0].cells[0].getBoundingClientRect().right, c1: el.rows[0].cells[1]?.getBoundingClientRect().right } : null,
  };
};

const chartLook = async () => {
  const app = window.openfini;
  const ed = app.officeUI.editor;
  const run = ed.model.blocks.flatMap((b) => b.runs || []).find((r) => r.type === "image");
  const { rasterize } = await import("/src/ui/office/dialogs.js");
  const png = run && Object.values(await rasterize(ed.model.media))[0];
  const px = run && Object.values(await rasterize(ed.model.media, { rgba: true }))[0];
  return { type: run?.chart?.type, title: run?.chart?.title, values: run?.chart?.data.series.map((s) => s.values), png: png?.length || 0, colors: px ? new Set(new Uint32Array(px.rgba.buffer)).size : 0, nodes: app.doc.pages.reduce((n, p) => n + (JSON.stringify(p.toJSON?.() ?? p.children ?? []).match(/"chart"/g)?.length || 0), 0) };
};

export const journeys = [{
  name: "office-chart",
  options: { studio: "office", lang: "en" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    await j.eval(async () => {
      const app = window.openfini;
      const M = await import("/src/engine/office/model.js");
      const { commitOffice } = await import("/src/core/office.js");
      const t = M.createTable(3, 2, 300);
      [["Fruit", "Sold"], ["Pear", "3"], ["Apple", "20"]].forEach((r, i) => r.forEach((v, c) => (t.rows[i].cells[c].blocks = [M.para(v)])));
      commitOffice(app.doc, "Table", { ...app.doc.office.model, blocks: [t, M.para("")] });
      app.officeUI.editor.selectCells(0, 0, 0, 0, 0);
    });
    await j.run("office.insertChart");
    await j.until(() => document.querySelector(".of-ochart__preview svg"), "chart preview");
    await j.shot("chart-dialog");
    await j.click("text=Insert", { within: "sl-dialog[open]" });
    await j.until(() => document.querySelector(".of-oed__img[data-chart]"), "chart in the document");
    let v = await j.eval(chartLook);
    j.equal([v.type, v.values, v.nodes], ["column", [[3, 20]], 0], "numbers of the table at the caret, nothing on the hidden design page");
    j.ok(v.png > 2000 && v.colors > 10, `Word and PDF get a drawn picture: ${v.png} bytes, ${v.colors} colors`);
    await j.shot("chart-page");
    await j.click(".of-oed__img[data-chart]", { count: 2 });
    await j.until(() => document.querySelector(".of-ochart select"), "chart opened again");
    await j.eval(() => {
      const s = document.querySelector(".of-ochart select");
      s.value = "pie";
      s.dispatchEvent(new Event("change"));
    });
    await j.click("text=Apply", { within: "sl-dialog[open]" });
    await j.until(() => window.openfini.officeUI.editor.model.blocks.some((b) => b.runs?.some((r) => r.chart?.type === "pie")), "type changed");
    j.equal(await j.eval(() => window.openfini.commands.get("layout.insertChart").enabled(window.openfini)), false, "the page chart is not offered here");
  },
}, {
  name: "office-tables",
  options: { studio: "office", lang: "en" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    const until = async (ok, what) => {
      let v;
      for (let i = 0; i < 40; i++) {
        if (ok((v = await j.eval(look)))) return v;
        await new Promise((r) => setTimeout(r, 75));
      }
      throw new Error(`${what}: ${JSON.stringify(v)}`);
    };
    // a new table at the start of an empty document
    await j.eval(async () => {
      const app = window.openfini;
      const M = await import("/src/engine/office/model.js");
      const { commitOffice } = await import("/src/core/office.js");
      commitOffice(app.doc, "Empty", { ...app.doc.office.model, blocks: [M.para("")] });
      const ed = app.officeUI.editor;
      ed.setSelection({ anchor: { path: [0], offset: 0 }, focus: { path: [0], offset: 0 } });
      ed.focus();
      ed.insertTable(3, 3);
    });
    let v = await until((x) => x.bars === 6, "bars at the table in use");
    j.ok(v.header, "the first row is a header row");
    for (const word of ["Item", "Price", "Note", "Pear", "3", "x", "Apple", "20", "y"]) {
      await j.type(word);
      await j.key("Tab");
    }
    v = await until((x) => x.text.length === 4, "Tab in the last cell adds a row");
    j.equal(v.text.slice(0, 3), ["Item|Price|Note", "Pear|3|x", "Apple|20|y"], "typed with Tab");

    // a column: click its bar, toolbar, insert; the table stays inside the page
    await j.click('.of-tt [data-axis="col"][data-i="1"]');
    v = await until((x) => x.toolbar && x.marked === 4, "column selected");
    await j.shot("tables-column");
    await j.click('text=Insert right');
    v = await until((x) => x.cols.length === 4, "column inserted");
    j.ok(v.total <= v.room && !v.clipped, `inside the page: ${v.total} of ${v.room}`);

    // delete it again with its bar
    await j.click('.of-tt [data-axis="col"][data-i="2"]');
    await until((x) => x.toolbar, "new column selected");
    await j.click('.of-tt__bar [aria-label="Delete column"]');
    v = await until((x) => x.cols.length === 3, "column deleted");
    j.ok(v.total >= v.room - 1, "still as wide as the page");

    // move a row down
    await j.click('.of-tt [data-axis="row"][data-i="1"]');
    await until((x) => x.toolbar && x.marked === 3, "row selected");
    await j.shot("tables-row");
    await j.click('.of-tt__bar [aria-label="Move row down"]');
    v = await until((x) => x.text[1] === "Apple|20|y", "row moved");
    j.equal(v.text[2], "Pear|3|x", "the other row moved up");

    // drag a column border, then a row border: one undo step each
    const before = v;
    await j.drag({ x: v.edges.c0, y: v.edges.top + 8 }, { x: v.edges.c0 + 40, y: v.edges.top + 8 });
    v = await until((x) => x.cols[0] > before.cols[0], "column border dragged");
    j.equal(v.total, before.total, "the neighbor gave way");
    await j.run("edit.undo");
    await until((x) => x.cols[0] === before.cols[0], "one undo step for the drag");
    v = await j.eval(look);
    await j.drag({ x: v.edges.left + 30, y: v.edges.rows[1] }, { x: v.edges.left + 30, y: v.edges.rows[1] + 40 });
    v = await until((x) => x.heights[1] > 30, "row border dragged");

    // several cells: Delete empties them all, typing replaces them
    await j.eval(() => window.openfini.officeUI.editor.selectCells(0, 1, 0, 2, 1));
    await until((x) => x.marked === 4, "four cells marked");
    await j.key("Delete");
    v = await until((x) => x.text[1] === "||y", "cells emptied");
    j.equal(v.text[2], "||x", "both rows");

    // Enter at the start of the document's first table gives a line above
    j.equal(v.blocks.split(" ")[0], "table", "the table is first");
    await j.eval(() => window.openfini.officeUI.editor.setSelection({ anchor: { path: [0, 0, 0, 0], offset: 0 }, focus: { path: [0, 0, 0, 0], offset: 0 } }));
    await j.key("ArrowUp");
    await j.type("Above");
    v = await until((x) => x.blocks.startsWith("paragraph table"), "a paragraph above the table");

    // split a normal cell
    await j.eval(() => window.openfini.officeUI.editor.setSelection({ anchor: { path: [1, 1, 2, 0], offset: 0 }, focus: { path: [1, 1, 2, 0], offset: 0 } }));
    await j.run("office.splitCell");
    v = await until((x) => x.text[1] === "||y|", "cell split in two");
    await j.run("office.fitTableContent");
    v = await until((x) => x.total < x.room / 2, "fit to content");
    // exact values: both in one undo step
    const steps = () => j.eval(() => window.openfini.doc.history.index);
    const n = await steps();
    await j.run("office.tableSize");
    await j.until(() => document.activeElement?.closest?.("sl-dialog[open]") && document.activeElement.type === "number", "size dialog with the width selected");
    await j.type("30");
    await j.key("Tab");
    await j.type("20");
    await j.key("Enter");
    v = await until((x) => x.heights.includes(56.69), "row height set");
    j.ok(v.cols.includes(85), `column width set: ${v.cols}`);
    j.equal(await steps(), n + 1, "one undo step");
    // Table Styles changes the table
    await j.run("office.tableStyles");
    await j.until(() => document.querySelector("sl-dialog[open]"), "table styles");
    await j.click("text=Green", { within: "sl-dialog[open]" });
    await j.until(() => window.openfini.officeUI.editor.model.blocks.some((b) => b.design?.style === "green"), "style applied");
    await j.shot("tables-styles");
  },
}];
