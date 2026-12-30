// The contrast check in the real app (issue #305): what it says is compared with the pixels of the page. The same labels
// get their color in different ways; the answer is the same, and the repair leaves readable text alone.
import { newLayout } from "./layout-lib.mjs";

export const journeys = [{
  name: "layout-contrast",
  options: { studio: "layout", lang: "en" },
  async run(j) {
    for (const how of ["add_text", "set_style", "style"]) {
      await newLayout(j, 1);
      const r = await j.eval(async (way) => {
        const app = window.openfini;
        const { doc } = app;
        const { createOpenFiniTools } = await import("/src/vibe/tools/index.js");
        const { exportRaster } = await import("/src/core/io.js");
        const { contrastRatio } = await import("/src/vibe/script-lib.js");
        const ctx = {};
        const tools = new Map(createOpenFiniTools(app, ctx).map((t) => [t.name, t]));
        ctx.lookup = (n) => tools.get(n);
        const run = (n, a) => tools.get(n).run(a, {});
        await run("add_shape", { type: "rect", x: 0, y: 0, w: 600, h: 400, fill: "#091220" });
        const names = {};
        for (const [name, color, x, y] of [["Light45", "#fff7e6", 40, 45], ["Dark45", "#091220", 320, 45], ["Gold135", "#ffd164", 40, 135], ["Gray135", "#555555", 320, 135], ["Light500", "#fff7e6", 40, 500], ["Dark500", "#091220", 320, 500]]) {
          const { id } = await run("add_text", { text: name, x, y, fontSize: 34, ...(way === "add_text" && { color }) });
          names[id] = name;
          if (way === "set_style") await run("set_style", { ids: [id], fill: color });
          if (way !== "style") continue;
          const { storyId } = doc.find(id);
          doc.setStyles({ ...doc.styles, paragraph: { ...doc.styles.paragraph, [name]: { name, attrs: {}, char: { color } } } });
          doc.setStory(storyId, { paragraphs: [{ ...doc.stories[storyId].story.paragraphs[0], styleId: name }] });
        }
        /** Background and text color of every label, read from the picture of the page. */
        const seen = async () => {
          const png = await exportRaster(app, { page: app.page, format: "png", scale: 1 });
          const bmp = await createImageBitmap(new Blob([png.bytes]));
          const g = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
          g.drawImage(bmp, 0, 0);
          const hex = (d, i) => `#${[0, 1, 2].map((k) => d[i + k].toString(16).padStart(2, "0")).join("")}`;
          return Object.fromEntries(Object.entries(names).map(([id, name]) => {
            const n = doc.find(id);
            const d = g.getImageData(Math.round(n.m[4]), Math.round(n.m[5]), Math.round(n._bounds.w), Math.round(n._bounds.h)).data;
            const back = hex(d, 0);
            let best = 1;
            for (let i = 0; i < d.length; i += 4) best = Math.max(best, contrastRatio(hex(d, i), back));
            return [name, best];
          }));
        };
        const rule = { rules: ["contrast"], scope: "document" };
        const before = await seen();
        const lint = await run("lint_design", rule);
        const fix = await run("fix_design_issues", rule);
        const after = await seen();
        return { before, after, said: lint.pages.flatMap((p) => p.issues).map((i) => names[i.ids[0]]).sort(), remaining: fix.remaining };
      }, how);
      const bad = Object.keys(r.before).filter((n) => r.before[n] < 3).sort();
      j.equal(bad, ["Dark45", "Gray135", "Light500"], `${how}: unreadable in the picture`);
      j.equal(r.said, bad, `${how}: the check names exactly these`);
      j.ok(r.remaining === 0 && Object.values(r.after).every((x) => x >= 3), `${how}: all are readable after the repair: ${JSON.stringify(r.after)}`);
      for (const n of Object.keys(r.before)) if (!bad.includes(n)) j.equal(r.after[n], r.before[n], `${how}: ${n} was readable and keeps its color`);
      await j.shot(how);
    }
  },
}];
