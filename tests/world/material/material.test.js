// The material graph on the CPU (docs/concepts/world-studio.md §7, task T8): the node library, the graph reader,
// starter materials and the preview ball.
import test from "node:test";
import assert from "node:assert/strict";
import { createCpu } from "../../../app/src/engine/world/material/cpu.js";
import { constant, convertible, eachConstant, imagesOf, lower, outputType, isMoving, structureKey } from "../../../app/src/engine/world/material/graph.js";
import { GROUPS, NODES, inputsOf } from "../../../app/src/engine/world/material/nodes/index.js";
import { PRESETS, PRESET_TITLES, expandPresets, findPresets, materialSources, presetControls, presetMaterial, registerMaterialSource } from "../../../app/src/engine/world/material/presets.js";
import { renderBall, renderFlat } from "../../../app/src/engine/world/material/ball.js";
import { pbrParams } from "../../../app/src/engine/world/pbr.js";
import { emptyDocument, materialDefaults } from "../../../app/src/engine/world/schema.js";
import { validate } from "../../../app/src/engine/world/validate.js";
import { apply } from "../../../app/src/engine/world/ops.js";
import { PRESET_NAMES } from "../../../app/src/world/material/labels.js";
import { probes } from "./fixtures.js";

const N = 64;
const geo = () => {
  const uv = [new Float32Array(N), new Float32Array(N)];
  for (let i = 0; i < N; i++) (uv[0][i] = ((i % 8) + 0.5) / 8), (uv[1][i] = (Math.floor(i / 8) + 0.5) / 8);
  return { uv, position: [uv[0].map((x) => x * 3 - 1), uv[1].map((y) => y * 2), 0.3] };
};
const flat = (v) => (Array.isArray(v) ? v : [v]).flatMap((c) => (typeof c === "number" ? Array(N).fill(c) : [...c]));
const mat = (nodes, links = [], out = {}) => ({ id: "m", name: "M", model: "pbr", graph: { nodes: { out: { id: "out", type: "output.pbr", in: out }, ...Object.fromEntries(Object.entries(nodes).map(([id, n]) => [id, { id, in: {}, ...n }])) }, links } });
const value = (m, name = "baseColor", o = {}) => lower(createCpu({ count: N, geo: geo(), ...o }), m).values[name];

test("every node output gives finite numbers, and the fast noise loops match the node definitions", () => {
  for (const [name, m] of probes()) {
    const a = lower(createCpu({ count: N, geo: geo() }), m);
    assert.deepEqual(a.problems, [], name);
    const x = flat(a.values.baseColor);
    assert.ok(x.every(Number.isFinite), `${name} is finite`);
    const y = flat(lower(createCpu({ count: N, geo: geo(), kernels: false }), m).values.baseColor);
    x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) < 2e-3 * Math.max(1, Math.abs(v)), `${name}: ${v} and ${y[i]} at ${i}`));
  }
});

test("node definitions are complete", () => {
  for (const [type, d] of Object.entries(NODES)) {
    assert.ok(GROUPS.includes(d.group) || d.group === "output", type);
    for (const [k, i] of Object.entries(d.inputs)) {
      assert.match(k, /^[a-zA-Z][a-zA-Z0-9]*$/);
      if (i.type === "enum") assert.ok(i.of.includes(i.def), `${type}.${k}`);
      if (typeof i.def === "number" && i.min !== undefined) assert.ok(i.def >= i.min && i.def <= i.max, `${type}.${k}`);
    }
  }
  assert.deepEqual(inputsOf({ type: "math.calc", in: { op: "sqrt" } }).map(([k]) => k), ["op", "a"]);
  assert.ok(!inputsOf({ type: "output.pbr", in: {} }).some(([k]) => k === "normalScale"));
});

