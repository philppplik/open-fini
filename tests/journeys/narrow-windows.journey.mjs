// Narrow windows: at phone, tablet and small laptop widths the main area of every studio stays usable, the panels are
// one tap away and nothing sits outside the window without a way to scroll to it. The functions run in the page (they
// are sent as text), so they must not use anything from this file.

const WIDTHS = [390, 600, 768, 1024];

/** What to look at: a studio and how to get a document there (none for the start pages). */
const VIEWS = [
  { name: "start", studio: "vector" },
  { name: "vector", studio: "vector", doc: "canvas" },
  { name: "pixel", studio: "pixel", doc: "canvas" },
  { name: "layout", studio: "layout", doc: "canvas" },
  { name: "code", studio: "code", doc: "web" },
  { name: "vibe", studio: "vibe" },
  { name: "office-home", studio: "office" },
  { name: "office-document", studio: "office", doc: "document" },
  { name: "office-sheet", studio: "office", doc: "sheet" },
  { name: "office-slides", studio: "office", doc: "slides" },
  { name: "office-board", studio: "office", doc: "board" },
  { name: "scene-start", studio: "scene" },
  { name: "scene", studio: "scene", doc: "scene" },
  { name: "proto-start", studio: "proto" },
  { name: "proto", studio: "proto", doc: "proto" },
  { name: "world-start", studio: "world" },
  { name: "world", studio: "world", doc: "world" },
  { name: "sound-start", studio: "sound" },
  { name: "sound", studio: "sound", doc: "sound" },
];

/** Opens an empty document of a kind in the page. */
async function openDocument(kind, studio) {
  const app = window.openfini;
  if (kind === "canvas") app.newDoc({ name: "Narrow", width: 600, height: 400, studio }), app.setStudio(studio);
  else if (kind === "web") {
    (await import("/src/ui/code/start.js")).newEmptyWebsite(app);
  } else if (kind === "scene") await (await import("/src/scene/host.js")).newScene(app, { template: "title" });
  else if (kind === "proto") await (await import("/src/proto/host.js")).newProto(app, { starter: "desktop" });
  else if (kind === "world") await (await import("/src/world/host.js")).newWorld(app, { starter: "studio" });
  else if (kind === "sound") await (await import("/src/sound/index.js")).newSound(app, { start: "song" });
  else await (await import("/src/ui/office/open.js")).createOfficeDocument(app, kind, {});
}

/** The width of the main area, and every control in the frame around it that cannot be reached. */
function measureFrame() {
  const W = window.innerWidth;
  const seen = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const main = document.querySelector(".of-canvasarea").getBoundingClientRect();
  const lost = [];
  for (const el of document.querySelectorAll(".of-layout :is(button, input, select, textarea, a[href], [role=button])")) {
    if (!seen(el)) continue;
    let r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    let left = 0;
    let right = W;
    let reach = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.position === "fixed") break;
      if (cs.overflowX === "visible") continue;
      if (/auto|scroll/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) reach = true;
      const b = p.getBoundingClientRect();
      left = Math.max(left, b.left);
      right = Math.min(right, b.right);
    }
    if (!reach && (r.left < left - 2 || r.right > right + 2)) lost.push(`${el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30) || el.className} (${Math.round(r.left)} to ${Math.round(r.right)} of ${Math.round(left)} to ${Math.round(right)})`);
  }
  return { width: Math.round(main.width), height: Math.round(main.height), left: Math.round(main.left), right: Math.round(main.right), lost: [...new Set(lost)] };
}

/** Clicks the button of a drawer. Returns null when the studio has no panels there now, else how much of it shows. */
async function pressDrawer(side) {
  const btn = document.querySelector(`.of-dktoggle--${side}`);
  if (!btn.checkVisibility()) return null;
  btn.click();
  await new Promise((r) => setTimeout(r, 350)); // the slide
  const dock = document.querySelector(side === "left" ? ".of-dockhost--left" : ".of-dock");
  const r = dock.getBoundingClientRect();
  return { open: btn.getAttribute("aria-expanded") === "true", shown: getComputedStyle(dock).visibility === "visible", left: Math.round(r.left), right: Math.round(r.right) };
}

/** Opens every section of the Settings. Returns the ones that have to be scrolled sideways. */
async function wideSettings() {
  window.openfini.emit("dialog", { id: "preferences" });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 100 && !document.querySelector(".of-set__tab"); i++) await wait(50);
  await wait(300);
  const bad = [];
  for (let i = 0; i < document.querySelectorAll(".of-set__tab").length; i++) {
    const tab = document.querySelectorAll(".of-set__tab")[i];
    tab.click();
    await wait(250); // some sections load on first use
    const body = document.querySelector(".of-set__body");
    const r = body.getBoundingClientRect();
    if (body.scrollWidth > body.clientWidth + 1 || r.left < 0 || r.right > window.innerWidth) bad.push(tab.textContent.trim());
  }
  return bad;
}

