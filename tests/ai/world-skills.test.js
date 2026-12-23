// The worked examples of the World skills (app/src/ai/packs/world.js) run as written, in order, on a new scene. The
// result has to be valid, without warnings, and hold what a finished scene needs.
import test from "node:test";
import assert from "node:assert/strict";
import { WORLD_SKILLS } from "../../app/src/ai/packs/world.js";
import { parseSkill } from "../../app/src/ai/skills.js";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { newModel } from "../../app/src/capabilities/defs/world/new.js";
import defs from "../../app/src/capabilities/defs/world/index.js";
import { CapabilityRegistry } from "../../app/src/capabilities/registry.js";
import { runTool } from "../../app/src/capabilities/adapters/tool.js";
import { validate } from "../../app/src/engine/world/validate.js";

const tools = new CapabilityRegistry(defs).tools();
const calls = (body) => [...body.matchAll(/^(world_\w+) (\{.*\})$/gm)].map((m) => [m[1], JSON.parse(m[2])]);

for (const skill of WORLD_SKILLS.map(parseSkill)) {
  test(`skill ${skill.name}: the example works as written`, async () => {
    const list = calls(skill.body);
    assert.ok(list.length >= 5, `${list.length} calls`);
    const doc = new Doc({ name: "Skill", studio: "world", width: 100, height: 100, pages: 1 });
    doc.office = new OfficeProject(await newModel({ title: "Skill" }), "world");
    doc.history.clear();
    for (const [name, input] of list) {
      const caps = tools.get(name);
      assert.ok(caps, name);
      assert.ok(skill.allowedTools.includes(name), `${name} is allowed`);
      if (!caps[0].headless) continue; // needs the window; tests/browser covers it
      const r = await runTool(caps, { doc, app: null }, input);
      const odd = (r.warnings || []).filter((w) => !/timeline is now|^The scene keeps/.test(w));
      assert.deepEqual(odd, [], `${name} ${JSON.stringify(input).slice(0, 80)}`);
      if (name === "world_arrange" && input.count) assert.equal(r.count ?? r.ids.length, input.count);
    }
    const m = doc.office.model;
    assert.deepEqual(validate(m).errors, []);
    const lint = await runTool(tools.get("world_lint"), { doc, app: null }, {});
    assert.deepEqual(lint.findings.filter((f) => f.severity !== "note"), []);
    assert.ok(Object.values(m.nodes).some((n) => n.type === "camera") && Object.values(m.nodes).some((n) => n.type === "light"));
  });
}
