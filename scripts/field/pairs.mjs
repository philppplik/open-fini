// Compares two unpacked versions of OpenFini with one free model, in mixed order, and can be continued after a break.
//
//   node pairs.mjs plan  --tasks a,b --repeat 3 --seed 29 --out plan.json
//   node pairs.mjs run   --plan plan.json --before <folder> --after <folder> --root <runs> --model name:free [--steps 25] [--keep 0.1]
//   node pairs.mjs score --plan plan.json --root <runs> [--out results.json]
//
// Each task and repeat is a pair, before and after directly one after the other, and a coin decides which is first. So a
// busy hour of the provider hits both sides.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadResults } from "./report.mjs";
import { compare, random } from "./stats.mjs";

/** Pairs in a random order, each with a random side first; the same seed gives the same plan. */
export function plan(tasks, repeat, seed) {
  const rnd = random(seed);
  const pairs = [];
  for (let i = 1; i <= repeat; i++) {
    const round = tasks.map((task) => ({ task, repeat: i, order: rnd() < 0.5 ? ["before", "after"] : ["after", "before"], at: rnd() }));
    pairs.push(...round.sort((a, b) => a.at - b.at).map(({ at, ...p }) => p));
  }
  return { seed, pairs };
}

const rootOf = (root, pair, side) => join(root, `${pair.repeat}-${pair.task}-${side}`);
const resultOf = (root, pair, side) => (existsSync(rootOf(root, pair, side)) ? loadResults(rootOf(root, pair, side)).filter((r) => r.counts !== false).at(-1) : null);

/** The numbers that were fixed before the first run. A pair counts only when both sides have a result. */
export function score(p, root) {
  const rows = [];
  for (const pair of p.pairs) {
    const sides = { before: resultOf(root, pair, "before"), after: resultOf(root, pair, "after") };
    if (!sides.before || !sides.after) continue;
    for (const [condition, r] of Object.entries(sides)) rows.push({ ...r, condition, side: condition, repeat: pair.repeat });
  }
  const sum = (side, f) => rows.filter((r) => r.side === side).reduce((n, r) => n + f(r), 0);
  const of = (side) => ({ runs: sum(side, () => 1), solved: sum(side, (r) => +!!r.solved), calls: sum(side, (r) => r.steps || 0), wrong: sum(side, (r) => Object.values(r.wrongCalls || {}).reduce((a, b) => a + b, 0)), untrueDone: sum(side, (r) => +!!r.untrueDone), limit: sum(side, (r) => +!!r.stopped) });
  return { pairs: rows.length / 2, planned: p.pairs.length, before: of("before"), after: of("after"), solved: rows.length ? compare(rows, "before", "after") : null, rows };
}

function run(p, o) {
  for (const pair of p.pairs)
    for (const side of pair.order) {
      if (resultOf(o.root, pair, side)) continue;
      const r = spawnSync(process.execPath, ["scripts/field/field.mjs", "free", pair.task, "--model", o.model, "--root", rootOf(o.root, pair, side), "--seed", String(pair.repeat), "--steps", o.steps, "--keep", o.keep, "--wait-minutes", "10"], { cwd: o[side], encoding: "utf8", env: { ...process.env, FIELD_COMMIT: o[`${side}-name`] || side } });
      console.log(`${pair.repeat} ${side}: ${(r.stdout || r.stderr).split("\n")[0]}`);
      if (r.status !== 0) return r.status; // the day's share is used up, or something is wrong: continue later with the same command
    }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = { type: "string" };
  const { values: o, positionals: [what] } = parseArgs({ allowPositionals: true, options: { tasks: text, repeat: { ...text, default: "3" }, seed: { ...text, default: "1" }, out: text, plan: text, before: text, after: text, "before-name": text, "after-name": text, root: text, model: text, steps: { ...text, default: "25" }, keep: { ...text, default: "0.1" } } });
  if (what === "plan") writeFileSync(o.out, `${JSON.stringify(plan(o.tasks.split(","), +o.repeat, +o.seed), null, 1)}\n`);
  else {
    const p = JSON.parse(readFileSync(o.plan, "utf8"));
    if (what === "run") process.exitCode = run(p, o);
    else {
      const r = score(p, o.root);
      if (o.out) writeFileSync(o.out, `${JSON.stringify(r, null, 1)}\n`);
      console.log(JSON.stringify({ ...r, rows: undefined }, null, 1));
    }
  }
}
