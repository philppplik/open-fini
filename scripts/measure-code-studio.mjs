// Measures how fast Code Studio answers, in a headless Chromium-based browser with real mouse and keyboard events.
//
//   npm run measure:code                          all projects, five rounds
//   npm run measure:code -- --rounds 1 big        only projects whose name contains one of the words
//   npm run measure:code -- --root ../other/app   another version of the app, for before and after
//   npm run measure:code -- --profile             also the functions that take the most time in each action
//   npm run measure:code -- --check               exit code 1 when a value is over three times its target
//
// Every action is timed from the event to the end of the task after the next picture; `block` is the longest task of the
// main thread meanwhile. Values are median / worst in ms. They depend on the computer: compare only runs on the same one.
// What must hold on every computer is counted instead of timed in tests/journeys/code-speed.journey.mjs.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { launchBrowser, sleep } from "./lib/cdp.mjs";
import { runJourney } from "./lib/journey.mjs";
import { codeProject } from "../tests/journeys/code.journey.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const opts = { words: [], rounds: 5, root: join(root, "app"), check: false, profile: false };
for (const args = process.argv.slice(2); args.length; ) {
  const a = args.shift();
  if (a === "--rounds") opts.rounds = Number(args.shift());
  else if (a === "--root") opts.root = resolve(args.shift());
  else if (a === "--profile") opts.profile = true;
  else if (a === "--check") opts.check = true;
  else if (a.startsWith("--")) throw new Error(`Unknown argument: ${a}`);
  else opts.words.push(a);
}

/** Targets in ms for the median (docs/code-studio.md). */
const TARGETS = { "type a character": 16, "open a file": 100, "switch to an open tab": 50, "drag the split": 50, "resize the dock": 50, "resize the window": 50, "style change in the preview": 150, "show another page": 500, "select an element": 100, "open the project": 500, "search the project": 500 };

// ---------------------------------------------------------------- projects

const page = (n, sections = 12) => `<!doctype html>\n<html lang="en">\n<head>\n  <title>Page ${n}</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n${Array.from({ length: sections }, (_, i) => `  <section class="card c${i}">\n    <h2>Card ${i}</h2>\n    <p>Some text of page ${n}</p>\n    <a href="page1.html">More</a>\n  </section>`).join("\n")}\n  <footer class="foot"><p>Imprint</p></footer>\n</body>\n</html>\n`;
const css = (n) => `${Array.from({ length: n }, (_, i) => `.c${i} {\n  color: #123;\n  padding: ${i % 40}px;\n}`).join("\n")}\n.card { background: #eee; }\n`;
const js = (n) => `// module ${n}\nexport function f${n}(a, b) {\n  const sum = a + b;\n  return sum * ${n};\n}\n`;
const site = (files, sections) => {
  const out = { "index.html": page(0, sections), "style.css": css(60), "app.js": js(0) };
  for (let i = 1; Object.keys(out).length < files; i++) out[i % 5 === 0 ? `page${i}.html` : i % 5 === 1 ? `css/part${i}.css` : `src/m${i % 20}/file${i}.js`] = i % 5 === 0 ? page(i) : i % 5 === 1 ? css(20) : js(i);
  return out;
};
const PROJECTS = [
  { name: "small", files: site(5) },
  { name: "mid", files: site(200) },
  { name: "long", files: { ...site(5), "index.html": page(0, 4000) } }, // one page of 20,000 lines
  { name: "big", files: site(5000), disk: true },
];

/** The files as a folder on disk (the browser's own file system), opened like a folder a person picks. */
async function diskProject(files) {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("measure", { create: true });
  const dirs = new Map([["", dir]]);
  const folder = async (p) => {
    if (!dirs.has(p)) dirs.set(p, await (await folder(p.split("/").slice(0, -1).join("/"))).getDirectoryHandle(p.split("/").pop(), { create: true }));
    return dirs.get(p);
  };
  for (const [path, text] of Object.entries(files)) {
    const w = await (await (await folder(path.split("/").slice(0, -1).join("/"))).getFileHandle(path.split("/").pop(), { create: true })).createWritable();
    await w.write(text);
    await w.close();
  }
  const { openHandle } = await import("/src/ui/code/disk-folder.js");
  const app = window.openfini;
  window.diskDir = dir;
  window.openDisk = async () => {
    await openHandle(app, dir);
    app.setStudio("code");
    const { workspaceFor } = await import("/src/ui/code/workspace.js");
    window.ws = workspaceFor(app, app.doc);
  };
}

/** Longest tasks and the time from an event to the end of the task after the next picture. */
function installClock() {
  const clock = (window.clock = { tasks: [], shift: [] });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => clock.tasks.push({ start: e.startTime, ms: e.duration }))).observe({ entryTypes: ["longtask"] });
  const after = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => r(performance.now()); c.port2.postMessage(0); }));
  clock.arm = (type) => {
    const t = (clock.last = {});
    window.addEventListener(type, () => { t.start = performance.now(); after().then((e) => (t.ms = e - t.start)); }, { capture: true, once: true });
  };
  clock.time = async (fn) => {
    const start = performance.now();
    await fn();
    return (await after()) - start;
  };
}

