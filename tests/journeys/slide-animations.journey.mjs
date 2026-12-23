// Object animations: added from the toolbar, ordered in the panel, played click by click in the slide show, still there
// after a round trip through a PowerPoint file, and without movement when the system asks for that.
import { installState, officeFixture } from "./lib.mjs";

async function prepare() {
  const app = window.openfini;
  const M = await import("/src/office/slides/model.js");
  const { commitOffice } = await import("/src/core/office.js");
  const d = app.doc.office.model;
  let next = M.updateSlide(d, d.slides[0].id, { elements: [
    { id: "box", type: "shape", shape: "rect", x: 100, y: 100, w: 200, h: 120, fill: "#2563eb", text: "Kasten" },
    { id: "list", type: "text", x: 420, y: 100, w: 400, h: 200, text: "Eins\nZwei", style: { size: 24 } },
  ] });
  next = M.addSlide(next, { layout: "title", text: { title: "Ende" } }).deck;
  commitOffice(app.doc, "Inhalt", next);
  await window.jt.quiet();
  app.officeUI.goTo(app.doc.office.model.slides[0].id);
}
/** What the show has on screen: which of the objects are visible, and where the box is. */
const look = () => {
  const root = document.querySelector(".of-sl-show__screen");
  if (!root) return null;
  const slide = root.lastElementChild;
  const vis = (el) => !!el && getComputedStyle(el).visibility === "visible";
  return { slide: document.querySelector(".of-sl-show__counter").textContent, box: vis(slide.querySelector('[data-id="box"]')), lines: [...slide.querySelectorAll('[data-id="list"] .of-sl-p')].map(vis), move: slide.querySelector('[data-id="box"]')?.style.translate || "" };
};
const until = async (j, want, what) => {
  let v;
  for (let i = 0; i < 40; i++) {
    v = await j.eval(look);
    if (JSON.stringify(v) === JSON.stringify(want)) return;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`${what}: ${JSON.stringify(v)}, expected ${JSON.stringify(want)}`);
};

export const journeys = [false, true].map((reduce) => ({
  name: `slide-animations${reduce ? "-reduced-motion" : ""}`,
  options: { studio: "office", lang: "de" },
  async run(j) {
    await j.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
    await installState(j);
    await j.eval(officeFixture, "slides");
    await j.eval(prepare);
    const pick = (id) => j.eval((x) => window.openfini.officeUI.select([x]), id);

    await pick("box");
    await j.run("slides.animate", { what: "in:fly" });
    await pick("list");
    await j.run("slides.animate", { what: "in:fade" });
    await j.run("slides.animations");
    await j.shot("panel");
    await j.click("text=Absatz für Absatz");
    await pick("box");
    await j.run("slides.animate", { what: "path:right" });
    const rows = () => j.eval(() => [...document.querySelectorAll(".of-sl-anims__row")].map((r) => r.getAttribute("aria-label")));
    j.equal(await rows(), ["Klick 1: Hineinfliegen, Kasten, Bei Klick", "Klick 2: Einblenden, Eins, Bei Klick", "Klick 3: Einblenden, Zwei, Bei Klick", "Klick 4: Bewegungspfad, Kasten, Bei Klick"], "the list");
    // reorder with the keyboard and take it back
    await j.eval(() => { document.querySelectorAll(".of-sl-anims__row")[3].click(); document.querySelector(".of-sl-anims__list").focus(); });
    await j.key("Alt+ArrowUp");
    j.ok(/^Klick 3: Bewegungspfad/.test((await rows())[2]), "moved up");
    await j.key("Mod+Z");
    j.ok(/^Klick 4: Bewegungspfad/.test((await rows())[3]), "undone");
    await j.shot("path");

    // the same deck from a PowerPoint file
    await j.eval(async () => {
      const app = window.openfini;
      const { renderOfficeFile } = await import("/src/office/services/export.js");
      const { openOfficeFile } = await import("/src/ui/office/open.js");
      const out = await renderOfficeFile(app.doc, "pptx");
      app.closeDoc(app.doc);
      await openOfficeFile(app, { name: "back.pptx", bytes: out.bytes });
      for (let i = 0; i < 60 && app.officeUI?.doc !== app.doc; i++) await new Promise((r) => setTimeout(r, 50));
      await window.jt.quiet();
      const M = await import("/src/office/slides/model.js"); // the test looks objects up by id
      const s = app.doc.office.model.slides[0];
      const id = (x) => (x === s.elements[0].id ? "box" : "list");
      app.doc.office.model = M.updateSlide(app.doc.office.model, s.id, { elements: s.elements.map((e) => ({ ...e, id: id(e.id) })), anims: s.anims.map((a) => ({ ...a, el: id(a.el) })) });
      app.officeUI.refresh();
    });

    await j.run("slides.present");
    const one = (box, lines, move = "") => ({ slide: "Folie 1 von 2", box, lines, move });
    await until(j, one(false, [false, false]), "nothing is there yet");
    const click = async () => {
      await j.key("ArrowRight");
      await new Promise((r) => setTimeout(r, reduce ? 80 : 700));
    };
    await click();
    await until(j, one(true, [false, false]), "the box flew in");
    await click();
    await until(j, one(true, [true, false]), "first paragraph");
    await click();
    await until(j, one(true, [true, true]), "second paragraph");
    await j.key("ArrowLeft");
    await until(j, one(true, [true, false]), "one step back");
    await click();
    await click();
    if (!reduce) await new Promise((r) => setTimeout(r, 900));
    await until(j, one(true, [true, true], "240px"), "moved along the path");
    await j.shot("show");
    await j.key("ArrowRight");
    for (let i = 0; i < 40 && (await j.eval(look)).slide !== "Folie 2 von 2"; i++) await new Promise((r) => setTimeout(r, 50));
    await j.key("ArrowLeft");
    await until(j, one(true, [true, true], "240px"), "going back shows the slide as it was left");
    await j.key("Escape");
    j.equal(await j.eval(look), null, "the show ended");
  },
}));
