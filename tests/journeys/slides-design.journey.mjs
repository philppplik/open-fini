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

/** A ten slide pitch, made with the commands and panels a person uses. */
async function pitch() {
  const app = window.openfini;
  const v = app.officeUI;
  const M = await import("/src/office/slides/model.js");
  const { commitOffice } = await import("/src/core/office.js");
  const text = [
    ["title", { title: "Greenhouse", subtitle: "Fresh vegetables from the roof next door" }],
    ["title-content", { title: "The problem", body: "Long ways: a tomato travels 1,700 km\nWaste: a third never reaches a plate\nTaste: picked green, ripened in a truck" }],
    ["title-content", { title: "Our answer", body: "Roofs become gardens\nSensors do the watering\nNeighbors harvest" }],
    ["title-only", { title: "How it works" }],
    ["title-content", { title: "Market", body: "12,000 flat roofs in the city\n38 restaurants within one kilometer\n4 supermarkets as partners" }],
    ["title-content", { title: "Business model", body: "Subscription: 24 per box\nRestaurants: weekly delivery\nWorkshops: every Saturday" }],
    ["title-content", { title: "Where we are", body: "Two roofs\n140 subscribers\nWaiting list since May" }],
    ["title-content", { title: "Team", body: "Mina: gardening\nJo: software\nKim: sales" }],
    ["section", { title: "We grow with you", subtitle: "250,000 for the next five roofs" }],
  ];
  const d = app.doc.office.model;
  commitOffice(app.doc, "Text", { ...d, slides: M.fixOrder(text.map(([l, t]) => ({ ...M.makeSlide(d, l, t), ord: undefined })), "ord") });
  await window.jt.quiet();
  v.goTo(v.deck.slides[0].id);
}
const idea = async (n, id) => {
  const v = window.openfini.officeUI;
  v.goTo(v.deck.slides[n].id);
  v.toggleLook(true);
  document.querySelector(`[data-idea="${id}"]`).click();
  await window.jt.quiet();
};

