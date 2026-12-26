// Pixel's option bars, menus and layer list: nothing is cut off, dependent options show only when they matter, the
// 3D preview hides the untouched photo, an adjustment opens with a double click, Layout commands stay away.
import { at, blank } from "./pixel-lib.mjs";

const tool = async (j, id) => {
  await j.eval((t) => window.openfini.setTool(t), id);
  await j.until((t) => window.openfini.tool.id === t && window.openfini.tool.impl !== null, `the tool ${id}`, 15000, id);
  await j.settle();
  await j.settle();
};

/** What is wrong with the option bar: overlapping or cut off controls. */
const barFaults = (j) => j.eval(() => {
  const bar = document.querySelector(".of-contextbar");
  const box = bar.getBoundingClientRect();
  const seen = [...bar.querySelectorAll(".of-form:not(.of-contextbar__more) > *, .of-form:not(.of-contextbar__more) .of-num, .of-inline > *, .of-contextbar__left > sl-dropdown, .of-contextbar__right > *")].filter((e) => e.getClientRects().length && !e.querySelector(".of-inline")).map((e) => ({ r: e.getBoundingClientRect(), n: e.textContent.trim().slice(0, 20) }));
  const out = [];
  for (const a of seen) {
    if (a.r.right > box.right + 1) out.push(`cut off: ${a.n}`);
    for (const b of seen) if (a !== b && a.r.left < b.r.left && a.r.right > b.r.left + 1 && a.r.right < b.r.right) out.push(`${a.n} covers ${b.n}`);
  }
  return out;
});

export const journeys = [
  {
    name: "pixel-option-bars",
    options: { studio: "pixel", lang: "de", view: { width: 1280, height: 800 } },
    async run(j) {
      await blank(j);
      for (const id of ["crop", "transform-3d", "color-range", "wand", "liquify", "brush", "patch", "gradient", "perspective-crop"]) {
        await tool(j, id);
        j.equal((await barFaults(j)).join("; "), "", `the bar of ${id}`);
        await j.shot(`bar-${id}`);
      }
      await tool(j, "crop");
      const width = () => j.eval(() => { const i = [...document.querySelectorAll(".of-contextbar .of-slider, .of-contextbar .of-num")]; return i.filter((e) => /eigene|custom/i.test(e.textContent) && !e.hidden).length; });
      j.equal(await width(), 0, "no fields for a ratio of one's own");
      await j.eval(() => window.openfini.setToolOption("crop", "ratio", "custom"));
      await j.settle();
      j.ok((await width()) >= 2, "Custom shows its two fields");
      j.equal((await barFaults(j)).join("; "), "", "the bar of crop with a ratio of one's own");
      await j.eval(() => window.openfini.setToolOption("crop", "ratio", "free"));
    },
  },
  {
    name: "pixel-3d-preview",
    options: { studio: "pixel", lang: "en" },
    async run(j) {
      await blank(j);
      await j.run("select.none");
      await tool(j, "transform-3d");
      await j.drag(await at(j, 0, 0), await at(j, 90, 60));
      await j.settle();
      await j.shot("3d-preview");
      const seen = () => j.eval(() => {
        const { app } = { app: window.openfini };
        const [x, y] = app.pageToScreen(20, 20);
        const c = app.cv.main;
        const k = c.width / app.view.w;
        return [...c.getContext("2d").getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3).join(",");
      });
      j.ok((await seen()) !== "0,0,255", "the untouched photo is hidden behind the preview");
      await j.key("Escape");
      await j.settle();
      await j.settle();
      j.equal(await seen(), "0,0,255", "Escape shows the photo again");
    },
  },
  {
    name: "pixel-menus",
    options: { studio: "pixel", lang: "en" },
    async run(j) {
      await blank(j);
      const menu = async (name) => {
        await j.click(`text=${name}`);
        await j.settle();
        await j.settle();
        const items = await j.eval((n) => [...document.querySelectorAll(`sl-dropdown[data-menu="${n}"] > sl-menu > sl-menu-item`)].map((e) => e.firstChild.textContent + (e.disabled ? " (off)" : "")), name);
        await j.key("Escape");
        await j.settle();
        return items;
      };
      const doc = await menu("Document");
      j.ok(!doc.some((i) => /Page|Photo Edits/.test(i)), `Document has no pages: ${doc}`);
      j.ok((await menu("Photo")).includes("Auto Levels"), "photo edits at the first level");
      const at110 = await at(j, 110, 110);
      const context = async () => {
        await j.eval(() => window.openfini.setTool("move"));
        await j.click(at110, { button: "right" });
        await j.until(() => !!document.querySelector("sl-menu-item[data-key='edit.cut']"), "the context menu");
        await j.settle();
        const items = await j.eval(() => [...document.querySelectorAll("sl-menu-item[data-key='edit.cut']")].at(-1).parentElement.innerText);
        await j.shot("context-menu");
        await j.key("Escape");
        return items;
      };
      const items = await context();
      j.ok(/Invert/.test(items) && /New Adjustment/.test(items) && !/Curves|Expand Stroke/.test(items), `context menu: ${items}`);
      // an adjustment opens with a double click
      await j.eval(async () => { (await import("/src/core/raster.js")).addEffectLayer(window.openfini, "adjustment", "levels"); window.openfini.dock.reveal("color"); });
      await j.settle();
      const row = await j.eval(() => { const r = document.querySelector(".of-layers__list [aria-selected='true']").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await j.click(row, { count: 2 });
      await j.until(() => { const e = document.querySelector(".of-adj__widget"); return !!e?.getClientRects().length; }, "the controls of the adjustment");
    },
  },
];
