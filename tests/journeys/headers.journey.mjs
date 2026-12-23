// Different first page and odd/even headers in the Document app: switched on in the dialog, shown on the right sheets,
// edited from the page itself, formatting of untouched texts kept, one undo step.
import { installState, officeFixture } from "./lib.mjs";

export const journeys = [{
  name: "headers",
  options: { studio: "office", lang: "de" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    await j.eval(async () => {
      const app = window.openfini;
      const M = await import("/src/engine/office/model.js");
      const { commitOffice } = await import("/src/core/office.js");
      const brk = { type: "pageBreak" };
      commitOffice(app.doc, "Inhalt", M.normalizeDoc({ ...app.doc.office.model, header: [M.para([{ text: "Bericht", b: true }])], footer: [M.para([{ text: "Seite " }, { type: "field", field: "page" }])], blocks: [M.para("eins"), brk, M.para("zwei"), brk, M.para("drei")] }));
      await window.jt.quiet();
    });
    const sheets = () => j.eval(() => [...document.querySelectorAll(".of-oed__sheet")].map((s) => [...s.querySelectorAll(".of-oed__hf")].map((e) => e.textContent).join(" / ")));
    const open = (on) => j.until((o) => !!document.querySelector("sl-dialog[open]") === o, `the dialog ${on ? "opens" : "closes"}`, 5000, on);
    j.equal(await sheets(), ["Bericht / Seite 1", "Bericht / Seite 2", "Bericht / Seite 3"], "before");

    await j.run("office.headerFooter");
    await open(true);
    await j.click("text=Erste Seite anders");
    await j.click("text=Gerade und ungerade Seiten unterschiedlich");
    await j.click("sl-dialog[open] textarea");
    await j.key("Ctrl+A");
    await j.type("Kapitel eins");
    await j.shot("dialog");
    await j.click("text=Anwenden", { within: "sl-dialog[open]" });
    await open(false);
    j.equal(await sheets(), ["", "Kapitel eins / Seite 2", "Bericht / Seite 3"], "own first and even pages");
    j.ok(await j.eval(() => window.openfini.doc.office.model.header[0].runs[0].b), "the untouched header keeps its bold text");

    // from the page: the tab of that page is open
    await j.eval(() => document.querySelectorAll(".of-oed__sheet")[1].querySelector(".of-oed__header").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    await open(true);
    j.equal(await j.eval(() => document.querySelector('sl-dialog[open] [role=tab][aria-selected="true"]').textContent), "Gerade Seiten", "the tab of page 2");
    await j.click("text=Abbrechen", { within: "sl-dialog[open]" });
    await open(false);
    await j.key("Mod+Z");
    j.equal(await sheets(), ["Bericht / Seite 1", "Bericht / Seite 2", "Bericht / Seite 3"], "undone in one step");
  },
}];