journeys.push({
  name: "slides-pitch",
  options: { studio: "office" },
  async run(j) {
    await j.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await installState(j);
    await j.eval(officeFixture, "slides");
    await j.eval(pitch);
    for (const [n, id] of [[0, "statement-color"], [1, "split"], [2, "cards-color"], [4, "number-hero"], [5, "steps"], [6, "panel"], [7, "team"], [8, "statement-center-color"]]) await j.eval(idea, n, id);
    // colors and fonts of the whole deck with one click each
    await j.click('[aria-label="Forest"]');
    await j.click('[aria-label="Georgia, Inter"]');
    j.equal(await j.eval(() => [window.openfini.officeUI.deck.theme.accent, window.openfini.officeUI.deck.theme.heading]), ["#15803d", "Georgia"], "colors and fonts");
    j.equal(await j.eval(() => window.openfini.officeUI.deck.slides[8].background.gradient.stops[0].color), "#15803d", "a gradient in theme colors follows");

    // a morph: the slide, a copy, the objects moved in the copy
    await j.eval(async () => {
      const v = window.openfini.officeUI;
      v.goTo(v.deck.slides[3].id);
      for (const s of ["ellipse", "hexagon", "arrow"]) {
        await window.openfini.run("slides.insertShape", { shape: s });
      }
      const words = ["Sun", "Sensors", "Harvest"];
      v.commit("Text", (await import("/src/office/slides/model.js")).updateElements(v.deck, v.slide.id, v.slide.elements.filter((e) => e.type === "shape").map((e) => e.id), (e) => ({ text: words[v.slide.elements.filter((x) => x.type === "shape").findIndex((x) => x.id === e.id)] })));
      const M = await import("/src/office/slides/model.js");
      const shapes = v.slide.elements.filter((e) => e.type === "shape").map((e) => e.id);
      v.commit("Move", M.updateElements(v.deck, v.slide.id, shapes, (e) => [{ x: 330, y: 110, w: 720, h: 720, text: "Sun", style: { ...e.style, size: 96 } }, { x: 60, y: 200, w: 210, h: 130 }, { x: 60, y: 360, w: 210, h: 120 }][shapes.indexOf(e.id)]));
      await window.openfini.run("slides.duplicateSlide");
      const free = v.slide.elements.filter((e) => e.type === "shape").map((e) => e.id);
      v.commit("Move", M.updateElements(v.deck, v.slide.id, free, (e) => ({ x: [58, 358, 648][free.indexOf(e.id)], y: 190, w: 254, h: 254, style: { ...e.style, size: 36 } })));
      await window.openfini.run("slides.transition", { type: "morph", duration: 2 });
    });
    j.equal(await j.eval(() => window.openfini.officeUI.deck.slides.length), 10, "ten slides");

    // an icon from the asset sources becomes a shape of the slide
    await j.eval(() => void window.openfini.run("slides.insertIcon"));
    await j.until(() => document.querySelectorAll(".of-sl-icons button svg").length > 20, "icons");
    await j.until(() => !document.getAnimations({ subtree: true }).some((a) => a.playState === "running" && a.effect?.target?.closest?.("sl-dialog")), "the dialog stands still");
    await new Promise((r) => setTimeout(r, 300));
    await j.click(".of-sl-icons button:nth-child(8)");
    await j.until(() => window.openfini.officeUI.slide.elements.at(-1).shape === "path", "the icon on the slide");
    await j.run("edit.undo");

    // sections in the list and the sorter
    await j.eval(async () => {
      const v = window.openfini.officeUI;
      const M = await import("/src/office/slides/model.js");
      let d = v.deck;
      for (const [i, section] of [[0, "Opening"], [3, "How it works"], [7, "Company"]]) d = M.updateSlide(d, d.slides[i].id, { section });
      v.commit("Section", d);
    });
    await j.shot("editor");
    await j.click('[data-section]:not(:first-child)');
    j.equal(await j.eval(() => document.querySelectorAll(".of-sl-thumbs .of-sl-thumb").length), 7, "a closed section shows only the current slide");
    await j.run("slides.formatPanel");
    await j.run("slides.sorter");
    await j.shot("sorter");
    await j.run("slides.sorter");

    // the show: half way through the morph the object is between its two places
    await j.eval(() => window.openfini.officeUI.goTo(window.openfini.officeUI.deck.slides[3].id));
    await j.run("slides.presentCurrent");
    await j.until(() => document.querySelector(".of-sl-show"), "the show");
    await j.key("ArrowRight");
    await j.until(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.(".of-sl-show")).length > 3, "morph runs");
    await j.eval(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.(".of-sl-show")).forEach((a) => (a.pause(), (a.currentTime = 1000))));
    await j.shot("morph");
    await j.eval(() => document.getAnimations().forEach((a) => a.effect?.target?.closest?.(".of-sl-show") && a.finish()));
    await j.until(() => document.querySelectorAll(".of-sl-show__screen > *").length === 1, "one slide after the morph");
    j.ok(await j.eval(() => !document.querySelector(".of-sl-show__slide").style.backgroundImage.includes("undefined") && [...document.querySelectorAll(".of-sl-show__slide .of-sl-el")].every((n) => getComputedStyle(n).opacity === "1")), "everything is there");

    // presenter view and all slides at a glance
    await j.key("Shift+P");
    await j.until(() => document.querySelector(".of-sl-show.is-presenter"), "presenter view");
    await j.shot("presenter");
    // the audience window shows the same slide and follows
    await j.eval(() => {
      const open = window.open.bind(window);
      window.open = (...a) => (window.__audience = open(...a));
    });
    await j.click('.of-sl-show__bar [aria-label="Audience window"]');
    const seen = () => j.eval(() => window.__audience?.document.querySelector(".of-sl-show__screen > :last-child")?.textContent || "");
    j.ok((await seen()).includes("How it works"), "the audience sees the slide");
    await j.key("ArrowRight");
    j.ok((await seen()).includes("Market"), "the audience window follows");
    await j.key("ArrowLeft");
    await j.key("g");
    await j.until(() => document.querySelectorAll(".of-sl-show__cell").length === 10, "all slides");
    await j.shot("overview");
    await j.key("ArrowRight");
    await j.key("Enter");
    j.equal(await j.eval(() => document.querySelector(".of-sl-show__counter").textContent), "Slide 6 of 10", "jump to a slide");
    await j.key("Escape");
    j.ok(await j.eval(() => !document.querySelector(".of-sl-show") && window.__audience.closed), "the show and its window end");
  },
});

