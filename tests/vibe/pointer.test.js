import { test } from "node:test";
import assert from "node:assert/strict";
import { frameOf, trail, labelAt, path, pointAt, sweep, timing } from "../../app/src/ui/vibe/ai-motion.js";
import { selectorsOf, unwrap } from "../../app/src/ui/vibe/ai-anchors.js";
import { freshOf } from "../../app/src/ui/vibe/places.js";
import { doing } from "../../app/src/ui/vibe/now-text.js";

test("the way: exact ends, a gentle curve over the top", () => {
  const p = path([0, 0], [600, 0], 200);
  assert.deepEqual([p.points[0], p.points.at(-1)], [[0, 0], [600, 0]]);
  assert.ok(p.points[12][1] < -20 && p.points[12][1] > -80, "over the top");
  assert.ok(path([600, 0], [0, 0], 200).points[12][1] < -20, "also on the way back");
  assert.ok(p.points[1][0] < 5 && p.points[23][0] > 595, "slow at both ends");
  assert.deepEqual([pointAt(p, 0), pointAt(p, p.ms), pointAt(p, 9999)], [[0, 0], [600, 0], [600, 0]]);
  assert.ok(path([5, 5], [5, 5], 100).points.every(([x, y]) => Math.abs(x - 5) + Math.abs(y - 5) < 1e-6), "nowhere to go");
});

test("the time of a trip: 120 to 250 ms by distance, shorter when it is late, a jump when it is far", () => {
  const near = timing([0, 0], [10, 0]);
  const wide = timing([0, 0], [600, 0]);
  assert.ok(near.ms === 120 && wide.ms > near.ms && wide.ms <= 250 && !wide.jump);
  assert.equal(timing([0, 0], [600, 0], 140).ms, 140);
  assert.equal(timing([0, 0], [100, 0], -500).ms, 110, "never without a way");
  assert.ok(timing([0, 0], [600, 0], 0).jump && timing([0, 0], [1200, 300]).jump && timing([0, 0], [10, 0], 300, true).jump, "late and wide, far, another canvas");
});

test("several things of one step: one way over them, line by line", () => {
  const r = (left, top) => ({ left, top, width: 30, height: 30 });
  assert.deepEqual(sweep([r(200, 0), r(0, 100), r(0, 2)]), [[16, 20], [216, 18], [16, 118]]);
  assert.equal(sweep([]).length, 0);
});

test("what is new: only things that were not there, a longer document, nothing for a plain canvas", () => {
  const doc = {};
  const slides = (...ids) => ({ slides: [{ id: "s1", elements: ids.map((id) => ({ id })) }] });
  const step = (before, after) => ({ parts: [{ doc, office: { before, after } }] });
  assert.deepEqual([...freshOf(step(slides("a"), slides("a", "b")), { doc, ids: ["a", "b"] })], ["b"]);
  assert.equal(freshOf(step(slides("a"), slides("a")), { doc, ids: ["a"] }), null);
  assert.ok(freshOf(step({ blocks: [1] }, { blocks: [1, 2] }), { doc, blocks: [1, 2] }));
  assert.equal(freshOf(step({ blocks: [1] }, { blocks: [2] }), { doc, blocks: [0, 1] }), null);
  assert.equal(freshOf({ parts: [{ doc, ops: 1 }] }, { doc, ids: ["a"] }), null);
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

test("the trail follows the real way and is gone soon after the arrival", () => {
  const way = path([10, 10], [400, 200], 200);
  const list = trail(way);
  assert.ok(list.length > 6 && list.length <= 12);
  for (const [i, p] of list.entries()) {
    assert.ok(way.points.some(([x, y]) => x === p.at[0] && y === p.at[1]), "a piece begins on the way");
    assert.ok(p.end > p.start && p.end <= 270, `${p.start} ${p.end}`);
    if (i) assert.ok(p.start > list[i - 1].start);
  }
  assert.deepEqual(trail(path([5, 5], [5, 5], 100)), [], "no way, no trail");
});

test("the frame lies outside of the thing and inside of the view", () => {
  const area = { left: 100, top: 50, right: 900, bottom: 650 };
  const r = (left, top, width, height) => ({ left, top, width, height });
  assert.deepEqual(frameOf([r(200, 200, 100, 50), r(400, 220, 50, 50)], area), r(190, 190, 270, 90), "one frame around all things");
  assert.deepEqual(frameOf([r(-5000, -5000, 20000, 20000)], area), r(103, 53, 794, 594), "never larger than the view");
  assert.equal(frameOf([r(2000, 200, 50, 50)], area), null, "not on screen");
  assert.equal(frameOf([], area), null);
});
