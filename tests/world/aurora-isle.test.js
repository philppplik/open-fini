// The Aurora Isle template (app/src/world/templates/aurora-isle.js): valid, the same every time, and a seamless loop.
import test from "node:test";
import assert from "node:assert/strict";
import { auroraIsle } from "../../app/src/world/templates/aurora-isle.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";
import { loadModel } from "../../app/src/engine/world/format.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { evaluateAt } from "../../app/src/engine/world/evaluate.js";

const isle = () => auroraIsle({ created: "2026-01-01T00:00:00Z", random: seededRandom(1) });
const stored = isle();
const { model } = loadModel(stored);

test("the template is a valid scene in which everything is used", () => {
  const v = validate(model);
  assert.deepEqual([v.errors, v.warnings], [[], []]);
  const nodes = Object.values(model.nodes);
  const used = new Set(nodes.flatMap((n) => n.mats || []));
  assert.deepEqual(Object.keys(model.materials).filter((id) => !used.has(id)), []);
  assert.deepEqual(Object.keys(model.meshes).filter((id) => !nodes.some((n) => n.mesh === id)), []);
  assert.equal(model.nodes[model.scenes[Object.keys(model.scenes)[0]].camera].name, "Orbit");
});

test("every build is the same", () => {
  assert.deepEqual(isle(), stored);
});

test("the last moment of the loop is the first", () => {
  const at = (t) => Object.fromEntries(Object.entries(evaluateAt(model, t).nodes).map(([id, n]) => [id, { p: n.xf.p.slice(), r: n.xf.r.slice(), s: n.xf.s.slice(), power: n.light?.power, along: n.track?.along }]));
  const a = at(0);
  const b = at(model.timeline.end);
  const turn = (d) => Math.abs(d - Math.round(d / 360) * 360);
  for (const [id, x] of Object.entries(a)) {
    const y = b[id];
    for (let i = 0; i < 3; i++) {
      assert.ok(turn(x.r[i] - y.r[i]) < 0.01, `${model.nodes[id].name} turns`);
      if (Math.max(...x.s, ...y.s) > 0.1) assert.ok(Math.abs(x.p[i] - y.p[i]) < 0.01 && Math.abs(x.s[i] - y.s[i]) < 0.05, `${model.nodes[id].name} moves`);
    }
    if (x.power !== undefined) assert.ok(Math.abs(x.power - y.power) < 0.5, `${model.nodes[id].name} shines`);
  }
});
