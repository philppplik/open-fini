import { openApp } from "../field/surface-app.mjs";
import { caller } from "../field/runs.mjs";
import { readBoxes } from "./boxes.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
const HELLO = { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "field", version: "1" } };
export async function open(kind, extra = []) {
  const f = `${dir}/${kind}.ofini`;
  execFileSync(process.execPath, ["cli/ofini.mjs", "new", kind, f, "-f", ...extra], { stdio: "pipe" });
  const app = await openApp([{ name: `${kind}.ofini`, bytes: readFileSync(f) }]);
  await app.rpc("initialize", HELLO);
  return { app, run: caller(app.rpc), boxes: () => app.journey.eval(readBoxes) };
}
if (process.argv[3]) {
  const [kind, ...steps] = process.argv.slice(3);
  const o = await open(kind, kind === "proto" ? ["--template", "phone"] : []);
  try {
    for (const s of steps) { const [t, i] = [s.slice(0, s.indexOf(" ")), s.slice(s.indexOf(" ") + 1)]; console.log(t, JSON.stringify(await o.run(t, JSON.parse(i)).catch((e) => e.message)).slice(0, 500)); }
    console.log(JSON.stringify(await o.boxes().catch((e) => e.stack), null, 0));
  } finally { await o.app.close(); }
}