test("types convert into each other; normals and images do not", () => {
  assert.ok(convertible("float", "color") && convertible("vec3", "float") && convertible("any", "normal"));
  assert.ok(!convertible("normal", "color") && !convertible("float", "normal") && !convertible("color", "image"));
  const m = mat({ a: { type: "input.value", in: { value: 0.25 } }, b: { type: "util.reroute" } }, [["a", "value", "b", "value"], ["b", "value", "out", "baseColor"]]);
  assert.equal(outputType(m, "b", "value"), "float");
  assert.deepEqual(value(m), [0.25, 0.25, 0.25]);
  const c = mat({ a: { type: "input.color", in: { color: "#ffffff" } } }, [["a", "color", "out", "roughness"]]);
  assert.ok(Math.abs(value(c, "roughness") - 1) < 1e-6);
});

test("what cannot work keeps the constant and says why", () => {
  const cases = [
    [mat({ a: { type: "noise.future" } }, [["a", "value", "out", "roughness"]], { roughness: 0.3 }), "unknown-node"],
    [mat({ a: { type: "custom.s1" } }, [["a", "value", "out", "roughness"]], { roughness: 0.3 }), "custom-shader"],
    [mat({ a: { type: "noise.fbm" } }, [["a", "nope", "out", "roughness"]], { roughness: 0.3 }), "unknown-output"],
    [mat({ a: { type: "noise.fbm" } }, [["a", "value", "out", "nope"]], { roughness: 0.3 }), "unknown-input"],
    [mat({ a: { type: "normal.bump" }, n: { type: "noise.fbm" } }, [["n", "value", "a", "height"], ["a", "normal", "out", "roughness"]], { roughness: 0.3 }), "type-mismatch"],
    [mat({ a: { type: "texture.image" } }, [["a", "color", "out", "roughness"]], { roughness: 1 }), "no-image"],
    [mat({ a: { type: "math.calc" }, b: { type: "math.calc" } }, [["a", "value", "b", "a"], ["b", "value", "a", "a"], ["a", "value", "out", "roughness"]]), "cycle"],
  ];
  for (const [m, code] of cases) {
    const r = lower(createCpu({ count: 1 }), m);
    assert.deepEqual(r.problems.map((p) => p.code), [code]);
    if (m.graph.nodes.out.in.roughness === 0.3) assert.equal(r.values.roughness, 0.3);
    assert.ok(r.problems[0].message.length > 10);
  }
  assert.equal(lower(createCpu({ count: 1 }), { graph: { nodes: {} } }).problems[0].code, "no-output");
});

test("a switched-off node passes its first fitting input on", () => {
  const m = mat({ a: { type: "color.invert", in: { color: "#ff0000" }, off: true } }, [["a", "color", "out", "baseColor"]]);
  assert.deepEqual(value(m), [1, 0, 0]);
  const n = mat({ a: { type: "noise.fbm", off: true } }, [["a", "value", "out", "roughness"]], { roughness: 0.7 });
  assert.equal(typeof value(n, "roughness"), "number");
});

test("constants change without a new structure; links, noise kinds and features do not", () => {
  const m = (inp, off) => mat({ a: { type: "noise.fbm", in: inp, ...(off ? { off } : {}) } }, [["a", "value", "out", "roughness"]]);
  const k = structureKey(m({ scale: 2 }));
  assert.equal(structureKey(m({ scale: 9, seed: 4, gain: 0.7, octaves: 8 })), k);
  for (const x of [{ warp: 1 }, { basis: "simplex" }, { vector: { bind: "uv" } }]) assert.notEqual(structureKey(m(x)), k);
  assert.notEqual(structureKey(m({}, true)), k);
  // every uniform the lowering asks for is announced by eachConstant, so that updates reach all of them
  for (const [name, p] of [...probes(), ...PRESETS.map((x) => [x.id, x.material])]) {
    const asked = [];
    const told = new Set();
    lower(createCpu({ count: 1 }), p, { uniform: (id, n, t, v) => (asked.push(`${id}.${n}`), v) });
    eachConstant(p, (id, n) => told.add(`${id}.${n}`));
    for (const x of asked) assert.ok(told.has(x), `${name}: ${x}`);
  }
});

