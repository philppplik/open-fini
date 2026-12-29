import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { HOLE, MARK, penAt, strokes, STUDIOS, way } from "../../app/src/ui/line-drawing.js";

describe("the line of the setup and the update dialog", () => {
  it("runs through the studios into the lowest point of the mark and closes it", () => {
    const all = way();
    const first = all.strokes.findIndex((s) => s.part === "mark");
    const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
    assert.ok(near(all.strokes[first - 1].points.at(-1).slice(1), all.strokes[first].from));
    for (const s of all.strokes.slice(first)) assert.ok(near(s.points.at(-1).slice(1), s.from));
    assert.ok(near(penAt(all, 0), all.strokes[0].from) && near(penAt(all, all.total), all.strokes.at(-1).from));
  });

  it("stays outside the mark until it arrives", () => {
    const { strokes: all } = way();
    const first = all.findIndex((s) => s.part === "mark");
    const lowest = Math.max(...all[first].points.map((p) => p[2]));
    for (const [, x, y] of all[first - 1].points) assert.ok(y >= lowest - 2, `${x} ${y}`);
  });

  it("measures strokes", () => {
    const [s] = strokes("M0 0H10V10L0 10Z", 5, 5, 2);
    assert.deepEqual([s.from, ...s.steps], [[5, 5], [25, 5], [25, 25], [5, 25], [5, 5]]);
  });

  const rust = new URL("../../setup/src/drawing.rs", import.meta.url);
  it("is the same drawing as in the Windows setup", { skip: !existsSync(rust) && "the setup window is not in this tree" }, () => {
    const code = readFileSync(rust, "utf8");
    for (const d of [...STUDIOS, MARK, HOLE]) assert.ok(code.includes(`"${d}"`), d.slice(0, 40));
  });
});
