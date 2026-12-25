// Proto Studio: typing and saving, and layers copied from one design to another.
import { fakeDisk } from "./save.journey.mjs";
import { installState, officeFixture } from "./lib.mjs";

const options = { studio: "proto", prefs: { labsProto: true } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const journeys = [
  {
    // Ctrl+S while typing on the canvas did nothing: no file was written.
    name: "proto-save-while-typing",
    options,
    async run(j) {
      await installState(j);
      await j.eval(fakeDisk);
      await j.eval(officeFixture, "proto");
      await j.key("t");
      const at = await j.eval(() => {
        const p = window.openfini.protoUI.toStage(300, 200);
        const r = document.querySelector("[class*=proto][class*=stage]").getBoundingClientRect();
        return { x: r.x + p.x, y: r.y + p.y };
      });
      await j.click(at);
      await j.settle();
      await j.type("Hello there");
      await j.key("Mod+S");
      await j.until(() => Object.keys(window.disk).length === 1, "the design was saved");
      const texts = await j.eval(async () => {
        const { loadOfini } = await import("/src/core/ofini.js");
        const doc = await loadOfini(Object.values(window.disk)[0]);
        return Object.values(doc.office.model.nodes).filter((n) => n.type === "text").map((n) => n.text.runs.map((r) => r.t).join(""));
      });
      j.ok(texts.includes("Hello there"), `the saved file has the typed text (${texts})`);
    },
  },
  {
    // Pasting into another design was refused as soon as a layer used a component, a variable or a style.
    name: "proto-paste-between-designs",
    options,
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        const { newProtoFromTemplate } = await import("/src/proto/host.js");
        await newProtoFromTemplate(window.openfini, "mobile");
      });
      await j.eval(wait, 600);
      const name = await j.eval(async () => {
        const app = window.openfini;
        const ws = app.protoUI;
        const m = ws.model();
        const top = (n) => (n.parent == null ? n : top(m.nodes[n.parent]));
        const frame = Object.values(m.nodes).filter((n) => n.type === "instance").map(top).find((n) => n.type === "frame");
        ws.setPage(frame.page);
        ws.select([frame.id]);
        await app.run("proto.copy");
        const { newProto } = await import("/src/proto/host.js");
        newProto(app, { starter: "blank", title: "Target" });
        return frame.name;
      });
      await j.eval(wait, 600);
      await j.eval(() => void window.openfini.protoUI.pasteLocal());
      await j.settle();
      const got = await j.eval(() => {
        const m = window.openfini.protoUI.model();
        const all = Object.values(m.nodes);
        return { frames: all.filter((n) => n.type === "frame" && n.parent == null).map((n) => n.name), broken: all.filter((n) => n.type === "instance" && !m.nodes[n.of]).length, vars: Object.keys(m.vars.items).length };
      });
      j.ok(got.frames.includes(name), `“${name}” was pasted (${got.frames})`);
      j.equal(got.broken, 0, "every instance has its component");
      j.ok(got.vars > 0, "the variables came along");
      await j.eval(() => void window.openfini.run("edit.undo"));
      j.equal(await j.eval(() => Object.values(window.openfini.protoUI.model().nodes).filter((n) => n.type !== "frame").length), 0, "one undo removes all of it");
    },
  },
  {
    // Umlauts in an SVG or a web page saved by an older Windows program arrived as question marks.
    name: "proto-import-old-encodings",
    options: { ...options, lang: "de" },
    async run(j) {
      await installState(j);
      const got = await j.eval(async () => {
        const app = window.openfini;
        const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
        const svg = '<?xml version="1.0" encoding="ISO-8859-1"?><svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><text x="5" y="20">Grüße</text></svg>';
        const { newProto } = await import("/src/proto/host.js");
        newProto(app, { starter: "blank", title: "Import" });
        await new Promise((r) => setTimeout(r, 600));
        const { importFiles } = await import("/src/proto/paste.js");
        await importFiles(app.protoUI, app, [
          { name: "a.svg", bytes: bytes(svg) },
          { name: "b.html", bytes: bytes('<html><head><meta charset="iso-8859-1"></head><body><h1>Schöne Grüße</h1></body></html>') },
        ]);
        const proto = Object.values(app.protoUI.model().nodes).filter((n) => n.type === "text").map((n) => n.text.runs.map((r) => r.t).join(""));
        await app.openFile({ name: "c.svg", bytes: bytes(svg) });
        return { proto, vector: (await import("/src/core/export-vector.js")).exportSvg(app, app.doc.pages[0]).svg.includes("Grüße") };
      });
      j.equal(got.proto.sort(), ["Grüße", "Schöne Grüße"], "the texts in Proto");
      j.ok(got.vector, "the text of the SVG opened in Vector");
    },
  },
];