test("constants are limited and fall back to the default", () => {
  const d = NODES["output.pbr"].inputs.roughness;
  assert.deepEqual([constant(d, 7), constant(d, "x"), constant(d, undefined)], [1, 0.5, 0.5]);
  assert.deepEqual(constant(NODES["output.pbr"].inputs.baseColor, "#ffffff"), [1, 1, 1]);
  assert.deepEqual(constant(NODES["noise.fbm"].inputs.vector, { bind: "uv" }), { bind: "uv" });
  assert.equal(constant(NODES["texture.image"].inputs.image, { tex: "t1" }), "t1");
});

test("images: sRGB, wrapping, the transform of glTF and both spellings of the reference", () => {
  const image = () => ({ width: 2, height: 1, srgb: true, filter: "nearest", wrap: ["repeat", "repeat"], data: Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 188, 128) });
  const m = (inp) => mat({ a: { type: "texture.image", in: inp } }, [["a", "color", "out", "baseColor"], ["a", "alpha", "out", "alpha"]]);
  const v = value(m({ image: { tex: "t1" } }), "baseColor", { image });
  assert.ok(v[0][0] === 1 && v[0][7] === 0 && Math.abs(v[2][7] - 0.503) < 0.01);
  const shifted = value(m({ image: { tex: "t1" }, offset: [0.5, 0] }), "baseColor", { image });
  assert.ok(shifted[0][0] === 0 && shifted[0][7] === 1);
  assert.deepEqual(imagesOf(m({ texture: "t9" })), ["t9"]);
});

test("bump and normal maps point away from the rising height", () => {
  const O = { geo: { ...geo(), dPdu: [1, 0, 0], dPdv: [0, -1, 0] } };
  const m = (axis) => mat({ uv: { type: "input.coords" }, s: { type: "vector.separate" }, b: { type: "normal.bump", in: { distance: 1 } } }, [["uv", "uv", "s", "vector"], ["s", axis, "b", "height"], ["b", "normal", "out", "normal"]]);
  const x = value(m("x"), "normal", O);
  assert.ok(x[0][9] < -0.6 && Math.abs(x[1][9]) < 1e-3, "rises to the right, so it faces left");
  const y = value(m("y"), "normal", O);
  assert.ok(y[1][9] > 0.6, "rises downward (v runs down), so it faces up");
});

test("starter materials are valid, complete and distinct", () => {
  const doc = emptyDocument();
  const looks = new Set();
  for (const p of PRESETS) {
    assert.deepEqual(lower(createCpu({ count: 4 }), p.material).problems, [], p.id);
    doc.materials[`mt${looks.size}`] = { id: `mt${looks.size}`, ...presetMaterial(p.id, p.id) };
    // moving ones a moment later: “Moving water” starts as “Water”
    const b = renderBall(p.group === "moving" ? { ...p.material, time: [1.1, 4] } : p.material, { size: 24 });
    looks.add(b.data.join());
    assert.equal(b.data[3], 0, "transparent around the ball");
    assert.equal(b.data[(12 * 24 + 12) * 4 + 3], 255);
  }
  assert.equal(looks.size, PRESETS.length);
  const v = validate(doc);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
  assert.equal(presetMaterial("nope"), null);
  const off = registerMaterialSource({ id: "test", list: () => [] });
  assert.equal(materialSources().length, 2);
  off();
  assert.equal(materialSources().length, 1);
});

