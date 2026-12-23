// The app in German: texts that were English although the rest of the app was German.
import { installState } from "./lib.mjs";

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
        await window.jt.frames(4);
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
];
