// Saving and reopening: nothing a person typed may get lost between the keyboard, the file and the next start.
import { installState, pageDesignFixture } from "./lib.mjs";

/** Replaces the browser's file dialogs with an in-memory folder: window.disk (name → bytes), window.saveDialogs. */
export const fakeDisk = () => {
  window.disk = {};
  window.saveDialogs = 0;
  window.diskDelay = 0;
  window.fileHandle = (name) => ({
    name,
    getFile: async () => new File([window.disk[name]], name),
    createWritable: async () => {
      let data = null;
      window.writing = true;
      return { write: async (b) => (data = b), close: async () => { await new Promise((r) => setTimeout(r, window.diskDelay)); window.disk[name] = new Uint8Array(await new Blob([data]).arrayBuffer()); } };
    },
  });
  window.showSaveFilePicker = async ({ suggestedName }) => (window.saveDialogs++, window.fileHandle(suggestedName));
  window.diskText = (name) => new TextDecoder().decode(window.disk[name]);
};

export const journeys = [
  {
    name: "save-text-while-typing",
    options: { studio: "code" },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(async () => {
        window.disk["notes.md"] = new TextEncoder().encode("one\r\ntwo\r\n");
        await window.openfini.openFile({ name: "notes.md", bytes: window.disk["notes.md"], mime: "text/markdown", handle: window.fileHandle("notes.md") });
      });
      await j.until(() => window.openfini.doc?.web && window.openfini.codeUI?.built, "the editor");
      // the disk is slow, and the person goes on typing while it writes
      const saved = await j.eval(async () => {
        const app = window.openfini;
        window.diskDelay = 300;
        const web = app.doc.web;
        const path = [...web.files.keys()][0];
        web.setText(path, "one\ntwo\nthree\n", "editor", "user");
        const p = app.run("file.save");
        while (!window.writing) await new Promise((r) => setTimeout(r, 5));
        web.setText(path, "one\ntwo\nthree\nfour\n", "editor", "user");
        await p;
        return app.doc.saved;
      });
      j.equal(saved, false, "a document edited during the save is still unsaved");
      j.equal(await j.eval(() => window.diskText("notes.md")), "one\r\ntwo\r\nthree\r\n", "the file has the text from the start of the save, with its line endings");
      await j.run("file.save");
      j.equal(await j.eval(() => window.diskText("notes.md")), "one\r\ntwo\r\nthree\r\nfour\r\n", "the next save writes what was typed in between");
      j.equal(await j.eval(() => window.openfini.doc.saved), true, "now it is saved");
      // closing right after a key press asks
      await j.eval(() => {
        const app = window.openfini;
        app.doc.web.setText([...app.doc.web.files.keys()][0], "one\n", "editor", "user");
        app.run("file.close");
      });
      await j.until(() => window.jt.dialog(), "the question about unsaved changes", 3000);
    },
  },
  {
    name: "save-reopen",
    options: { studio: "vector" },
    async run(j) {
      await installState(j);
      await j.eval(fakeDisk);
      await j.eval(pageDesignFixture, "layout");
      await j.eval(() => window.openfini.setStudio("vector"));
      const first = await j.eval(() => window.jt.state());
      await j.key("Mod+S");
      await j.until(() => window.openfini.doc.saved && window.saveDialogs === 1, "the first save");
      await j.eval(() => window.openfini.doc.set(window.openfini.page.root.children[0], { opacity: 0.5 }));
      await j.key("Mod+S");
      await j.until(() => window.openfini.doc.saved, "the second save");
      j.equal(await j.eval(() => window.saveDialogs), 1, "the second save goes to the same file without a dialog");
      await j.eval(() => window.openfini.doc.undo());
      await j.run("file.save");
      const back = await j.eval(async () => {
        const [name] = Object.keys(window.disk);
        const doc = await window.openfini.openFile({ name, bytes: window.disk[name], handle: window.fileHandle(name) });
        await window.jt.quiet(doc);
        return window.jt.state(doc);
      });
      if (back !== first) throw new Error(`the reopened file differs: ${await j.eval((a, b) => window.jt.diff(a, b), first, back)}`);
    },
  },
  {
    name: "save-first-name",
    options: { studio: "vector" },
    async run(j) {
      await installState(j);
      await j.eval(fakeDisk);
      await j.eval(pageDesignFixture, "layout");
      // the person types a name in the dialog of the first save
      await j.eval(() => (window.showSaveFilePicker = async () => window.fileHandle("poster ä.ofini")));
      await j.key("Mod+S");
      await j.until(() => window.disk["poster ä.ofini"] && window.openfini.doc.saved, "the first save");
      const names = await j.eval(async () => {
        const { loadOfini } = await import("/src/core/ofini.js");
        return [window.openfini.doc.name, (await loadOfini(window.disk["poster ä.ofini"])).name];
      });
      j.equal(names, ["poster ä", "poster ä"], "the name in the window and in the file");
      // Save As under another name
      await j.eval(() => (window.showSaveFilePicker = async () => window.fileHandle("flyer.ofini")));
      await j.run("file.saveAs");
      j.equal(await j.eval(async () => (await (await import("/src/core/ofini.js")).loadOfini(window.disk["flyer.ofini"])).name), "flyer", "the name in the file after Save As");
      // messages keep clear of the title bar, where Windows has the buttons of the window
      await j.until(() => document.querySelector(".sl-toast-stack sl-alert[open]"), "the message");
      const gap = await j.eval(() => document.querySelector(".sl-toast-stack").getBoundingClientRect().top - document.querySelector(".of-header").getBoundingClientRect().bottom);
      j.ok(gap >= 0, `a message lies ${-gap}px over the title bar`);
    },
  },
  {
    name: "save-cancelled-keeps-source",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(async () => {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="10" height="10" fill="#f00"/></svg>';
        await window.openfini.openFile({ name: "logo.svg", bytes: new TextEncoder().encode(svg), mime: "image/svg+xml", handle: window.fileHandle("logo.svg") });
        window.openfini.doc.addPage({}); // SVG cannot hold two pages
        window.showSaveFilePicker = async () => { throw new DOMException("cancelled", "AbortError"); };
      });
      await j.key("Mod+S");
      await j.click("text=Save as .ofini (keeps everything)");
      await j.eval(() => new Promise((r) => setTimeout(r, 400)));
      const s = await j.eval(() => ({ source: window.openfini.doc.source?.name, saved: window.openfini.doc.saved }));
      j.equal(s, { source: "logo.svg", saved: false }, "a cancelled dialog changes nothing");
    },
  },
  {
    name: "restore-session",
    options: { studio: "vector" },
    async run(j) {
      await installState(j);
      await j.eval(pageDesignFixture, "layout");
      const first = await j.eval(async () => {
        await window.openfini.autosaveNow();
        return window.jt.state();
      });
      await j.load();
      await installState(j);
      await j.until(() => window.openfini.doc, "the restored document");
      const back = await j.eval(() => window.jt.state());
      if (back !== first) throw new Error(`the restored document differs: ${await j.eval((a, b) => window.jt.diff(a, b), first, back)}`);
      // a document that was closed stays closed
      await j.eval(async () => {
        const app = window.openfini;
        app.closeDoc(app.doc);
        await app.autosaveNow();
      });
      await j.load();
      j.equal(await j.eval(() => window.openfini.docs.length), 0, "documents after closing the last one and starting again");
    },
  },
  {
    name: "restore-damaged-session",
    options: { studio: "vector" },
    async run(j) {
      await installState(j);
      await j.eval(pageDesignFixture, "vector");
      await j.eval(async () => {
        const app = window.openfini;
        app.newDoc({ name: "Second" });
        await app.autosaveNow();
        const { loadSession, saveSession } = await import("/src/core/storage.js");
        const s = await loadSession();
        s.docs[0].bytes = s.docs[0].bytes.slice(0, s.docs[0].bytes.length / 2);
        await saveSession(s.docs, 0);
      });
      await j.load();
      j.equal(await j.eval(() => window.openfini.docs.map((d) => d.name)), ["Second"], "the undamaged document is restored");
      // the damaged one is not thrown away with the next autosave: it is among the recent files, where Doctor can repair it
      await j.until(async () => (await (await import("/src/core/storage.js")).getRecents()).some((r) => r.name === "Fixture.ofini"), "the damaged document in the recent files", 5000);
    },
  },
  {
    name: "save-old-encodings",
    options: { studio: "code" },
    async run(j) {
      await j.eval(fakeDisk);
      const open = (name, text) => j.eval(async (n, t) => {
        window.disk[n] = Uint8Array.from(t, (ch) => ch.charCodeAt(0)); // Windows-1252, as older Windows programs write it
        await window.openfini.openFile({ name: n, bytes: window.disk[n], handle: window.fileHandle(n) });
      }, name, text);
      const read = (name) => j.eval((n) => new TextDecoder("windows-1252").decode(window.disk[n]), name);
      await open("notiz.txt", "Grüße\r\n");
      await j.until(() => window.openfini.doc?.web && window.openfini.codeUI?.built, "the editor");
      await j.eval(() => {
        const { web } = window.openfini.doc;
        const [path] = web.files.keys();
        web.setText(path, `${web.files.get(path).text}Schöne\n`, "editor", "user");
      });
      await j.run("file.save");
      j.equal(await read("notiz.txt"), "Grüße\r\nSchöne\r\n", "umlauts survive an edit and a save");
      await j.eval(() => window.openfini.setStudio("office"));
      await open("orte.csv", "PLZ;Ort\r\n01067;Köln\r\n");
      await j.until(() => window.openfini.doc?.office?.kind === "sheet", "the spreadsheet");
      await j.until(() => window.openfini.commands.has("sheet.addSheet") && !!window.openfini.officeUI, "the commands");
      await j.run("sheet.insertRowAbove");
      await j.run("edit.undo");
      await j.run("file.save");
      j.equal(await read("orte.csv"), "PLZ;Ort\r\n01067;Köln\r\n", "a CSV file keeps its codes, separator and encoding");
    },
  },
  {
    name: "close-all",
    options: { studio: "code" },
    async run(j) {
      await j.eval(fakeDisk);
      const open = () => j.eval(async () => {
        for (const n of ["a.txt", "b.txt", "c.txt"]) {
          window.disk[n] = new TextEncoder().encode("one\n");
          await window.openfini.openFile({ name: n, bytes: window.disk[n], mime: "text/plain", handle: window.fileHandle(n) });
          const { web } = window.openfini.doc;
          if (n !== "c.txt") web.setText([...web.files.keys()][0], "two\n", "editor", "user");
        }
      });
      const count = () => j.eval(() => window.openfini.docs.length);
      const answer = async (label) => {
        await j.eval(() => void window.openfini.run("file.closeAll"));
        await j.until(() => window.jt.dialog(), "one question for all documents", 3000);
        await j.eval((l) => {
          const all = [...document.querySelectorAll("sl-dialog[open] sl-button, sl-dialog[open] button")];
          all.find((b) => b.textContent.trim() === l).click();
        }, label);
        await j.until(() => !document.querySelector("sl-dialog[open]"), "the question is gone", 5000);
      };
      await open();
      const before = await count();
      await answer("Cancel");
      j.equal(await count(), before, "Cancel keeps every document open");
      await answer("Save All");
      await j.until(() => window.openfini.docs.length === 0, "everything is closed", 8000);
      j.equal(await j.eval(() => ["a.txt", "b.txt"].map(window.diskText).join("")), "two\ntwo\n", "Save All writes both files first");
      await open();
      await answer("Discard");
      await j.until(() => window.openfini.docs.length === 0, "everything is closed", 8000);
      j.equal(await j.eval(() => window.diskText("a.txt")), "one\n", "Discard leaves the files alone");
    },
  },
];