test("flat numbers of a material: constants, averages of linked inputs, and a plain image as its texture", () => {
  assert.equal(pbrParams(null).baseColor, "#cccccc");
  const plain = { id: "a", ...materialDefaults("pbr", { baseColor: "#ff0000" }) };
  assert.equal(pbrParams(plain).baseColor, "#ff0000");
  const checker = pbrParams(presetMaterial("checker"));
  assert.match(checker.baseColor, /^#(a|9|b)/, "half light, half dark in linear light");
  const img = mat({ a: { type: "texture.image", in: { image: { tex: "t1" }, factor: [1, 0, 0, 1] } } }, [["a", "color", "out", "baseColor"]]);
  assert.equal(pbrParams(img).baseColorTexture, "t1");
  assert.equal(pbrParams(img).baseColor, "#ff0000");
  const rough = pbrParams(presetMaterial("tiles")).roughness;
  assert.ok(rough > 0.13 && rough < 0.5, String(rough));
});

test("the picture of one node", () => {
  const m = presetMaterial("bricks");
  const a = renderFlat(m, { id: "g2", socket: "color", size: 16 });
  assert.equal(a.data.length, 16 * 16 * 4);
  assert.ok(renderFlat(m, { id: "g3", socket: "normal", size: 16 }).data[2] > 128);
  assert.equal(renderFlat(m, { id: "g2", socket: "nope" }), null);
});

test("starter materials for scripts: names, search, controls and operations", () => {
  assert.ok(PRESETS.length >= 60);
  assert.equal(new Set(PRESETS.map((p) => p.id)).size, PRESETS.length);
  assert.deepEqual({ ...PRESET_TITLES }, PRESET_NAMES, "the app and the command line use the same names");
  assert.deepEqual(findPresets("wood dark").map((p) => p.id), ["walnut"]);
  assert.ok(findPresets("", "stone").every((p) => p.group === "stone"));
  const [op] = expandPresets([{ op: "batch", ops: [{ op: "material.create", id: "mtoak", preset: "oak", fields: { name: "Table" } }] }]);
  assert.equal(op.ops[0].preset, undefined);
  let doc = apply(emptyDocument(), op).model;
  assert.equal(doc.materials.mtoak.name, "Table");
  assert.throws(() => expandPresets([{ op: "material.create", preset: "nope" }]), /No starter material/);
  const rings = presetControls(PRESETS.find((p) => p.id === "oak")).find((c) => c.name === "rings");
  doc = apply(doc, { op: "material.update", id: "mtoak", set: { [rings.path]: 12 } }).model;
  assert.equal(doc.materials.mtoak.graph.nodes.g2.in.rings, 12);
  assert.ok(validate(doc).ok);
});

test("time closes a loop, stands still without movement and only counts where it is used", () => {
  const at = (preset, t, set = {}) => {
    const m = { ...presetMaterial(preset), time: [t, 4] };
    for (const n of Object.values(m.graph.nodes)) if (n.type === "input.time") Object.assign(n.in, set);
    return renderBall(m, { size: 32 }).data;
  };
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  for (const { id } of PRESETS.filter((p) => p.group === "moving")) {
    const start = at(id, 0);
    assert.ok(diff(start, at(id, 1.7)) > 0.3, `${id} moves`);
    assert.ok(diff(start, at(id, 4)) < 0.01, `${id} ends where it starts`);
    assert.ok(diff(start, at(id, 3.999)) < 0.4, `${id} has no jump before the end`);
    assert.ok(diff(at(id, 0, { length: 2 }), at(id, 2, { length: 2 })) < 0.01, `${id} with a loop of its own`);
    assert.equal(diff(start, at(id, 1.7, { amount: 0 })), 0, `${id} without movement`);
    assert.ok(presetControls(PRESETS.find((p) => p.id === id)).some((c) => c.name === "amount"), `${id} has the control`);
    assert.ok(isMoving(presetMaterial(id)));
  }
  assert.deepEqual([at("water", 0), at("lava", 0)].map((x, i) => diff(x, at(["water", "lava"][i], 1.5))), [0, 0], "still until somebody moves them");
  assert.equal(isMoving(presetMaterial("water")), false);
  const loose = presetMaterial("waves");
  loose.graph.links = [];
  assert.equal(isMoving(loose), false, "a Time node that leads nowhere");
});

test("an animated constant belongs to one shader all along, even from and to its default", () => {
  const m = (warp, anim) => ({ ...mat({ a: { type: "noise.fbm", in: { warp } } }, [["a", "value", "out", "roughness"]]), ...(anim ? { anim } : {}) });
  assert.notEqual(structureKey(m(0)), structureKey(m(1)));
  const anim = { "a.in.warp": { kf: [{ t: 0, v: 0 }, { t: 1, v: 1 }] } };
  assert.equal(structureKey(m(0, anim)), structureKey(m(1, anim)));
});
