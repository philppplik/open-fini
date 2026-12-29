// Compares live work in every studio: two and three browsers in one room do what people do, then all documents must be
// the same and nothing may be lost. Prints one line per case and a table. The results are in docs/audits/live-work.md.
//
//   node scripts/live-audit.mjs                       every studio, every case (about ten minutes)
//   node scripts/live-audit.mjs --studio board,code   some studios
//   node scripts/live-audit.mjs --case drops,undo     cases whose name contains one of the words
//   node scripts/live-audit.mjs --large 2000          only the large document, with this many objects
//   CHROME_PATH=/usr/bin/chromium …                   the browser to use
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { launchBrowser } from "./lib/cdp.mjs";
import { Room } from "../tests/journeys/live-lib.mjs";
import { CASES, STUDIOS, Work, large } from "../tests/journeys/live-cases.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const studios = arg("studio")?.split(",") || STUDIOS;
const words = arg("case")?.split(",");
const count = Number(arg("large")) || 0;

const server = createServer({ root: join(root, "app") });
server.keepAliveTimeout = 120000;
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://localhost:${server.address().port}`;
const browser = await launchBrowser(["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-gpu", "--enable-unsafe-swiftshader"]);
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`no result after ${ms / 1000} s`)), ms))]);
const verdict = (list) => (!list.length ? "works" : list[0].startsWith("not possible") ? "not possible" : list.some((x) => x.startsWith("lost")) ? "lost" : list.some((x) => x.startsWith("differs")) ? "differs" : "error");
const table = {};
let bad = 0;

for (const studio of studios) {
  let room = await new Room({ cdp: browser.cdp, base }).start();
  let w = new Work(room, studio);
  try {
    if (count) {
      w.a = await w.person("Ada");
      w.b = await w.person("Ben");
      await room.host(w.a);
      await room.join(w.b);
      const r = await within(large(w, count), 170000);
      console.log(`${studio} · large document (${count}): ${verdict(r.problems)}${r.ms ? `, opened in ${r.ms} ms, a change arrives after ${r.change} ms` : ""}${r.problems.map((p) => `\n    ${p}`).join("")}`);
      if (r.problems.length) bad++;
      continue;
    }
    await w.start();
    for (const [name, run] of Object.entries(CASES)) {
      const needsThree = name === "the host leaves";
      if (words && !words.some((x) => name.includes(x)) && !(needsThree === false && name === "somebody joins late" && words.some((x) => "the host leaves".includes(x)))) continue;
      let problems;
      const errors = room.people.map((j) => j.errors.length);
      try {
        problems = await within(run(w), 90000);
      } catch (e) {
        problems = [`error: ${e.message.split("\n")[0]}`];
      }
      room.people.forEach((j, i) => {
        const fresh = j.errors.slice(errors[i] || 0).filter((e) => !j.allowed.some((p) => p.test(e)));
        if (fresh.length) problems.push(`console (${j.name}): ${fresh[0].split("\n")[0].slice(0, 200)}`);
      });
      const v = verdict(problems);
      (table[name] ||= {})[studio] = v;
      if (!["works", "not possible"].includes(v)) bad++;
      console.log(`${studio} · ${name}: ${v}${problems.map((p) => `\n    ${p.slice(0, 420)}`).join("")}`);
      if (/differs|error|lost/.test(v) && name !== "somebody joins late" && name !== "the host leaves") {
        // the next case starts from equal documents, in a new room when this one does not recover
        await within(w.fresh(), 45000).catch(async () => {
          await room.close().catch(() => {});
          room = await new Room({ cdp: browser.cdp, base }).start();
          w = new Work(room, studio);
          await w.start();
        });
      }
    }
  } catch (e) {
    console.log(`${studio}: ${e.message.split("\n")[0]}`);
    bad++;
  } finally {
    await room.close().catch(() => {});
  }
}
if (!count) {
  console.log(`\n| Case | ${studios.join(" | ")} |\n| --- |${studios.map(() => " --- |").join("")}`);
  for (const [name, row] of Object.entries(table)) console.log(`| ${name} | ${studios.map((s) => row[s] || "").join(" | ")} |`);
}
await browser.close();
server.closeAllConnections?.();
server.close();
process.exit(bad ? 1 : 0);
