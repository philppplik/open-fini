// Captions and cross-references in the Document app: inserted through the dialogs with the keyboard, they renumber when
// something is added in front, survive a round trip through Word and OpenDocument files, and show their page.
import { installState, officeFixture } from "./lib.mjs";

async function prepare() {
  const app = window.openfini;
  const M = await import("/src/engine/office/model.js");
  const { commitOffice } = await import("/src/core/office.js");
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const model = M.normalizeDoc({ ...app.doc.office.model, media: { p: { mime: "image/png", bytes: png } }, blocks: [
    M.heading(1, "Vorgehen"), M.para("Wie in "), M.para([{ type: "image", media: "p", width: 120, height: 60 }]), M.createTable(2, 2), M.para(""),
    { type: "pageBreak" }, M.heading(1, "Ergebnis"), M.para("Ende"),
  ] });
  commitOffice(app.doc, "Inhalt", model);
  await window.jt.quiet();
}
const look = () => ({
  text: [...document.querySelectorAll(".of-oed__flow [data-bi]")].filter((e) => e.dataset.p !== undefined).map((e) => e.textContent),
  dialog: document.querySelector("sl-dialog[open]")?.label || "",
});
const caret = (j, path, offset) => j.eval((p, o) => window.openfini.officeUI.editor.setSelection({ anchor: { path: p, offset: o }, focus: { path: p, offset: o } }), path, offset);

export const journeys = [{
  name: "references",
  options: { studio: "office", lang: "de" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    await j.eval(prepare);
    const text = async () => (await j.eval(look)).text;
    const dialog = (on) => j.until((o) => !!document.querySelector("sl-dialog[open]") === o && (!o || document.activeElement?.matches?.("sl-dialog input")), `the dialog ${on ? "opens" : "closes"}`, 5000, on);

    await caret(j, [2], 1);
    await j.run("office.insertCaption");
    await dialog(true);
    await j.type("Der Aufbau");
    await j.shot("caption");
    await j.key("Enter");
    await dialog(false);
    j.equal((await text())[3], "Abbildung 1: Der Aufbau", "caption below the picture");
    await caret(j, [4, 0, 0, 0], 0);
    await j.run("office.insertCaption");
    await dialog(true);
    await j.type("Werte");
    await j.key("Enter");
    await dialog(false);
    j.equal((await text())[4], "Tabelle 1: Werte", "caption above the table");

    // found by typing, inserted with Enter
    await caret(j, [1], 7);
    await j.run("office.insertCrossReference");
    await dialog(true);
    await j.type("aufbau");
    await j.shot("reference");
    await j.key("Enter");
    await dialog(false);
    j.equal((await text())[1], "Wie in Abbildung 1", "reference");
    await j.type(" auf Seite ");
    await j.eval(() => window.openfini.officeUI.editor.insertReference([window.openfini.doc.office.model.blocks.findLastIndex((b) => b.style === "Heading1")], "page"));
    j.equal((await text())[1], "Wie in Abbildung 1 auf Seite 2", "page reference");
    await j.shot("document");

    // a new figure in front renumbers everything; undo takes it back
    await caret(j, [0], 0);
    await j.run("office.insertCaption");
    await dialog(true);
    await j.type("Neu");
    await j.key("Enter");
    await dialog(false);
    j.equal((await text()).slice(0, 3), ["Vorgehen", "Abbildung 1: Neu", "Wie in Abbildung 2 auf Seite 2"], "renumbered");
    await j.key("Mod+Z");
    j.equal((await text())[1], "Wie in Abbildung 1 auf Seite 2", "undone");

    // double-click changes the reference
    await j.click(".of-oed__ref", { count: 2 });
    await dialog(true);
    await j.eval(() => { const s = document.querySelector("sl-dialog[open] .of-orow select"); s.value = "number"; s.dispatchEvent(new Event("input", { bubbles: true })); });
    await j.key("Enter");
    await dialog(false);
    j.equal((await text())[1], "Wie in 1 auf Seite 2", "changed to the number");

    for (const fmt of ["docx", "odt"]) {
      await j.eval(async (f) => {
        const app = window.openfini;
        const { renderOfficeFile } = await import("/src/office/services/export.js");
        const { openOfficeFile } = await import("/src/ui/office/open.js");
        const out = await renderOfficeFile(app.doc, f);
        await openOfficeFile(app, { name: `back.${f}`, bytes: out.bytes });
      }, fmt);
      await j.until((f) => window.openfini.doc.name === "back" && document.querySelectorAll(".of-oed__ref").length === 2, `the ${fmt} file`, 8000, fmt);
      j.equal((await text())[1], "Wie in 1 auf Seite 2", `${fmt} keeps the references`);
    }
  },
}];
