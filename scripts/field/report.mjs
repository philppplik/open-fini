// Reads every result.json under a folder and says what the runs show, and what they do not.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { read } from "./runs.mjs";
import { compare, median, wilson } from "./stats.mjs";

export function loadResults(root) {
  return readdirSync(root).filter((n) => n.endsWith(".record") && existsSync(join(root, n, "result.json"))).map((n) => read(join(root, n, "result.json")));
}

const pct = (x) => `${Math.round(x * 100)} %`;

export function report(all, { seed = 1 } = {}) {
  const results = all.filter((r) => r.counts !== false);
  const lines = [];
  if (results.length < all.length) lines.push(`${all.length - results.length} runs ended because the server gave up. They are not counted.\n`);
  for (const held of [false, true]) {
    const part = results.filter((r) => r.held === held);
    if (!part.length) continue;
    lines.push(held ? "\n# Kept-back tasks (never used for tuning)" : "# Tasks for tuning");
    for (const model of [...new Set(part.map((r) => r.model))].sort()) {
      const mine = part.filter((r) => r.model === model);
      lines.push(`\n## ${model || "no model named"} (${[...new Set(mine.map((r) => `${r.version} ${r.commit}${r.changed ? "+changes" : ""}`))].join(", ")})`);
      const names = [...new Set(mine.map((r) => r.conditionName))].sort((a, b) => (a === "base" ? -1 : b === "base" ? 1 : a.localeCompare(b)));
      for (const c of names) {
        const l = mine.filter((r) => r.conditionName === c);
        const solved = l.filter((r) => r.solved).length;
        const [low, high] = wilson(solved, l.length);
        const sum = (f) => l.reduce((n, r) => n + f(r), 0);
        const steps = sum((r) => r.steps);
        const wrong = sum((r) => Object.values(r.wrongCalls).reduce((a, b) => a + b, 0));
        const groups = l.flatMap((r) => r.needs);
        lines.push(`${c}: solved ${solved} of ${l.length} runs in ${new Set(l.map((r) => r.task)).size} tasks (${pct(low)} to ${pct(high)}); median ${median(l.map((r) => r.steps))} steps, ${median(l.map((r) => r.seconds))} s; wrong calls ${wrong} of ${steps}; needed tools never found ${groups.filter((g) => g.state === "never found").length} of ${groups.length}; untrue “done” ${l.filter((r) => r.untrueDone).length}, of these without any action ${l.filter((r) => r.untrueDone && r.doneWithoutAction).length}; stopped by a limit ${l.filter((r) => r.stopped).length}${l.some((r) => r.outside.paths.length) ? `; LOOKED OUTSIDE ITS FOLDER ${l.filter((r) => r.outside.paths.length).length}` : ""}${l.some((r) => !r.outside.checked) ? `; not checked for looking outside ${l.filter((r) => !r.outside.checked).length}` : ""}`);
        const failed = {};
        for (const r of l) for (const f of r.failed) failed[`${r.task}: ${f}`] = (failed[`${r.task}: ${f}`] || 0) + 1;
        for (const [f, n] of Object.entries(failed).sort((a, b) => b[1] - a[1]).slice(0, 8)) lines.push(`  missed ${n}× ${f}`);
      }
      const flat = mine.map((r) => ({ task: r.task, condition: r.conditionName, solved: r.solved }));
      for (const c of names.slice(1)) {
        const v = compare(flat, names[0], c, { seed });
        lines.push(`${names[0]} against ${c}, same ${v.tasks} tasks: ${v.tasks ? `${pct(v.a)} → ${pct(v.b)}` : "none in both"}${v.range ? `, difference ${pct(v.range[0])} to ${pct(v.range[1])}` : ""} → ${v.verdict}`);
      }
    }
  }
  if (new Set(results.map((r) => `${r.version}${r.commit}`)).size > 1) lines.push("\nThe runs used different versions of OpenFini: compare them only on purpose.");
  return lines.join("\n");
}
