// The studio map is the one source for prompt, planner, MCP server and terminal (ai/studio-map.js).
import test from "node:test";
import assert from "node:assert/strict";
import { STUDIO_MAP, HANDOFFS, STUDIO_IDS, STUDIO_LINE, studioTable, studioNote, studioScope, studioRows } from "../../app/src/ai/studio-map.js";
import { buildSystemPrompt, studioGuide } from "../../app/src/ai/skills.js";
import { STUDIO_TOOLS } from "../../app/src/vibe/orchestrator.js";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";

const names = new Set(createOpenFiniTools({ prefs: {}, docs: [], on() {}, emit() {} }, {}).map((t) => t.name));

test("every studio, tool and way between them exists", async () => {
  assert.deepEqual([...STUDIO_IDS, "vibe"].sort(), Object.keys(STUDIO_TOOLS).sort());
  for (const s of STUDIO_MAP) {
    assert.ok(s.not.length && s.not.every(([, to]) => STUDIO_IDS.includes(to) && to !== s.id), s.id);
    for (const t of [...s.start, ...s.look]) assert.ok(names.has(t), `${s.id}: ${t}`);
    for (const w of (s.note || "").match(/\b[a-z]+_[a-z_]+\b/g) || []) assert.ok(names.has(w), `${s.id}: ${w}`);
    assert.ok(await studioGuide(s.id), `${s.id} has a guide`);
    assert.ok(STUDIO_LINE.includes(`= ${s.id}`), `${s.id} is in the short line`);
  }
  for (const h of HANDOFFS) for (const t of h.tools || []) assert.ok(names.has(t), t);
});

test("3D movement belongs to World, everywhere it is explained", async () => {
  assert.match(studioTable(), /World: everything in 3D.*ALL movement of 3D objects/);
  assert.match(studioTable(), /Scene: video.*Not for: building or animating 3D objects.*-> World/);
  assert.match(studioNote("scene"), /changed in World \(world_animate\), never with keyframes here/);
  assert.match(await studioGuide("scene"), /Animating 3D here/);
  assert.match(studioRows().find((s) => s.id === "world").goesTo[0].tools[0], /world_to_scene/);
  assert.match(studioScope("proto"), /Not for: code that runs -> Code/);
});

test("the prompt stays small: a core for large models, a line for small ones", () => {
  assert.ok(buildSystemPrompt({ studio: "scene", level: "through" }).length < 8500);
  const small = buildSystemPrompt({ compact: true });
  assert.ok(small.includes(STUDIO_LINE) && small.length < 1500);
});

test("the table in the documentation is the same", async () => {
  const { readFileSync } = await import("node:fs");
  const doc = readFileSync("docs/vibe-studio.md", "utf8");
  for (const r of studioRows()) assert.ok(doc.includes(`| ${r.name} | ${r.makes} | ${r.notFor.map((n) => `${n.what} (${n.use})`).join("; ")} |`), r.id);
});
