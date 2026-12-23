// Small things people do all day, in the places where they are easy to break.
import { fakeDisk } from "./save.journey.mjs";
import { installState, officeFixture, pageDesignFixture } from "./lib.mjs";

const pick = (name) => {
  const app = window.openfini;
  app.select(app.page.root.children.filter((n) => n.name === name || n.type === name));
};

export const journeys = [
  {
    name: "prompt-answers-at-once",
    async run(j) {
      await installState(j);
      await j.eval(pageDesignFixture, "vector");
      await j.eval(pick, "Star");
      // Enter right after the dialog was asked for, before it has finished opening
      await j.eval(() => void window.openfini.run("shape.offset"));
      await j.until(() => document.querySelector("sl-dialog sl-input"), "the dialog");
      await j.key("Enter");
      await j.until(() => window.openfini.doc.history.canUndo && !window.openfini.page.root.children.some((n) => n.name === "Star"), "the offset path", 5000);
      // typing replaces the suggested value
      const asked = j.eval(() => import("/src/ui/dialogs.js").then((m) => m.promptDialog({ title: "Name", label: "Name", value: "Old" })));
      await j.until(() => document.activeElement?.closest?.("sl-dialog")?.contains(document.activeElement) && document.activeElement.tagName === "SL-INPUT", "the focus in the field");
      await j.type("New");
      await j.key("Enter");
      j.equal(await asked, "New", "typing replaces the selected value");
    },
  },
  {
    name: "save-from-a-field",
    async run(j) {
      await installState(j);
      await j.eval(fakeDisk);
      await j.eval(pageDesignFixture, "vector");
      await j.eval(pick, "Rect");
      await j.settle();
      // a number typed into the Transform panel, then Ctrl+S with the cursor still in the field
      await j.click("text=Transform");
      const field = await j.until(() => {
        const el = [...document.querySelectorAll("input")].find((x) => window.jt.visible(x) && x.value === "160");
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }, "the width field");
      await j.click(field, { count: 3 });
      await j.type("200");
      await j.key("Mod+S");
      await j.until(() => window.openfini.doc.saved === true, "the save", 5000);
      j.equal(await j.eval(async () => {
        const { loadOfini } = await import("/src/core/ofini.js");
        const doc = await loadOfini(Object.values(window.disk)[0]);
        return doc.pages[0].root.children.find((n) => n.name === "Rect").w;
      }), 200, "the typed width is in the file");
    },
  },
  {
    name: "paste-into-another-document",
    options: { studio: "pixel" },
    async run(j) {
      await installState(j);
      await j.eval(pageDesignFixture, "pixel");
      await j.eval(pick, "pixel");
      const color = () => j.eval(() => {
        const app = window.openfini;
        const n = app.page.root.children.find((x) => x.type === "pixel");
        return [...app.doc.getPixels(n).getContext("2d").getImageData(330, 210, 1, 1).data];
      });
      const before = await color();
      await j.eval(() => {
        const app = window.openfini;
        app.setStudio("vector");
        app.run("edit.copy");
        app.newDoc({ name: "Other", width: 600, height: 400 });
      });
      await j.run("edit.pasteInPlace");
      j.equal(await color(), before, "a pixel layer keeps its picture in the other document");
      const clean = await j.eval(async () => {
        return window.openfini.doc.pixels.size;
      });
      j.equal(clean, 1, "no pictures of the clipboard are left behind in the document");
    },
  },
  {
    name: "document-setup-keeps-other-pages",
    options: { studio: "layout" },
    async run(j) {
      await installState(j);
      await j.eval(pageDesignFixture, "layout");
      await j.eval(() => {
        const { doc } = window.openfini;
        doc.addPage({ w: 300, h: 900 });
        doc.set(doc.pages[1], { margins: { top: 5, right: 6, bottom: 7, left: 8 } });
      });
      const sizes = () => j.eval(() => window.openfini.doc.pages.map((p) => [p.w, p.h, p.margins.left, p.bleed]));
      const before = await sizes();
      await j.run("file.docSetup");
      await j.until(() => window.jt.dialog(), "the dialog");
      await j.click("sl-dialog[open] sl-input");
      await j.key("End");
      await j.type(" 2");
      await j.click("text=Apply");
      await j.until(() => window.openfini.doc.name === "Fixture 2", "the new name");
      j.equal(await sizes(), before, "renaming a document leaves the page sizes and margins alone");
    },
  },
  {
    name: "dock-tabs-in-reach",
    options: { lang: "de" },
    async run(j) {
      await installState(j);
      const bad = [];
      for (const studio of ["vector", "pixel", "layout", "code", "office"]) {
        if (studio === "code") await j.run("studio.code");
        else if (studio === "office") await j.eval(officeFixture, "document");
        else await j.eval(pageDesignFixture, studio);
        await j.until(() => document.querySelector(".of-dock__tab"), "the docks");
        await j.eval(() => new Promise((r) => setTimeout(r, 200)));
        bad.push(...(await j.eval((s) => {
          const out = [];
          for (const row of document.querySelectorAll(".of-dkgroup__tablist")) {
            if (row.offsetParent && row.scrollWidth > row.clientWidth + 1) out.push(`${s}: ${[...row.querySelectorAll(".of-dock__tab")].map((b) => b.dataset.panel).join(", ")} need ${row.scrollWidth - row.clientWidth} px more`);
            if (row.offsetParent && row.querySelector(".active.is-icon")) out.push(`${s}: the front tab has no name`);
          }
          return out;
        }, studio)));
      }
      j.equal(bad, [], "tabs that are cut off");
    },
  },
  ...["spot-heal", "object-eraser"].map((tool) => ({
    name: `retouch-${tool}`,
    options: { studio: "pixel" },
    async run(j) {
      await installState(j);
      await j.eval(async (id) => {
        const app = window.openfini;
        app.newDoc({ name: "Speck", width: 400, height: 300 });
        await app.run("layer.newPixel");
        const node = app.selection[0];
        const ctx = app.doc.getPixels(node).getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 400, 300);
        ctx.fillStyle = "#000000";
        ctx.fillRect(197, 147, 6, 6);
        app.doc.touch(node);
        app.brush.size = 24;
        window.dark = () => {
          const d = app.doc.getPixels(node).getContext("2d").getImageData(190, 140, 20, 20).data;
          let n = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i] < 200) n++;
          return n;
        };
        // the drag starts and ends before the code of the tool can have loaded
        app.setTool(id);
        const at = (x) => ({ x, y: 150, buttons: 1, button: 0, pressure: 0.5, shift: false, alt: false, ctrl: false, mod: false });
        app.tool.pointerDown(at(196));
        for (const x of [198, 200, 202, 204]) app.tool.pointerMove(at(x));
        app.tool.pointerUp(at(204));
      }, tool);
      await j.until(() => window.dark() === 0, "the speck to go", 8000);
      await j.key("Mod+Z");
      j.equal(await j.eval(() => window.dark()), 36, "undo brings it back");
    },
  })),
  // Ctrl+Z and Ctrl+Y work in every studio with a document of its own, straight after a command
  ...[["document", "office.insertRule"], ["sheet", "sheet.addSheet"], ["slides", "slides.newSlide"], ["board", "board.addPage"], ["scene", "scene.addVideoTrack"], ["proto", "proto.addPhoneFrame"]].map(([kind, command]) => ({
    name: `undo-keys-${kind}`,
    options: { studio: kind === "scene" || kind === "proto" ? kind : "office", prefs: { labsProto: true } },
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, kind);
      const before = await j.eval(() => window.jt.state());
      await j.run(command);
      await j.eval(() => window.jt.quiet());
      const after = await j.eval(() => window.jt.state());
      j.ok(after !== before, `${command} changes the document`);
      await j.key("Mod+Z");
      await j.eval(() => window.jt.quiet());
      j.equal(await j.eval((s) => window.jt.diff(s, window.jt.state()), before), "", "Ctrl+Z takes it back");
      await j.key("Mod+Shift+Z");
      await j.eval(() => window.jt.quiet());
      j.equal(await j.eval((s) => window.jt.diff(s, window.jt.state()), after), "", "Ctrl+Shift+Z does it again");
    },
  })),
];
