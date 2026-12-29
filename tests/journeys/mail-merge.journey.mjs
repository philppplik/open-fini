// Mail merge in the Document app: data from an open spreadsheet, fields put in with the bar, preview of each letter,
// all letters as a new document and as one PDF.
import { installState, officeFixture } from "./lib.mjs";
import { unreadable } from "./appearance.journey.mjs";

export const journeys = [{
  name: "mail-merge",
  options: { studio: "office", lang: "de" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    await j.eval(async () => {
      const letter = window.openfini.doc;
      const { createOfficeDocument } = await import("/src/ui/office/open.js");
      const SM = await import("/src/office/sheet/model.js");
      const d = await createOfficeDocument(window.openfini, "sheet", { title: "Adressen" });
      let m = SM.normalizeWorkbook(d.office.model);
      for (const [k, v] of Object.entries({ A1: "Vorname", B1: "Name", C1: "Ort", A2: "Ada", B2: "Lovelace", C2: "London", A3: "Bo", B3: "Li" })) m = SM.inputCell(m, m.sheets[0].id, k, v);
      const { commitOffice } = await import("/src/core/office.js");
      commitOffice(d, "Daten", m);
      await window.jt.quiet();
      window.openfini.activateDoc(letter);
      for (let i = 0; i < 100 && window.openfini.officeUI?.doc !== letter; i++) await new Promise((r) => setTimeout(r, 50));
      await window.jt.quiet();
    });
    const id = await j.eval(async () => {
      const app = window.openfini;
      const M = await import("/src/engine/office/model.js");
      const { commitOffice } = await import("/src/core/office.js");
      commitOffice(app.doc, "Inhalt", M.normalizeDoc({ ...app.doc.office.model, blocks: [M.para([{ text: "Hallo ", b: true }]), M.para("«Ort»"), M.para("Ende")] }));
      app.officeUI.editor.setSelection({ anchor: { path: [0], offset: 6 }, focus: { path: [0], offset: 6 } });
      await window.jt.quiet();
      return app.doc.id;
    });
    const text = () => j.eval(() => [...document.querySelectorAll(".of-oed__flow [data-p]")].map((e) => e.textContent));
    const pick = (label, value) => j.eval(async (l, v) => {
      const s = document.querySelector(`.of-omerge select[aria-label="${l}"]`);
      s.value = [...s.options].find((o) => o.textContent === v).value;
      s.dispatchEvent(new Event("change"));
      await window.jt.quiet();
    }, label, value);

    await j.run("office.mailMerge");
    await j.until(() => !!document.querySelector(".of-omerge"), "the bar opens");
    await pick("Daten für die Briefe", "Adressen");
    await j.until(() => !document.querySelector('.of-omerge select[aria-label="Feld einfügen"]').disabled, "the data is read");
    await pick("Feld einfügen", "Vorname");
    await j.type("!");
    j.equal(await text(), ["Hallo «Vorname»!", "«Ort»", "Ende"], "field in the text");
    await j.shot("bar");
    await j.click("text=Vorschau", { within: ".of-omerge" });
    await j.until(() => /Hallo Ada!/.test(document.querySelector(".of-oed__flow").textContent), "the first letter");
    j.equal(await text(), ["Hallo Ada!", "London", "Ende"], "letter 1");
    await j.click('.of-omerge [aria-label="Nächster Brief"]');
    j.equal(await text(), ["Hallo Bo!", "Ende"], "letter 2 without the empty line");
    await j.shot("preview");
    await j.click("text=Vorschau", { within: ".of-omerge" });
    j.equal(await text(), ["Hallo «Vorname»!", "«Ort»", "Ende"], "the document is unchanged");

    const finish = async (kind) => {
      await j.click("text=Fertigstellen…", { within: ".of-omerge" });
      await j.until(() => !!document.querySelector("sl-dialog[open]"), "the dialog opens");
      await j.eval((k) => {
        const s = document.querySelector("sl-dialog[open] select");
        s.value = k;
        s.dispatchEvent(new Event("change"));
      }, kind);
    };
    await j.eval(async () => {
      const { platform } = await import("/src/platform/index.js");
      platform.saveFile = async (o) => ((window.saved = { name: o.suggestedName, head: new TextDecoder("latin1").decode(o.bytes.slice(0, 5)), pages: (new TextDecoder("latin1").decode(o.bytes).match(/\/Type\s*\/Page\b/g) || []).length }), { name: o.suggestedName });
    });
    await finish("pdf");
    await j.shot("finish");
    await j.click("text=Erstellen", { within: "sl-dialog[open]" });
    await j.until(() => window.saved, "the PDF is written");
    const saved = await j.eval(() => window.saved);
    j.equal([saved.head, saved.pages], ["%PDF-", 2], "one PDF with two letters");
    await j.until(() => !document.querySelector("sl-dialog[open]"), "the dialog closes");
    await finish("doc");
    await j.click("text=Erstellen", { within: "sl-dialog[open]" });
    await j.until((d) => window.openfini.doc.id !== d && window.openfini.officeUI?.prj === window.openfini.doc.office, "the letters open", 8000, id);
    j.equal(await text(), ["Hallo Ada!", "London", "Ende", "Hallo Bo!", "Ende"], "all letters in one document");
  },
}, ...["light", "dark"].map((theme) => ({
  // data from a file of an older German Windows program, one file per letter in a ZIP, readable in both modes
  name: `mail-merge-files-${theme}`,
  options: { studio: "office", lang: "de", theme },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    await j.eval(async () => {
      const app = window.openfini;
      const M = await import("/src/engine/office/model.js");
      const { commitOffice } = await import("/src/core/office.js");
      commitOffice(app.doc, "Inhalt", M.normalizeDoc({ ...app.doc.office.model, blocks: [M.para("Hallo «Name» aus «PLZ» «Land»")], mergeFields: ["Land"] }));
      const { platform } = await import("/src/platform/index.js");
      window.picked = [];
      platform.openFiles = async () => window.picked;
      platform.saveFile = async (o) => ((window.saved = o), { name: o.suggestedName });
      await window.jt.quiet();
    });
    await j.run("office.mailMerge");
    await j.until(() => !!document.querySelector(".of-omerge"), "the bar opens");
    const choose = () => j.eval(async () => {
      const s = document.querySelector(".of-omerge select");
      s.value = "file";
      s.dispatchEvent(new Event("change"));
      await window.jt.quiet();
      return s.selectedOptions[0].textContent;
    });
    j.equal(await choose(), "Daten wählen…", "a cancelled file dialog changes nothing");
    await j.eval(() => {
      const csv = "Name;PLZ\r\nMüller;01067\r\nMüller;80331\r\nA/B: Größe?;12345\r\n;10115\r\n";
      window.picked = [{ name: "Adressen.csv", bytes: Uint8Array.from(csv, (c) => c.charCodeAt(0)) }];
    });
    await choose();
    await j.until(() => /4 Briefe/.test(document.querySelector(".of-omerge").textContent), "four letters");
    j.ok(await j.eval(() => document.querySelector(".of-omerge__hint").textContent.includes("«Land»")), "the field without data is named");
    j.equal(await j.eval(unreadable), [], "unreadable in the bar");
    await j.shot("bar");
    for (const [kind, ext] of [["pdfs", "pdf"], ["docx", "docx"]]) {
      await j.click("text=Fertigstellen…", { within: ".of-omerge" });
      await j.until(() => !!document.querySelector("sl-dialog[open]"), "the dialog opens");
      await j.eval((k) => {
        const s = document.querySelector("sl-dialog[open] select");
        s.value = k;
        s.dispatchEvent(new Event("change"));
        window.saved = null;
      }, kind);
      j.equal(await j.eval(unreadable), [], "unreadable in the dialog");
      await j.shot(kind);
      await j.click("text=Erstellen", { within: "sl-dialog[open]" });
      await j.until(() => window.saved, "the ZIP is written");
      const zip = await j.eval(async () => {
        const { unzipSync } = await import("/vendor/fflate/fflate.js");
        const files = unzipSync(window.saved.bytes);
        const docx = Object.keys(files).find((n) => n.endsWith("Müller.docx"));
        return { name: window.saved.suggestedName, names: Object.keys(files), text: docx ? new DOMParser().parseFromString(new TextDecoder().decode(unzipSync(files[docx])["word/document.xml"]), "text/xml").documentElement.textContent : null };
      });
      j.ok(zip.name.endsWith(".zip"), zip.name);
      j.equal(zip.names.slice(0, 3), [`Müller.${ext}`, `Müller 2.${ext}`, `A B Größe.${ext}`], "one file per letter");
      j.equal(zip.names.length, 4, "also for the row without a name");
      if (ext === "docx") j.ok(zip.text.includes("Hallo Müller aus 01067"), `postal code and umlauts are right (${zip.text})`);
      await j.until(() => !document.querySelector("sl-dialog[open]"), "the dialog closes");
    }
  },
}))];
