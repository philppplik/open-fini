// A low window with a panel docked at the bottom: the page, the canvas and the editor keep a usable height, and the dock
// gives way. The functions run in the page (they are sent as text), so they must not use anything from this file.

const WINDOWS = [{ width: 1028, height: 779 }, { width: 1280, height: 720 }, { width: 900, height: 700 }, { width: 390, height: 780 }];

/** A page from a file (so with the notice of the protected mode) and the terminal below it. */
async function openPage() {
  const { openTextDocument } = await import("/src/ui/code/open-document.js");
  const html = "<!doctype html><title>Page</title><body style='margin:0;background:#12a150'><h1>Page</h1>";
  await openTextDocument(window.openfini, { name: "index.html", bytes: new TextEncoder().encode(html) });
}

/** What a person sees: visible heights of the main parts. */
function look() {
  const shown = (sel) => {
    const el = [...document.querySelectorAll(sel)].find((x) => x.checkVisibility());
    if (!el) return null;
    const r = el.getBoundingClientRect();
    let [top, bottom] = [r.top, r.bottom];
    for (let p = el.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      const b = p.getBoundingClientRect();
      if (o !== "visible" || p.matches(".of-canvasarea")) [top, bottom] = [Math.max(top, b.top), Math.min(bottom, b.bottom)];
    }
    return Math.max(0, Math.round(bottom - top));
  };
  return { page: shown(".of-prev__stage"), editor: shown(".of-editor__host"), notice: shown(".of-protbanner"), tools: shown(".of-vp"), main: shown(".of-canvasarea"), dock: shown(".of-dockhost--bottom"), body: shown(".of-dockhost--bottom .of-dock__body") };
}

/** Waits until two looks in a row are the same (icons and controls load after the page), and returns the last one. */
async function settled(j) {
  let last = "";
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 300));
    const now = JSON.stringify(await j.eval(look));
    if (now === last) break;
    last = now;
  }
  return JSON.parse(last);
}

const inDock = (id) => !!document.querySelector(`.of-dockhost--bottom [data-panel="${id}"]`);

async function pageWithTerminal(j) {
  await j.eval(openPage);
  await j.until(() => window.openfini.codeUI?.built && document.querySelector(".of-prev__frame"), "the page");
  await j.run("code.terminal");
  await j.until(inDock, "the terminal", 15000, "code-terminal");
  await j.until(() => customElements.get("sl-select") && customElements.get("sl-icon"), "the controls");
  return settled(j);
}

const usable = (j, m, why) => j.ok(m.page >= 195 && m.editor >= 155 && m.notice > 0 && m.notice <= 40, `${why}: ${JSON.stringify(m)}`);

/** The other studios with a panel docked at the bottom. */
const OTHERS = { vector: ["canvas", "layers", ".cv"], pixel: ["canvas", "layers", ".cv"], office: ["document", "doc-outline", ".of-canvasarea"], scene: ["scene", "scene-media", ".of-canvasarea"] };

async function openOther(kind, studio) {
  const app = window.openfini;
  if (kind === "canvas") app.newDoc({ name: "Low", width: 600, height: 400, studio }), app.setStudio(studio);
  else if (kind === "scene") await (await import("/src/scene/host.js")).newScene(app, { template: "title" });
  else await (await import("/src/ui/office/open.js")).createOfficeDocument(app, kind, {});
}

export const journeys = [
  ...WINDOWS.map((view) => ({
    name: `low-window-code-${view.width}`,
    options: { studio: "code", view, prefs: { protectedMode: true } },
    async run(j) {
      const m = await pageWithTerminal(j);
      await j.shot("terminal");
      usable(j, m, "with the terminal");
      j.ok(m.dock >= 110 && m.body >= 60, `the terminal stays usable: ${JSON.stringify(m)}`);
    },
  })),
  {
    name: "low-window-code-fold",
    options: { studio: "code", view: WINDOWS[0], prefs: { protectedMode: true } },
    async run(j) {
      const resize = (height) => j.s("Emulation.setDeviceMetricsOverride", { width: 1028, height, deviceScaleFactor: 1, mobile: false });
      const start = await pageWithTerminal(j);
      // a height set by hand
      const edge = await j.eval(() => {
        const r = document.querySelector(".of-dkedge--bottom").getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      await j.drag(edge, { x: edge.x, y: edge.y + 25 });
      const set = await settled(j);
      j.ok(set.dock < start.dock && set.dock >= 110, `the edge can be dragged: ${start.dock} to ${set.dock}`);
      // too low for the page, the code and the terminal: the terminal is a strip, and a click still shows it
      await resize(660);
      const low = await settled(j);
      j.ok(low.dock <= 36, `the dock folds: ${JSON.stringify(low)}`);
      usable(j, low, "folded");
      await j.click(".of-dkstrip--bottom .of-dkstrip__expand");
      await j.until(() => document.querySelector(".of-dkflyout .of-dock__body")?.offsetHeight > 200, "the terminal over the page");
      await j.shot("folded");
      await j.key("Escape");
      await resize(779);
      j.equal((await settled(j)).dock, set.dock, "the height set by hand is back");
    },
  },
  ...Object.entries(OTHERS).map(([studio, [kind, id, main]]) => ({
    name: `low-window-${studio}`,
    options: { studio },
    async run(j) {
      await j.eval(openOther, kind, studio);
      await j.until((p) => window.openfini.dock.panelMenu(p).length > 0, "the panels", 20000, id);
      await j.eval((p) => window.openfini.dock.panelMenu(p).find((x) => x.label === "Dock Bottom").run(), id);
      await j.until(inDock, "the panel at the bottom", 8000, id);
      for (const view of WINDOWS) {
        await j.s("Emulation.setDeviceMetricsOverride", { ...view, deviceScaleFactor: 1, mobile: false });
        const m = await settled(j);
        const height = await j.eval((sel) => document.querySelector(sel).getBoundingClientRect().height, main);
        await j.shot(`${view.width}`);
        j.ok(height >= 200 && m.dock >= 150 && m.body >= 110, `${view.width} x ${view.height}: main area ${height}, ${JSON.stringify(m)}`);
      }
    },
  })),
];
