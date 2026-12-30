// What is still being typed belongs to the document: saving writes it, closing asks for it, and the caret stays.
import { installState, officeFixture } from "./lib.mjs";
import { fakeDisk } from "./save.journey.mjs";

/** The text of the newest file as a reopened document holds it. */
const inFile = (j) => j.eval(async () => {
  const { loadOfini } = await import("/src/core/ofini.js");
  const doc = await loadOfini(window.disk[Object.keys(window.disk).at(-1)]);
  return JSON.stringify([doc.office?.model ?? null, doc.stories ?? null, doc.pages.map((p) => p.root.children.map((n) => n.cells ?? null))]);
});
const active = () => document.activeElement?.className || "";
const saved = () => window.openfini.doc.saved;
const steps = () => window.openfini.doc.history.index;

/** Saves the new document, so that only what is typed afterwards can make it unsaved. */
async function saveFirst(j) {
  await j.run("file.save");
  j.equal(await j.eval(saved), true, "the new document is saved");
}

/** Typing "zq7…" with the caret in `field`: the mark, Ctrl+S with the caret staying, and the question on closing. */
async function typedSavedClosed(j, field) {
  await j.type("zq7");
  j.equal(await j.eval(saved), false, "typing makes the document unsaved at once");
  j.ok(await j.eval(() => !!document.querySelector(".of-doctab.active .of-doctab__dot")), "the tab shows it");
  await j.key("Mod+S");
  await j.until(saved, "the save", 5000);
  j.ok((await inFile(j)).includes("zq7"), "the file holds what was still being typed");
  j.ok((await j.eval(active)).includes(field), `the caret stays in the field (${await j.eval(active)})`);
  await j.type("more");
  j.equal(await j.eval(saved), false, "typing on makes it unsaved again");
  await j.click(".of-doctab.active .of-doctab__close");
  await j.until(() => window.jt.dialog(), "the question about unsaved changes", 4000);
  await j.click("text=Save", { within: "sl-dialog[open]" });
  await j.until(() => !window.openfini.docs.length, "the document to close", 5000);
  j.ok((await inFile(j)).includes("zq7more"), "the file holds the rest, too");
}

const office = (kind, start, field) => ({
  name: `open-edit-${kind}`,
  options: { studio: "office" },
  async run(j) {
    await j.eval(fakeDisk);
    await installState(j);
    await j.eval(officeFixture, kind);
    await j.until((k) => window.openfini.officeUI?.kind === k, "the app", 15000, kind);
    await saveFirst(j);
    await start(j);
    await typedSavedClosed(j, field);
  },
});

