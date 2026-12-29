// The shapes of calls that failed in real use, with invented contents: [how often before 1.4.0-beta.3, how often with it, tool,
// input, outcome]. Outcomes: "works" (the call is accepted), "told" (it fails, with the way out).
import test from "node:test";
import assert from "node:assert/strict";
import { closestTool, isStrict, repairCall, repairInput } from "../../app/src/ai/tool-args.js";
import { validateSchema } from "../../app/src/core/json-schema.js";
import { VibeHub } from "../../app/src/vibe/hub.js";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { newModel } from "../../app/src/capabilities/defs/world/new.js";
import worldDefs from "../../app/src/capabilities/defs/world/index.js";
import { CapabilityRegistry } from "../../app/src/capabilities/registry.js";
import { runCapability } from "../../app/src/capabilities/run.js";
import { onlySheet } from "../../app/src/vibe/tools/office-sheet.js";
import { fakeApp, layers } from "./helpers.js";

const OPTIONS = '[{"label": "Warm (wood, cork)", "description": "soft, calm"}, {"label": "Cool", "description": "steel, glass"}';
const forest = (o) => ({ group: "park", objects: [o], dryRun: false });
export const LOGGED = [
  // numbers, yes/no and lists that came as text
  [45, 0, "generate_asset", { kind: "blob", colors: '["#ff8800","#0044cc"]', width: "400", height: "300" }, "works"],
  [4, 0, "generate_asset", { kind: "waves", width: "800", height: "200" }, "works"],
  [1, 0, "generate_asset", { kind: "blob", colors: '["#ff8800"]', width: "400", height: "300", x: "10", y: "20" }, "works"],
  [3, 0, "scene_import_media", { url: "https://example.com/a.mp4", place: "true" }, "works"],
  [0, 4, "ask_user", { allowText: true, kind: "choice", question: "Which look?", options: OPTIONS }, "works"],
  [0, 1, "sheet_write_range", { start: "A1", values: ["Rent | 800", "Food | 300"] }, "works"],
  [0, 2, "sheet_write_range", { start: "A1", values: '[["Rent", 800]]', sheet: "Household" }, "works"], // the only, empty sheet: see below
  // fields the tool does not have
  [1, 0, "scene_import_media", { url: "https://example.com/a.mp4", name: "Intro", type: "video" }, "told"], // asks every time: strict
  [0, 1, "create_website", { name: "Bakery", width: "1440", height: "900", studio: "code" }, "works"],
  [0, 1, "add_text", { text: "Hello", x: 40, y: 100, w: 1200, h: "50", fontWeight: 700 }, "works"],
  [0, 1, "add_shape", { type: "rect", parentId: "a-rectangle" }, "works"], // on top of it: see below
  [0, 1, "screenshot", { pageId: "p1" }, "works"],
  [0, 1, "call_tool", { name: "sheet_describe", args: { sheet: "Budget" } }, "works"],
  [0, 1, "world_light", { look: "sunrise" }, "works"],
  [1, 0, "world_light", { look: "day", position: [1, 2, 3], name: "Key" }, "works"],
  // office_new called like new_document, or without a kind
  [0, 1, "office_new", { name: "Poem", studio: "pixel", height: "800", background: "white" }, "told"],
  [0, 1, "office_new", { title: "Poem" }, "works"],
  [0, 1, "office_new", { kind: "text", name: "Poem" }, "works"],
  [0, 1, "office_new", { name: "Poem", studio: "Office Document", background: "white", height: "800" }, "works"],
  [0, 2, "office_new", { kind: "text", title: "Poem" }, "works"],
  [0, 1, "office_new", { kind: "whiteboard", title: "Ideas" }, "works"],
  // 3D objects that nearly fit
  [0, 3, "world_create", forest({ kind: "tree", name: "Oak" }), "works"],
  [0, 3, "world_create", forest({ type: "plane", size: [20, 0, 20] }), "works"],
  [0, 1, "world_create", forest({ type: "plane", material: "ground" }), "works"],
  [0, 1, "world_create", forest({ type: "box", material: "tree" }), "works"],
  [0, 1, "world_create", forest({ type: "plane", style: "grass" }), "works"],
  [0, 1, "world_create", forest({ type: "tree", rotation: 45 }), "works"],
  [1, 0, "world_create", forest({ type: "light", intensity: 2 }), "works"],
  [1, 0, "world_animate", { objects: ["cam"], motion: "orbit", camera: "cam" }, "works"],
  // wrong name, wrong document, wrong place: only the model can put these right
  [2, 0, "studio.world", {}, "told"],
  [2, 0, "call_tool", { name: "call_tool", args: { name: "sheet_describe", args: {} } }, "works"],
  [3, 0, "run_script", { code: "return openfini.call_tool({ name: 'list_layers', args: {} })" }, "works"], // see script.test.js
  [1, 0, "use_skill", { name: "studio-guide-world" }, "works"],
  [1, 0, "call_tool", { name: "studio.world", args: {} }, "told"],
  [0, 1, "read_result", { page: "p1" }, "told"],
  [1, 0, "find_images", { query: "market" }, "told"],
  [1, 0, "run_command", { code: "print(1)" }, "told"],
  [1, 0, "scene_add_layer", { type: "shape", shape: "rect", w: 10, h: 10, fill: "#ff0000" }, "told"],
  [0, 1, "run_plan", { steps: '[{"tool": "sheet_write_range", "args": {"values": [["a", =SUM(A1)]]}}]', query: "x" }, "told"],
];

