// The panels of Layout in a narrow window, in the dark and in both languages: nothing is cut off, every control has a
// name. And facing pages: text runs on over a spread, objects cross the spine.
import { newLayout, openTab, onPage } from "./layout-lib.mjs";

/** Buttons and fields of the panels whose text is cut off or that have no name for a screen reader. */
const faults = (j) => j.eval(() => {
  const out = [];
  for (const root of document.querySelectorAll(".of-data, .of-styles, .of-pages")) {
    if (!window.jt.visible(root)) continue;
    const box = root.getBoundingClientRect();
    for (const b of root.querySelectorAll("button, input, select, sl-select, sl-input, sl-switch")) {
      if (!window.jt.visible(b)) continue;
      const r = b.getBoundingClientRect();
      const name = b.getAttribute("aria-label") || b.label || b.title || b.textContent.trim() || b.closest("label")?.textContent.trim() || b.labels?.[0]?.textContent.trim();
      if (!name) out.push(`no name: ${b.outerHTML.slice(0, 120)}`);
      if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`outside: ${name}`);
      if (b.tagName === "BUTTON" && b.scrollWidth > b.clientWidth + 1) out.push(`cut off: ${name}`);
    }
  }
  return out;
});
async function panels(j) {
  await newLayout(j, 2);
  await j.shot("pages");
  const bad = await faults(j);
  await openTab(j, "styles");
  await j.eval(() => [...document.querySelectorAll(".of-styles button")].find((b) => /Standards|defaults/.test(b.textContent)).click());
  await j.settle();
  await j.shot("styles");
  bad.push(...(await faults(j)));
  await j.run("layout.dataMerge");
  await j.until(() => !!document.querySelector(".of-merge"), "the data merge");
  await j.eval(() => [...document.querySelectorAll(".of-merge button")].find((b) => /Beispiel|example/i.test(b.textContent)).click());
  await j.settle();
  await j.shot("merge");
  bad.push(...(await faults(j)));
  for (const add of ["addTableNode", "addChartNode"]) {
    await j.eval(async (f) => void (await import("/src/core/data-nodes.js"))[f](window.openfini, { preset: "column" }), add);
    await openTab(j, "data");
    await j.shot(add);
    bad.push(...(await faults(j)));
  }
  j.equal(bad, [], "controls without a name or cut off");
}

export const journeys = [
  { name: "layout-panels-de-390-dark", options: { studio: "layout", lang: "de", theme: "dark", view: { width: 390, height: 780 } }, run: panels },
  { name: "layout-panels-en", options: { studio: "layout", lang: "en" }, run: panels },
  { name: "layout-panels-de", options: { studio: "layout", lang: "de" }, run: panels },
  {
    name: "layout-facing",
    options: { studio: "layout", lang: "en" },
    async run(j) {
      await newLayout(j, 3);
      await j.eval(() => window.openfini.run("layout.facingPages", { facing: true }));
      await j.eval(async () => {
        const app = window.openfini;
        const { addTextNode } = await import("/src/core/text-ops.js");
        addTextNode(app, { text: Array.from({ length: 45 }, (_x, i) => `Line ${i + 1}`).join("\n"), x: 60, y: 60, w: 400, h: 500, defaults: { char: { fontSize: 24 } } });
        await app.run("layout.autoflow");
      });
      await j.until(() => window.openfini.doc.pages[2].root.children.length > 0, "the text runs over the spread");
      const layout = () => j.eval(() => window.openfini.doc.pages.map((p) => `${p.x},${p.y}`));
      const at = await layout();
      j.equal(at[1].split(",")[1], at[2].split(",")[1], "pages 2 and 3 lie side by side");
      await j.eval(() => { window.openfini.doc.settings.snap = false; });
      await j.run("view.fitAll");
      await j.key("V");
      await j.drag(await onPage(j, 1, 300, 555), await onPage(j, 2, 300, 700));
      j.equal(await j.eval(() => window.openfini.doc.pages.map((p) => p.root.children.length)), [1, 0, 2], "a frame crosses the spine");
      await j.run("edit.undo");
      j.equal(await j.eval(() => window.openfini.doc.pages.map((p) => p.root.children.length)), [1, 1, 1], "and comes back");
      await j.shot("spread");
    },
  },
];
