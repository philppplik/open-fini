// "Show me" (docs/show-me.md): each prepared guide is followed as a person would, by pressing what the pointer shows.
// Nothing may change before the person acts, and a guide ends only when the thing has really happened.
import { installState, officeFixture, pageDesignFixture } from "./lib.mjs";

const card = () => document.querySelector(".of-coach.is-guide");
const DE = { lang: "de", theme: "dark" };

/** What the ring stands on, as a point of the window. */
const spot = (j) => j.eval(() => {
  const r = document.querySelector(".of-coach__ring").getBoundingClientRect();
  return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
});
const text = (j) => j.eval(() => document.querySelector(".of-coach.is-guide .of-coach__body")?.textContent || "");
const step = (j) => j.eval(() => document.querySelector(".of-coach.is-guide .of-coach__count")?.textContent || "");
const until = (j, re) => j.until((s) => new RegExp(s, "i").test(document.querySelector(".of-coach.is-guide")?.textContent || ""), `the card says ${re}`, 15000, re);

/** Presses what is shown until the step changes: menus and panels on the way are opened by the person, too. */
async function follow(j, tries = 6) {
  const was = await step(j);
  for (let i = 0; i < tries && (await step(j)) === was && !(await j.eval(() => /^(Done|Fertig)$/.test(document.querySelector(".of-coach.is-guide .of-coach__title")?.textContent))); i++) {
    const words = await text(j);
    const p = await spot(j);
    j.ok(p, `something is shown for “${words}”`);
    await j.shot(`way-${i}`);
    await j.click(p);
    await j.until((w) => (document.querySelector(".of-coach.is-guide .of-coach__body")?.textContent || "") !== w, "the card goes on", 8000, words);
    await j.settle();
  }
}

async function begin(j, question) {
  const before = await j.eval(() => window.openfini.doc?.rev ?? null);
  await j.eval((q) => void window.openfini.run("help.showMe", { question: q }), question);
  await j.until(card, "the card");
  await j.until(() => document.querySelector(".of-aicursor.is-in") || document.querySelector(".of-coach__ring").style.display === "none", "the pointer");
  j.equal(await j.eval(() => window.openfini.doc?.rev ?? null), before, "nothing has changed by showing");
}
const done = async (j, check, what) => {
  await until(j, "Done|Fertig");
  j.ok(await j.eval(check), what);
  await j.shot("done");
  await j.key("Escape");
  await j.until(() => !document.querySelector(".of-coach.is-guide"), "Escape closes the card");
};

const PHOTO = async () => {
  const app = window.openfini;
  const c = Object.assign(document.createElement("canvas"), { width: 640, height: 420 });
  const x = c.getContext("2d");
  // a portrait, drawn: soft background, light from the left, neck and shoulders, a little grain
  const grad = (x0, y0, x1, y1, ...cs) => { const g = x.createLinearGradient(x0, y0, x1, y1); cs.forEach((k, i) => g.addColorStop(i / (cs.length - 1), k)); return g; };
  const oval = (fill, ...a) => { x.fillStyle = fill; x.beginPath(); x.ellipse(...a, 0, 0, 7); x.fill(); };
  x.fillStyle = grad(0, 0, 0, 420, "#b9d3e6", "#d9e4e4", "#b8c9a8"), x.fillRect(0, 0, 640, 420);
  x.filter = "blur(18px)";
  for (const [a, b, r, k] of [[70, 300, 90, "#8fae84"], [560, 280, 110, "#7f9f7c"], [180, 120, 50, "#e9f1f2"], [500, 90, 60, "#f3f6f4"]]) oval(k, a, b, r, r);
  x.filter = "blur(0.8px)";
  oval(grad(180, 0, 470, 0, "#38577d", "#243a57"), 320, 440, 150, 125);
  x.fillStyle = grad(285, 0, 355, 0, "#d9a582", "#a87353"), x.fillRect(290, 235, 60, 95);
  oval("#33211a", 320, 165, 82, 92);
  oval(grad(262, 0, 378, 0, "#ecc0a0", "#c08c6b"), 320, 188, 58, 76);
  x.fillStyle = "#33211a", x.beginPath(), x.moveTo(260, 180), x.quadraticCurveTo(290, 100, 350, 118), x.quadraticCurveTo(382, 130, 380, 185), x.quadraticCurveTo(350, 140, 260, 180), x.fill();
  for (const a of [298, 342]) oval("#2a1d18", a, 188, 5, 4);
  x.strokeStyle = "#9a5a4a", x.lineWidth = 3, x.beginPath(), x.arc(320, 218, 16, 0.4, 2.7), x.stroke();
  x.filter = "none";
  const px = x.getImageData(0, 0, 640, 420);
  for (let i = 0, k = 7; i < px.data.length; i += 4) { k = (k * 16807) % 2147483647; const n = (k % 9) - 4; for (let q = 0; q < 3; q++) px.data[i + q] += n; }
  x.putImageData(px, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const { openDroppedFiles } = await import("/src/ui/open-drop.js");
  await openDroppedFiles(app, [{ path: "photo.png", file: new File([blob], "photo.png", { type: "image/png" }) }]);
  app.select([]);
};

const cutOut = (name, options, question) => ({
  name,
  options,
  async run(j) {
    await installState(j);
    await j.eval(PHOTO);
    await begin(j, question);
    await j.shot("begin");
    await j.click(await j.eval(() => { const r = document.querySelector(".of-canvasarea").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.45 }; }));
    await j.until(() => /2/.test(document.querySelector(".of-coach.is-guide .of-coach__count").textContent[0]), "the second step");
    await follow(j); // Select ▸ Select Subject
    await follow(j); // Layers ▸ Add mask
    await done(j, () => !!window.openfini.activeNode?.mask, "the layer has a mask");
  },
});

