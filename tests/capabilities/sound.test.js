// The Sound capabilities on a song without a window: every example of every definition, one undo step for each change,
// what they write, and what the errors tell a model.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import defs from "../../app/src/capabilities/defs/sound/index.js";
import { CapabilityRegistry } from "../../app/src/capabilities/registry.js";
import { toolDescription, toolSchema } from "../../app/src/capabilities/adapters/tool.js";
import { runTool } from "../../app/src/capabilities/adapters/tool.js";
import { runCapability } from "../../app/src/capabilities/run.js";
import { starterModel, trackList } from "../../app/src/engine/sound/model.js";
import { validate } from "../../app/src/engine/sound/validate.js";
import { STUDIO_GUIDES } from "../../app/src/ai/packs/studio-guides.js";
import { parseSkill } from "../../app/src/ai/skills.js";
import { STUDIO_TOOLSETS } from "../../app/src/vibe/tool-sets.js";

const registry = new CapabilityRegistry(defs);
const tools = registry.tools();
function song(start = "song") {
  const doc = new Doc({ name: "Test", studio: "sound", width: 100, height: 100, pages: 1 });
  doc.office = new OfficeProject(starterModel(start, { title: "Test" }), "sound");
  doc.history.clear();
  return { doc, model: () => doc.office.model, call: async (name, input = {}) => runTool(tools.get(name), { doc, app: null }, input) };
}
const errors = (m) => validate(m).filter((p) => p.severity === "error");
const fails = (p, code, re) => assert.rejects(p, (e) => (assert.equal(e.code, code, e.stack), re && assert.match(`${e.message} ${JSON.stringify(e.candidates || "")}`, re), true));

test("every example runs, valid and as one undo step", async () => {
  for (const cap of registry.list()) {
    if (!cap.headless) continue;
    for (const e of cap.examples) {
      const { doc, model } = song();
      const before = model();
      if (cap.dryRun) {
        assert.equal((await runCapability(cap, { doc, app: null }, e.input, { dryRun: true })).dryRun, true);
        assert.deepEqual(model(), before, `${cap.id}: a dry run changes nothing`);
      }
      const start = model();
      const r = await runCapability(cap, { doc, app: null }, e.input);
      assert.ok(r.ok && r.summary, cap.id);
      assert.deepEqual(errors(model()), [], `${cap.id}: ${e.says}`);
      if (cap.access === "read") assert.equal(model(), start);
      else assert.notDeepEqual(model(), start, `${cap.id}: ${e.says}`);
      if (cap.undo === "step") {
        const after = model();
        doc.undo();
        assert.deepEqual(model(), start, `${cap.id}: undo takes everything back at once`);
        doc.redo();
        assert.deepEqual(model(), after, `${cap.id}: redo`);
      }
    }
  }
});

test("eight tools with short descriptions, listed for the Sound studio", () => {
  assert.deepEqual([...tools.keys()].sort(), [...STUDIO_TOOLSETS.sound].sort());
  const size = [...tools].reduce((n, [name, caps]) => n + JSON.stringify({ name, description: toolDescription(caps), schema: toolSchema(caps) }).length, 0);
  assert.ok(size < 9500, `${size} characters`);
});

test("the example of the studio guide makes a finished song", async () => {
  const guide = STUDIO_GUIDES.map(parseSkill).find((s) => s.name === "studio-guide-sound");
  const calls = [...guide.body.matchAll(/^(sound_\w+) (\{.*\})$/gm)];
  assert.ok(calls.length >= 10);
  const { call, model } = song("effect");
  for (const [, name, json] of calls) assert.deepEqual((await call(name, JSON.parse(json))).warnings || [], [], `${name} ${json}`);
  const m = model();
  assert.deepEqual(errors(m), []);
  assert.deepEqual(["Beat", "Low", "Keys"].filter((n) => !trackList(m).some((t) => t.name === n)), []);
  assert.equal(m.loop.mode, "song");
  assert.equal(m.tempo[0].bpm, 80);
});