const height = 844;
const resize = async (j, width) => {
  await j.s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await j.until((w) => window.innerWidth === w, `a window ${width} px wide`, 5000, width);
  await j.eval(() => new Promise((r) => setTimeout(r, 400))); // the header fits itself, drawers finish sliding
};
const prefs = { labsProto: true, labsWorld: true, labsSound: true };

export const journeys = [
  {
    // the cards need the desktop app; here only their look counts: a long label stays inside its button
    name: "narrow-model-button",
    options: { studio: "vector" },
    async run(j) {
      const over = await j.eval(() => {
        const box = document.createElement("div");
        box.className = "of-local";
        box.style.width = "190px";
        box.innerHTML = '<div class="of-local__cards"><div class="of-local__card best"><div class="of-vrow"><button class="of-btn primary">Herunterladen und starten (3,4 GB)</button></div></div></div>';
        document.body.append(box);
        const b = box.querySelector("button");
        const text = document.createRange();
        text.selectNodeContents(b);
        const [r, t] = [b.getBoundingClientRect(), text.getBoundingClientRect()];
        box.remove();
        return Math.max(r.top - t.top, t.bottom - r.bottom, r.left - t.left, t.right - r.right);
      });
      j.ok(over <= 0, `the label is ${over}px larger than its button`);
    },
  },
  ...VIEWS.map((v) => ({
    name: `narrow-${v.name}`,
    // German: its labels are longer
    options: { studio: v.studio, lang: "de", view: { width: WIDTHS[0], height }, prefs },
    async run(j) {
      if (v.doc) await j.eval(openDocument, v.doc, v.studio);
      await j.eval(() => new Promise((r) => setTimeout(r, 1000))); // the studio loads on first use
      for (const width of WIDTHS) {
        await resize(j, width);
        const m = await j.eval(measureFrame);
        // up to 960 px only the toolbox stands beside the main area; above, the docks may take their share
        const least = width <= 960 ? width - 50 : 380;
        j.ok(m.width >= least, `${v.name} at ${width} px: the main area is ${m.width} px wide, expected at least ${least}`);
        j.ok(m.height >= 480, `${v.name} at ${width} px: the main area is ${m.height} px high`);
        j.equal(m.lost, [], `${v.name} at ${width} px: controls outside the window`);
        if (width > 960) continue;
        for (const side of ["left", "right"]) {
          const d = await j.eval(pressDrawer, side);
          if (!d) continue;
          j.ok(d.open && d.shown && d.left >= 0 && d.right <= width && d.right - d.left >= 180, `${v.name} at ${width} px: the ${side} panels do not open inside the window: ${JSON.stringify(d)}`);
          const closed = await j.eval(pressDrawer, side);
          j.ok(!closed.open && !closed.shown, `${v.name} at ${width} px: the ${side} panels do not close`);
        }
      }
    },
  })),
  {
    name: "narrow-settings",
    options: { studio: "vector", lang: "de", view: { width: WIDTHS[0], height }, prefs },
    async run(j) {
      j.equal(await j.eval(wideSettings), [], "sections of the Settings that need sideways scrolling");
    },
  },
  {
    name: "narrow-tabs",
    options: { studio: "vector", lang: "de", view: { width: WIDTHS[0], height }, prefs },
    async run(j) {
      const strip = () => {
        const box = document.querySelector(".of-doctabs");
        const css = getComputedStyle(box);
        const b = box.getBoundingClientRect();
        const r = document.querySelector(".of-doctab.active").getBoundingClientRect();
        return r.left >= b.left + parseFloat(css.paddingLeft) - 1 && r.right <= b.right - parseFloat(css.paddingRight) + 1;
      };
      await j.eval(() => {
        for (let i = 1; i <= 7; i++) window.openfini.newDoc({ name: `Entwurf Nummer ${i}`, width: 300, height: 200, studio: "vector" });
      });
      const settle = () => j.eval(() => new Promise((r) => setTimeout(r, 150)));
      await settle();
      j.equal(await j.eval(strip), true, "the tab of the newest document is in the strip");
      for (const i of [0, 3, 6]) {
        await j.eval((n) => window.openfini.activateDoc(window.openfini.docs[n]), i);
        await settle();
        j.equal(await j.eval(strip), true, `the tab of document ${i + 1} is in the strip`);
      }
      await resize(j, 600);
      await settle();
      await resize(j, WIDTHS[0]);
      await settle();
      j.equal(await j.eval(strip), true, "still there after the window became narrower");
      // the strip stays where the person scrolled it while the same document is open
      const kept = await j.eval(() => {
        const box = document.querySelector(".of-doctabs");
        box.scrollLeft = 0;
        window.openfini.emit("docs");
        return box.scrollLeft;
      });
      j.equal(kept, 0, "a look at the other tabs is not undone");
    },
  },
];
