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
  ...[1028, 1280].map((width) => ({
    name: `low-window-code-steps-${width}`,
    timeout: 240000,
    options: { studio: "code", view: { width, height: 900 }, prefs: { protectedMode: true } },
    async run(j) {
      await pageWithTerminal(j);
      // a real xterm in the panel (a browser has no shell), with text, scrolled back and focused
      await j.eval(async () => {
        const { Terminal } = await import("/vendor/xterm/xterm.js");
        await new Promise((ok) => document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "/vendor/xterm/xterm.css", onload: ok })));
        const box = document.createElement("div");
        document.querySelector(".of-dockhost--bottom .of-bottom__body--term").replaceChildren(box);
        const term = (window.testTerm = new Terminal({ rows: 5, cols: 40, allowProposedApi: true }));
        term.open(box);
        await new Promise((ok) => term.write(Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\r\n"), ok));
        term.scrollToLine(20);
        term.focus();
        // what happens to the dock: `draws` new contents, `heights` every other height it gets
        const seen = (window.seen = { draws: 0, heights: [], loops: 0 });
        const host = document.querySelector(".of-dockhost--bottom");
        const layout = document.querySelector(".of-layout");
        new MutationObserver(() => seen.draws++).observe(host, { childList: true });
        let last = layout.style.getPropertyValue("--of-dockb-h");
        new MutationObserver(() => {
          const now = layout.style.getPropertyValue("--of-dockb-h");
          if (now !== last) seen.heights.push((last = now));
        }).observe(layout, { attributes: true, attributeFilter: ["style"] });
        window.addEventListener("error", (e) => /ResizeObserver/.test(e.message) && seen.loops++);
      });
      const term = () => ({ text: window.testTerm.buffer.active.getLine(59)?.translateToString(true), at: window.testTerm.buffer.active.viewportY, shown: document.querySelector(".of-dockhost--bottom .xterm-rows")?.textContent.includes("line 21"), focus: !!document.activeElement?.closest(".of-dockhost--bottom .xterm") });
      // xterm draws in the next frame, not when it scrolls
      await j.until(() => document.querySelector(".of-dockhost--bottom .xterm-rows")?.textContent.includes("line 21"), "the terminal is drawn");
      const before = await j.eval(term);
      j.equal([before.text, before.shown, before.focus], ["line 59", true, true], "the terminal at the start");
      const heights = Array.from({ length: 29 }, (_, i) => 900 - i * 12);
      let folds = 0;
      let was = false;
      for (const height of [...heights, ...heights.toReversed()]) {
        await j.eval(() => void Object.assign(window.seen, { draws: 0, heights: [] }));
        await j.s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        const step = await j.eval(async () => {
          await window.jt.frames(8);
          const count = () => window.seen.draws + window.seen.heights.length;
          const n = count();
          await window.jt.frames(4);
          return { ...window.seen, rest: count() === n, folded: !!document.querySelector(".of-dkstrip--bottom") };
        });
        j.ok(step.rest && step.draws <= 1 && step.heights.length <= 2 && !step.loops, `${height}: ${JSON.stringify(step)}`);
        if (step.folded !== was) folds++;
        was = step.folded;
        if (!step.folded) j.equal(await j.eval(term), before, `the terminal at ${height}`);
      }
      j.ok(folds === 2 || (folds === 0 && width === 1280), `folds once and opens once: ${folds}`);
    },
  })),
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