test("the calls that failed in real use: at least 80 % work now, and the others show the way", async () => {
  const tools = new Map((await new VibeHub(fakeApp()).active.toolList()).map((t) => [t.name, t]));
  const create = async ({ dryRun: _, ...input }) => {
    const doc = new Doc({ name: "Test", studio: "world", width: 100, height: 100, pages: 1 });
    doc.office = new OfficeProject(await newModel({ title: "Test" }), "world");
    return runCapability(new CapabilityRegistry(worldDefs).get("world.object.create"), { doc, app: null }, input);
  };
  const works = [0, 0];
  for (const [before, since, name, input, want] of LOGGED) {
    const t = tools.get(name);
    let got = "told";
    let why = "";
    if (t) {
      try {
        let r = repairCall(t, input);
        if (t.prepare && !validateSchema(r.input, t.inputSchema).length) r = t.prepare(r.input);
        const problems = validateSchema(r.input, t.inputSchema);
        why = problems.join("; ");
        if (!problems.length && name === "call_tool") why = !tools.has(r.input.name) || r.input.name === "call_tool" ? "no such tool" : validateSchema(r.input.args, tools.get(r.input.name).inputSchema).join("; ");
        if (!why && name === "world_create") await create(r.input);
        if (!why) got = "works";
      } catch (e) {
        why = e.message;
      }
    } else assert.equal(closestTool(name, [...tools.keys()]).exact, null);
    assert.equal(got, want, `${name} ${JSON.stringify(input)}: ${why}`);
    if (got === "works") (works[0] += before), (works[1] += since);
  }
  // of 76 and 35 failures in the log. Those without a row above (ids that do not exist, a plan nobody approved, a service that
  // was switched off) need another call, not a repaired one, and count as failed.
  assert.ok(works[0] / 76 >= 0.8 && works[1] / 35 >= 0.8 && (works[0] + works[1]) / 111 >= 0.8, `${works}`);
  if (process.env.SHOW) console.log(works);
});

test("nothing is guessed where it could do harm", async () => {
  const tools = new Map((await new VibeHub(fakeApp()).active.toolList()).map((t) => [t.name, t]));
  for (const name of ["delete_layers", "delete_file", "git_push", "publish_site", "share_document", "run_command", "http_request", "scene_delete_clips", "restore_checkpoint"]) {
    assert.ok(tools.has(name), name);
    assert.ok(isStrict(tools.get(name)), name);
  }
  const del = tools.get("delete_layers");
  assert.ok(validateSchema(repairCall(del, { ids: ["a"], onlyEmpty: true }).input, del.inputSchema).length, "an unknown limit is not dropped");
  assert.ok(validateSchema(repairCall(del, { ids: '["a","b"' }).input, del.inputSchema).length, "a cut list is not completed");
  // a text that ends in the middle is never completed, whatever the tool
  const list = { type: "object", properties: { v: { type: "array", items: {} } }, additionalProperties: false };
  for (const cut of ['["a","b', "[1,2", '[{"a":1},', '["a":1}']) assert.deepEqual(repairInput({ v: cut }, list).input, { v: cut }, cut);
  assert.deepEqual(repairInput({ v: '[{"a":[1,2,]},]' }, list).input, { v: [{ a: [1, 2] }] });
  // a slip of a field name is asked, not dropped
  const s = { type: "object", properties: { opacity: { type: "number" }, w: { type: "number" } }, additionalProperties: false };
  assert.deepEqual(repairInput({ opacty: 1 }, s).notes, []);
  assert.deepEqual(repairInput({ w: 1, width: 2 }, s).notes, []);
  assert.throws(() => repairCall(tools.get("office_new"), { studio: "world" }), /call world_new/);
});

test("a sheet called like its file, and a shape inside a rectangle", async () => {
  const model = (...cells) => ({ sheets: cells.map((c, i) => ({ name: `Sheet${i + 1}`, cells: c })) });
  const doc = { name: "Household.xlsx" };
  assert.ok(onlySheet(doc, model({}), "Costs"), "one empty sheet");
  assert.ok(onlySheet(doc, model({ A1: { v: 1 } }), "household"));
  assert.equal(onlySheet(doc, model({ A1: { v: 1 } }), "Costs"), null, "never over other content");
  assert.equal(onlySheet(doc, model({}, {}), "Household"), null);
  const app = fakeApp();
  const chat = new VibeHub(app).active;
  chat.runId = "r1";
  const tools = await chat.toolList();
  const add = (a) => tools.find((t) => t.name === "add_shape").run({ type: "rect", x: 10, y: 10, w: 50, h: 50, ...a });
  const card = await add({ name: "Card" });
  await add({ name: "Badge", parentId: card.id });
  assert.deepEqual(layers(app).map((n) => n.name), ["Card", "Badge"]);
});

test("transform_layers moves what has no height, and says what it left out", async () => {
  const app = fakeApp();
  const chat = new VibeHub(app).active;
  chat.runId = "r1";
  const tools = await chat.toolList();
  const run = (name, a) => tools.find((t) => t.name === name).run(a);
  const line = await run("add_shape", { type: "line", x: 10, y: 20, w: 100, h: 0 });
  const box = await run("add_shape", { type: "rect", x: 0, y: 0, w: 10, h: 10 });
  const node = (id) => layers(app).find((n) => n.id === id);
  const y = node(line.id).m[5];
  assert.equal((await run("transform_layers", { ids: [line.id], dy: 30 })).notDone, undefined);
  assert.equal(node(line.id).m[5], y + 30);
  node(box.id).locked = true;
  const r = await run("transform_layers", { ids: [box.id], dx: 5 });
  assert.equal(r.ok, false);
  assert.match(r.notDone[0].why, /locked/);
});