export const journeys = [
  cutOut("show-me-cut-out", { view: { width: 1280, height: 860 } }, "How do I cut somebody out?"),
  cutOut("show-me-cut-out-390", { view: { width: 390, height: 780 }, ...DE }, "Wie stelle ich jemanden frei?"),
  {
    name: "show-me-corners",
    options: { view: { width: 1280, height: 860 }, ...DE },
    async run(j) {
      await installState(j);
      await j.eval(pageDesignFixture, "vector");
      await j.eval(() => window.openfini.select([]));
      await begin(j, "Wie runde ich die Ecken ab?");
      // the person does it another way: over the layer list, not on the canvas
      await j.eval(() => { const a = window.openfini; const find = (l) => l.flatMap((n) => [n, ...find(n.children || [])]); a.select([find(a.page.root.children).find((n) => n.type === "rect")]); });
      await j.until(() => /^2/.test(document.querySelector(".of-coach.is-guide .of-coach__count").textContent), "it goes on");
      await j.eval(() => window.openfini.select([]));
      await j.until(() => /^1/.test(document.querySelector(".of-coach.is-guide .of-coach__count").textContent), "and back when the selection is gone");
      await j.eval(() => { const a = window.openfini; const find = (l) => l.flatMap((n) => [n, ...find(n.children || [])]); a.select([find(a.page.root.children).find((n) => n.type === "rect")]); });
      await j.until(() => window.jt.visible(document.querySelector('[data-field="Corner radius"]')), "the field");
      await j.until(() => document.querySelector(".of-coach__ring").getBoundingClientRect().width > 0, "the ring");
      await j.shot("field");
      await j.click('[data-field="Corner radius"] input', { count: 3 });
      await j.type("24");
      await j.key("Enter");
      await done(j, () => [window.openfini.activeNode.r].flat()[0] === 24, "the corners are round");
    },
  },
  {
    name: "show-me-page-number",
    options: { view: { width: 1280, height: 860 } },
    async run(j) {
      await installState(j);
      await j.eval(pageDesignFixture, "vector"); // the guide leads to Layout first
      await begin(j, "How do I add page numbers?");
      j.ok(/Layout/.test(await text(j)), "it says where");
      await j.click(await spot(j));
      await j.until(() => window.openfini.studio === "layout" && /Text/.test(document.querySelector(".of-coach.is-guide .of-coach__body").textContent), "Layout is open");
      await follow(j);
      await done(j, () => window.openfini.page.root.children.some(function has(n) { return n.type === "text" || !!n.children?.some(has); }), "the number is there");
    },
  },
  {
    name: "show-me-sum",
    options: { view: { width: 1280, height: 860 }, ...DE },
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "sheet");
      await j.eval(() => { const v = window.openfini.officeUI; for (const [r, x] of [[0, "3"], [1, "4"], [2, "5"]]) v.goTo(`A${r + 1}`), v.commitInput(x, "down"); v.goTo("C1"); });
      await begin(j, "Summe unten");
      await j.shot("cell");
      await j.eval(() => window.openfini.officeUI.goTo("A4"));
      await j.until(() => /SUMME/.test(document.querySelector(".of-coach.is-guide .of-coach__body").textContent), "the formula");
      await j.shot("formula");
      await j.click(".of-tk-formula__input");
      await j.type("=SUMME(A1:A3)");
      await j.key("Enter");
      await done(j, async () => JSON.stringify(await window.jt.tool("sheet_read_range", { range: "A4:A4" })).includes("12"), "the total is there");
    },
  },
  {
    name: "show-me-cut-clip",
    options: { view: { width: 1280, height: 860 } },
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "scene");
      await j.eval(() => window.openfini.sceneUI.select?.([]));
      const n = await j.eval(() => Object.keys(window.openfini.sceneUI.seqModel().clips).length);
      await begin(j, "How do I split a clip?");
      await j.eval(() => { const s = window.openfini.sceneUI; const c = Object.values(s.seqModel().clips)[0]; s.select([c.id]); });
      await j.until(() => /playhead/.test(document.querySelector(".of-coach.is-guide .of-coach__body").textContent), "the playhead");
      await j.shot("playhead");
      await j.eval(() => { const s = window.openfini.sceneUI; const c = s.seqModel().clips[s.selection()[0]]; s.seek(c.start + c.dur / 2); });
      await j.until(() => /^3/.test(document.querySelector(".of-coach.is-guide .of-coach__count").textContent), "the cut");
      await follow(j);
      await done(j, (n) => Object.keys(window.openfini.sceneUI.seqModel().clips).length > 0, "two clips");
      j.ok((await j.eval(() => Object.keys(window.openfini.sceneUI.seqModel().clips).length)) > n, "one clip more");
    },
  },
  {
    name: "show-me-not-found",
    options: { view: { width: 390, height: 780 } },
    async run(j) {
      await installState(j);
      await j.eval(() => void window.openfini.run("help.showMe", { question: "How do I knit a scarf?" }));
      await j.until(() => /no guide for this/i.test(document.querySelector("sl-dialog[open]")?.textContent || ""), "it says so");
      j.ok(await j.eval(() => !document.querySelector(".of-coach.is-guide")), "and does not lead anywhere");
      await j.shot("honest");
    },
  },
  {
    name: "show-me-every-guide",
    options: { view: { width: 1400, height: 900 }, prefs: { labsWorld: true } },
    timeout: 150000,
    async run(j) {
      await installState(j);
      // every guide in its own studio: each control exists, and there is a way to it
      const problems = await j.eval(async () => {
        const app = window.openfini;
        const [{ GUIDES }, C] = await Promise.all([import("/src/ui/guide/guides.js"), import("/src/ui/guide/controls.js")]);
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const out = [];
        const open = {
          vector: () => app.newDoc({ name: "V", width: 600, height: 400, studio: "vector" }), layout: () => app.newDoc({ name: "L", width: 600, height: 400, studio: "layout" }), pixel: () => app.newDoc({ name: "P", width: 600, height: 400, studio: "pixel" }),
          scene: async () => (await import("/src/scene/host.js")).newScene(app, { template: "title" }), world: async () => (await import("/src/world/host.js")).newWorld(app, { starter: "studio" }),
          sheet: async () => (await import("/src/ui/office/open.js")).createOfficeDocument(app, "sheet", {}), slides: async () => (await import("/src/ui/office/open.js")).createOfficeDocument(app, "slides", {}),
        };
        for (const g of GUIDES) {
          const kind = g.studio === "office" ? (g.id === "slides" ? "slides" : "sheet") : g.studio || "vector";
          await open[kind]();
          if (["vector", "pixel", "layout"].includes(kind)) {
            app.setStudio(kind);
            if (kind !== "pixel") await window.jt.tool("add_shape", { type: "rect", x: 50, y: 50, w: 200, h: 100 }), app.select([app.page.root.children.at(-1)]);
          }
          await wait(900); // the editor of the document before is still there for a moment
          for (let i = 0; i < 40 && !g.here(app); i++) await wait(150);
          if (!g.here(app) && !["cut-out"].includes(g.id)) out.push(`${g.id}: its studio does not count as open`);
          if (kind === "scene") app.sceneUI.select([Object.values(app.sceneUI.seqModel().clips)[0].id]);
          if (kind === "world") app.worldUI.select?.([Object.values(app.worldUI.project.model.nodes).find((n) => n.type === "mesh")?.id].filter(Boolean));
          await wait(700); // the panels follow the selection a moment later
          for (const s of g.steps) {
            const id = typeof s.control === "function" ? s.control(app) : s.control;
            let x = C.locate(app, id, s.in);
            // a control in a panel behind another one: the tab that the guide points at brings it out
            if (s.in && !C.exists(app, id) && x.el) {
              x.el.click();
              await wait(600);
              x = C.locate(app, id, s.in);
            }
            for (let i = 0; i < 20 && !C.exists(app, id); i++) await wait(150);
            x = C.locate(app, id, s.in);
            if (!C.exists(app, id)) out.push(`${g.id}: ${id} does not exist`);
            // the timeline of a 3D scene comes with the first key
            if (!x.el && !/^(cmd:(select.subject|align|sheet)|control:layer.mask|area:keys)/.test(id)) out.push(`${g.id}: ${id} is not on the screen (${x.way})`);
          }
        }
        return out;
      });
      for (const p of problems) console.log(p);
      j.equal(problems.length, 0, "every guide has its controls");
    },
  },
  {
    name: "show-me-compare",
    options: { view: { width: 1280, height: 800 } },
    timeout: 90000,
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        await window.openfini.newDoc({ name: "Tools", width: 600, height: 400, studio: "vector" });
        (await import("/src/ui/guide/ask.js")).openShowMe(window.openfini, "Which vector tools are there?");
      });
      const says = (what, why) => j.until((w) => (document.querySelector(".of-coach")?.innerText || "").includes(w), why, 15000, what);
      const press = (name) => j.eval((n) => [...document.querySelectorAll(".of-coach button")].find((b) => !b.hidden && b.textContent.trim() === n)?.click(), name);
      await says("whole objects", "the first tool with what it is for");
      await j.shot("compare-1");
      await press("Next");
      await says("ready-made shapes", "Next goes to the next tool");
      await press("Back");
      await says("whole objects", "Back goes to the one before");
      j.equal(await j.eval(() => window.openfini.tool?.id), "move", "looking changes nothing");
      for (let i = 0; i < 7; i++) {
        await press("Next");
        await new Promise((r) => setTimeout(r, 300));
      }
      await says("Rest the pointer", "the end says what one can do next");
    },
  },
  {
    name: "show-me-gradients-390",
    options: { view: { width: 390, height: 844 }, ...DE },
    timeout: 90000,
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        const app = window.openfini;
        await app.newDoc({ name: "Verlauf", width: 600, height: 400, studio: "vector" });
        await window.jt.tool("add_shape", { type: "ellipse", x: 150, y: 80, w: 260, h: 240 });
        app.select([app.page.root.children.at(-1)]);
        (await import("/src/ui/guide/ask.js")).openShowMe(app, "Wie funktionieren die Verläufe?");
      });
      const card = () => j.eval(() => document.querySelector(".of-coach")?.innerText || "");
      await j.until(() => !!document.querySelector(".of-coach"), "the guide starts");
      await new Promise((r) => setTimeout(r, 1200));
      await j.shot("way");
      // open what the ring is on until the first gradient is shown
      for (let i = 0; i < 4 && (await j.eval(async () => !!(await import("/src/ui/guide/controls.js")).locate(window.openfini, "control:fill.linear", "appearance").way)); i++) {
        await j.eval(async () => (await import("/src/ui/guide/controls.js")).locate(window.openfini, "control:fill.linear", "appearance").el?.click());
        await new Promise((r) => setTimeout(r, 1200));
      }
      await j.until(() => /1 von|2 von/.test(document.querySelector(".of-coach")?.innerText || ""), "the first gradient");
      await j.shot("linear");
      j.ok(await j.eval(() => /gerade/.test(document.querySelector(".of-coach").innerText)), "it says what a linear gradient is for");
      j.ok(!/fill\.linear/.test(await card()), "the card has the name of the control");
      const fits = await j.eval(() => {
        const c = document.querySelector(".of-coach").getBoundingClientRect();
        return c.left >= 0 && c.right <= innerWidth && c.top >= 0 && c.bottom <= innerHeight;
      });
      j.ok(fits, "the card is inside the window");
    },
  },
  {
    name: "show-me-where-is-what",
    options: { view: { width: 1280, height: 800 } },
    timeout: 90000,
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        await window.openfini.newDoc({ name: "Tour", width: 600, height: 400, studio: "vector" });
        (await import("/src/ui/guide/ask.js")).openShowMe(window.openfini, "Wo ist was in Pixel?");
      });
      await j.until(() => /Pixel/.test(document.querySelector(".of-coach")?.innerText || ""), "it leads to Pixel first");
      await j.eval(() => window.openfini.setStudio("pixel"));
      await j.until(async () => (await import("/src/ui/tour.js")).isTourActive(), "then the tour of the studio starts");
    },
  },
];
