#!/usr/bin/env node
// Placement study (docs/concepts/precise-placement.md): gives a model twelve short layout jobs through the runner of the field
// research (scripts/field, branch feat/field-research) and measures the finished documents in the real app.
//   study starts --out <dir>                    writes the start files (once)
//   study start <job> --root <dir>              prepares a run; tools, call, done as in scripts/field/field.mjs
//   study run <job> --base-url … --model …      a model behind a local server
//   study measure --root <dir> [--out file]     measures every finished run
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { JOBS } from "./jobs.mjs";

const SELF = fileURLToPath(import.meta.url);
const FIELD = new URL("../field/", import.meta.url);
const CLI = fileURLToPath(new URL("../../cli/ofini.mjs", import.meta.url));
const STARTS = resolve(process.env.PLACEMENT_STARTS || join(tmpdir(), "ofini-placement-starts"));
if (!process.env.NODE_OPTIONS?.includes("jobs-loader")) await import("./jobs-loader.mjs");
const { caller, connect } = await import(new URL("runs.mjs", FIELD));

async function starts() {
  mkdirSync(STARTS, { recursive: true });
  for (const j of JOBS) {
    const file = join(STARTS, `${j.id}.ofini`);
    execFileSync(process.execPath, [CLI, "new", j.start.kind, file, "-f", ...(j.start.args || [])], { stdio: "pipe" });
    if (!j.start.steps && !j.start.more) continue;
    const c = await connect({ surface: "file" }, [file]);
    try {
      const run = caller(c.rpc);
      for (const [tool, input] of j.start.steps || []) await run(tool, input);
      await j.start.more?.(run);
    } finally {
      await c.close();
    }
  }
  console.log(STARTS);
}

const { openApp } = await import(new URL("surface-app.mjs", FIELD));
const { readBoxes } = await import("./boxes.mjs");
const { measure } = await import("./measure.mjs");

export async function boxesOf(file) {
  const app = await openApp([{ name: "end.ofini", bytes: readFileSync(file) }]);
  try {
    return await app.journey.eval(readBoxes);
  } finally {
    await app.close();
  }
}

async function measureAll(root, out) {
  const results = [];
  for (const name of readdirSync(root).filter((n) => n.endsWith(".record") && existsSync(join(root, n, "end"))).sort()) {
    const info = JSON.parse(readFileSync(join(root, name, "run.json"), "utf8"));
    const job = JOBS.find((j) => j.id === info.task);
    const ends = readdirSync(join(root, name, "end")).filter((f) => f.includes(job.id));
    const cache = join(root, name, "boxes.json");
    const boxes = existsSync(cache) ? JSON.parse(readFileSync(cache, "utf8")) : await boxesOf(join(root, name, "end", ends[0]));
    writeFileSync(cache, JSON.stringify(boxes));
    const calls = existsSync(join(root, name, "calls.jsonl")) ? readFileSync(join(root, name, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    const wanted = job.wanted(boxes).map(([relation, error, unit = "px"]) => ({ relation, error: error == null ? null : Math.round(error * 10) / 10, unit }));
    results.push({ job: job.id, studio: job.studio, model: info.model, version: info.version, commit: info.commit, steps: calls.length, failedCalls: calls.filter((c) => !c.ok).length, tools: Object.fromEntries(Object.entries(calls.reduce((m, c) => ((m[c.inner || c.tool] = (m[c.inner || c.tool] || 0) + 1), m), {}))), wanted, ...(boxes.studio === "world" ? {} : measure(boxes, { allow: job.allow })) });
  }
  for (const r of results) {
    const bad = r.wanted.filter((w) => w.error == null || w.error > 1);
    console.log(`${r.job.padEnd(16)} ${r.wanted.length - bad.length}/${r.wanted.length} relations, ${r.steps} steps, overlaps ${r.overlaps ?? "-"}, spill ${r.spill?.length ?? "-"}, outside ${r.outside?.length ?? "-"}, aligned ${r.aligned ?? "-"} %, near ${r.nearMiss ?? "-"}, arrows through ${r.through?.length ?? "-"}, uneven ${r.uneven ?? "-"}${bad.length ? `\n    ${bad.map((w) => `${w.relation}: ${w.error ?? "missing"} ${w.error == null ? "" : w.unit}`).join("\n    ")}` : ""}`);
  }
  if (out) writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`);
}

const argv = process.argv.slice(2);
const opt = (n) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : null);
if (argv[0] === "starts") await starts();
else if (argv[0] === "measure") await measureAll(resolve(opt("root")), opt("out"));
else {
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ""} --import "${new URL("./jobs-loader.mjs", import.meta.url)}"`.trim(); // the process that holds the documents knows the jobs too
  const { main } = await import(new URL("field.mjs", FIELD));
  process.exitCode = await main(argv);
  if (argv[0] === "start") {
    const root = resolve(opt("root") || "field-runs");
    const run = readdirSync(root).filter((n) => n.startsWith(argv[1]) && !n.endsWith(".record")).sort().at(-1);
    const how = join(root, run, "HOW-TO.txt");
    writeFileSync(how, readFileSync(how, "utf8").replaceAll(fileURLToPath(new URL("field.mjs", FIELD)).replaceAll("\\", "/"), SELF.replaceAll("\\", "/")));
  }
}