/** A pitch with masked pictures, gradients, a chart from a spreadsheet and a table. `pics`: name → URL. */
async function cafe(pics) {
  const app = window.openfini;
  const deckDoc = app.doc;
  const M = await import("/src/office/slides/model.js");
  const SM = await import("/src/office/sheet/model.js");
  const { suggest } = await import("/src/office/slides/suggest.js");
  const { commitOffice } = await import("/src/core/office.js");
  const { createOfficeDocument } = await import("/src/ui/office/open.js");
  const sheet = await createOfficeDocument(app, "sheet", { title: "Guests" });
  let wb = SM.normalizeWorkbook(sheet.office.model);
  const rows = [["", "Coffee", "Breakfast"], ["May", "1800", "420"], ["June", "2600", "760"], ["July", "4100", "1350"], ["August", "4400", "1500"], ["September", "3000", "900"]];
  rows.forEach((r, i) => r.forEach((v, c) => v && (wb = SM.inputCell(wb, wb.sheets[0].id, "ABC"[c] + (i + 1), v))));
  commitOffice(sheet, "Data", wb);
  await window.jt.quiet();
  app.activateDoc(deckDoc);
  for (let i = 0; i < 100 && app.officeUI?.doc !== deckDoc; i++) await new Promise((r) => setTimeout(r, 50));
  await window.jt.quiet();
  const v = app.officeUI;
  let d = M.applyTheme(v.deck, v.deck.theme.id, { bg: "#141a3a", text: "#f9ecd8", accent: "#f47c5d", accent2: "#7fe0c3", heading: "Georgia", body: "Inter" });
  const plan = [
    ["title", { title: "Café Aurora", subtitle: "Coffee with northern lights" }, ["world"], "picture-full"],
    ["title-content", { title: "Mina, first guest", body: "I came for a coffee and stayed until the sky turned green." }, ["fire"], "quote"],
    ["title-content", { title: "Why here", body: "Every ferry lands here\nDark enough for the lights\nOpen all winter" }, ["sky"], "picture-bleed"],
    ["title-content", { title: "The market", body: "94,000 people pass the harbor every summer\n3 ferries a day, all year\n0 cafés open after six" }, [], "number-hero"],
    ["title-content", { title: "Our first summer", body: "Breakfast grows faster than coffee: from May to August it more than triples." }, ["chart"], "data"],
    ["title-content", { title: "Small menu, fresh every day", body: "" }, ["table"], "data-large"],
    ["title-content", { title: "Three places to sit", body: "Courtyard: out of the wind\nWindmill: with a view\nCampfire: until midnight" }, ["house", "mill", "fire"], "team"],
    ["title-content", { title: "On the way", body: "March: the oven arrives\nApril: tasting with the neighbors\n1 May: opening day" }, [], "timeline"],
    ["title-content", { title: "The look", body: "One poster, one cup, three lights. Seen from every ferry." }, ["poster"], "picture-right"],
    ["section", { title: "The harbor has a new light", subtitle: "See you on 1 May" }, [], "statement-color"],
  ];
  d = { ...d, slides: M.fixOrder(plan.map(([l, x]) => ({ ...M.makeSlide(d, l, x), ord: undefined })), "ord") };
  v.commit("Text", d);
  for (const [i, [, , extra, id]] of plan.entries()) {
    v.goTo(v.deck.slides[i].id);
    for (const [k, name] of extra.entries()) {
      if (name === "chart") await v.insertChartFrom({ spreadsheet: "Guests", type: "column" });
      else if (name === "table") {
        v.insertTable(4, 3);
        v.commit("Text", M.updateElements(v.deck, v.slide.id, [v.slide.elements.at(-1).id], () => ({ rows: [["", "Price", "From"], ["Filter coffee", "3.20 €", "roasted in the village"], ["Cinnamon bun", "2.80 €", "our own oven"], ["Harbor breakfast", "9.50 €", "the farm across the bay"]], style: { size: 24 } })));
      } else {
        await v.insertImageBytes(new Uint8Array(await (await fetch(pics[name])).arrayBuffer()), `${name}.jpg`);
        v.commit("Move", M.updateElements(v.deck, v.slide.id, [v.slide.elements.at(-1).id], () => ({ x: 100 * k })));
      }
    }
    const idea = suggest(v.deck, v.slide.id).find((o) => o.id === id);
    if (!idea) throw new Error(`${id} is not offered on slide ${i + 1}`);
    v.toggleLook(true);
    v.select([]);
    await window.jt.quiet();
    const button = () => document.querySelector(`[data-idea="${id}"]`);
    for (let n = 0; n < 40 && !button(); n++) await new Promise((r) => setTimeout(r, 50)); // suggestions follow a moment later
    button().click();
    await window.jt.quiet();
  }
}

journeys.push({
  name: "slides-pictures",
  options: { studio: "office" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "slides");
    const art = "/assets/launch/artwork.webp";
    await j.eval(cafe, { world: art, fire: art, house: art, mill: art, poster: art, sky: art });
    const s = await j.eval(async () => {
      const { deck } = window.openfini.officeUI;
      const all = deck.slides.flatMap((x) => x.elements);
      return { slides: deck.slides.length, masks: all.filter((e) => e.type === "image" && e.mask === "ellipse").length, chart: all.find((e) => e.type === "chart")?.source?.range, table: all.some((e) => e.type === "table"), scrim: all.some((e) => e.gradient?.stops.some((x) => x.alpha < 1)), off: document.querySelector('.of-tk-ribbon [aria-label="Font"], [aria-label="Font"]').disabled };
    });
    j.equal(s, { slides: 10, masks: 4, chart: "A1:C6", table: true, scrim: true, off: true }, "pictures, chart, table and a resting font field");
    await j.shot("data");
  },
});