export const journeys = [
  office("sheet", async (j) => {
    const r = await j.eval(() => { const b = document.querySelector(".of-sheet__grid").getBoundingClientRect(); return { x: b.left + 300, y: b.top + 300 }; });
    await j.click(r);
    await j.key("a"); // the first key opens the cell
  }, "of-sheet__editor"),
  office("slides", async (j) => {
    await j.eval(() => { const v = window.openfini.officeUI; v.editText(v.slide.elements.find((e) => typeof e.text === "string").id); });
  }, "of-sl-txt"),
  office("board", async (j) => {
    const r = await j.eval(() => { const b = document.querySelector(".of-board__stage").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height - 160 }; });
    await j.key("t");
    await j.click(r);
    await j.until(() => document.activeElement?.matches(".of-board__editor"), "the text field");
  }, "of-board__editor"),
  {
    name: "open-edit-sheet-cancel-and-bar",
    options: { studio: "office" },
    async run(j) {
      await j.eval(fakeDisk);
      await installState(j);
      await j.eval(officeFixture, "sheet");
      await j.until(() => window.openfini.officeUI?.kind === "sheet", "the app");
      await saveFirst(j);
      const n = await j.eval(steps);
      const r = await j.eval(() => { const b = document.querySelector(".of-sheet__grid").getBoundingClientRect(); return { x: b.left + 300, y: b.top + 300 }; });
      await j.click(r);
      await j.key("z");
      await j.type("q7");
      await j.key("Escape");
      j.equal(await j.eval(steps), n, "Esc gives the text up");
      j.equal(await j.eval(saved), true, "and the document is not unsaved because of it");
      // the formula bar
      await j.click(".of-tk-formula__input");
      await j.type("bar5");
      await j.key("Mod+S");
      await j.until(saved, "the save", 5000);
      j.ok((await inFile(j)).includes("bar5"), "text in the formula bar is saved");
      j.equal(await j.eval(steps), n + 1, "as one step");
    },
  },
  {
    name: "open-edit-sheet-tab-close",
    options: { studio: "office" },
    async run(j) {
      await j.eval(fakeDisk);
      await installState(j);
      await j.eval(officeFixture, "sheet");
      await j.until(() => window.openfini.officeUI?.kind === "sheet", "the app");
      await saveFirst(j);
      await j.click(await j.eval(() => { const b = document.querySelector(".of-sheet__grid").getBoundingClientRect(); return { x: b.left + 300, y: b.top + 300 }; }));
      await j.key("z");
      await j.type("q7");
      await j.click(".of-doctab.active .of-doctab__close");
      await j.until(() => window.jt.dialog(), "the question about unsaved changes", 4000);
    },
  },
  {
    name: "open-edit-formula-bar-exits",
    options: { studio: "office" },
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "sheet");
      await j.until(() => window.openfini.officeUI?.kind === "sheet", "the app");
      const r = await j.eval(() => { const b = document.querySelector(".of-sheet__grid").getBoundingClientRect(); return { x: b.left + 300, y: b.top + 200 }; });
      const cells = () => j.eval(() => Object.fromEntries(Object.entries(window.openfini.docs[0].office.model.sheets[0].cells).map(([k, c]) => [k, c.v ?? c.f])));
      const typeInBar = async (row, text) => {
        await j.click({ x: r.x, y: r.y + row * 22 });
        const a1 = await j.eval(() => window.openfini.officeUI.a1 || document.querySelector(".of-tk-formula__ref").value);
        await j.click(".of-tk-formula__input");
        await j.key("Mod+A");
        await j.type(text);
        return a1;
      };
      let a1 = await typeInBar(0, "click8");
      await j.click({ x: r.x, y: r.y + 220 });
      j.equal((await cells())[a1], "click8", "a click on another cell takes the formula bar over, into the cell it was typed for");
      j.equal(await j.eval(() => document.querySelector(".of-tk-formula__input").value), "", "the bar shows the new cell");
      a1 = await typeInBar(1, "studio8");
      await j.eval(() => window.openfini.setStudio("vector"));
      j.equal((await cells())[a1], "studio8", "switching the studio");
      await j.eval(() => window.openfini.setStudio("office"));
      await j.settle();
      a1 = await typeInBar(2, "tab8");
      await j.eval(async () => {
        const { Doc } = await import("/src/core/doc.js");
        window.openfini.openDoc(new Doc({ name: "Other", width: 100, height: 100, studio: "vector" }));
      });
      j.equal((await cells())[a1], "tab8", "a new tab");
    },
  },
  {
    name: "open-edit-commands-and-quit",
    options: { studio: "office", prefs: { labsProto: true, autosaveSeconds: 1 } },
    async run(j) {
      await installState(j);
      await j.eval(fakeDisk);
      // a command without a key or a click before it: voice, the assistant, a native menu
      await j.eval(officeFixture, "proto");
      await j.key("t");
      await j.click(await j.eval(() => {
        const p = window.openfini.protoUI.toStage(300, 200);
        const r = document.querySelector("[class*=proto][class*=stage]").getBoundingClientRect();
        return { x: r.x + p.x, y: r.y + p.y };
      }));
      await j.type("proto8");
      await j.run("file.save");
      j.ok((await inFile(j)).includes("proto8"), "Proto text is saved by the command");
      await j.eval(() => document.querySelector('.of-proto-design [data-field="x"]').focus());
      await j.key("Mod+A");
      await j.type("4321");
      await j.run("file.save");
      j.ok((await inFile(j)).includes("4321"), "a number in the Design panel, too");

      await j.eval(officeFixture, "sheet");
      await j.until(() => window.openfini.officeUI?.kind === "sheet", "the app");
      await saveFirst(j);
      await j.click(await j.eval(() => { const b = document.querySelector(".of-sheet__grid").getBoundingClientRect(); return { x: b.left + 300, y: b.top + 300 }; }));
      await j.key("z");
      await j.type("q7");
      const n = await j.eval(steps);
      await new Promise((r) => setTimeout(r, 1800)); // the autosave timer fires
      j.equal(await j.eval(steps), n, "autosave leaves the open cell alone");
      j.ok((await j.eval(active)).includes("of-sheet__editor"), "and the caret in it");
      await j.eval(() => void window.openfini.confirmQuit());
      await j.until(() => window.jt.dialog(), "the question before quitting", 4000);
      j.ok(await j.eval(() => JSON.stringify(window.openfini.doc.office.model).includes("zq7")), "quitting takes the cell over first");
    },
  },
  {
    name: "open-edit-layout-table",
    options: { studio: "layout" },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(async () => {
        const app = window.openfini;
        const { Doc } = await import("/src/core/doc.js");
        app.openDoc(new Doc({ name: "Table", width: 600, height: 400, studio: "layout" }));
        app.cv.fitPage();
        const { addTableNode } = await import("/src/core/data-nodes.js");
        const A = await import("/src/core/table-actions.js");
        const node = addTableNode(app, { x: 50, y: 50, w: 400, rows: 3, cols: 3 });
        app.setTool("table");
        A.setTableSel(app, app.selection[0] || node, 0, 0);
      });
      await j.settle();
      await saveFirst(j);
      await j.key("z");
      await j.until(() => document.activeElement?.matches(".of-celledit"), "the cell field", 5000);
      await j.type("q7");
      j.equal(await j.eval(saved), false, "unsaved while typing");
      const n = await j.eval(steps);
      await j.key("Mod+S");
      await j.until(saved, "the save", 5000);
      j.ok((await inFile(j)).includes("q7"), "the file holds the cell");
      j.equal(await j.eval(steps), n + 1, "one step");
      j.ok((await j.eval(active)).includes("of-celledit"), "the caret stays");
    },
  },
  {
    name: "open-edit-canvas-text",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(async () => {
        const { Doc } = await import("/src/core/doc.js");
        window.openfini.openDoc(new Doc({ name: "Poster", width: 600, height: 400, studio: "vector" }));
        window.openfini.cv.fitPage();
      });
      await j.settle();
      await j.key("t");
      await j.click(await j.point(200, 200));
      await j.type("zq7");
      await j.key("Mod+S");
      await j.until(saved, "the save", 5000);
      j.ok((await inFile(j)).includes("zq7"), "the file holds the text");
      await j.key("Mod+W");
      await j.until(() => !window.openfini.docs.length, "the document to close", 5000);
      await j.settle(); // an error here is in the console, and that fails the journey
    },
  },
  {
    name: "open-edit-panel-field",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(async () => {
        const { Doc } = await import("/src/core/doc.js");
        window.openfini.openDoc(new Doc({ name: "Poster", width: 600, height: 400, studio: "vector" }));
        window.openfini.cv.fitPage();
      });
      await j.settle();
      await j.key("m");
      await j.drag(await j.point(100, 100), await j.point(300, 200));
      await saveFirst(j);
      await j.click('.of-num input[aria-label="Opacity"]', { count: 3 });
      await j.type("55");
      await j.run("file.save");
      j.equal(await j.eval(() => window.openfini.selection[0].opacity), 0.55, "a number that was typed but not left is in the document");
      j.equal(await j.eval(saved), true, "and in the file");
      j.equal(await j.eval(() => document.activeElement.tagName), "INPUT", "the caret stays in the field");
    },
  },
];
