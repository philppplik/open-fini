// Moving what is selected: the Move tool moves the selected pixels and leaves a hole, arrow keys do the same, Alt leaves
// a copy; a selection tool moves only the outline. Every move is one undo step.
import { at, blank } from "./pixel-lib.mjs";

const mark = (j) => j.eval(() => {
  const app = window.openfini;
  const n = app.activeNode;
  const d = app.doc.getPixels(n).getContext("2d").getImageData(0, 0, 400, 300).data;
  const read = (x, y) => [...d.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 4)].join(",");
  return { old: read(105, 105), here: read(205, 145), area: app.state.pixelMask?.bounds(128) || null, m: n.m.slice(4), step: app.doc.history.index };
});
const RED = "255,0,0,255";
const BLUE = "0,0,255,255";

export const journeys = [
  {
    name: "pixel-move-selection",
    options: { studio: "pixel", lang: "en" },
    async run(j) {
      await blank(j);
      const start = await mark(j);
      await j.eval(() => window.openfini.setTool("move"));
      await j.drag(await at(j, 110, 110), await at(j, 210, 150));
      await j.until((s) => window.openfini.doc.history.index > s, "the move", 8000, start.step);
      let m = await mark(j);
      j.equal([m.old, m.here, m.m, m.step].join("|"), ["0,0,0,0", RED, [0, 0], start.step + 1].join("|"), "pixels moved, layer stayed, one step");
      j.equal(`${m.area.x},${m.area.y}`, "200,140", "the outline moved along");
      // a second move carries the same pixels and brings back what was covered
      await j.drag(await at(j, 210, 150), await at(j, 210, 200));
      await j.until((s) => window.openfini.doc.history.index > s, "the second move", 8000, m.step);
      m = await mark(j);
      j.equal(m.here, BLUE, "what was covered is back");
      await j.key("ArrowRight");
      await j.until((s) => window.openfini.doc.history.index > s, "the arrow key", 8000, m.step);
      m = await mark(j);
      j.equal(`${m.area.x},${m.area.y}`, "201,190", "one pixel to the right");
      for (let i = 0; i < 3; i++) await j.run("edit.undo"), await j.settle();
      m = await mark(j);
      j.equal(JSON.stringify([m.old, m.here, m.area.x, m.area.y]), JSON.stringify([RED, BLUE, 100, 100]), "undo brings everything back");
      // Escape while dragging is covered by cancel(); Alt leaves a copy
      await j.drag(await at(j, 110, 110), await at(j, 210, 150), { modifiers: 1 });
      await j.until((s) => window.openfini.doc.history.index > s, "the copy", 8000, m.step);
      m = await mark(j);
      j.equal([m.old, m.here].join("|"), [RED, RED].join("|"), "Alt leaves a copy");
    },
  },
  {
    name: "pixel-move-outline",
    options: { studio: "pixel", lang: "en" },
    async run(j) {
      await blank(j);
      const start = await mark(j);
      await j.eval(() => window.openfini.setTool("marquee"));
      await j.until(() => window.openfini.tool.impl != null, "the marquee");
      await j.drag(await at(j, 110, 110), await at(j, 210, 150));
      await j.settle();
      let m = await mark(j);
      j.equal(`${m.area.x},${m.area.y},${m.area.width}`, "200,140,20", "the outline moved");
      j.equal([m.old, m.here, m.step].join("|"), [RED, BLUE, start.step + 1].join("|"), "the pixels stayed");
      await j.key("ArrowDown");
      await j.settle();
      m = await mark(j);
      j.equal(`${m.area.x},${m.area.y}`, "200,141", "arrow key");
      await j.drag(await at(j, 20, 20), await at(j, 60, 60)); // outside: a new selection
      await j.settle();
      m = await mark(j);
      j.equal(`${m.area.x},${m.area.width}`, "20,40", "a drag outside selects anew");
      await j.click(await at(j, 40, 40));
      await j.settle();
      j.ok(!(await mark(j)).area, "a click inside deselects");
    },
  },
];
