import { test } from "node:test";
import assert from "node:assert/strict";
import { labelAt, path, pointAt } from "../../app/src/ui/vibe/ai-motion.js";
import { selectorsOf, unwrap } from "../../app/src/ui/vibe/ai-anchors.js";
import { doing } from "../../app/src/ui/vibe/now-text.js";

test("the way: exact ends, a gentle curve, longer ways take longer but never long", () => {
  const p = path([0, 0], [600, 0]);
  assert.deepEqual([p.points[0], p.points.at(-1)], [[0, 0], [600, 0]]);
  assert.ok(p.points[12][1] < -20 && p.points[12][1] > -80, "over the top");
  assert.ok(path([600, 0], [0, 0]).points[12][1] < -20, "also on the way back");
  assert.ok(path([0, 0], [40, 0]).ms < p.ms && path([0, 0], [4000, 3000]).ms <= 720);
  assert.ok(path([0, 0], [600, 0], 0.6).ms < p.ms, "in a hurry");
  assert.ok(p.points[1][0] < 5 && p.points[23][0] > 595, "slow at both ends");
  assert.deepEqual([pointAt(p, 0), pointAt(p, p.ms), pointAt(p, 9999)], [[0, 0], [600, 0], [600, 0]]);
  assert.ok(path([5, 5], [5, 5]).points.every(([x, y]) => Math.abs(x - 5) + Math.abs(y - 5) < 1e-6), "nowhere to go");
});

test("the words stay inside of the work area, whatever the pointer stands on", () => {
  const area = { left: 44, top: 112, right: 390, bottom: 754 };
  const win = [390, 780];
  const box = ([x, y], w = 150, h = 20) => {
    const [dx, dy] = labelAt([x, y], [w, h], area, win);
    return { left: x + dx, right: x + dx + w, top: y + dy, bottom: y + dy + h };
  };
  for (const at of [[170, 300], [385, 300], [22, 200], [46, 750], [388, 750], [200, 114]]) {
    const b = box(at);
    assert.ok(b.left >= area.left && b.right <= area.right && b.bottom <= area.bottom && b.top >= 0, JSON.stringify([at, b]));
    assert.ok(b.top > at[1] || b.bottom < at[1], "never on the tip");
  }
  const far = labelAt([1270, 300], [150, 20], { left: 44, top: 90, right: 960, bottom: 760 }, [1280, 800]);
  assert.ok(1270 + far[0] + 150 <= 1280 && far[0] < 0, "at a panel: inside of the window");
});

test("the words of the pointer: the verb stays, the name gets shorter", () => {
  const call = { name: "add_shape", input: { type: "rect", name: "Picture area with a very long name" } };
  assert.equal(doing(call, null, null, { name: 20 }), "Placing “Picture area with a…”");
  assert.equal(doing(call, null, null, { name: 0 }), "Placing a rectangle");
  assert.equal(doing(call), "Placing “Picture area with a very long n…”");
});

test("controls: the closest one first, found by stable attributes", () => {
  assert.equal(selectorsOf("add_shape", { type: "ellipse" })[0], '.of-toolbox [data-tool="ellipse"]');
  assert.equal(selectorsOf("align_layers", { mode: "left" })[0], '.of-layout [data-cmd="align.left"]');
  assert.match(selectorsOf("set_style", { ids: ["a1"], opacity: 0.5 })[0], /data-node="a1"/);
  assert.match(selectorsOf("edit_file", { path: "css/style.css" })[0], /data-path="css\/style.css"/);
  assert.deepEqual(selectorsOf("scene_split", { id: "c1" })[0], { clip: "c1" });
  assert.deepEqual(selectorsOf("ask_user", {}), [], "a question has no control");
  assert.deepEqual(selectorsOf("update_plan", {}), []);
  assert.match(selectorsOf("select_layers", { ids: ['x"] , *['] })[0], /data-node="x\\"] , \*\["/, "ids cannot leave their quotes");
  assert.deepEqual(unwrap({ name: "call_tool", input: { name: "add_text", args: { text: "a" } } }), { name: "add_text", input: { text: "a" } });
});
