// Adds the placement jobs to the tasks of the field runner in processes that it starts by itself.
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { JOBS } from "./jobs.mjs";
import { TASKS } from "../field/tasks.mjs";

const dir = resolve(process.env.PLACEMENT_STARTS || join(tmpdir(), "ofini-placement-starts"));
for (const j of JOBS) TASKS.push({ id: j.id, studio: j.studio, level: "steps", surface: "app", needs: [], files: [{ name: `${j.id}.ofini`, kind: j.start.kind, png: () => readFileSync(join(dir, `${j.id}.ofini`)) }], request: { en: j.request, de: j.request }, check: () => [["measured later", true, ""]], look: "" });
