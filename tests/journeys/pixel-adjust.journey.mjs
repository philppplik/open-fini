// The Adjust panel as a person uses it: opening without a change leaves nothing behind, graphs are dragged and work
// with the keyboard, a drag is one undo step, controls have names, long names fit.
import { at, blank } from "./pixel-lib.mjs";

const open = async (j, id) => {
  await j.eval((e) => {
    openfini.dock.reveal("adjustments");
    if (!document.querySelector(`.of-adj__item[data-effect="${e}"]`)) for (const b of document.querySelectorAll('.of-adj__all[aria-expanded="false"]')) b.click();
  }, id);
  await j.until((e) => !!document.querySelector(`.of-adj__item[data-effect="${e}"]`), `the entry ${id}`, 9000, id);
  await j.eval((e) => { const b = document.querySelector(`.of-adj__item[data-effect="${e}"]`); b.scrollIntoView({ block: "center" }); b.click(); }, id);
  await j.until(() => !!document.querySelector(".of-adj__bar"), `the page of ${id}`, 9000);
  await j.settle();
  await j.settle();
};
const back = async (j) => {
  await j.eval(() => document.querySelector(".of-adj__bar .of-ibtn").click());
  await j.until(() => !!document.querySelector(".of-adj__search"), "the first level");
  await j.settle();
};
const state = (j) => j.eval(() => ({ names: openfini.page.root.children.map((n) => n.name), step: openfini.doc.history.index, redo: openfini.doc.history.canRedo, active: openfini.activeNode?.name ?? null }));
const params = (j) => j.eval(() => openfini.activeNode.params);
/** A point of an element, x and y from 0 to 1. */
const spot = (j, sel, x, y) => j.eval((s, u, v) => { const e = document.querySelector(s); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width * u, y: r.y + r.height * v }; }, sel, x, y);

