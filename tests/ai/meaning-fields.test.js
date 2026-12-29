// An unknown field that changes what a call means ("dry_run", "only", "limit") is an error for every tool, never left out.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeApp } from "../vibe/helpers.js";
import { validateSchema } from "../../app/src/core/json-schema.js";
import { callErrors, repairCall } from "../../app/src/ai/tool-args.js";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";

const FIELDS = { dry_run: true, dryRun: true, preview: true, simulate: true, only: ["a"], onlySelected: true, confirm: false, require_confirmation: true, limit: 5, max_items: 3, exclude: ["a"], except: "a", skip: ["a"], filter: "a", scope: "a", overwrite: false, force: false };
const plain = (s) => s.toLowerCase().replace(/_/g, "");

/** A call that fits the schema, as the error texts write it. */
function fitting(t) {
  let right = null;
  callErrors().text(t.name, {}, t.inputSchema, { problems: ["input: empty"], call: (v) => ((right = v), "") });
  // names with a pattern of their own cannot be made up from the description
  return /^create_(skill|tool)$/.test(t.name) ? { ...right, name: "abc" } : right;
}

test("every tool refuses an unknown field that changes the meaning of a call", () => {
  const tools = createOpenFiniTools(fakeApp(), {});
  const bad = [];
  let tried = 0;
  for (const t of tools) {
    const input = fitting(t);
    if (validateSchema(input, t.inputSchema).length) {
      bad.push(`${t.name}: no fitting call to try with: ${validateSchema(input, t.inputSchema)[0]}`);
      continue;
    }
    for (const aim of [false, true]) for (const [k, v] of Object.entries(FIELDS)) {
      if (Object.keys(t.inputSchema.properties || {}).some((p) => plain(p) === plain(k))) continue;
      tried++;
      let r;
      try {
        r = repairCall(t, { ...input, [k]: v }, { aim }).input;
      } catch {
        continue; // refused by the tool itself
      }
      if (!validateSchema(r, t.inputSchema).length) bad.push(`${t.name}.${k}: ${k in r ? "accepted and ignored" : "left out"}`);
    }
  }
  assert.ok(tools.length > 300 && tried > 5000, `${tools.length} tools, ${tried} calls`);
  assert.deepEqual(bad, [], `${bad.length} of ${tried}`);
});

test("the same inside lists and objects; a field without a meaning still goes", () => {
  const item = { type: "object", properties: { x: { type: "number" } }, additionalProperties: false };
  const t = { name: "place", inputSchema: { type: "object", properties: { items: { type: "array", items: item } }, additionalProperties: false } };
  const fits = (i) => !validateSchema(repairCall(t, { items: [i] }).input, t.inputSchema).length;
  for (const k of ["reason", "tone", "topic"]) assert.ok(fits({ x: 1, [k]: "nice" }), k);
  assert.ok(!fits({ x: 1, limit: 2 }));
});
