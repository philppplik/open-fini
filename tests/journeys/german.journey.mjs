// The app in German: texts that were English although the rest of the app was German.
import { installState, officeFixture } from "./lib.mjs";
import { codeProject } from "./code.journey.mjs";

export const journeys = [
  {
    name: "german-import-dialogs",
    options: { studio: "vector", lang: "de" },
    async run(j) {
      await installState(j);
      const text = (name) => j.eval(async (n) => {
        const dialogs = await import("/src/ui/import-dialogs.js");
        const { ImportReport } = await import("/src/core/import-report.js");
        if (n === "pdf") void dialogs.pdfImportDialog({ name: "a.pdf", pages: 3 });
        else dialogs.showImportReport(new ImportReport("PDF", "a.pdf").kept("x").dropped("y").note("z"), window.openfini);
        for (let i = 0; i < 60 && !document.querySelector("sl-dialog[open]")?.innerText?.trim(); i++) await window.jt.frames(2);
        const dlg = document.querySelector("sl-dialog[open]");
        const out = dlg.label + " " + dlg.innerText;
        dlg.hide();
        await new Promise((r) => setTimeout(r, 400));
        return out;
      }, name);
      const pdf = await text("pdf");
      for (const s of ["PDF öffnen", "3 Seiten", "Bearbeitbare Objekte", "Seitenbilder", "Nur Text", "Abbrechen"]) j.ok(pdf.includes(s), `“${s}” in the PDF dialog`);
      const report = await text("report");
      for (const s of ["Importbericht", "1 bearbeitbar geblieben, 1 nicht importiert, 1 Hinweis", "Nicht importiert", "Bericht kopieren"]) j.ok(report.includes(s), `“${s}” in the import report`);
    },
  },
  {
    // the panel to add elements was called "Addieren" (as in arithmetic), a solid layer "Deckend" (opaque)
    name: "german-add-and-solid",
    options: { studio: "scene", lang: "de" },
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "scene");
      j.ok((await j.eval(() => document.querySelector(".of-scene-bin__adds").innerText)).includes("Farbfläche"), "the button for a solid");
      await j.eval(codeProject, { "index.html": "<!doctype html>\n<p>Hallo</p>\n" });
      await j.until(() => [...document.querySelectorAll("[role=tab]")].some((e) => e.textContent.trim() === "Hinzufügen"), "the tab to add elements");
    },
  },
];