export const journeys = [
  {
    name: "pixel-adjust-open",
    options: { studio: "pixel", lang: "en" },
    async run(j) {
      await blank(j);
      await j.run("select.none");
      const start = JSON.stringify(await state(j));
      for (const id of ["curves", "levels", "hsl", "color-balance", "develop", "black-white", "invert", "gaussian-blur"]) {
        await open(j, id);
        j.equal((await state(j)).names.length, 2, `${id} is shown on the picture`);
        await back(j);
        const now = await state(j);
        j.equal(JSON.stringify({ ...now, step: JSON.parse(start).step }), start, `${id}: Back leaves no trace`);
        j.equal(now.step, JSON.parse(start).step, `${id}: no undo step`);
      }
      // Keep, and leaving by choosing another layer
      await open(j, "invert");
      await j.click("text=Keep");
      await back(j);
      j.equal((await state(j)).names.length, 2, "Keep keeps it");
      j.ok(await j.eval(() => !!document.querySelector(".of-adj__used")), "it is in the list");
      await j.eval(() => document.querySelector(".of-adj__open").click());
      await j.until(() => !!document.querySelector(".of-adj__bar"), "its page again");
      await back(j);
      await open(j, "curves");
      await j.eval(() => openfini.select([openfini.page.root.children[0]]));
      await j.settle();
      j.equal((await state(j)).names.length, 2, "an untouched curve goes when another layer is chosen");
      // a second one goes on top of the first
      await j.eval(() => openfini.select([openfini.page.root.children[0]]));
      await open(j, "vignette");
      j.equal((await state(j)).names[2], "Vignette", "the newest is on top");
      await back(j);
      // the search
      await j.eval(() => { const s = document.querySelector(".of-adj__search"); s.value = "glit"; s.dispatchEvent(new Event("input")); });
      j.equal(await j.eval(() => [...document.querySelectorAll(".of-adj__item")].map((b) => b.dataset.effect).join()), "glitch", "search");
    },
  },
  {
    name: "pixel-adjust-graphs",
    options: { studio: "pixel", lang: "en" },
    async run(j) {
      await blank(j);
      await j.run("select.none");
      await open(j, "curves");
      let step = (await state(j)).step;
      const cv = ".of-cv__canvas";
      await j.drag(await spot(j, cv, 0.5, 0.5), await spot(j, cv, 0.5, 0.25));
      await j.settle();
      let p = await params(j);
      j.equal(p.master.length, 3, "a point more");
      j.ok(Math.abs(p.master[1][1] - 0.75) < 0.03, `the line follows: ${p.master[1]}`);
      j.equal((await state(j)).step, step + 1, "a drag is one step");
      await j.key("ArrowDown");
      await j.settle();
      j.ok((await params(j)).master[1][1] < p.master[1][1], "arrow key");
      await j.key("3");
      await j.settle();
      j.ok(Math.abs((await params(j)).master[1][1] - 0.3) < 0.01, "a digit sets the output");
      const from = await spot(j, cv, 0.5, 0.7);
      await j.drag(from, { x: from.x, y: (await spot(j, cv, 0.5, 0)).y - 40 });
      await j.settle();
      j.equal((await params(j)).master.length, 2, "a point pulled out disappears");
      await j.run("edit.undo");
      await j.settle();
      j.equal((await params(j)).master.length, 3, "undo brings it back");
      await back(j);

      await open(j, "levels");
      step = (await state(j)).step;
      await j.drag(await spot(j, ".of-lv__strip .black", 0.5, 0.5), await spot(j, ".of-lv__strip", 0.25, 0.5));
      await j.settle();
      j.ok(Math.abs((await params(j)).inBlack - 64) < 4, "black handle");
      j.equal((await state(j)).step, step + 1, "one step");
      await back(j);

      await open(j, "color-balance");
      await j.drag(await spot(j, ".of-wheel__disc", 0.5, 0.5), await spot(j, ".of-wheel__disc", 0.9, 0.5));
      await j.settle();
      p = await params(j);
      j.ok(p.shadowsCyanRed > 60 && p.shadowsMagentaGreen < -20, `toward red: ${p.shadowsCyanRed}, ${p.shadowsMagentaGreen}`);
      await j.key("Delete");
      await j.settle();
      j.equal((await params(j)).shadowsCyanRed, 0, "Delete resets the wheel");
      await back(j);

      await open(j, "hsl");
      const seen = () => j.eval(async () => { const { buildPageDL } = await import("/src/engine/dl.js"); const { renderToCanvas } = await import("/src/engine/backends/canvas.js"); const c = renderToCanvas(buildPageDL(openfini.doc, openfini.page), { scale: 1, width: 400, height: 300 }).getContext("2d"); return [[...c.getImageData(20, 20, 1, 1).data].slice(0, 3), [...c.getImageData(110, 110, 1, 1).data].slice(0, 3)]; });
      const before = await seen();
      await j.drag(await spot(j, ".of-hue__canvas", 240 / 360, 0.46), await spot(j, ".of-hue__canvas", 240 / 360, 0.9)); // blue down
      await j.settle();
      p = await params(j);
      j.ok(p.ranges?.blue[1] < -60 && p.saturation === 0, `only blue: ${JSON.stringify(p)}`);
      const after = await seen();
      j.ok(after[0][2] < before[0][2] && String(after[1]) === String(before[1]), `the blue ground fades, the red square stays: ${after.join(" | ")}`);
      await j.shot("hue");
    },
  },
  {
    name: "pixel-adjust-list",
    options: { studio: "pixel", lang: "en" },
    async run(j) {
      await blank(j);
      await j.run("select.none");
      // white balance: a click on the picture sets both values
      await open(j, "white-balance");
      await j.eval(() => document.querySelector(".of-adj__widget .of-lv__drop").click());
      await j.click(await at(j, 20, 20)); // the blue ground
      await j.settle();
      j.ok((await params(j)).temperature > 10, `warmer: ${JSON.stringify(await params(j))}`);
      // strength by keyboard is kept with the layer
      await j.eval(() => { const r = [...document.querySelectorAll(".of-adj__foot sl-range")][0]; r.value = 40; r.dispatchEvent(new CustomEvent("sl-input")); r.dispatchEvent(new CustomEvent("sl-change")); });
      await j.settle();
      j.equal(await j.eval(() => openfini.activeNode.opacity), 0.4, "strength");
      await back(j);
      await open(j, "invert");
      await j.click("text=Keep");
      await back(j);
      const rows = () => j.eval(() => [...document.querySelectorAll(".of-adj__used")].map((r) => r.querySelector(".of-adj__name").textContent + r.querySelector(".of-adj__pct").textContent).join());
      j.equal(await rows(), "Invert100%,White Balance40%", "the list shows the top one first");
      await j.eval(() => document.querySelectorAll(".of-adj__open")[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })));
      await j.settle();
      await j.settle();
      j.equal(await rows(), "White Balance40%,Invert100%", "Alt + up moves it up");
      await j.run("edit.undo");
      await j.settle();
      j.equal(await rows(), "Invert100%,White Balance40%", "one step back");
      // holding shows the picture without them, without an undo step
      const step = (await state(j)).step;
      const vis = () => j.eval(() => openfini.page.root.children.slice(1).map((n) => n.visible).join());
      const spotAt = await spot(j, ".of-adj__auto .of-ibtn", 0.5, 0.5);
      const hold = (type) => j.s("Input.dispatchMouseEvent", { type, ...spotAt, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
      await hold("mousePressed");
      j.equal(await vis(), "false,false", "hidden while held");
      await hold("mouseReleased");
      j.equal(await vis(), "true,true", "back");
      j.equal((await state(j)).step, step, "no undo step");
      await j.eval(() => document.querySelector('.of-adj__used [aria-label="Hide"]').click());
      await j.settle();
      j.equal(await vis(), "true,false", "the eye hides one");
    },
  },
  {
    name: "pixel-adjust-names",
    options: { studio: "pixel", lang: "de", view: { width: 1280, height: 720 } },
    async run(j) {
      await blank(j);
      for (const id of ["curves", "levels", "color-balance", "hsl", "selective-color", "develop", "channel-mixer", "shadows-highlights"]) {
        await open(j, id);
        const bad = await j.eval(() => {
          const el = document.querySelector(".of-adj");
          const box = el.getBoundingClientRect();
          const out = [];
          for (const b of el.querySelectorAll("button, input, canvas, [role=slider], sl-range")) {
            if (!b.closest("[hidden]") && !(b.getAttribute("aria-label") || b.textContent.trim() || b.placeholder)) out.push(`no name: ${b.className}`); // also in folded groups
            if (!b.getClientRects().length) continue;
            if (b.getBoundingClientRect().right > box.right + 1) out.push(`cut off: ${b.className} ${b.textContent}`);
          }
          return out;
        });
        j.equal(bad.join("; "), "", id);
        await j.shot(id);
        await back(j);
      }
    },
  },
  {
    name: "pixel-adjust-room",
    options: { studio: "pixel", lang: "en", view: { width: 1280, height: 720 } },
    async run(j) {
      await blank(j);
      await j.run("select.none");
      // many adjustments scroll in their own box, the choices below stay in sight
      await j.eval(async () => {
        const { addEffectLayer } = await import("/src/core/raster.js");
        for (const id of ["curves", "levels", "hsl", "invert", "color-balance", "vibrance", "exposure"]) await addEffectLayer(openfini, "adjustment", id);
        openfini.select([openfini.page.root.children[0]]);
        openfini.dock.reveal("adjustments");
      });
      await j.until(() => document.querySelectorAll(".of-adj__used").length === 7, "the list");
      const seen = await j.eval(() => { const item = document.querySelector(".of-adj__item").getBoundingClientRect(), body = document.querySelector(".of-adj").closest(".of-dock__body").getBoundingClientRect(); return { item: item.top, end: body.bottom, scrolls: document.querySelector(".of-adj__useds").scrollHeight > document.querySelector(".of-adj__useds").clientHeight }; });
      j.ok(seen.scrolls && seen.item < seen.end, `the first choice is in sight: ${JSON.stringify(seen)}`);
      // Auto says what it does
      await j.eval(() => document.querySelector(".of-adj__auto sl-dropdown").show());
      await j.settle();
      j.equal(await j.eval(() => [...document.querySelectorAll(".of-adj__auto sl-menu-item")].map((m) => m.textContent).join()), "Auto Levels,Auto Contrast,Auto Color", "Auto menu");
      await j.eval(() => document.querySelector(".of-adj__auto sl-menu-item").click());
      await j.until(() => openfini.activeNode?.name === "Auto Levels", "Auto Levels is added");
      await j.settle();
      // Levels in a low window: Strength without scrolling
      const low = await j.eval(() => ({ strength: document.querySelector(".of-adj__foot sl-range").getBoundingClientRect().bottom, end: document.querySelector(".of-adj").closest(".of-dock__body").getBoundingClientRect().bottom, open: document.querySelector(".of-lv__fold").open }));
      j.ok(!low.open && low.strength <= low.end, `Strength in sight: ${JSON.stringify(low)}`);
      await j.shot("levels");
      // an own arrangement of the panels stays after a restart
      const share = () => j.eval(() => +document.querySelector(".of-dock__split").getAttribute("aria-valuenow"));
      j.equal(await share(), 66, "two thirds by default");
      const s = await spot(j, ".of-dock__split", 0.5, 0.5);
      await j.drag(s, { x: s.x, y: s.y - 110 });
      const own = await share();
      j.ok(own < 60, `moved: ${own}`);
      await j.eval(() => new Promise((r) => setTimeout(r, 700)));
      await j.eval(() => { setTimeout(() => location.reload(), 0); });
      await j.eval(() => new Promise((r) => setTimeout(r, 300))).catch(() => {});
      await j.until(() => !!document.querySelector(".of-dock__split"), "the app again", 20000);
      j.equal(await share(), own, "the saved arrangement");
    },
  },
];