test("steps and notes land where they were written, and are read back the same way", async () => {
  const { call, model } = song();
  await call("sound_notes", { pattern: "Drums", steps: { Kick: "X...", Hat: "o.2." } });
  assert.deepEqual(model().patterns.p1.lanes["36"].map((h) => h[0]), [0, 960, 1920, 2880]);
  assert.deepEqual(model().patterns.p1.lanes["42"][1], [480, 88, { repeats: 2 }]);
  assert.equal(model().patterns.p1.lanes["38"].length, 2, "the snare stays");
  await call("sound_notes", { pattern: "Bass", notes: [["C#2", 2.5, 0.5, 100]] });
  assert.deepEqual(model().patterns.p2.lanes, { 37: [[1440, 100, { len: 480 }]] });
  await call("sound_notes", { pattern: "Bass", notes: [["Db3", 1]], add: true });
  assert.deepEqual(Object.keys(model().patterns.p2.lanes), ["37", "49"]);
  const { text } = await call("sound_describe", { track: "Bass" });
  assert.match(text, /\["C#3",1,1,96\] \["C#2",2\.5,0\.5,100\]/);
  const r = await call("sound_notes", { pattern: "Drums", notes: [["C4", 6]] });
  assert.equal(model().patterns.p1.len, 7680, "longer by whole bars");
  assert.match(r.warnings[0], /8 beats/);
});

test("clips move, get another length and are repeated in bars", async () => {
  const { call, model } = song();
  const bar = 3840;
  await call("sound_clip", { action: "update", clips: "Drums", bar: 3, bars: 2 });
  assert.deepEqual([model().clips.c1.at, model().clips.c1.len], [2 * bar, 2 * bar]);
  const { clips } = await call("sound_clip", { action: "duplicate", clips: "c1", count: 2 });
  assert.deepEqual(clips.map((id) => model().clips[id].at), [4 * bar, 6 * bar]);
  const made = await call("sound_clip", { action: "create", track: "Drums", bar: 9, bars: 1.5, rhythm: "house/warm-up" });
  assert.equal(model().clips[made.clips[0]].len, 1.5 * bar);
  await call("sound_clip", { action: "delete", clips: "Drums" });
  assert.ok(!Object.values(model().clips).some((c) => c.track === "t1"));
});

test("the loop is saved in the file and is no undo step; playing needs the window", async () => {
  const { call, model, doc } = song();
  const rev = doc.rev;
  await call("sound_play", { loop: "part", bar: 3, bars: 2 });
  assert.deepEqual(model().loop, { mode: "part", at: 7680, len: 7680 });
  assert.ok(doc.rev > rev && !doc.saved && !doc.history.canUndo);
  await call("sound_play", { loop: "off" });
  assert.deepEqual(model().loop, { mode: "off", at: 7680, len: 7680 });
  await fails(call("sound_play", { playback: "start" }), "needs_window");
  await fails(call("sound_play"), "invalid_input");
});

test("errors say what to write instead, and nothing is changed", async () => {
  const { call, model } = song();
  const before = model();
  await fails(call("sound_notes", { pattern: "Drums", steps: { Cowbel: "x" } }), "invalid_input", /Kick/);
  await fails(call("sound_notes", { pattern: "Drums", steps: { Kick: "x_x" } }), "invalid_input", /“_” is no step/);
  await fails(call("sound_notes", { pattern: "Bass", notes: [["H2", 1]] }), "invalid_input", /F#3/);
  await fails(call("sound_track", { action: "update", tracks: "Guitar", volume: 0 }), "not_found", /Melody/);
  await fails(call("sound_track", { action: "update", tracks: "Bass", kit: "club" }), "invalid_input", /not a drum track/);
  await fails(call("sound_track", { action: "delete", tracks: "master" }), "invalid_input");
  await fails(call("sound_song", { meter: "4-4" }), "invalid_input", /4\/4/);
  await fails(call("sound_song", { key: "A blurry" }), "invalid_input", /scale/);
  assert.equal(model(), before);
  const other = new Doc({ name: "Logo", studio: "vector", width: 10, height: 10, pages: 1 });
  await fails(runTool(tools.get("sound_describe"), { doc: other, app: null }, {}), "not_found", /not a song/);
});
