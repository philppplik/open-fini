// Typing in a sheet and then doing something else: a refused word, half a formula, a click on another sheet.
import { installState, officeFixture } from "./lib.mjs";
import { fakeDisk } from "./save.journey.mjs";

const cell = (j, c, r) => j.eval(([c, r]) => {
  const v = window.openfini.officeUI;
  const b = document.querySelector(".of-sheet__grid").getBoundingClientRect();
  const q = v.cellRect(r, c);
  return { x: b.left + (q.x + q.w / 2) * v.zoom, y: b.top + (q.y + q.h / 2) * v.zoom };
}, [c, r]);
const editor = () => document.querySelector(".of-sheet__editor.is-on")?.value ?? null;
const cells = (j, i = 0) => j.eval((i) => Object.fromEntries(Object.entries(window.openfini.docs[0].office.model.sheets[i].cells).map(([k, c]) => [k, c.f !== undefined ? `=${c.f}` : c.v])), i);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function open(j) {
  await j.eval(fakeDisk);
  await installState(j);
  await j.eval(officeFixture, "sheet");
  await j.until(() => window.openfini.officeUI?.kind === "sheet", "the app");
  await j.eval(() => {
    window.told = [];
    window.openfini.on("toast", (x) => window.told.push(x.message));
  });
}
const told = (j, re) => j.eval((s) => window.told.filter((x) => new RegExp(s).test(x)).length, re.source);
async function typeCell(j, c, r, text) {
  await j.click(await cell(j, c, r));
  await j.key(text[0]);
  if (text.length > 1) await j.type(text.slice(1));
}

export const journeys = [
  {
    name: "sheet-refused-word",
    options: { studio: "office" },
    async run(j) {
      await open(j);
      await j.eval(async () => {
        const D = await import("/src/office/sheet/depth.js");
        const { commitOffice } = await import("/src/core/office.js");
        const d = window.openfini.doc;
        commitOffice(d, "Rule", D.addValidation(d.office.model, d.office.model.sheets[0].id, { range: "F2:F9", type: "list", list: ["yes", "no"] }));
      });
      await j.run("file.save");
      await typeCell(j, 5, 3, "zzz");
      await j.click(".of-doctab.active .of-doctab__close");
      await j.until(() => window.jt.dialog(), "the question about unsaved changes", 5000);
      await pause(1500);
      j.equal(await told(j, /Invalid entry/), 1, "one notice");
      j.ok(await j.eval(() => !!document.activeElement.closest("sl-dialog")), "the question keeps the focus");
      j.equal(await j.eval(editor), "zzz", "the text stays");
      await j.click("text=Cancel", { within: "sl-dialog[open]" });
      await j.until(() => !window.jt.dialog(), "the question to close");
      // the same with another window of the app
      await j.click(".of-sheet__editor");
      await j.eval(() => ((window.told = []), void window.openfini.run("help.about")));
      await j.until(() => window.jt.dialog(), "the About window", 5000);
      await pause(1500);
      j.ok((await told(j, /Invalid entry/)) <= 1, "one notice at most");
      j.ok(await j.eval(() => !!document.activeElement.closest("sl-dialog")), "About keeps the focus");
      j.equal(await j.eval(editor), "zzz", "the text still stays");
      await j.key("Escape");
      await j.until(() => !window.jt.dialog(), "About to close");
      // a click elsewhere does not move on with a refused word, and Enter says it again
      await j.click(await cell(j, 2, 12));
      j.equal(await j.eval(editor), "zzz", "a click on another cell keeps the word");
      j.ok(await j.eval(() => document.activeElement.matches(".of-sheet__editor")), "with the caret in it");
      await j.eval(() => (window.told = []));
      await j.key("Enter");
      j.equal(await told(j, /Invalid entry/), 1, "Enter says why");
      await j.key("Escape");
      j.equal(await j.eval(editor), null, "Esc gives it up");
      j.equal((await cells(j)).F4, undefined, "nothing reached the cell");
    },
  },
  {
    name: "sheet-half-formula-save",
    options: { studio: "office" },
    async run(j) {
      await open(j);
      await j.run("file.save");
      const step = () => window.openfini.doc.history.index;
      const n = await j.eval(step);
      await typeCell(j, 5, 3, "=sum(");
      await j.key("Mod+S");
      await j.until(() => window.told.some((x) => /F4 is not finished/.test(x)), "the notice", 5000);
      j.equal(await j.eval(step), n, "no undo step");
      j.equal((await cells(j)).F4, undefined, "no error in the cell");
      j.equal(await j.eval(editor), "=sum(", "the text stays");
      j.equal(await j.eval(() => window.openfini.doc.saved), false, "the document counts as unsaved");
      await j.type("1,2)");
      j.equal(await j.eval(editor), "=sum(1,2)", "typing goes on");
      await j.key("Mod+S");
      await j.until(() => window.openfini.doc.saved, "the save", 5000);
      j.equal((await cells(j)).F4, "=sum(1,2)", "the finished formula is saved");
      j.equal(await j.eval(step), n + 1, "as one step");
      await j.key("Enter");
      // leaving the cell takes it as it is, as always, so nothing typed is lost: here by closing
      await typeCell(j, 5, 6, "=1+");
      await j.click(".of-doctab.active .of-doctab__close");
      await j.until(() => window.jt.dialog(), "the question about unsaved changes", 5000);
      await j.click("text=Save", { within: "sl-dialog[open]" });
      await j.until(() => !window.openfini.docs.length, "the document to close", 5000);
      j.ok(await j.eval(async () => {
        const { loadOfini } = await import("/src/core/ofini.js");
        const doc = await loadOfini(window.disk[Object.keys(window.disk).at(-1)]);
        return doc.office.model.sheets[0].cells.F7?.f === "1+";
      }), "the file holds the text");
    },
  },
  {
    name: "sheet-tab-one-click",
    options: { studio: "office" },
    async run(j) {
      await open(j);
      await j.eval(() => window.openfini.officeUI.addSheet());
      await j.settle();
      const on = () => [...document.querySelectorAll(".of-sheet__tab")].findIndex((b) => b.getAttribute("aria-selected") === "true");
      const tab = (i) => j.eval((i) => { const r = document.querySelectorAll(".of-sheet__tab")[i].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, i);
      // a person holds the button for a moment
      const click = async (p) => {
        const m = (type, buttons) => j.s("Input.dispatchMouseEvent", { type, ...p, button: "left", buttons, clickCount: 1 });
        await m("mousePressed", 1);
        await pause(90);
        await m("mouseReleased", 0);
        await pause(200);
      };
      const last = (await j.eval(() => document.querySelectorAll(".of-sheet__tab").length)) - 1;
      await click(await tab(0));
      j.equal(await j.eval(on), 0, "the first sheet");
      await j.click(await cell(j, 5, 5));
      await j.click(".of-tk-formula__input");
      await j.type("bar1");
      await click(await tab(last));
      j.equal(await j.eval(on), last, "one click after typing in the formula bar");
      j.equal((await cells(j)).F6, "bar1", "and the text is in its cell");
      await click(await tab(0));
      await typeCell(j, 5, 7, "cell1");
      await click(await tab(last));
      j.equal(await j.eval(on), last, "one click after typing in a cell");
      j.equal((await cells(j)).F8, "cell1", "and the text is in its cell");
    },
  },
];