// ---------------------------------------------------------------- actions

const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? NaN;

/** Prints the functions of the app with the most time, their callees included. */
function top(name, { nodes, samples, timeDeltas }) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) for (const c of n.children || []) byId.get(c).parent = n;
  const total = new Map();
  samples.forEach((id, i) => {
    const seen = new Set();
    for (let n = byId.get(id); n; n = n.parent) {
      const f = n.callFrame;
      const key = `${f.functionName || "(anonymous)"} ${f.url.replace(/^.*?\/(src|vendor)\//, "")}:${f.lineNumber + 1}`;
      if (!f.url || !f.url.startsWith("http") || seen.has(key)) continue;
      seen.add(key);
      total.set(key, (total.get(key) || 0) + timeDeltas[i] / 1000);
    }
  });
  console.log(`  ${name}:`);
  for (const [k, ms] of [...total].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`    ${ms.toFixed(0).padStart(6)} ms  ${k}`);
}

async function measure(j, project, rounds) {
  const results = [];
  const longest = (since) => j.eval((s) => Math.max(0, ...window.clock.tasks.filter((t) => t.start + t.ms > s).map((t) => t.ms)), since);
  const now = () => j.eval(() => performance.now());
  const rest = () => sleep(700); // everything an action started late counts as its blocked time
  const record = async (name, fn) => {
    await rest();
    const since = await now();
    if (opts.profile) await j.s("Profiler.start");
    const values = (await fn()).flat().filter(Number.isFinite);
    await rest();
    if (opts.profile) top(name, (await j.s("Profiler.stop")).profile);
    results.push({ project: project.name, name, median: median(values), worst: Math.max(...values), block: await longest(since), n: values.length });
  };
  const fire = async (type, act) => {
    await j.eval((t) => window.clock.arm(t), type);
    await act();
    return j.until(() => window.clock.last.ms, `the picture after ${type}`, 10000);
  };
  const each = async (n, fn) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(await fn(i));
    return out;
  };

  await j.eval(installClock);
  if (opts.profile) await j.s("Profiler.enable");
  if (project.disk) {
    await j.eval(diskProject, project.files);
    await record("open the project", () => each(1, () => j.eval(() => window.clock.time(() => window.openDisk()))));
  } else await record("open the project", async () => {
    const t = await now();
    await j.eval(codeProject, project.files);
    return [(await now()) - t];
  });
  await j.until(() => window.ws?.editors?.active === "index.html" && window.ws.preview.el.querySelector("iframe"), "the project", 60000);

  await record("type a character", async () => {
    await j.eval(() => {
      const { view } = window.ws.editors;
      const at = view.state.doc.toString().indexOf("Some text") + 4;
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      view.focus();
    });
    return each(rounds * 40, async (i) => {
      const ms = await fire("keydown", () => j.key("abcdefgh "[i % 9] === " " ? "Space" : "abcdefgh"[i % 9]));
      await sleep(40);
      return ms;
    });
  });

  const paths = Object.keys(project.files).slice(0, 20);
  await record("open a file", () => each(paths.length, async (i) => {
    const ms = await j.eval((p) => window.clock.time(async () => { await window.ws.openFile(p); for (let n = 0; n < 500 && window.ws.editors.active !== p; n++) await new Promise((r) => setTimeout(r, 2)); }), paths[i]);
    await sleep(60);
    return ms;
  }));
  await record("switch to an open tab", () => each(rounds * 4, async (i) => {
    const ms = await j.eval((p) => window.clock.time(() => window.ws.openFile(p)), paths[i % 3]);
    await sleep(60);
    return ms;
  }));
  await j.eval(() => window.ws.openFile("index.html"));

  const drag = (sel, dx, dy) => record(sel === ".of-split__bar" ? "drag the split" : "resize the dock", () => each(rounds, async () => {
    const at = await j.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
    const out = [];
    await j.s("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 16; i++) {
      const k = (i <= 8 ? i : 16 - i) / 8;
      out.push(await fire("pointermove", () => j.s("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x + dx * k + 1, y: at.y + dy * k, button: "left", buttons: 1 })));
    }
    await j.s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", clickCount: 1 });
    return out;
  }));
  const stacked = await j.eval(() => /Top|Bottom/.test(window.ws.layout));
  await drag(".of-split__bar", stacked ? 0 : 120, stacked ? 90 : 0);
  await drag(".of-dkedge--left", 100, 0);

  await record("resize the window", async () => {
    const out = await each(rounds * 2, (i) => fire("resize", () => j.s("Emulation.setDeviceMetricsOverride", { width: 1100 + (i % 2 ? 340 : 40 * i), height: 800, deviceScaleFactor: 1, mobile: false })));
    await j.s("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    return out;
  });

  await record("select an element", () => each(rounds * 2, async (i) => {
    const ms = await j.eval((n) => window.clock.time(() => { const { ws } = window; ws.selectElement(ws.model.html("index.html").elements.filter((e) => e.tag === "p")[n].id); }), i % 8);
    await sleep(100);
    return ms;
  }));

  // the picture of the page itself: until the frame reports that it took the change
  await record("style change in the preview", () => each(rounds * 2, (i) => j.eval(async (n) => {
    const { ws } = window;
    const start = performance.now();
    ws.web.setText("style.css", ws.web.text("style.css").replace(/\.card \{[^}]*\}/, `.card { background: rgb(${n}, 0, 0); }`), "api");
    for (let k = 0; k < 400; k++) {
      const r = await ws.preview.probe("query", { selector: ".card", styles: ["background-color"], limit: 1 }, 200);
      if (JSON.stringify(r)?.includes(`rgb(${n}, 0, 0)`)) return performance.now() - start;
      await new Promise((ok) => setTimeout(ok, 5));
    }
    return NaN;
  }, i + 1)));

  await record("show another page", () => each(rounds * 2, (i) => j.eval(async (n) => {
    const { ws } = window;
    const [path, title] = n % 2 ? ["index.html", "Page 0"] : ["other.html", "Other"];
    if (!ws.web.has("other.html")) ws.web.create("other.html", "<!doctype html><title>Other</title><p>Other</p>");
    const start = performance.now();
    ws.showPage(path);
    for (let k = 0; k < 400; k++) {
      if ((await ws.preview.probe("state", {}, 200)).result?.title === title) return performance.now() - start;
      await new Promise((ok) => setTimeout(ok, 5));
    }
    return NaN;
  }, i)));

  await record("search the project", () => each(1, () => j.eval(() => window.clock.time(async () => {
    const { ws } = window;
    ws.showSide("search");
    const input = ws.searchPanel.el.querySelector("input");
    input.value = "sum";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    for (let n = 0; n < 1000 && !ws.searchPanel.el.querySelector(".of-resulthit"); n++) await new Promise((r) => setTimeout(r, 5));
  }))));
  return results;
}

// ---------------------------------------------------------------- run

const server = createServer({ root: opts.root });
await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
server.keepAliveTimeout = 120000;
const browser = await launchBrowser(["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-gpu"]);
let bad = 0;
try {
  for (const project of PROJECTS.filter((p) => !opts.words.length || opts.words.some((w) => p.name.includes(w)))) {
    let rows = [];
    const r = await runJourney(browser.cdp, { name: project.name, options: { studio: "code", view: { width: 1440, height: 900 } }, run: async (j) => {
      j.allow(/./);
      rows = await measure(j, project, opts.rounds);
    } }, { base: `http://localhost:${server.address().port}`, timeout: 420000 });
    if (r.error) console.error(`${project.name}: ${r.error.message}`), (bad = 1);
    for (const x of rows) {
      const over = x.median > 3 * (TARGETS[x.name] ?? Infinity);
      if (over && opts.check) bad = 1;
      console.log(`${x.project.padEnd(6)} ${x.name.padEnd(28)} ${x.median.toFixed(0).padStart(6)} / ${x.worst.toFixed(0).padStart(6)}   block ${x.block.toFixed(0).padStart(6)}   target ${TARGETS[x.name] ?? "-"}${over ? "  OVER" : ""}`);
    }
  }
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}
process.exitCode = bad;
