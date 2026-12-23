// The editing model of the node canvas (app/src/ui/nodes/model.js) with a small schema of its own.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/ui/nodes/model.js";

const TYPES = {
  out: { inputs: [["color", "color"], ["rough", "float"], ["bump", "normal"]], outputs: [] },
  noise: { inputs: [["scale", "float"], ["kind", "enum", false]], outputs: [["value", "float"], ["color", "color"]] },
  mix: { inputs: [["a", "color"], ["b", "color"]], outputs: [["color", "color"]] },
  bump: { inputs: [["height", "float"]], outputs: [["normal", "normal"]] },
  frame: { inputs: [], outputs: [] },
};
const schema = {
  inputs: (n) => TYPES[n.type].inputs.map(([id, type, linkable = true]) => ({ id, type, linkable })),
  outputs: (n) => TYPES[n.type].outputs.map(([id, type]) => ({ id, type })),
  typeOf: (g, id, o) => TYPES[g.nodes[id].type].outputs.find((x) => x[0] === o)?.[1] || null,
  convertible: (a, b) => (a === "normal") === (b === "normal"),
  fixed: (n) => n.type === "out",
  frame: "frame",
  nextId: (g) => `n${Math.max(0, ...Object.keys(g.nodes).map((k) => +k.slice(1))) + 1}`,
};
const graph = (list, links) => ({ nodes: Object.fromEntries(list.map(([id, type, at = [0, 0]]) => [id, { id, type, at }])), links });
const base = () => graph([["n1", "out"], ["n2", "mix"], ["n3", "noise"], ["n4", "noise"]], [["n3", "color", "n2", "a"], ["n2", "color", "n1", "color"]]);

test("connect: one link per input, no loops, only what fits", () => {
  const g = base();
  assert.equal(M.fits(g, schema, ["n2", "color", "n3", "scale"]), "cycle");
  assert.equal(M.fits(g, schema, ["n3", "value", "n1", "bump"]), "type");
  assert.equal(M.fits(g, schema, ["n3", "value", "n4", "kind"]), "socket");
  assert.equal(M.fits(g, schema, ["n3", "nope", "n1", "rough"]), "socket");
  const r = M.connect(g, schema, ["n4", "color", "n1", "color"]);
  assert.deepEqual(r.links, [["n3", "color", "n2", "a"], ["n4", "color", "n1", "color"]]);
  assert.equal(g.links.length, 2, "the old graph stays");
  assert.equal(M.connect(g, schema, ["n3", "color", "n2", "a"]), null, "nothing new");
  assert.equal(M.disconnect(g, [["n4", "color", "n1", "color"]]), null);
  assert.equal(M.disconnect(g, [g.links[0]]).links.length, 1);
});

test("removing a node passes its first input on, and keeps the output node", () => {
  const r = M.remove(base(), schema, ["n2", "n1"]);
  assert.deepEqual(Object.keys(r.nodes), ["n1", "n3", "n4"]);
  assert.deepEqual(r.links, [["n3", "color", "n1", "color"]]);
  const both = M.remove(base(), schema, ["n2", "n3"]);
  assert.deepEqual(both.links, []);
  assert.equal(M.remove(base(), schema, ["n1"]), null);
});

test("a node dropped on a link goes between", () => {
  const g = graph([["n1", "out"], ["n2", "noise"], ["n3", "mix"], ["n4", "bump"]], [["n2", "color", "n1", "color"]]);
  assert.deepEqual(M.insertOn(g, schema, "n3", g.links[0]).links, [["n2", "color", "n3", "a"], ["n3", "color", "n1", "color"]]);
  assert.equal(M.insertOn(g, schema, "n4", g.links[0]), null, "a normal does not fit a color");
  assert.equal(M.socketFor(g, schema, { id: "x", type: "noise" }, { id: "n1", input: "rough" }), "value");
  assert.equal(M.socketFor(g, schema, { id: "x", type: "noise" }, { id: "n2", output: "value" }), "scale");
});

test("copy, paste and duplicate", () => {
  const text = M.copy(base(), schema, ["n1", "n2", "n3"]);
  const p = M.paste(base(), schema, text, [100, 50]);
  assert.deepEqual(p.ids, ["n5", "n6"]);
  assert.deepEqual(p.graph.nodes.n5.at, [100, 50]);
  assert.deepEqual(p.graph.links.at(-1), ["n6", "color", "n5", "a"]);
  const d = M.duplicate(base(), schema, ["n2"]);
  assert.deepEqual(d.graph.links.at(-1), ["n3", "color", "n5", "a"], "the copy reads the same input");
  for (const bad of ["", "null", "{}", '{"format":"ofini-nodes","nodes":[null,{"id":1}]}', '{"format":"ofini-nodes","nodes":[{"id":"a","type":"out"}]}']) assert.equal(M.paste(base(), schema, bad), null);
  assert.equal(M.copy(base(), schema, ["n1"]), null);
});

test("arrange puts what feeds a node left of it, without overlaps", () => {
  const g = M.arrange(base(), schema, { n1: [200, 300], n2: [160, 100], n3: [160, 120], n4: [160, 120] });
  const { n1, n2, n3, n4 } = g.nodes;
  assert.ok(n3.at[0] + 160 < n2.at[0] && n2.at[0] + 160 < n1.at[0]);
  assert.ok(Math.abs(n4.at[1] - n1.at[1]) >= 120, "two nodes of one column");
  assert.ok([n1, n2, n3, n4].every((n) => n.at[0] >= 0 && n.at[1] >= 0));
});

test("places: box, frame, neighbors, links under the pointer and under a cut", () => {
  const rects = { a: [0, 0, 100, 50], b: [200, 0, 100, 50], c: [0, 200, 100, 50] };
  assert.deepEqual(M.inRect(rects, [90, 10, 120, 10]), ["a", "b"]);
  assert.equal(M.nearest(rects, "a", "right"), "b");
  assert.equal(M.nearest(rects, "a", "down"), "c");
  assert.equal(M.nearest(rects, "a", "left"), null);
  const f = M.frame(base(), schema, ["n2", "n3"], { n2: [0, 0, 100, 50], n3: [200, 0, 100, 50] });
  const n = f.graph.nodes[f.id];
  assert.deepEqual(M.inFrame(f.id, { [f.id]: [...n.at, ...n.in.size], n2: [0, 0, 100, 50], n4: [900, 0, 9, 9] }), ["n2"]);
  const ends = [[[0, 0], [100, 0]], null, [[0, 100], [100, 100]]];
  assert.equal(M.hitLink(ends, [50, 3]), 0);
  assert.equal(M.hitLink(ends, [50, 50]), -1);
  assert.deepEqual(M.crossed(ends, [50, -10], [50, 110]), [0, 2]);
  assert.deepEqual(M.crossed(ends, [50, 10], [50, 90]), []);
});
