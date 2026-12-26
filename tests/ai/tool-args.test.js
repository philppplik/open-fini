// Calls that nearly work: what is repaired, what is not, and errors that show the way (ai/tool-args.js, vibe/call-help.js).
import test from "node:test";
import assert from "node:assert/strict";
import { repairInput, explain, closestTool, closest } from "../../app/src/ai/tool-args.js";
import { validateSchema } from "../../app/src/core/json-schema.js";
import { runAgent } from "../../app/src/ai/agent.js";
import { meantThing, helpFor } from "../../app/src/vibe/call-help.js";
import { measure } from "../vibe/measure-wrong-calls.mjs";
import { scriptedChat, scriptedProvider } from "../vibe/scripted.js";
import { layers } from "../vibe/helpers.js";

const obj = (properties, required = [], more = {}) => ({ type: "object", properties, required, additionalProperties: false, ...more });
const num = { type: "number" };
const str = { type: "string" };

test("typical wrong calls: clear ones work, the others fail with a way out", async () => {
  const m = await measure();
  assert.equal(m.before, m.of);
  for (const r of m.rows) assert.equal(r.after, r.want === "repair", r.name);
});

test("a repair needs one possible meaning", () => {
  const same = (input, schema) => assert.deepEqual(repairInput(input, schema), { input, notes: [] });
  same({ n: "twelve" }, obj({ n: num }));
  same({ n: "1,5" }, obj({ n: num })); // 1.5 or 15?
  same({ n: "50%" }, obj({ n: num }));
  same({ n: "1.5" }, obj({ n: { type: "integer" } }));
  same({ b: "yes" }, obj({ b: { type: "boolean" } }));
  same({ b: 1 }, obj({ b: { type: "boolean" } }));
  same({ m: "a_b" }, obj({ m: { type: "string", enum: ["ab", "a-b"] } }));
  same({ x: 1, width: 5 }, obj({ x: num, w: num, wide: num }, [], { additionalProperties: true })); // extra fields are allowed here
  same({ name: null }, obj({ name: str }, ["name"]));
  // a value that is there is never replaced by its alias
  assert.deepEqual(repairInput({ w: 1, width: 5 }, obj({ w: num })).input, { w: 1, width: 5 });
  // valid calls are never touched, also when they look odd
  same({ text: "12", ids: ["[1]"] }, obj({ text: str, ids: { type: "array", items: str } }));
  assert.equal({}.polluted, undefined);
  repairInput(JSON.parse('{"__proto__":{"polluted":1},"n":"1"}'), obj({ n: num }));
  assert.equal({}.polluted, undefined);
});

test("$ref values of run_plan stay as they are", () => {
  const input = { ids: { $ref: "a.ids" }, n: "3" };
  assert.deepEqual(repairInput(input, obj({ ids: { type: "array", items: str }, n: num })).input, { ids: { $ref: "a.ids" }, n: 3 });
});

test("the error names the field, what came, what is allowed, the nearest value and a call that is valid", () => {
  const schema = obj({ mode: { type: "string", enum: ["left", "centerH", "right"], description: "Alignment" }, ids: { type: "array", items: str, description: "Layer ids", minItems: 1 }, opacity: { type: "number", minimum: 0, maximum: 1 } }, ["mode", "ids"]);
  const text = explain("align", { mode: "centre", opacity: 50, idz: ["a"] }, schema);
  for (const re of [/mode must be one of "left", "centerH", "right" \(got "centre"\)/, /did you mean "centerH"/, /idz: did you mean ids\?/, /Missing: ids: Layer ids/]) assert.match(text, re);
  const call = JSON.parse(/Corrected call [^:]*: align (.*)$/m.exec(text)[1]);
  assert.deepEqual(call, { mode: "centerH", opacity: 1, ids: ["a"] });
  assert.deepEqual(validateSchema(call, schema), []);
});

