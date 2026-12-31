// Styles, running text and the table of contents of Layout by hand.
import { newLayout, openTab, onPage, reopen } from "./layout-lib.mjs";

/** Font size of every text on the pages, as drawn. */
const sizes = (j) => j.eval(async () => {
  const { getStoryLayout } = await import("/src/engine/dl.js");
  const { doc } = window.openfini;
  return doc.pages.map((p) => p.root.children.filter((n) => n.type === "text").map((n) => Math.round(getStoryLayout(doc, n).result.frames[0].lines[0].runs[0].font.size)).join()).join(" / ");
});
const text = (j, page, o) => j.eval(async (i, a) => {
  const { addTextNode } = await import("/src/core/text-ops.js");
  const app = window.openfini;
  return addTextNode(app, { ...a, parent: app.doc.pages[i].root, select: false }).id;
}, page, o);

export const journeys = [{
  name: "layout-styles",
  options: { studio: "layout", lang: "de" },
  async run(j) {
    await newLayout(j, 2);
    for (const i of [0, 1]) await text(j, i, { text: `Titel ${i + 1}`, x: 60, y: 60, w: 480, h: 120, defaults: { char: { fontSize: 24 } } });
    await openTab(j, "styles");
    await j.click("text=Standards hinzufügen");
    const row = (n) => j.eval((x) => {
      const b = [...document.querySelectorAll(".of-stylerow__name")].find((e) => e.textContent.startsWith(x));
      const r = b.getBoundingClientRect();
      return { x: r.x + 20, y: r.y + r.height / 2, on: b.getAttribute("aria-pressed"), text: b.textContent };
    }, n);
    for (const i of [0, 1]) {
      await j.click(await onPage(j, i, 80, 80));
      await j.click(await row("Überschrift 1"));
    }
    j.equal(await sizes(j), "40 / 40", "both headings have the style");
    j.equal((await row("Überschrift 1")).on, "true", "the panel shows the style of the selected text");

    // the look changes by hand, then the style takes it over: the other page follows
    await j.eval(async () => (await import("/src/studios/tools/text.js")).applyCharFormat(window.openfini, { fontSize: 64 }));
    await j.settle();
    j.equal(await sizes(j), "40 / 64", "only the selected text changed");
    j.ok((await row("Überschrift 1")).text.endsWith("+"), "a plus shows the difference");
    await j.click('[aria-label="„Überschrift 1“ an das Aussehen des gewählten Textes anpassen"]');
    j.equal(await sizes(j), "64 / 64", "every text with the style follows");
    j.ok(!(await row("Überschrift 1")).text.endsWith("+"), "no difference is left");
    await j.shot("updated");
    await reopen(j);
    j.equal(await sizes(j), "64 / 64", "after saving and reopening");

    // table of contents: on a page of its own, then updated in place
    await j.run("layout.toc");
    await j.until(() => window.openfini.doc.pages.length === 3, "a new page for the contents");
    await j.run("layout.toc");
    await j.pause(300);
    j.equal(await j.eval(() => window.openfini.doc.pages.map((p) => p.root.children.filter((n) => n.toc).length)), [0, 1, 0], "there is one table of contents");
    await j.shot("contents");
  },
}, {
  name: "layout-autoflow",
  options: { studio: "layout", lang: "en" },
  async run(j) {
    await newLayout(j, 2);
    await text(j, 0, { text: Array.from({ length: 70 }, (_x, i) => `Line ${i + 1}`).join("\n"), x: 60, y: 60, w: 480, h: 400, defaults: { char: { fontSize: 24 } } });
    await text(j, 1, { text: "Stays alone", x: 60, y: 60, w: 300, h: 100 });
    const at = await onPage(j, 0, 540, 460);
    await j.click(await onPage(j, 0, 100, 100));
    await j.settle();
    await j.click({ x: at.x, y: at.y - 20 }); // the red plus
    await j.until(() => /Flow/.test(document.querySelector(".of-ctx, [role=menu]")?.textContent || ""), "the plus offers what to do");
    await j.shot("menu");
    await j.click("text=Autoflow Text into New Pages");
    await j.until(() => window.openfini.doc.pages.length > 4, "pages are added");
    const state = () => j.eval(async () => {
      const { getStoryLayout } = await import("/src/engine/dl.js");
      const { doc } = window.openfini;
      const f = doc.pages[0].root.children[0];
      return { rest: getStoryLayout(doc, f).result.overflow, last: doc.pages.at(-1).root.children.length, frames: doc.framesOfStory(f.storyId).length, pages: doc.pages.length };
    });
    const s = await state();
    j.ok(!s.rest && s.last === 1 && s.frames === s.pages - 1, `all text is visible and nothing is covered: ${JSON.stringify(s)}`);
    await reopen(j);
    j.equal(await state(), s, "after saving and reopening");
    await j.shot("flowed");
  },
}];
