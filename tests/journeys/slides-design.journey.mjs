// Designing a slide by hand: guides while moving, equal spacing, groups, one frame for several objects, crop, look
// panel, format painter, and the same at the width of a phone.
import { installState, officeFixture } from "./lib.mjs";

async function prepare() {
  const app = window.openfini;
  const M = await import("/src/office/slides/model.js");
  const { commitOffice } = await import("/src/core/office.js");
  const c = document.createElement("canvas");
  Object.assign(c, { width: 400, height: 200 });
  const x = c.getContext("2d");
  const g = x.createLinearGradient(0, 0, 400, 200);
  g.addColorStop(0, "#f97316");
  g.addColorStop(1, "#1d4ed8");
  x.fillStyle = g;
  x.fillRect(0, 0, 400, 200);
  const bytes = new Uint8Array(await (await new Promise((r) => c.toBlob(r, "image/png"))).arrayBuffer());
  const d = app.doc.office.model;
  const m = M.addMedia(d, { bytes, mime: "image/png", name: "sunset.png", w: 400, h: 200 });
  const card = (id, x, text) => ({ id, type: "shape", shape: "roundRect", x, y: 320, w: 160, h: 100, fill: d.theme.accent, text, style: { size: 18, align: "center", valign: "middle", color: "#ffffff" } });
  commitOffice(app.doc, "Content", M.updateSlide(m.deck, d.slides[0].id, { layout: "blank", elements: [
    card("a", 100, "One"), card("b", 300, "Two"), card("c", 640, "Three"),
    { id: "pic", type: "image", media: m.id, x: 100, y: 60, w: 300, h: 150 },
  ] }));
  await window.jt.quiet();
}
const state = () => {
  const v = window.openfini.officeUI;
  return { sel: [...v.sel].sort(), els: Object.fromEntries(v.slide.elements.map((e) => [e.id, e])) };
};
/** Client point of a slide position. */
const at = (j, x, y) => j.eval((px, py) => {
  const v = window.openfini.officeUI;
  const r = v.canvas.getBoundingClientRect();
  return { x: r.left + px * v.scale, y: r.top + py * v.scale };
}, x, y);
const press = async (j, from, to) => {
  await j.s("Input.dispatchMouseEvent", { type: "mousePressed", ...from, button: "left", clickCount: 1 });
  for (const k of [0.3, 0.7, 1]) await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, button: "left", buttons: 1 });
};
const release = (j, p) => j.s("Input.dispatchMouseEvent", { type: "mouseReleased", ...p, button: "left", clickCount: 1 });

export const journeys = [{
  name: "slides-design",
  options: { studio: "office" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "slides");
    await j.eval(prepare);

    // the third card snaps to the distance between the first two, with the distances shown
    const from = await at(j, 720, 370), to = await at(j, 583, 373);
    await press(j, from, to);
    j.equal(await j.eval(() => [...document.querySelectorAll(".of-sl-gap span")].map((n) => n.textContent)), ["40", "40"], "equal distances while dragging");
    j.ok(await j.eval(() => document.querySelector(".of-sl-bar").hidden), "the bar is out of the way");
    await j.shot("guides");
    await release(j, to);
    let s = await j.eval(state);
    j.equal([s.els.c.x, s.els.c.y], [500, 320], "third card in line");

    // Escape takes a drag back
    await press(j, await at(j, 580, 370), await at(j, 700, 200));
    await j.key("Escape");
    await release(j, await at(j, 700, 200));
    j.equal((await j.eval(state)).els.c.x, 500, "Escape during a drag");

    // group by keyboard, one click picks all, the corner scales boxes and letters
    await j.eval(() => window.openfini.officeUI.select(["a", "b", "c"]));
    await j.shot("several");
    await j.eval(() => window.openfini.officeUI.stage.focus());
    await j.key("Ctrl+g");
    await j.click(await at(j, 900, 500));
    await j.click(await at(j, 380, 370));
    j.equal((await j.eval(state)).sel, ["a", "b", "c"], "a click picks the group");
    const corner = await at(j, 660, 420), out = await at(j, 940, 470);
    await press(j, corner, out);
    await release(j, out);
    s = await j.eval(state);
    j.equal([s.els.a.w, s.els.a.style.size, s.els.c.x + s.els.c.w], [240, 27, 940], "the group grows with its text");

    // crop: double click, drag a side, the picture keeps its place
    const mid = await at(j, 250, 130);
    for (const clickCount of [1, 2]) for (const type of ["mousePressed", "mouseReleased"]) await j.s("Input.dispatchMouseEvent", { type, ...mid, button: "left", clickCount });
    await j.until(() => document.querySelector(".of-sl-ghost"), "crop mode");
    const side = await at(j, 100, 135), inner = await at(j, 175, 135);
    await press(j, side, inner);
    await release(j, inner);
    s = await j.eval(state);
    j.equal([s.els.pic.x, s.els.pic.w, s.els.pic.crop], [175, 225, { l: 0.25, t: 0, r: 0, b: 0 }], "cropped from the left");
    await j.shot("crop");
    await j.key("Enter");
    j.ok(await j.eval(() => !document.querySelector(".of-sl-ghost")), "Enter ends cropping");
    await j.run("slides.format", { mask: "ellipse" });
    s = await j.eval(state);
    j.equal(s.els.pic.w, s.els.pic.h, "a round picture is a circle");

    // the Format panel: gradient and shadow on the group, then its look on another object
    await j.eval(() => window.openfini.officeUI.select(["a"]));
    await j.run("slides.formatPanel");
    await j.eval(() => {
      const s = document.querySelector(".of-sl-look select");
      s.value = "gradient";
      s.dispatchEvent(new Event("change"));
    });
    await j.run("slides.format", { shadow: { x: 0, y: 6, blur: 18, alpha: 0.28 } });
    s = await j.eval(state);
    j.ok(["a", "b", "c"].every((id) => s.els[id].gradient && s.els[id].shadow), "gradient and shadow");
    await j.shot("panel");
    await j.run("slides.formatPanel");
    await j.run("slides.insertShape", { shape: "star" });
    await j.eval(() => window.openfini.officeUI.select(["a"]));
    await j.run("slides.formatPainter");
    await j.click(await at(j, 480, 235));
    s = await j.eval(state);
    j.ok(Object.values(s.els).find((e) => e.shape === "star").gradient, "the format painter");
    await j.shot("wide");

    // the width of a phone: the panel lies below the slide
    await j.s("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    await j.run("slides.formatPanel");
    await j.until(() => window.openfini.officeUI.canvas.getBoundingClientRect().width > 250, "the slide keeps its width beside the panel");
    await j.shot("narrow");
  },
}];
