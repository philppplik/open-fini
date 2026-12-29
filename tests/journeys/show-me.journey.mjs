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
  const sky = x.createLinearGradient(0, 0, 0, 420);
  sky.addColorStop(0, "#9ec9ec"), sky.addColorStop(1, "#e8f1f6");
  x.fillStyle = sky, x.fillRect(0, 0, 640, 420);
  x.fillStyle = "#a33a2c", x.beginPath(), x.ellipse(320, 400, 130, 140, 0, 0, 7), x.fill();
  x.fillStyle = "#d9a27c", x.beginPath(), x.ellipse(320, 190, 62, 78, 0, 0, 7), x.fill();
  x.fillStyle = "#3a2417", x.beginPath(), x.ellipse(320, 140, 68, 46, 0, 0, 7), x.fill();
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
      await j.until(() => window.openfini.studio === "layout" && /1 of 1/.test(document.querySelector(".of-coach.is-guide .of-coach__count").textContent), "Layout is open");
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
      await done(j, () => Object.values(window.openfini.officeUI.sheet.cells).some((c) => /^=SUM/i.test(c.f || "")), "the total is there");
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
      await j.eval(() => void Promise.resolve(window.openfini.run("help.showMe", { question: "How do I knit a scarf?" })).catch((e) => (window.showMeError = String(e.stack))));
      await j.until(() => /no guide for this/i.test(document.querySelector("sl-dialog[open]")?.textContent || ""), "it says so").catch(async (e) => { throw new Error(`${e.message} ${await j.eval(() => `${window.showMeError} ${document.querySelector("sl-dialog[open]")?.textContent.slice(0, 300)}`)}`); });
      j.ok(await j.eval(() => !document.querySelector(".of-coach.is-guide")), "and does not lead anywhere");
      await j.shot("honest");
    },
  },
];
