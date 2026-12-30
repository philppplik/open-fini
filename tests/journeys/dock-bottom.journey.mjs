// A panel docked at the bottom, in every studio: it can be seen and used, its edge can be dragged, and the height is there
// again after a reload. One list for all studios, so a new one cannot be forgotten: `dock-bottom-list` compares it with
// the registry. The functions run in the page (they are sent as text), so they must not use anything from this file.

/** name -> studio, document, and the panel to dock at the bottom. */
const VIEWS = {
  vector: ["vector", "canvas", "layers"],
  pixel: ["pixel", "canvas", "layers"],
  layout: ["layout", "canvas", "pages"],
  code: ["code", "web", "style"],
  vibe: ["vibe", "", "vibe-canvas"],
  document: ["office", "document", "doc-outline"],
  slides: ["office", "slides", "slides-thumbs"],
  board: ["office", "board", "board-library"],
  scene: ["scene", "scene", "scene-media"],
  proto: ["proto", "proto", "proto-layers"],
  world: ["world", "world", "world-assets"],
  sound: ["sound", "sound", "sound-library"],
};
const WINDOWS = [{ width: 1440, height: 900 }, { width: 1024, height: 700 }];

async function openDocument(kind, studio) {
  const app = window.openfini;
  if (kind === "canvas") app.newDoc({ name: "Dock", width: 600, height: 400, studio }), app.setStudio(studio);
  else if (kind === "web") (await import("/src/ui/code/start.js")).newEmptyWebsite(app);
  else if (kind === "scene") await (await import("/src/scene/host.js")).newScene(app, { template: "title" });
  else if (kind === "proto") await (await import("/src/proto/host.js")).newProto(app, { starter: "desktop" });
  else if (kind === "world") await (await import("/src/world/host.js")).newWorld(app, { starter: "studio" });
  else if (kind === "sound") await (await import("/src/sound/index.js")).newSound(app, { start: "song" });
  else if (kind) await (await import("/src/ui/office/open.js")).createOfficeDocument(app, kind, {});
}

/** The panel in the bottom dock as a person sees it, or what is wrong with it. */
function look(id) {
  const box = (el) => el.getBoundingClientRect();
  const host = document.querySelector(".of-dockhost--bottom");
  const tab = host.querySelector(`[data-panel="${id}"]`);
  if (!tab) return { error: "the panel is not in the bottom dock" };
  const body = tab.closest(".of-dkgroup").querySelector(".of-dock__body");
  const b = box(body);
  const status = box(document.querySelector(".of-status"));
  const main = box(document.querySelector(".of-canvasarea"));
  const top = document.elementFromPoint(b.left + b.width / 2, b.bottom - 12);
  // content below the edge must be in something that scrolls
  const lost = [...body.querySelectorAll("button, input, select, textarea")].filter((el) => {
    if (!el.checkVisibility({ visibilityProperty: true }) || box(el).bottom <= b.bottom + 1) return false;
    for (let p = el.parentElement; p; p = p === body ? null : p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return false;
    return true;
  });
  return { height: Math.round(box(host).height), body: Math.round(b.height), main: Math.round(main.height), above: main.bottom <= box(host).top + 1, inside: box(host).bottom <= status.top + 1, uncovered: !!top && body.contains(top), lost: lost.length };
}

const edgePoint = () => {
  const r = document.querySelector(".of-dkedge--bottom").getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

async function check(j, id, why) {
  await j.until((p) => !!document.querySelector(`.of-dockhost--bottom [data-panel="${p}"]`), `${id} in the bottom dock (${why})`, 15000, id);
  const m = await j.eval(look, id);
  j.ok(!m.error && m.above && m.inside && m.uncovered && !m.lost && m.main >= 150, `${why}: ${JSON.stringify(m)}`);
  return m;
}

const prefs = { labsProto: true, labsWorld: true, labsSound: true };

export const journeys = [
  {
    name: "dock-bottom-list",
    options: { studio: "vector", prefs },
    async run(j) {
      const ids = await j.eval(async () => (await import("/src/studios/index.js")).studioIds());
      const known = new Set(Object.values(VIEWS).map((v) => v[0]));
      j.equal(ids.filter((id) => !known.has(id)), [], "studios without a check of the bottom dock");
    },
  },
  ...Object.entries(VIEWS).flatMap(([name, [studio, kind, id]]) =>
    WINDOWS.map((view) => ({
      name: `dock-bottom-${name}-${view.width}`,
      options: { studio, view, prefs },
      async run(j) {
        const open = async () => {
          await j.eval(openDocument, kind, studio);
          await j.until(async (p) => {
            const d = (await import("/src/studios/index.js")).dockDef(window.openfini.dockKey());
            return [d?.top, d?.bottom, d?.closed].flat().includes(p); // the board starts with its panels closed
          }, "the panels of the document", 20000, id);
        };
        await open();
        // the menu of the group that holds the panel
        await j.eval((p) => window.openfini.dock.reveal(p), id);
        await j.click(await j.until((p) => {
          const b = document.querySelector(`[data-panel="${p}"]`)?.closest(".of-dkgroup")?.querySelector(".of-dkgroup__menu");
          const r = b?.getBoundingClientRect();
          return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
        }, "the panel menu", 8000, id));
        await j.click(await j.until(() => {
          const it = [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.checkVisibility() && x.textContent.includes("Dock Bottom"));
          const r = it?.getBoundingClientRect();
          return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
        }, "Dock Bottom in the menu", 5000));
        // code above the page in a low window: both keep their height first, the dock gets what is left (low-window.journey.mjs)
        const tight = name === "code" && view.height === 700;
        const first = await check(j, id, "docked");
        j.ok(first.body >= (tight ? 70 : 150), `there is room for content at once: ${JSON.stringify(first)}`);

        // drag the edge up, then down as far as it goes
        const from = await j.eval(edgePoint);
        await j.drag(from, { x: from.x, y: from.y - 60 });
        const taller = await check(j, id, "dragged up");
        j.ok(taller.height > first.height || taller.main <= 200 || tight, `dragging the edge makes it taller: ${first.height} to ${taller.height}`);
        const at = await j.eval(edgePoint);
        await j.drag(at, { x: at.x, y: view.height - 5 });
        const low = await check(j, id, "dragged down");
        j.ok(low.body >= 60, `the smallest height still shows content: ${JSON.stringify(low)}`);

        // back up a little, and the same height after a reload
        const again = await j.eval(edgePoint);
        await j.drag(again, { x: again.x, y: again.y - 77 });
        const kept = (await check(j, id, "dragged up again")).height;
        await j.load();
        await open();
        // up to 4 px apart: Code in the low window leaves the dock 2 px above its smallest height, and there 110 is stored
        // while 112 is drawn (the bars above are the same before and after). A lost setting would differ by far more.
        const back = (await check(j, id, "after a reload")).height;
        j.ok(Math.abs(back - kept) <= 4, `the height after a reload: ${kept}, then ${back}`);
        await j.shot("bottom");
      },
    })),
  ),
];