test("tool names: the same name is found, a similar one is only suggested", () => {
  const names = ["add_shape", "add_text", "mcp__a__list", "list_layers"];
  assert.equal(closestTool("addShape", names).exact, "add_shape");
  assert.equal(closestTool("functions.list-layers", names).exact, "list_layers");
  assert.deepEqual(closestTool("add_shapes", names), { exact: null, near: ["add_shape", "add_text"].slice(0, closestTool("add_shapes", names).near.length) });
  assert.equal(closestTool("addshape", ["add_shape", "addShape"]).exact, null, "two candidates: no guess");
  assert.deepEqual(closest("zzzzzz", names), []);
});

test("the approval, the policy and the log see the repaired call, and the model is told", async () => {
  const seen = [];
  const provider = scriptedProvider((n) => (n === 1 ? { calls: [{ name: "PayBill", input: { amount: "20", to: "ann" } }] } : { text: "ok" }));
  const events = [];
  const pay = { name: "pay_bill", description: "", inputSchema: obj({ amount: num, to: { type: "string", enum: ["Ann"] } }), needsApproval: (i) => (seen.push(["policy", i]), "Pay?"), run: (i) => (seen.push(["run", i]), "paid") };
  const r = await runAgent({ provider, model: "m", messages: [{ role: "user", content: "x" }], tools: [pay], approve: (a) => (seen.push(["approve", a.name, a.input]), true), onEvent: (e) => events.push(e) });
  const good = { amount: 20, to: "Ann" };
  assert.deepEqual(seen, [["policy", good], ["approve", "pay_bill", good], ["run", good]]);
  assert.deepEqual(events.find((e) => e.type === "tool_start").input, good);
  assert.equal(events.find((e) => e.type === "tool_note").notes.length, 3);
  assert.match(JSON.stringify(r.messages), /paid.*OpenFini corrected this call: the tool is called pay_bill; amount/);
});

test("a call inside call_tool is repaired before it is judged, and stays under the rule of that tool", async () => {
  const c = scriptedChat((n) => (n === 1 ? { calls: [{ name: "call_tool", input: { name: "DeleteLayers", args: { ids: "x" } } }] } : { text: "ok" }));
  const asked = [];
  c.session.setOverrides({ approval: "careful" });
  c.session.on("approval", (a) => (asked.push(a.input), a.resolve(false)));
  await c.session.send("delete");
  assert.deepEqual(asked, [{ name: "delete_layers", args: { ids: ["x"] } }]);
});

test("a name instead of an id: the ids are shown, never used silently", async () => {
  const things = [{ id: "n7", name: "Headline", kind: "text" }, { id: "n8", name: "Footer", kind: "group" }, { id: "css/site.css", name: "", kind: "file" }];
  assert.match(meantThing("There is no layer with id “Headline”.", things), /is a name, not an id. Use the id: “n7” \(text/);
  assert.match(meantThing("There is no text file “site.css”", things), /css\/site\.css/);
  assert.equal(meantThing("Everything “Headline” is fine", things), "");
  const c = scriptedChat((n) => [{ calls: [{ name: "add_text", input: { text: "Hi", name: "Headline" } }] }, { calls: [{ name: "delete_layers", input: { ids: ["Headline"] } }] }, { text: "ok" }][n - 1]);
  await c.session.send("x");
  assert.equal(layers(c.app).length, 1);
  assert.match(JSON.stringify(c.provider.requests[2].messages.at(-1)), /Use the id: “/);
});

test("the second failure brings the signature, the third the guide and other tools", () => {
  const tool = { name: "scene_split", description: "Splits a clip", inputSchema: obj({ id: str }, ["id"]) };
  const o = { doc: null, tools: [tool, { name: "scene_trim_clip", description: "Trims a clip", inputSchema: obj({}) }], skills: [{ name: "scene-guide" }] };
  const e = { name: "scene_split", input: {}, error: "Nothing to split here.", count: 1 };
  assert.equal(helpFor(e, o), "");
  assert.match(helpFor({ ...e, count: 2 }, o), /Signature:[\s\S]*scene_split/);
  const third = helpFor({ ...e, count: 3 }, o);
  assert.match(third, /failed 3 times in a row/);
  assert.match(third, /use_skill \{"name":"[a-z-]+"\}|another tool/);
});
