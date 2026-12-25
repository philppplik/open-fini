// The extensions that ship with OpenFini, used through their real panels: the sandbox, the undo steps, the selection and
// what a person reads afterwards.
import { installState, pageDesignFixture } from "./lib.mjs";
import { installBundled, openPanel, panelOf, watchFrames } from "./extension-lib.mjs";

const status = (p) => p.eval(() => (document.getElementById("status") || document.getElementById("summary")).textContent);

async function design(j, studio = "vector") {
  await installState(j);
  await j.eval(pageDesignFixture, studio);
}
const select = (j, ...names) => j.eval((list) => {
  const app = window.openfini;
  app.select(app.page.root.children.filter((n) => list.includes(n.name)));
}, names);
const steps = (j) => j.eval(() => {
  const h = window.openfini.doc.history;
  return h.entries.slice(0, h.index).map((e) => e.label);
});
const picked = (j) => j.eval(() => window.openfini.selection.map((n) => n.name));

export const journeys = [
  {
    name: "extension-panel-undo",
    async run(j) {
      await design(j);
      await installBundled(j, "palette-pro", "batch-export", "data-filler");
      await select(j, "Rect", "Ellipse", "Star");
      const before = await j.eval(() => window.jt.state());
      const palette = await openPanel(j, "palette-pro");
      await palette.until(() => document.querySelector("#harm button"), "the harmony");
      await palette.click("#apply");
      await palette.until(() => /applied to 3/.test(document.getElementById("status").textContent), "the palette on three layers");
      j.equal(await steps(j), ["Palette Pro: Apply Palette"], "undo steps after applying a palette");
      j.equal(await picked(j), ["Rect", "Ellipse", "Star"], "selection after applying a palette");
      await palette.click("#harm button");
      j.ok(/^Copied #/.test(await palette.until(() => document.getElementById("status").textContent, "a message")), "a color is copied");
      await j.run("edit.undo");
      j.equal(await j.eval((b) => window.jt.diff(b, window.jt.state()), before), "", "one undo restores the document");

      const batch = await openPanel(j, "batch-export");
      await batch.eval(() => {
        const e = document.getElementById("prefix");
        e.value = "x-";
        e.dispatchEvent(new Event("input"));
      });
      await batch.click("#rename");
      await j.until(() => window.openfini.page.root.children.filter((n) => n.name.startsWith("x-")).length === 3, "three renamed layers");
      j.equal((await steps(j)).length, 1, "undo steps after a rename");
      await j.eval(() => new Promise((r) => setTimeout(r, 400)));
      j.equal(await status(batch), "3 layers renamed.", "the result stays readable");

      const filler = await openPanel(j, "data-filler");
      await filler.click("#avatars");
      await filler.until(() => /inserted/.test(document.getElementById("status").textContent), "the avatars");
      j.equal((await steps(j)).length, 2, "undo steps after inserting avatars");
    },
  },
  {
    name: "extension-hidden-panel",
    timeout: 90000,
    async run(j) {
      await design(j);
      await installBundled(j, "palette-pro");
      await openPanel(j, "palette-pro");
      await j.eval(() => window.openfini.dock.reveal("layers"));
      await j.eval(() => new Promise((r) => setTimeout(r, 23000))); // longer than the watchdog waits
      j.equal(await j.eval(() => window.openfini.extensions.get("openfini.palette-pro").error), null, "an extension behind another tab keeps running");
      await openPanel(j, "palette-pro");
    },
  },
  {
    name: "extension-website",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        await window.jt.tool("create_website", { name: "Site", files: { "index.html": '<!doctype html><html><head><title>A</title><link rel="stylesheet" href="css/a.css"></head><body><main><h1>Hi</h1><img src="a.svg"><img src="a.svg"></main></body></html>', "css/a.css": "h1{color:#111}\n", "a.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>' } });
        window.openfini.setStudio("code");
      });
      await installBundled(j, "a11y-checker", "code-tools");
      const text = (p) => j.eval((f) => window.openfini.doc.web.files.get(f)?.text, p);
      const audit = await openPanel(j, "a11y-checker");
      await audit.click("#run");
      await audit.until(() => document.querySelectorAll("#issues li").length, "the issues");
      await audit.click("#fixall");
      await audit.until(() => /3 fixes applied/.test(document.getElementById("summary").textContent), "three fixes");
      const html = await text("index.html");
      j.equal([html.match(/alt="/g)?.length, /<html lang="en">/.test(html)], [2, true], "both images and the language are fixed");
      const tools = await openPanel(j, "code-tools");
      await tools.click("#t-fmt");
      j.equal(await tools.until(() => document.getElementById("file").value, "the files"), "index.html", "the start page is offered first");
      await tools.click("#t-snip");
      await tools.click("#list button"); // the first snippet is a whole page
      await j.until(() => window.openfini.doc.web.files.has("page.html"), "a new page");
      j.equal(((await text("index.html")).match(/<html/g) || []).length, 1, "a page is not put into another page");
    },
  },
  {
    name: "extension-manager",
    options: { studio: "layout", lang: "de" },
    async run(j) {
      await design(j, "layout");
      await watchFrames(j);
      const card = '[data-id="openfini.palette-pro"]';
      await j.run("ext.manage");
      await j.until((c) => document.querySelector(c), "the cards", 8000, card);
      await j.click(`${card} .of-extcard__open`);
      j.ok(await j.eval(() => /Layout/.test(document.querySelector(".of-extp__where").textContent)), "the page says where the panel is");
      await j.click(".of-extp__main .of-btn");
      await j.until(() => document.querySelectorAll(".of-ext-dialog li, .of-ext-dialog .of-ext-permrow").length >= 5, "the permissions");
      await j.click(".of-ext-dialog .of-dialog__footer sl-button[variant=primary]");
      await j.until(() => window.openfini.extensions.get("openfini.palette-pro"), "the installed extension");
      j.equal(await j.eval(() => window.openfini.dock.isOpen("ext:openfini.palette-pro:palette")), false, "a new panel does not push itself into the dock");
      await j.until(() => document.activeElement?.closest(".of-extp__main"), "the focus on the next step");
      await j.key("Enter"); // Open
      const p = await panelOf(j, "palette-pro");
      j.equal(await p.eval(() => document.getElementById("from-sel").textContent), "Aus der Auswahl", "the panel speaks German");
      await j.eval(() => import("/src/i18n/index.js").then((m) => m.setLocale("en")));
      const q = await panelOf(j, "palette-pro");
      await q.until(() => document.getElementById("from-sel").textContent === "From selection", "the panel in English");
      j.equal(await j.eval(() => document.querySelector('iframe[data-ext="openfini.palette-pro"]')?.getBoundingClientRect().height > 100), true, "the panel stays in front");
    },
  },
  {
    name: "extension-narrow",
    options: { studio: "layout", lang: "de", theme: "dark", view: { width: 400, height: 800 } },
    async run(j) {
      await design(j, "layout");
      await installBundled(j, "palette-pro");
      await j.click({ x: 250, y: 620 });
      await j.run("ext:openfini.palette-pro:panel:palette");
      await j.until(() => {
        const r = document.querySelector('iframe[data-ext="openfini.palette-pro"]')?.getBoundingClientRect();
        return r && r.left >= 0 && r.right <= innerWidth && r.height > 150;
      }, "the panel inside the window");
    },
  },
  {
    name: "extension-makers",
    options: { studio: "layout" },
    async run(j) {
      await design(j, "layout");
      await installBundled(j, "code-maker", "print-sheet");
      const state = () => j.eval(() => ({ name: window.openfini.doc.name, layers: window.openfini.page.root.children.length, steps: window.openfini.doc.history.index }));
      const before = await state();
      const p = await openPanel(j, "code-maker");
      await p.until(() => document.querySelectorAll(".k-notes li").length === 2, "the checks");
      await p.click(".k-actions button.primary");
      await p.until(() => document.querySelector(".k-note").textContent === "Inserted.", "the answer");
      const after = await state();
      j.equal([after.layers - before.layers, after.steps - before.steps], [1, 1], "one layer and one undo step");
      const picked = await j.eval(() => window.openfini.selection[0] === window.openfini.page.root.children.at(-1));
      j.ok(picked, "the code is selected");
      await j.run("edit.undo");
      j.equal((await state()).layers, before.layers, "undo takes it back");
      // the assistant has the same tool
      const r = await j.eval(async () => {
        const t = (await window.openfini.extensions.vibeToolDefs()).find((x) => x.name.includes("code_maker"));
        return { asks: !!t.needsApproval(), result: await t.run({ kind: "ean13", number: "400638133393" }) };
      });
      j.equal([r.asks, r.result.placed, r.result.data.content], [true, "layers", "4006381333931"], "the assistant's result");
      const s = await openPanel(j, "print-sheet");
      await s.until(() => document.querySelector(".k-notes li"), "the plan of the sheet");
      await s.click(".k-actions button.primary");
      await j.until(() => window.openfini.doc.name === "Print Sheet" && window.openfini.page.root.children.length === 1, "the sheet", 15000);
      await j.until(() => window.openfini.doc.history.entries.length === 1, "one undo step in the new document");
    },
  },
  {
    name: "extension-pictures",
    options: { studio: "vector" },
    async run(j) {
      await design(j, "vector");
      await installBundled(j, "app-icons", "mockup-frames");
      // the save dialog of the system is replaced: what would be written is kept
      await j.eval(() => {
        window.saved = [];
        window.showSaveFilePicker = async (o) => ({ name: o.suggestedName, createWritable: async () => ({ write: async (d) => window.saved.push(new Blob([d])), close: async () => {}, abort: async () => {} }) });
      });
      const icons = await openPanel(j, "app-icons");
      await icons.until(() => document.querySelectorAll(".k-result canvas").length === 8, "the icons in the preview");
      await icons.click(".k-actions button.primary");
      await icons.until(() => document.querySelector(".k-note").textContent === "Saved.", "the ZIP file", 15000);
      const zip = await j.eval(async () => {
        const u = new Uint8Array(await window.saved[0].arrayBuffer());
        const d = new DataView(u.buffer);
        const out = {};
        for (let at = 0; d.getUint32(at, true) === 0x04034b50; ) {
          const [n, len] = [d.getUint32(at + 18, true), d.getUint16(at + 26, true)];
          const name = new TextDecoder().decode(u.subarray(at + 30, at + 30 + len));
          const file = u.slice(at + 30 + len, at + 30 + len + n);
          if (/png$|ico$/.test(name)) out[name] = await createImageBitmap(new Blob([file], { type: name.endsWith("ico") ? "image/x-icon" : "image/png" })).then((b) => b.width);
          at += 30 + len + n;
        }
        return out;
      });
      j.equal(zip, { "website/favicon.ico": 48, "website/icon-192.png": 192, "website/icon-512.png": 512, "website/icon-maskable-512.png": 512, "website/apple-touch-icon.png": 180 }, "pictures in the ZIP file");
      const m = await openPanel(j, "mockup-frames");
      await m.until(() => document.querySelector(".k-svg"), "the preview");
      await m.click(".k-actions button.primary");
      await j.until(() => window.openfini.doc.name === "Mockup" && window.openfini.page.root.children.length === 1, "the mockup", 15000);
      await j.until(() => window.openfini.doc.history.entries.length === 1, "one undo step in the new document");
    },
  },
];
