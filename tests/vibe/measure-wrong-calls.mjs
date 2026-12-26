// How many of the typical wrong calls (wrong-calls.js) fail:  node tests/vibe/measure-wrong-calls.mjs
import { fakeApp } from "./helpers.js";
import { VibeHub } from "../../app/src/vibe/hub.js";
import { validateSchema } from "../../app/src/core/json-schema.js";
import { closestTool, repairInput } from "../../app/src/ai/tool-args.js";
import { WRONG_CALLS } from "./wrong-calls.js";

export async function measure() {
  const tools = new Map((await new VibeHub(fakeApp()).active.toolList()).map((t) => [t.name, t]));
  const names = [...tools.keys()];
  const nested = (name, input) => (name === "call_tool" ? [[input.name, input.args]] : name === "run_plan" && Array.isArray(input.steps) ? input.steps.map((s) => [s.tool, s.args]) : []);
  const works = (name, input) => tools.has(name) && !validateSchema(input, tools.get(name).inputSchema).length && nested(name, input).every(([n, a]) => works(n, a || {}));
  const rows = WRONG_CALLS.map(([name, input, want]) => {
    const real = tools.has(name) ? name : closestTool(name, names).exact;
    const t = tools.get(real);
    let fixed = t ? repairInput(input, t.inputSchema).input : input;
    if (t?.prepare && !validateSchema(fixed, t.inputSchema).length) fixed = t.prepare(fixed).input;
    return { name, want, before: works(name, input), after: !!t && works(real, fixed) };
  });
  return { rows, of: rows.length, before: rows.filter((r) => !r.before).length, after: rows.filter((r) => !r.after).length };
}
if (process.argv[1]?.endsWith("measure-wrong-calls.mjs")) {
  const m = await measure();
  console.log(`failed before: ${m.before} of ${m.of}; now: ${m.after} of ${m.of}, each of them with a corrected call or the closest tools`);
  for (const r of m.rows) if ((r.want === "repair") !== r.after) console.log("unexpected:", r);
}
