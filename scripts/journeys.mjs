// Runs the scripted journeys in tests/journeys/*.journey.mjs: the real app in a headless Chromium-based browser,
// used with mouse and keyboard. A journey fails on a wrong result or on any error in the console.
//
//   npm run journeys                          all of them
//   npm run journeys -- vector undo           only journeys whose name contains one of the words
//   npm run journeys -- --shots out           also write screenshots to out/
//   npm run journeys -- --root dist           test the production build
//   npm run journeys -- --shard 2/3           the second of three parts; CI runs all parts at the same time
//   CHROME_PATH=/usr/bin/chromium npm run journeys
import { readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "./serve.mjs";
import { launchBrowser } from "./lib/cdp.mjs";
import { runJourney } from "./lib/journey.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const opts = { words: [], shots: null, root: join(root, "app"), timeout: 60000, shard: [1, 1] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--shots") opts.shots = resolve(argv[++i] ?? "journey-shots");
    else if (a === "--root") opts.root = resolve(argv[++i] ?? "dist");
    else if (a === "--timeout") opts.timeout = Number(argv[++i]) * 1000;
    else if (a === "--shard") opts.shard = String(argv[++i]).split("/").map(Number);
    else if (a.startsWith("--")) throw new Error(`Unknown argument: ${a}`);
    else opts.words.push(a);
  }
  return opts;
}

/** Loads every journey: each file exports `journeys`, an array of { name, options, run }. */
export async function loadJourneys(dir = join(root, "tests", "journeys")) {
  const list = [];
  for (const f of (await readdir(dir)).filter((n) => n.endsWith(".journey.mjs")).sort()) list.push(...(await import(pathToFileURL(join(dir, f)).href)).journeys);
  const names = list.map((j) => j.name);
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) throw new Error(`two journeys are called ${twice}`);
  return list;
}

/** Part `part` of `parts` (counted from 1): every journey is in exactly one of them, long neighbors in different ones. */
export function shard(list, part, parts) {
  if (!(Number.isInteger(part) && Number.isInteger(parts) && part >= 1 && part <= parts)) throw new Error("--shard needs part/parts, for example 2/3");
  return list.filter((_, i) => i % parts === part - 1);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const list = shard((await loadJourneys()).filter((j) => !opts.words.length || opts.words.some((w) => j.name.includes(w))), ...opts.shard);
  if (!list.length) throw new Error("no journey matches");
  const server = createServer({ root: opts.root });
  await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
  const base = `http://localhost:${server.address().port}`;
  server.keepAliveTimeout = 120000; // the default (5 s) closes connections just as the browser uses them again
  // --disable-gpu and CalculateNativeWinOcclusion: without them a page on Windows often stops forever in the middle of a
  // script, with them rarely; chrome-headless-shell (CHROME_PATH) never did
  // nothing outside this machine is reachable, so a journey never depends on a service (and never talks to one)
  const browser = await launchBrowser(["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--disable-gpu", "--disable-features=CalculateNativeWinOcclusion",
    "--enable-unsafe-swiftshader"]); // WebGL in software, for the World studio on machines without a GPU; only our own pages run here
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => browser.close().finally(() => process.exit(130)));
  let failed = 0;
  try {
    for (const def of list) {
      const run = () => runJourney(browser.cdp, def, { base, shots: opts.shots, timeout: def.timeout || opts.timeout });
      let r = await run();
      if (r.error?.stalled) {
        // the browser itself stops a page now and then (see above); a journey that is really stuck stalls twice
        console.log(`     ${def.name} stalled, trying again: ${r.error.message}`);
        r = await run();
      }
      if (r.error) failed++;
      console.log(`${r.error ? "FAIL" : "ok  "} ${r.name} (${(r.ms / 1000).toFixed(1)} s)${r.error ? `\n  ${r.error.message}` : ""}`);
    }
  } finally {
    await browser.close();
    server.closeAllConnections?.();
    server.close();
  }
  console.log(`${list.length - failed} of ${list.length} journeys passed`);
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
