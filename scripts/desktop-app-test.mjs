// Installs a Windows release of OpenFini on a throwaway runner, uses the installed app like a person and removes it
// again. The app is driven over the debugging port of its WebView2; native dialogs through UI Automation
// (lib/native-dialog.ps1). Used by .github/workflows/desktop-app.yml, described in docs/release-process.md.
//
//   node scripts/desktop-app-test.mjs --installer <setup.exe> --version 1.4.0 --out <folder>
//
// It installs software and changes PATH and file associations, so it refuses to run outside CI.
// Every step runs a second time when it fails; the table says so. Writes result.md, result.json, console.txt and
// pictures to <folder>. Exit code 1 when a step failed twice.
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { homedir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { Cdp, sleep } from "./lib/cdp.mjs";
import { Journey, PAGE_HELPERS } from "./lib/journey.mjs";
import { installState } from "../tests/journeys/lib.mjs";
import { startRelay } from "./relay.mjs";
import { joinAsGuest } from "./lib/room-guest.mjs";

if (!process.env.CI || process.platform !== "win32") throw new Error("This test installs software: it runs only on a Windows CI runner.");

const { values: opt } = parseArgs({ options: { installer: { type: "string" }, version: { type: "string" }, out: { type: "string", default: "desktop-app-test" } } });
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(opt.out);
const root = join(process.env.LOCALAPPDATA, "OpenFini");
const exe = join(root, "openfini.exe");
// a space and an umlaut in every path of the test; Documents is a folder the app may write to
const work = join(homedir(), "Documents", "Prüf Ordner");
const project = join(work, "Web Projekt");
const PORT = 9333;
const SERVER_PORT = 4571; // of the little server started in the app's terminal
const run = promisify(execFile);
const LONGEST = 15 * 60000; // later steps are not started, so the table is always written
const t0 = Date.now();

let shell = null; // one PowerShell for the whole test: starting one takes 20 seconds on the ARM64 runners
let queue = Promise.resolve();
function openShell() {
  const p = spawn("powershell", ["-NoProfile", "-NoLogo", "-ExecutionPolicy", "Bypass", "-Command", "-"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  let text = "";
  p.waiting = null;
  p.stdout.setEncoding("latin1").on("data", (d) => {
    text += d;
    const hit = /@@(ok|no) ([\w+/=]*)@@/.exec(text);
    if (!hit) return;
    text = "";
    p.waiting?.(hit[1], Buffer.from(hit[2], "base64").toString("utf8"));
  });
  p.once("exit", () => (p.waiting?.("no", "PowerShell ended"), shell === p && (shell = null)));
  p.stdin.on("error", () => {});
  return p;
}
/** Runs a script in the shared PowerShell, one after the other, and returns what it prints. */
const ps = (script, timeout = 60000) => {
  const mine = queue.then(() => new Promise((done, fail) => {
    const p = (shell ??= openShell());
    const timer = setTimeout(() => (p.kill(), (shell = null), p.waiting?.("no", `PowerShell took longer than ${timeout / 1000} s`)), timeout);
    p.waiting = (result, out) => {
      clearTimeout(timer);
      p.waiting = null;
      if (result === "ok") done(out.trim());
      else fail(new Error(out.trim()));
    };
    const code = Buffer.from(script).toString("base64");
    p.stdin.write(`$r = 'ok'; try { $o = & { $ErrorActionPreference = 'Stop'; & ([scriptblock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${code}')))) } | Out-String -Width 4096 } catch { $r = 'no'; $o = "$_" }; [Console]::Out.WriteLine('@@' + $r + ' ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$o)) + '@@')\n`);
  }));
  queue = mine.catch(() => {});
  return mine;
};
/** Answers the next native dialog. Start it before what opens the dialog. */
const answer = async (...args) => {
  const quoted = args.map((a) => (/^-[A-Z]\w+$/.test(a) ? a : `'${a.replace(/'/g, "''")}'`)).join(" ");
  try {
    return JSON.parse(await ps(`& '${join(here, "lib", "native-dialog.ps1")}' -ProcessId ${app.pid} ${quoted}`, 90000));
  } catch (err) {
    throw new Error(`native dialog: ${err.message.split(/\r?\n/).filter((l) => l.trim()).slice(0, 3).join(" ")}`);
  }
};
/** The app's visible windows as Windows sees them: { handle, title, width, height }. */
const windows = async () => (await answer("-Windows")).filter((w) => w.width > 100); // not the 16 px helpers of the frameworks
const portOpen = (port) => new Promise((ok) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => (s.destroy(), ok(true)));
  s.once("error", () => ok(false));
});
let turn = 0; // the running try of a step; what an abandoned one still waits for ends here
const poll = async (fn, what, timeout = 15000) => {
  const end = Date.now() + timeout;
  const mine = turn;
  for (;;) {
    if (mine !== turn) throw new Error(`given up: ${what}`);
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
};
const ok = (v, message) => {
  if (!v) throw new Error(message);
};
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

// ------------------------------------------------------------------ the app

let app = null; // the running process
let cdp = null;
let j = null; // the main window as a Journey
const consoles = [];
let shots = 0;

/** Waits for the main window and connects to it. */
async function connectMain() {
  const target = await poll(async () => (await pages()).find((t) => /^https?:\/\/tauri\.localhost\/?(index\.html)?([?#]|$)/.test(t.url) && !t.url.includes("popout=")), "the main window", 60000);
  j = await attach(target.targetId);
  j.name = "app";
  await j.until(() => window.jt && window.openfini?.cv && !document.querySelector(".of-splash"), "the app to start", 90000);
  await j.until(() => window.__TAURI__.window.getCurrentWindow().isVisible(), "the window to be shown", 20000);
}

/** Starts the installed app and connects to its main window. Returns the seconds until it can be used. */
async function start(...args) {
  const began = Date.now();
  app = spawn(exe, args, { cwd: work, stdio: "ignore", env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` } });
  app.gone = new Promise((r) => app.once("exit", (code) => r(code)));
  const info = await poll(() => app.exitCode === null && fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json(), () => null), "the debugging port", 60000).catch(async (err) => {
    await screen("no-debugging-port").catch(() => {});
    throw new Error(`${err.message}; exit code ${app.exitCode}; ${await ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'openfini|webview2' } | Select-Object -First 3 | ForEach-Object { $_.Name + ' ' + $_.CommandLine } | Out-String -Width 1500")}`);
  });
  cdp = new Cdp(info.webSocketDebuggerUrl);
  await cdp.open();
  await connectMain();
  const seconds = (Date.now() - began) / 1000;
  await installState(j);
  return seconds;
}

const pages = async () => (await cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type === "page");

/** A window of the app as a Journey: real mouse and keyboard events, checks, pictures. */
async function attach(targetId) {
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);
  const w = new Journey({ s, on: (fn) => cdp.listen(sessionId, fn) }, {});
  consoles.push(w.errors);
  await w.watch(); // before Runtime.enable, which repeats what was logged so far
  await s("Page.enable");
  await s("Runtime.enable");
  await s("Emulation.setFocusEmulationEnabled", { enabled: true });
  await s("Page.addScriptToEvaluateOnNewDocument", { source: PAGE_HELPERS }); // the page may still be on its way
  await s("Runtime.evaluate", { expression: PAGE_HELPERS });
  return w;
}

async function shot(name, w = j) {
  const { data } = await w.s("Page.captureScreenshot", { format: "png" });
  const bytes = Buffer.from(data, "base64");
  await writeFile(join(out, `${String(++shots).padStart(2, "0")}-${name}.png`), bytes);
  return data;
}

/** A picture of the whole screen, for what the web view does not show. */
const screen = (name) => ps(`Add-Type -AssemblyName System.Drawing, System.Windows.Forms; $b = [Windows.Forms.SystemInformation]::VirtualScreen; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $i.Save('${join(out, `${name}.png`)}')`);

/** How many different colors a part of the window has, and how many of its pixels are close to `color`. */
const colors = async (rect, color) => {
  const data = await shot("check");
  return j.eval(async (b64, r, want) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const k = bitmap.width / innerWidth;
    const c = new OffscreenCanvas(Math.round(r.w * k), Math.round(r.h * k));
    const g = c.getContext("2d");
    g.drawImage(bitmap, -Math.round(r.x * k), -Math.round(r.y * k));
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set();
    let near = 0;
    for (let i = 0; i < d.length; i += 4) {
      seen.add((d[i] >> 3 << 10) | (d[i + 1] >> 3 << 5) | (d[i + 2] >> 3));
      if (want && Math.abs(d[i] - want[0]) + Math.abs(d[i + 1] - want[1]) + Math.abs(d[i + 2] - want[2]) < 24) near++;
    }
    return { different: seen.size, near };
  }, data, rect, color);
};

/** Processes of the app: itself, its web view and everything they started. */
const processes = async () => JSON.parse(await ps(`$all = Get-CimInstance Win32_Process; $ids = @(${app?.pid ?? 0}); do { $n = $ids.Count; $ids = @($ids + @($all | Where-Object { $_.ParentProcessId -in $ids }).ProcessId | Select-Object -Unique) } while ($ids.Count -gt $n);
  $mine = @($all | Where-Object { $_.ProcessId -in $ids -or $_.CommandLine -match 'io\\.github\\.philppplik\\.openfini' -or $_.ExecutablePath -like '${root}\\*' });
  ConvertTo-Json -Compress @($mine | ForEach-Object { @{ pid = $_.ProcessId; name = $_.Name; mb = [math]::Round($_.WorkingSetSize / 1MB); private = [math]::Round($_.PrivatePageCount / 1MB) } })`) || "[]");
const memory = async () => {
  const list = await processes();
  return { count: list.length, mb: list.reduce((n, p) => n + p.mb, 0), private: list.reduce((n, p) => n + p.private, 0) };
};

/** A click that closes its own window: the answer to it may never come. */
const lastClick = (w, target) => Promise.race([w.click(target).catch(() => {}), sleep(5000)]);

/** Waits until nothing covers the window's close button: messages appear in the same corner for a few seconds. */
const closeButton = (win = j) => win.until(() => {
  const r = document.querySelector('[data-wc="close"]').getBoundingClientRect();
  return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-wc="close"]');
}, "the close button to be free", 20000);

/** Closes a second window with its own button. */
async function closeSecond(w, target) {
  await closeButton(w);
  // what happens on the way, in case it stays open
  await w.eval(() => {
    const log = (window.closing = []);
    const at = performance.now();
    const note = (x) => log.push(`${Math.round(performance.now() - at)} ${x}`);
    const button = document.querySelector('[data-wc="close"]');
    for (const e of ["pointerdown", "pointerup", "click"]) document.addEventListener(e, (ev) => note(`${e} ${ev.target === button || button.contains(ev.target) ? "on the button" : ev.target.className || ev.target.tagName}`), { capture: true });
    const ask = window.openfini.confirmQuit;
    window.openfini.confirmQuit = async () => (note("asked"), await ask().then((r) => (note(`answer ${r}`), r), (e) => { note(`failed ${e}`); throw e; }));
    const warn = console.warn;
    console.warn = (...a) => (note(a.join(" ")), warn(...a));
  });
  const clicked = await Promise.race([w.click('[data-wc="close"]').then(() => "clicked", (e) => `not clicked: ${e.message}`), sleep(5000).then(() => "no answer")]);
  await poll(async () => !(await pages()).some((t) => t.targetId === target.targetId), "the second window to close").catch(async (err) => {
    await shot("second-window-stays", w).catch(() => {});
    const state = await Promise.race([w.eval(() => ({ docs: window.openfini.docs.map((d) => [d.name, d.saved]), dialogs: [...document.querySelectorAll("sl-dialog[open]")].map((d) => d.innerText.slice(0, 200)), toasts: [...document.querySelectorAll("sl-alert")].map((d) => d.innerText.slice(0, 120)), focus: document.hasFocus(), log: window.closing })), sleep(4000).then(() => "no answer")]).catch(String);
    await Promise.race([w.eval(() => void window.__TAURI__.window.getCurrentWindow().destroy()).catch(() => {}), sleep(3000)]);
    throw new Error(`${err.message} (${clicked}): ${JSON.stringify(state)}`);
  });
}

/** What a second window hears when it asks the main window for a command of the desktop side. */
const askMain = (w, cmd) => w.eval((c) => new Promise((done) => {
  const T = window.__TAURI__;
  const answers = new T.core.Channel();
  answers.onmessage = (m) => m.type !== "heard" && done(m.type === "done" ? "done" : m.error || m.type);
  T.core.invoke("native_door_ask", { message: { type: "call", cmd: c, args: {} }, answers }).catch((e) => done(String(e)));
  setTimeout(() => done("no answer"), 8000);
}), cmd);

/** Closes the window with its own button and waits until nothing is left. */
async function close(discard = false) {
  const unsaved = await j.eval(() => window.openfini.docs.filter((d) => !d.saved).map((d) => d.name));
  await closeButton();
  if (discard) {
    await j.click("text=Close window");
    await lastClick(j, "text=Discard");
  } else await lastClick(j, "text=Close window");
  const code = await Promise.race([app.gone, sleep(20000).then(() => "running")]);
  if (code === "running") {
    await screen("app-still-running").catch(() => {});
    const why = await Promise.race([sleep(5000).then(() => "the page does not answer"), j.eval(() => ({ question: window.jt.dialog()?.innerText ?? null, unsaved: window.openfini.docs.filter((d) => !d.saved).map((d) => `${d.name} (${d.office?.kind || d.studio || "?"})`) }))]).catch((err) => err.message);
    throw new Error(`the app does not end; unsaved before: ${JSON.stringify(unsaved)}; now: ${JSON.stringify(why)}; windows: ${JSON.stringify(await windows())}`);
  }
  cdp.close();
  ok(code === 0, `the app ends with code ${code}`);
  const left = await poll(async () => ((await processes()).length ? null : true), "", 10000).catch(processes);
  ok(left === true, `left-over processes: ${JSON.stringify(left)}`);
}

const state = async () => {
  await j.eval(() => window.jt.quiet());
  return j.eval(() => window.jt.state());
};
/** The document's state once it differs from `before` (typing reaches the document a moment later). */
const changed = async (before) => {
  await j.until((b) => window.jt.state() !== b, "the edit to reach the document", 10000, before);
  return state();
};
/** Hands files or a folder to the running app the way Windows does: a second start. */
const handOver = (...paths) => run(exe, paths, { cwd: work, timeout: 30000 });

// ------------------------------------------------------------------ steps

const rows = [];
let attempt = 1;
/**
 * Runs one step, twice if it fails. A step returns what the table shows. `fatal`: nothing after it makes sense.
 * `always`: also when the time is up. A step that hangs costs its own time only: it gets a shorter second try, and the
 * app starts again before anything else uses it.
 */
async function step(name, fn, { fatal = false, limit = 90000, always = false } = {}) {
  if (!always && Date.now() - t0 > LONGEST) return void rows.push({ name, result: "failed", detail: "no time left", seconds: 0 });
  const began = Date.now();
  let first = null;
  for (attempt = 1; attempt <= 2; attempt++) {
    turn++;
    let hung = false;
    const running = fn();
    running.catch(() => {}); // it may still end after it was given up
    try {
      const detail = await Promise.race([running, sleep(limit).then(() => { hung = true; throw new Error(`took longer than ${limit / 1000} s; last: ${(j?.now || []).join(" / ")}`); })]);
      rows.push({ name, result: first ? "passed on the second try" : "passed", detail: [detail, first && `first try: ${first}`].filter(Boolean).join(" · "), seconds: Math.round((Date.now() - began) / 1000) });
      break;
    } catch (err) {
      turn++;
      const message = String(err.message).split("\n").slice(0, 6).join(" ").slice(0, 900);
      console.log(`     ${name}, try ${attempt}: ${err.stack}`);
      if (j) await Promise.race([shot(`failed-${name.replace(/\W+/g, "-").slice(0, 40)}`), sleep(8000)]).catch(() => {});
      if (app && alive(app.pid)) {
        await answer("-Dismiss").catch(() => {});
        await Promise.race([j.eval(() => document.querySelectorAll("sl-dialog").forEach((d) => d.remove())), sleep(3000)]).catch(() => {});
      }
      if (hung && !fatal && app) {
        limit = Math.min(limit, 60000);
        await stop();
        await Promise.race([start(), sleep(60000)]).catch((e) => console.log(`     the app does not start again: ${e.message}`));
      }
      if (attempt === 2 || fatal) {
        rows.push({ name, result: "failed", detail: [message, first && first !== message && `first try: ${first}`].filter(Boolean).join(" · "), seconds: Math.round((Date.now() - began) / 1000) });
        if (fatal) throw Object.assign(new Error(message), { reported: true });
        break;
      }
      first = message;
    }
  }
  const r = rows.at(-1);
  console.log(`${r.result === "failed" ? "FAIL" : "ok  "} ${name} (${r.seconds} s)  ${r.detail || ""}`);
}
const note = (name, detail) => (rows.push({ name, result: "not checked", detail, seconds: 0 }), console.log(`--   ${name}: ${detail}`));

// ------------------------------------------------------------------ documents: one edit each, made with mouse and keyboard where a person would

const drawRect = async () => {
  await j.eval(() => window.openfini.setTool("rect"));
  await j.drag(await j.point(80, 80), await j.point(300, 220));
};
const DOCS = [
  { id: "vector", edit: drawRect },
  {
    id: "pixel",
    async edit() {
      await j.run("layer.newPixel");
      await j.eval(() => window.openfini.setTool("brush"));
      await j.drag(await j.point(100, 100), await j.point(400, 300), { steps: 12 });
    },
  },
  { id: "layout", edit: drawRect },
  {
    id: "code",
    redo: "Mod+Y", // Ctrl+Shift+Z, which the menu names, does nothing while the cursor is in the editor (Windows)
    async edit() {
      await j.click(".cm-content");
      await j.key("Mod+End").catch(() => {});
      await j.type("<!-- typed -->");
    },
  },
  { id: "scene", edit: () => j.run("scene.addShape") },
  { id: "proto", edit: () => j.run("proto.addPhoneFrame") },
  { id: "world", edit: () => j.run("world.add.sphere") },
  { id: "office.document", async edit() { await j.click(".ProseMirror, [contenteditable='true']"); await j.type("Hello from the desktop"); } },
  { id: "office.sheet", async edit() { await j.click(".of-sheet__scroller"); await j.key("4"); await j.key("2"); await j.key("Enter"); } },
  { id: "office.slides", edit: () => j.run("slides.newSlide") },
  { id: "office.board", edit: () => j.run("board.addPage") },
];
const saved = new Map(); // id → { path, state }

async function document_(d) {
  const count = await j.eval(() => window.openfini.docs.length);
  await j.run(`file.newBlank.${d.id}`);
  await j.until((n) => window.openfini.docs.length > n, "the new document", 20000, count);
  const [kind] = d.id.split(".").slice(-1);
  await j.until((k) => {
    const a = window.openfini;
    if (["scene", "proto", "world"].includes(k)) return !!a[`${k}UI`] && a.doc.office?.kind === k;
    if (["document", "sheet", "slides", "board"].includes(k)) return !!a.officeUI && a.doc.office?.kind === k;
    return k === "code" ? !!a.codeUI?.built && !!document.querySelector(".cm-content") : a.studio === k;
  }, "the studio", 40000, kind);
  await sleep(900); // the app of this kind takes over the document once
  const before = await state();
  await d.edit();
  const after = await changed(before);
  await j.key("Mod+Z");
  await j.until((b) => window.jt.state() === b, "undo to bring the document back", 8000, before).catch(async () => {
    // some edits are two steps (a new layer and a stroke)
    for (let i = 0; i < 4 && (await state()) !== before; i++) await j.key("Mod+Z");
    ok((await state()) === before, `undo does not bring the document back: ${await j.eval((a) => window.jt.diff(a, window.jt.state()), before)}`);
  });
  for (let i = 0; i < 5 && (await state()) !== after; i++) await j.key(d.redo || "Mod+Shift+Z");
  ok((await state()) === after, `redo does not repeat the edit: ${await j.eval((a) => window.jt.diff(a, window.jt.state()), after)}`);
  await shot(d.id.replace(".", "-"));
  const path = join(work, `${kind} ä${attempt > 1 ? " 2" : ""}.ofini`);
  const dialog = answer("-Path", path, ...(d.id === "vector" ? ["-Shot", join(out, "native-save-dialog.png")] : []));
  dialog.catch(() => {});
  await sleep(300);
  await j.key("Mod+S");
  await dialog;
  await j.until(() => window.openfini.doc.saved === true, "the save", 20000);
  const { size } = await stat(path);
  ok((await readFile(path)).subarray(0, 2).toString() === "PK" && size > 200, `the file has ${size} bytes`);
  saved.set(d.id, { path, state: await state() });
  return `${size} bytes`;
}

/** Compares the open documents with what was saved. `names`: also the name in the tab. */
async function compareAll(names = true) {
  const wrong = [];
  for (const [id, s] of saved) {
    const found = await j.eval(async (path, want, named) => {
      const a = window.openfini;
      const doc = a.docs.find((d) => d.path === path);
      if (!doc) return "is not open";
      a.activateDoc(doc);
      await window.jt.quiet(doc);
      let now = window.jt.state(doc);
      if (!named) [now, want] = [now, want].map((x) => JSON.stringify({ ...JSON.parse(x), name: "" }));
      return now === want ? "" : `differs: ${window.jt.diff(want, now)}`;
    }, s.path, s.state, names);
    if (found) wrong.push(`${id} ${found}`);
  }
  ok(!wrong.length, wrong.join("; "));
  return `${saved.size} documents`;
}

// ------------------------------------------------------------------ the test

/** Runs a command line the way a new terminal would: PATH fresh from the registry. */
let newPath = "";
const terminal = async (line, cwd = work) => {
  try {
    const r = await promisify((cb) => {
      const c = spawn("cmd", ["/d", "/s", "/c", `"chcp 65001 >nul & ${line}"`], { cwd, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^path$/i.test(k))), Path: newPath }, windowsVerbatimArguments: true });
      let text = "";
      for (const s of [c.stdout, c.stderr]) s.on("data", (b) => (text += b));
      c.on("error", cb);
      c.on("close", (code) => cb(null, { code, text: text.trim() }));
    })();
    return r;
  } catch (err) {
    return { code: -1, text: err.message };
  }
};

async function main() {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await mkdir(join(project, "css"), { recursive: true });
  await writeFile(join(project, "index.html"), '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Test</title><link rel="stylesheet" href="css/site.css"></head>\n<body><h1>Hello</h1></body>\n</html>\n');
  await writeFile(join(project, "css", "site.css"), "html, body { background: rgb(18, 161, 80); min-height: 100vh; }\n");
  await writeFile(join(project, "notes.md"), "one\n");
  await writeFile(join(project, "package.json"), '{ "name": "test", "private": true }\n');
  await writeFile(join(project, "server.mjs"), `import { createServer } from "node:http"; import { writeFileSync } from "node:fs";
writeFileSync("server.json", JSON.stringify({ pid: process.pid, cwd: process.cwd() }));
createServer((q, r) => r.end("hi")).listen(${SERVER_PORT}, "127.0.0.1", () => console.log("server is up"));\n`);
  await writeFile(join(project, "parent.mjs"), 'import { spawn } from "node:child_process"; spawn(process.execPath, ["server.mjs"], { stdio: "inherit" });\n');

  await step("Install silently", async () => {
    await run(resolve(opt.installer), ["/S"], { timeout: 180000 });
    ok(existsSync(exe), `${exe} is missing`);
    const reg = JSON.parse(await ps(`$u = Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OpenFini; $c = (Get-Item 'HKCU:\\Software\\Classes\\.ofini').GetValue(''); @{ version = $u.DisplayVersion; type = $c; file = (Get-Item '${exe}').VersionInfo.ProductVersion } | ConvertTo-Json -Compress`));
    ok(reg.version === opt.version, `Windows lists version ${reg.version}`);
    ok(reg.type, ".ofini is not registered");
    // the runner's user is an administrator, and for elevated programs WebView2 may ignore the variable set in start()
    await ps(`$k = 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'; New-Item $k -Force | Out-Null; Set-ItemProperty $k -Name 'openfini.exe' -Value '--remote-debugging-port=${PORT}'`);
    newPath = await ps("[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')");
    return `version ${reg.version}, .ofini → ${reg.type}`;
  }, { fatal: true, limit: 240000 });

  await step("ofini and openfini in a new terminal", async () => {
    const done = [];
    const cli = async (line, want = 0) => {
      const r = await terminal(line);
      ok(r.code === want, `${line}: exit code ${r.code}: ${r.text.slice(0, 300)}`);
      done.push(line);
      return r.text;
    };
    for (const name of ["ofini", "openfini"]) ok((await cli(`${name} --version`)).includes(opt.version), `${name} --version`);
    await cli('ofini new vector "Übung eins.ofini" --force');
    await cli('ofini validate "Übung eins.ofini"');
    await cli('openfini export "Übung eins.ofini" --format svg --out "Übung eins.svg" --force');
    ok((await readFile(join(work, "Übung eins.svg"), "utf8")).includes("<svg"), "the SVG has no picture");
    await cli('openfini export "Übung eins.ofini" --format pdf --out "Übung eins.pdf" --force');
    ok((await readFile(join(work, "Übung eins.pdf"))).subarray(0, 4).toString() === "%PDF", "the PDF is none");
    await cli('ofini new world "Welt ö.ofini" --force');
    await cli('ofini world validate "Welt ö.ofini"');
    await cli('ofini world render "Welt ö.ofini" --preview --out "Welt ö.png" --force');
    const png = await readFile(join(work, "Welt ö.png"));
    ok(png.subarray(1, 4).toString() === "PNG", "the picture is no PNG");
    await writeFile(join(out, "cli-world-render.png"), png);
    await cli("ofini info missing.ofini", 3);
    return `${done.length} commands`;
  });

  await step("First start", async () => {
    const seconds = await start();
    const w = await j.eval(async () => {
      const { getCurrentWindow } = window.__TAURI__.window;
      const win = getCurrentWindow();
      const [size, scale, title] = await Promise.all([win.innerSize(), win.scaleFactor(), win.title()]);
      return { size: [size.width / scale, size.height / scale], title, version: await window.__TAURI__.app.getVersion(), agent: navigator.userAgent.match(/Edg\/[\d.]+/)?.[0], info: await fetch("./build-info.json").then((r) => r.json()).catch(() => null) };
    });
    ok(w.version === opt.version, `the app says version ${w.version}`);
    ok(w.info?.version === opt.version, `build-info.json says ${w.info?.version}`);
    ok(w.title === "OpenFini", `the title is “${w.title}”`);
    ok(w.size[0] >= 480 && w.size[1] >= 400, `the window has ${w.size}`);
    await sleep(1500);
    await shot("first-start");
    return `usable after ${seconds.toFixed(1)} s, ${w.size.map(Math.round).join(" × ")}, WebView2 ${w.agent}`;
  }, { fatal: true, limit: 150000 });

  // the invitations would lie on top of later steps; the studios behind Labs switches are part of this test
  await j.click("text=Don't show tours").catch(() => {});
  await j.eval(() => ["labsProto", "labsWorld"].forEach((k) => window.openfini.setPref(k, true)));

  for (const d of DOCS) await step(`New, edit, undo, save: ${d.id}`, () => document_(d));

  await step("Vibe opens", async () => {
    await j.run("file.newBlank.vibe");
    await j.until(() => !!window.openfini.vibe?.vs?.chat, "the chat", 20000);
    await shot("vibe");
  });

  await step("Close and start again: the session is back", async () => {
    if (attempt === 1) {
      await j.eval(async (paths) => {
        for (const d of [...window.openfini.docs]) if (!paths.includes(d.path)) window.openfini.closeDoc(d); // left by a failed step
        await window.openfini.autosaveNow();
      }, [...saved.values()].map((s) => s.path));
      await close();
    } else if (alive(app.pid)) await stop();
    const seconds = await start();
    await j.until((n) => window.openfini.docs.length >= n, "the documents", 30000, saved.size);
    const n = await compareAll();
    ok(await j.eval((k) => window.openfini.docs.length === k, saved.size), "there are more documents than before");
    await shot("session");
    return `${n}, usable after ${seconds.toFixed(1)} s`;
  }, { limit: 150000 });

  await step("Open the saved files from Windows", async () => {
    await j.eval(() => [...window.openfini.docs].forEach((d) => window.openfini.closeDoc(d)));
    const [first, ...rest] = [...saved.values()].map((s) => s.path);
    // a double click: Windows finds the program through the file association
    await ps(`Start-Process -FilePath '${first}'`);
    await j.until((p) => window.openfini.docs.some((d) => d.path === p), "the double-clicked file", 30000, first);
    if (rest.length) await handOver(...rest);
    await j.until((n) => window.openfini.docs.length === n, "all files", 60000, saved.size);
    return compareAll(false); // the first save writes the file before the document takes the new name (beta.2)
  });

  await step("Close all documents", async () => {
    await j.eval(() => [...window.openfini.docs].forEach((d) => window.openfini.closeDoc(d)));
    ok(await j.eval(() => window.openfini.docs.length === 0), "documents are left");
  });

  await step("World: Aurora Isle", async () => {
    // a first try may have left its document open, and then there is no start page
    await j.eval(() => { [...window.openfini.docs].forEach((d) => window.openfini.closeDoc(d)); window.openfini.setStudio("world"); });
    await j.click('[data-starter="aurora-isle"]');
    await j.until(() => window.openfini.worldUI?.view.stats()?.triangles > 0, "the island", 120000);
    await sleep(6000);
    const s = await j.eval(async () => {
      const ui = window.openfini.worldUI;
      const st = ui.view.stats();
      ui.app.run("world.anim.play");
      const began = performance.now();
      let frames = 0;
      // the page can be smooth while no picture is drawn yet: the overlay is cleared once for every picture
      let drawn = 0;
      const { clearRect } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.clearRect = function (...a) {
        if (this.canvas.className === "of-world__overlay") drawn++;
        return clearRect.apply(this, a);
      };
      while (performance.now() - began < 5000) await new Promise((r) => requestAnimationFrame(() => (frames++, r())));
      const ms = performance.now() - began;
      CanvasRenderingContext2D.prototype.clearRect = clearRect;
      ui.app.run("world.anim.play");
      const r = ui.stage?.getBoundingClientRect?.() || document.querySelector(".of-world canvas, canvas").getBoundingClientRect();
      const be = st.backend || {};
      return { triangles: st.triangles, backend: be.backend, chip: JSON.stringify(be.adapter || be.gl || {}).slice(0, 300), fps: (frames * 1000) / ms, drawn: (drawn * 1000) / ms, rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
    });
    await shot("aurora-isle");
    ok(["webgpu", "webgl2"].includes(s.backend), `no graphics: ${s.backend}`);
    // runners draw without a graphics card: the first picture may take a while there, but it has to come
    const waiting = Date.now();
    let c = await colors(s.rect);
    while (c.different <= 300 && Date.now() - waiting < 45000) { await sleep(3000); c = await colors(s.rect); }
    const late = Math.round((Date.now() - waiting) / 1000);
    if (c.different <= 300) {
      // keep what a later look needs: state, messages, and whether the picture comes with time
      const facts = async () => ({ at: new Date().toISOString(), colors: (await colors(s.rect)).different, state: await j.eval(() => { const v = window.openfini.worldUI?.view; const c = document.querySelector(".of-world canvas"); return { stats: v?.stats?.() ?? null, canvas: c && [c.width, c.height, c.isConnected], visible: document.visibilityState, focus: document.hasFocus() }; }) });
      const log = [{ step: s }, await facts()];
      await sleep(5000);
      log.push(await facts());
      await shot("aurora-isle-later");
      await screen("aurora-isle-desktop").catch(() => {});
      await writeFile(join(out, "aurora-isle.json"), JSON.stringify({ log, errors: j.errors }, null, 2));
      throw new Error(`the picture has only ${c.different} colors, ${log[2].colors} after five more seconds (aurora-isle.json)`);
    }
    await j.eval(() => window.openfini.closeDoc(window.openfini.doc));
    return `${s.backend}, ${s.triangles} triangles, ${s.fps.toFixed(1)} frames per second, ${s.drawn.toFixed(1)} pictures drawn per second${late > 2 ? `, the picture came ${late} s late` : ""}, ${s.chip}`;
  }, { limit: 180000 });

  await step("Open a folder, edit, save", async () => {
    await j.eval(() => window.openfini.docs.forEach((d) => window.openfini.closeDoc(d)));
    const dialog = answer("-Path", project, "-Shot", join(out, "native-folder-dialog.png"));
    dialog.catch(() => {});
    await j.eval(() => void window.openfini.run("file.openFolder"));
    await dialog;
    await j.until(() => window.openfini.doc?.web?.disk && window.openfini.codeUI?.built, "the project", 30000);
    await j.eval(() => window.openfini.codeUI.openFile("notes.md", { focus: true }));
    await j.until(() => window.openfini.codeUI.editors.active === "notes.md", "notes.md in the editor");
    await sleep(500);
    await j.click(".cm-content");
    await j.key("Mod+End").catch(() => {});
    await j.type("typed in the app\n");
    await j.key("Mod+S");
    await poll(async () => (await readFile(join(project, "notes.md"), "utf8")).includes("typed in the app"), "the text in the file on disk");
    await shot("folder");
  });

  await step("A change from outside arrives", async () => {
    const text = `changed outside ${attempt}\n`;
    const began = Date.now();
    await writeFile(join(project, "notes.md"), text);
    await j.until((t) => window.openfini.doc.web.text("notes.md") === t && document.querySelector(".cm-content")?.textContent.includes(t.trim()), "the new text in the editor", 15000, text);
    await writeFile(join(project, `new-${attempt}.txt`), "new\n");
    await j.until((n) => window.openfini.doc.web.files.has(n), "the new file in the list", 15000, `new-${attempt}.txt`);
    return `after ${((Date.now() - began) / 1000).toFixed(1)} s`;
  });

  await step("Terminal asks for trust first", async () => {
    await j.run("code.terminal");
    await j.until(() => window.jt.find("text=Start terminal…"), "the start button");
    ok(!(await j.eval(() => document.querySelector(".of-xterm"))), "a terminal is open already");
    await shot("terminal-before");
    const no = answer("-Press", "Don't Allow", "-Shot", join(out, `native-trust-dialog-${attempt}.png`));
    no.catch(() => {});
    await j.click("text=Start terminal…");
    const asked = await no;
    await sleep(1000);
    ok(!(await j.eval(() => document.querySelector(".of-xterm"))), "a terminal opens after “Don't Allow”");
    const yes = answer("-Press", "Allow");
    yes.catch(() => {});
    await j.click("text=Start terminal…");
    await yes;
    await j.until(() => document.querySelector(".of-xterm textarea"), "the terminal", 20000);
    return `“${asked.title}”`;
  });

  await step("A command runs in the folder, closing ends its children", async () => {
    await rm(join(project, "server.json"), { force: true });
    if (!(await j.eval(() => !!document.querySelector(".of-xterm textarea")))) await j.click("text=New terminal");
    await j.until(() => document.querySelector(".of-xterm textarea"), "the terminal", 20000);
    await sleep(3000); // the shell prints its prompt
    await j.click(".of-xterm__screen");
    await j.type("node parent.mjs");
    await j.key("Enter");
    await poll(() => portOpen(SERVER_PORT), "the server", 30000);
    const { pid, cwd } = JSON.parse(await readFile(join(project, "server.json"), "utf8"));
    ok(cwd.toLowerCase() === project.toLowerCase(), `it runs in ${cwd}`);
    await j.until(() => document.querySelector(".of-term-port"), "the port in the terminal's header", 15000);
    await shot("terminal-server");
    await j.click("text=Close terminal and end its programs");
    const began = Date.now();
    await poll(async () => !(await portOpen(SERVER_PORT)) && !alive(pid), "the server to end", 10000);
    return `server gone after ${((Date.now() - began) / 1000).toFixed(1)} s`;
  });

  await step("A guest changes package.json: programs end and ask again", async () => {
    const guestFile = join(project, "package.json");
    const terminal = () => j.eval(() => !!document.querySelector(".of-xterm textarea"));
    // the big button, never the “+” in the header: that has the same label, opens a menu, and is alone until the end of the program arrives
    const start = () => j.click(".of-term-start sl-button");
    const question = () => j.until(() => window.jt.dialog()?.innerText.includes("package.json") && window.jt.dialog().innerText.includes("Gast"), "the question with the name and the file", 15000).catch(async (err) => {
      const now = await j.eval(async (p) => ({ terminal: document.querySelector(".of-term-start")?.innerText, dialog: window.jt.dialog()?.innerText?.slice(0, 200), folder: await window.__TAURI__.core.invoke("workspace_find", { path: p }), menu: !!window.jt.find("text=Security settings…") }), project).catch((e) => ({ error: e.message }));
      await screen(`${String(++shots).padStart(2, "0")}-no-question`).catch(() => {});
      throw new Error(`${err.message}: ${JSON.stringify(now)}`);
    });
    const relay = await startRelay({ port: 0, log: false });
    let guest = null;
    try {
      // the folder is trusted from the step before; a second try may have to say so again
      if (!(await terminal())) {
        const trusted = await j.eval(async (p) => (await window.__TAURI__.core.invoke("workspace_find", { path: p }))?.trusted, project);
        ok(trusted || attempt === 2, "the folder is not trusted any more");
        await start();
        if (!trusted) {
          await sleep(1000);
          if (await j.eval(() => !!window.jt.dialog())) await j.click("text=Start anyway", { within: "sl-dialog[open]" });
          await answer("-Press", "Allow");
        }
        await j.until(() => document.querySelector(".of-xterm textarea"), "the terminal", 20000);
      }
      await rm(join(project, "server.json"), { force: true });
      await sleep(3000);
      await j.click(".of-xterm__screen");
      await j.type("node parent.mjs");
      await j.key("Enter");
      await poll(() => portOpen(SERVER_PORT), "the server", 30000);
      const { pid } = JSON.parse(await readFile(join(project, "server.json"), "utf8"));

      // the room code loads with its first command; this one does nothing outside a room
      await j.eval(() => window.openfini.commands.get("collab.resync").run(window.openfini));
      await j.until(() => !!window.openfini.collab, "the room code");
      const { invite, doc } = await j.eval(async (port) => {
        const c = window.openfini.collab;
        await c.ready;
        const s = await c.createRoom({ relay: `ws://127.0.0.1:${port}/` });
        await (await c.live()).share(window.openfini.doc, "live");
        return { invite: s.shareInviteCode, doc: window.openfini.doc.id };
      }, relay.port);
      guest = await joinAsGuest(invite, "Gast");
      const before = await readFile(guestFile, "utf8");
      await guest.write(doc, "package.json", "\n");
      await j.until(() => window.openfini.doc.web.guests.has("package.json"), "the guest's change", 15000);
      await sleep(2500); // longer than auto save waits
      ok((await readFile(guestFile, "utf8")) === before, "the guest's change is on disk before anybody saved");
      ok(alive(pid), "the program ended before anybody saved");
      await shot("guest-change");

      await j.click("text=Save", { within: ".of-roomnote" });
      await poll(async () => (await readFile(guestFile, "utf8")) !== before, "the change on disk");
      await poll(async () => !(await portOpen(SERVER_PORT)) && !alive(pid), "the program to end", 10000);

      await start();
      await question();
      await shot("guest-question");
      await j.click("text=Do not start", { within: "sl-dialog[open]" });
      await sleep(1500);
      ok(!(await terminal()), "a terminal opens after “Do not start”");
      await start();
      await question();
      // trust was taken back, so the system's question follows
      const native = answer("-Press", "Allow");
      native.catch(() => {});
      await j.click("text=Start anyway", { within: "sl-dialog[open]" });
      await native;
      await j.until(() => document.querySelector(".of-xterm textarea"), "the terminal", 20000);
      await j.click("text=Close terminal and end its programs");
      return "nothing on disk before saving, the program ended, the question names the guest and the file";
    } finally {
      await guest?.leave().catch(() => {});
      await j.eval(() => window.openfini.collab?.leave()).catch(() => {});
      // the notice covers the options of the panel below it and stays as long as the mouse rests on it
      await j.eval(() => document.querySelectorAll("sl-alert").forEach((a) => a.hide())).catch(() => {});
      await relay.close();
    }
  }, { limit: 150000 });

  await step("A guest's change that nobody saved stays marked after the app starts again", async () => {
    if (!alive(app.pid)) await start();
    const file = join(project, "package.json");
    const marked = () => j.until(() => window.openfini.doc?.web?.guests.has("package.json") && document.querySelector(".of-roomnote")?.innerText.includes("Gast"), "the mark with the name", 20000);
    const relay = await startRelay({ port: 0, log: false });
    let guest = null;
    try {
      await j.eval(() => window.openfini.commands.get("collab.resync").run(window.openfini));
      await j.until(() => !!window.openfini.collab, "the room code");
      const { invite, doc } = await j.eval(async (port) => {
        const c = window.openfini.collab;
        await c.ready;
        const s = await c.createRoom({ relay: `ws://127.0.0.1:${port}/` });
        await (await c.live()).share(window.openfini.doc, "live");
        return { invite: s.shareInviteCode, doc: window.openfini.doc.id };
      }, relay.port);
      guest = await joinAsGuest(invite, "Gast");
      const before = await readFile(file, "utf8");
      await guest.write(doc, "package.json", "\n");
      await marked();
      await j.eval(() => window.openfini.autosaveNow());
      await sleep(2000);
      await stop(); // as after a crash: closing the window would ask about the unsaved change
      await start();
      await marked();
      await sleep(3000); // longer than auto save waits
      ok((await readFile(file, "utf8")) === before, "the guest's change is on disk after the start");
      ok(await j.eval(() => window.openfini.doc.web.isDirty("package.json")), "the change is lost");
      await shot("guest-after-start");
      await j.click("text=Save", { within: ".of-roomnote" });
      await poll(async () => (await readFile(file, "utf8")) !== before, "the change on disk after saving");
      return "still marked with the name, on disk only after saving";
    } finally {
      await guest?.leave().catch(() => {});
      await j.eval(() => window.openfini.collab?.leave()).catch(() => {});
      // as above: the notice would cover the options of the panel below it
      await j.eval(() => document.querySelectorAll("sl-alert").forEach((a) => a.hide())).catch(() => {});
      await relay.close();
    }
  }, { limit: 150000 });

  await step("A single page loads its linked styles", async () => {
    await j.eval(() => window.openfini.docs.forEach((d) => window.openfini.closeDoc(d)));
    await handOver(join(project, "index.html"));
    await j.until(() => window.openfini.codeUI?.linked?.list.some((f) => f.key === "css/site.css" && f.state === "ok"), "css/site.css", 30000);
    await sleep(2500);
    const c = await colors(await j.eval(() => ({ x: 0, y: 0, w: innerWidth, h: innerHeight })), [18, 161, 80]);
    await shot("linked-css");
    ok(c.near > 5000, `the preview does not show the color of the style sheet (${c.near} pixels)`);
    await j.eval(() => window.openfini.docs.forEach((d) => window.openfini.closeDoc(d)));
  });

  // both views must agree: a window can lose its page and stay on the screen, empty
  const panelWindows = async () => {
    const labels = await j.eval(async () => (await window.__TAURI__.webviewWindow.getAllWebviewWindows()).map((w) => w.label).filter((l) => l.startsWith("panel-")));
    return { labels, native: (await windows()).length - 1 };
  };
  const waitPanels = async (n, what) => {
    let last;
    await poll(async () => (last = await panelWindows()).labels.length === n && last.native === n, what, 20000).catch(async (err) => {
      await screen(`${String(++shots).padStart(2, "0")}-panel-windows`).catch(() => {});
      throw new Error(`${err.message}; panel windows: ${JSON.stringify(last)}`);
    });
  };
  const docked = (p) => j.eval((id) => !!document.querySelector(`.of-dkgroup [data-panel="${id}"]`), p);
  /** Moves the first panel of a new drawing into its own window. `base`: windows an earlier failure left behind. */
  const tearOff = async () => {
    const base = (await panelWindows()).native;
    await j.run("file.newBlank.vector");
    await j.until(() => window.openfini.studio === "vector" && document.querySelector(".of-dkgroup .of-dock__tab"), "the panels");
    const panel = await j.eval(() => document.querySelector(".of-dkgroup .of-dock__tab.active").dataset.panel);
    await j.click('.of-dkgroup [aria-label="Panel options"]');
    await j.click("text=Open in Window");
    const target = await poll(async () => (await pages()).find((t) => t.url.includes("openfini-panel")), "the panel window");
    await waitPanels(base + 1, "the second window");
    ok(!(await docked(panel)), "the panel is in both windows");
    return { panel, target, base };
  };
  const closeAll = () => j.eval(() => [...window.openfini.docs].forEach((d) => window.openfini.closeDoc(d)));

  await step("A panel in its own window and back", async () => {
    const { panel, target, base } = await tearOff();
    const w = await attach(target.targetId);
    await sleep(1200);
    await shot("panel-window", w);
    await shot("panel-window-main");
    ok(await w.eval((p) => !!document.querySelector(`[data-panel="${p}"]`) && document.body.innerText.trim().length > 0, panel), "the window is empty");
    await lastClick(w, "text=Dock Back");
    await poll(() => docked(panel), "the panel to be back");
    await waitPanels(base, "the window to close");
    await closeAll();
    return panel;
  });

  await step("A panel window's own X brings the panel back", async () => {
    const before = (await windows()).map((w) => w.handle);
    const { panel, base } = await tearOff();
    const [own] = (await windows()).filter((w) => !before.includes(w.handle));
    await answer("-CloseWindow", String(own.handle));
    await poll(() => docked(panel), "the panel to be back");
    await waitPanels(base, "the window to close");
    await closeAll();
    return own.title;
  });

  await step("Reload and quit with a panel window open", async () => {
    if (!alive(app.pid)) await start();
    const { panel, base } = await tearOff();
    // its window opens again, or a button offers it where the system wants a click first; never a second, empty one
    const again = async (left) => {
      await j.until(() => !!window.jt && !!window.openfini?.cv && !document.querySelector(".of-splash"), "the app", 40000);
      await j.run("file.newBlank.vector");
      await j.until(() => window.openfini.studio === "vector" && document.querySelector(".of-dkgroup .of-dock__tab"), "the panels");
      await sleep(1500);
      const button = await j.eval(() => !!document.querySelector('[aria-label="Open in Window"]'));
      await waitPanels(left + (button ? 0 : 1), "one window for the panel");
      return button ? "offered" : "open";
    };
    await j.s("Page.reload");
    await sleep(1500);
    const reloaded = await again(base);
    await close();
    await start();
    const restarted = await again(0);
    await shot("panel-restarted");
    if (restarted === "open") {
      const target = await poll(async () => (await pages()).find((t) => t.url.includes("openfini-panel")), "the panel window");
      await lastClick(await attach(target.targetId), "text=Dock Back");
      await poll(() => docked(panel), "the panel to be back");
      await waitPanels(0, "the window to close");
    }
    await closeAll();
    return `after a reload: ${reloaded}, after a restart: ${restarted}`;
  });

  const settingsPage = (w, tab) => w.eval((id) => window.openfini.emit("dialog", { id: "preferences", section: "ai", tab: id }), tab);
  const noDialog = async (w = j) => {
    await w.key("Escape");
    await w.until(() => !window.jt.dialog(), "the settings to close");
  };

  await step("The check of computer use and MCP", async () => {
    await settingsPage(j, "computer");
    await j.until(() => window.jt.find("text=Allow the assistant to use this computer"), "the switch", 20000);
    // the row is as wide as the page, only the switch and its label react
    await j.click(await j.eval(() => {
      const r = window.jt.find("text=Allow the assistant to use this computer").getBoundingClientRect();
      return { x: r.left + 14, y: r.top + r.height / 2 };
    }));
    await j.until(() => window.jt.find("text=Start a view-only session…"), "the session card");
    const allow = answer("-Press", "Allow control", "-Shot", join(out, `native-computer-dialog-${attempt}.png`));
    allow.catch(() => {});
    await j.click("text=Test computer use and MCP");
    await allow;
    await j.until(() => /works\.|missing\./.test(document.querySelector("[data-native-check] [role=status]")?.textContent), "the result", 40000);
    await shot("native-check");
    const rows = await j.eval(() => [...document.querySelectorAll("[data-native-check] [role=listitem]")].map((e) => [e.dataset.state, e.innerText.replace(/\s+/g, " ").trim()]));
    ok(rows.length >= 6 && !rows.some(([state]) => state === "refused"), `something is missing: ${JSON.stringify(rows)}`);
    ok(!(await j.eval(() => window.__TAURI__.core.invoke("computer_status"))).grant, "the session of the check goes on");
    ok(!(await j.eval(() => window.__TAURI__.core.invoke("mcp_server_status"))), "the server of the check goes on");
    await noDialog();
    return rows.map(([state, text]) => `${text}: ${state}`).join("; ");
  });

  // a second window has no permission of its own for computer use and MCP: it asks the main window
  await step("Computer use from a second window", async () => {
    const known = (await pages()).map((t) => t.targetId);
    await j.run("window.new");
    const target = await poll(async () => (await pages()).find((t) => !known.includes(t.targetId) && t.url.includes("popout=")), "the second window");
    const w = await attach(target.targetId);
    try {
      await w.until(() => !!window.jt && !!window.openfini?.cv, "the second window to start", 40000);
      const said = await w.eval(async () => {
        const T = window.__TAURI__;
        const out = { own: await T.core.invoke("computer_status").then(() => "allowed", String) };
        for (const [cmd, args] of [["computer_status", {}], ["computer_screenshot", { maxPx: 640 }], ["computer_policy_set", { deny: [], allow: [] }], ["mcp_server_start", { clients: [] }]]) {
          out[cmd] = await new Promise((done) => {
            const answers = new T.core.Channel();
            answers.onmessage = (m) => m.type !== "heard" && done(m.type === "done" ? "done" : m.error || m.type);
            T.core.invoke("native_door_ask", { message: { type: "call", cmd, args }, answers }).catch((e) => done(String(e)));
            setTimeout(() => done("no answer"), 8000);
          });
        }
        out.answer = await T.core.invoke("native_door_answer", { key: 1, answer: {}, last: true }).then(() => "allowed", String);
        return out;
      });
      ok(/not allowed/.test(said.own), `the second window has the permission itself: ${said.own}`);
      ok(/not allowed/.test(said.answer), `the second window may answer for the main one: ${said.answer}`);
      ok(said.computer_status === "done", `the main window does not help: ${said.computer_status}`);
      ok(/no computer use session/.test(said.computer_screenshot), `a picture without a session: ${said.computer_screenshot}`);
      ok(/not allowed/.test(said.computer_policy_set) && /not allowed/.test(said.mcp_server_start), `too much passes: ${JSON.stringify(said)}`);
      await settingsPage(w, "mcp");
      await w.click("text=Open in the main window");
      await j.until(() => window.jt.find("text=Run the MCP server"), "the settings in the main window", 20000);
      await noDialog();
      await noDialog(w);
      await closeSecond(w, target);
    } catch (e) {
      await shot(`second-window-${attempt}`, w).catch(() => {});
      await Promise.race([w.eval(() => void window.__TAURI__.window.getCurrentWindow().destroy()).catch(() => {}), sleep(5000)]);
      throw e;
    }
  });

  // closed main window, open second one: it looks like the main window but may not use the computer or run MCP
  await step("The main window closes and comes back", async () => {
    const second = async (open) => {
      const known = (await pages()).map((t) => t.targetId);
      await open();
      const target = await poll(async () => (await pages()).find((t) => !known.includes(t.targetId) && t.url.includes("popout=")), "the second window");
      const w = await attach(target.targetId);
      await w.until(() => !!window.jt && !!window.openfini?.cv, "the second window to start", 40000);
      return { target, w };
    };
    const names = (win) => win.eval(() => window.openfini.docs.map((d) => d.name));
    if (!(await pages()).some((t) => t.url.includes("tauri.localhost") && !t.url.includes("popout="))) {
      spawn(exe, [], { cwd: work, stdio: "ignore" }); // the first try ended without the main window
      await connectMain();
    }
    // an unsaved document moves over and the main window closes at once: it must live in one window only
    await j.run("file.newBlank.vector");
    await j.until(() => window.openfini.studio === "vector" && window.openfini.doc, "the drawing");
    await j.eval(() => ((window.openfini.doc.name = "Travels"), (window.openfini.doc.saved = true)));
    const { target, w } = await second(() => j.run("window.popout"));
    await w.until(() => window.openfini.docs.some((d) => d.name === "Travels"), "the document in the second window");
    await poll(async () => !(await names(j)).includes("Travels"), "the document to leave the main window");
    await w.eval(() => (window.openfini.doc.saved = false));
    await w.eval(() => window.openfini.autosaveNow());
    const mainPages = async () => (await pages()).filter((t) => t.url.includes("tauri.localhost") && !t.url.includes("popout="));
    const ways = [];
    for (const [way, back] of [
      ["the button", () => w.eval(() => window.__TAURI__.core.invoke("native_door_main_window"))],
      ["a second start", () => new Promise((r) => spawn(exe, [], { cwd: work, stdio: "ignore" }).once("exit", r))],
    ]) {
      await closeButton();
      await lastClick(j, '[data-wc="close"]');
      await poll(async () => !(await mainPages()).length, "the main window to close");
      const closed = await askMain(w, "computer_status");
      ok(closed !== "done" && closed !== "no answer", `the second window does not notice that the main window is closed: ${closed}`);
      await back();
      // the second window is busy while the main one starts and looks for documents of lost windows
      const busy = w.eval(async () => { for (const end = Date.now() + 12000; Date.now() < end; await new Promise((r) => setTimeout(r))) for (const t = Date.now() + 1500; Date.now() < t; ); });
      await connectMain();
      await busy;
      await sleep(1500);
      ok(!(await names(j)).includes("Travels"), `the document is open twice after ${way}`);
      ok((await names(w)).join() === "Travels", `the second window lost its document after ${way}`);
      await poll(async () => (await askMain(w, "computer_status")) === "done", `the main window to answer after ${way}`, 20000);
      ok((await j.eval(() => window.__TAURI__.core.invoke("computer_status"))).supported, `the main window may not after ${way}`);
      ways.push(way);
    }
    await shot("main-window-again");
    const third = await second(() => j.run("window.new")); // its label must not be the one of the open window
    await closeSecond(third.w, third.target);
    await w.eval(() => [...window.openfini.docs].forEach((d) => window.openfini.closeDoc(d)));
    await closeSecond(w, target);
    return ways.join(", ");
  }, { limit: 180000 });

  await step("Private AI: source, size and license before the download", async () => {
    await j.eval(() => window.openfini.emit("dialog", { id: "preferences", section: "ai", tab: "models" }));
    // since beta.3 the cards have a page of their own behind "Open"
    await j.until(() => document.querySelector(".of-local__card") || [...document.querySelectorAll("sl-dialog[open] .of-vcard")].some((c) => /Private AI on this device/.test(c.innerText)), "the private AI", 30000);
    if (await j.eval(() => !document.querySelector(".of-local__card"))) await j.click("text=Open", { within: "sl-dialog[open] .of-vcard" });
    await j.until(() => document.querySelector(".of-local__card"), "the model cards", 30000);
    const texts = await j.eval(() => {
      document.querySelector(".of-local").scrollIntoView({ block: "start" });
      return { cards: [...document.querySelectorAll(".of-local__card")].map((c) => c.innerText.trim()).filter(Boolean), all: document.querySelector(".of-local").innerText };
    });
    await sleep(500);
    await shot("private-ai");
    ok(texts.cards.length, "no visible model");
    for (const c of texts.cards) ok(/Hugging Face/.test(c) && /(Apache|MIT|Gemma|Llama|License)/i.test(c), `a card without source or license: ${c}`);
    const offers = texts.cards.filter((c) => /Download and start \([\d.,]+ GB\)/.test(c)).length;
    ok(/engine .* from GitHub \(.*MB\)/.test(texts.all) || !offers, "the engine is not named");
    await j.key("Escape");
    return `${texts.cards.length} models, ${offers} fit this runner (${Math.round(totalmem() / 2 ** 30)} GB); nothing downloaded`;
  });

  await step("The Voice page of the settings", async () => {
    await j.eval(() => window.openfini.emit("dialog", { id: "preferences", section: "ai", tab: "voice" }));
    await j.until(() => document.querySelectorAll("sl-dialog[open] .of-vcard > strong").length >= 4, "the cards");
    await sleep(500);
    await shot("voice-settings");
    const cards = await j.eval(() => [...document.querySelectorAll("sl-dialog[open] .of-vcard > strong")].map((e) => e.textContent));
    await j.key("Escape");
    await j.until(() => !window.jt.dialog(), "the settings to close");
    return cards.join(", ");
  });

  await step("A table in a document", async () => {
    await j.run("file.newBlank.office.document");
    await j.until(() => window.openfini.doc.office?.kind === "document" && window.openfini.officeUI?.editor?.flow, "the document", 30000);
    await sleep(900);
    await j.eval(() => {
      const ed = window.openfini.officeUI.editor;
      ed.focus();
      ed.insertTable(2, 3);
    });
    const cells = () => j.eval(() => window.openfini.officeUI.editor.model.blocks.find((b) => b.type === "table")?.rows.map((r) => r.cells.map((c) => c.blocks.map((b) => b.runs.map((x) => x.text || "").join("")).join("/")).join("|")).join(" # "));
    await j.until(() => window.openfini.officeUI.editor.flow.querySelector(".of-oed__table"), "the table on the page");
    for (const word of ["Obst", "Preis", "Notiz", "Birne", "3", "süß"]) {
      await j.type(word);
      if (word !== "süß") await j.key("Tab");
    }
    const typed = "Obst|Preis|Notiz # Birne|3|süß";
    await poll(async () => (await cells()) === typed, "the typed text").catch(async () => { throw new Error(`the table holds ${await cells()}`); });
    await j.run("office.colRight");
    await poll(async () => (await cells()) === `${typed.replace(" # ", "| # ")}|`, "a new column").catch(async () => { throw new Error(`with a new column the table holds ${await cells()}`); });
    await shot("document-table");
    await j.key("Mod+Z");
    await poll(async () => (await cells()) === typed, "undo");
    await closeAll();
  });

  if (await j.eval(() => "labsSound" in window.openfini.prefs)) await step("Sound Studio: a beat plays and becomes a WAV file", async () => {
    await j.eval(() => window.openfini.setPref("labsSound", true));
    await j.eval(() => window.openfini.setStudio("sound"));
    await j.until(() => document.querySelector('.of-sound-start__card[data-start="beat"]'), "the start screen", 30000);
    await shot("sound-start");
    await j.click('[data-start="beat"]');
    await j.until(() => document.querySelectorAll(".of-pad").length === 16 && document.querySelectorAll(".of-steps__row").length === 16, "pads and grid", 20000);
    const warning = await j.eval(() => document.querySelector(".of-sound-transport__note")?.innerText || "");
    await j.click(".of-sound-transport__play");
    await j.until(() => window.openfini.soundUI.transport.position() > 8000, "the beat to run", 20000);
    await shot("sound-beat");
    await j.click(".of-sound-transport__play");
    ok(!(await j.eval(() => window.openfini.soundUI.transport.playing)), "it does not stop");
    const path = join(work, `Beat ä${attempt > 1 ? " 2" : ""}.wav`);
    await j.key("Mod+Shift+E");
    await j.until(() => document.querySelector(".of-sound-export") && document.querySelector("sl-dialog[open] sl-button[variant=primary]"), "the export dialog");
    await sleep(500);
    const dialog = answer("-Path", path);
    dialog.catch(() => {});
    await sleep(300);
    await j.click("sl-dialog[open] sl-button[variant=primary]");
    await dialog;
    await j.until(() => !window.jt.dialog(), "the export", 60000);
    const wav = await readFile(path);
    ok(wav.subarray(0, 4).toString() === "RIFF" && wav.subarray(8, 12).toString() === "WAVE", "the file is no WAV");
    let loud = 0;
    for (let i = 44; i + 1 < wav.length; i += 2) loud = Math.max(loud, Math.abs(wav.readInt16LE(i)));
    ok(loud > 3000, `the WAV is silent: ${loud} of 32767`);
    await closeAll();
    return `${Math.round(wav.length / 1024)} KB, loudest sample ${Math.round((loud / 32767) * 100)} %${warning ? ` · note in the app: ${warning}` : ""}`;
  });
  else note("Sound Studio", "not in this version");

  await step("Vibe: a scripted run with sub-agents", async () => {
    await j.eval(() => window.openfini.setStudio("vibe"));
    await j.until(() => !!(window.openfini.vibe?.vs?.chat && window.openfini.vibeHub), "the chat", 20000);
    await sleep(1000); // the studio puts the focus itself once it is drawn
    await j.click(".of-composer__in");
    await j.type("Orchestrate a launch kit");
    await j.until(() => document.querySelector(".of-composer__in").value === "Orchestrate a launch kit", "the text in the message box", 5000);
    await j.key("Enter");
    // the demo model needs no network: a plan with two tasks, each done by an agent of its own
    await j.until(() => window.openfini.docs.some((d) => d.name === "Launch kit"), "the canvas", 30000);
    await sleep(1000);
    await shot("vibe-run");
    await j.until(() => !window.openfini.vibeHub.active.running, "the end of the run", 60000);
    // the scripted model picks what its agents draw by words in the prompt, so only their work counts, not the motif
    const made = await j.eval(() => {
      const types = [];
      for (const d of window.openfini.docs) d.walkAll((n) => void (n.type !== "group" && types.push(n.type)));
      return types;
    });
    await shot("vibe-done");
    ok(made.includes("text") && made.length >= 2, `the agents made only: ${made.join(", ")}`);
    const failed = await j.eval(() => [...document.querySelectorAll(".of-vnote.error")].map((e) => e.innerText));
    ok(!failed.length, `errors in the chat: ${failed.join("; ")}`);
    await closeAll();
    return `${made.length} layers`;
  });

  await step("The app in German", async () => {
    await j.eval(() => window.openfini.setPref("language", "de"));
    await j.until(() => /Datei/.test(document.querySelector(".of-menubar")?.innerText || ""), "the German menu", 20000);
    await j.run("file.newBlank.vector");
    await j.until(() => window.openfini.studio === "vector" && document.querySelector(".of-dkgroup .of-dock__tab"), "the panels");
    await sleep(500);
    await shot("german");
    const texts = await j.eval(() => ({ menu: document.querySelector(".of-menubar").innerText, name: window.openfini.doc.name }));
    for (const w of ["Datei", "Bearbeiten", "Ansicht"]) ok(texts.menu.includes(w), `“${w}” is missing in the menu: ${texts.menu}`);
    await j.eval(() => window.openfini.setPref("language", "en"));
    await j.until(() => /File/.test(document.querySelector(".of-menubar").innerText), "the English menu", 20000);
    await closeAll();
    return `a new drawing is called “${texts.name}”`;
  });

  await step("Memory after a few minutes", async () => {
    await j.eval(() => document.querySelectorAll("sl-dialog").forEach((d) => d.hide?.()));
    const m = await memory();
    ok(m.private < 4000, `${m.private} MB in ${m.count} processes`);
    return `${m.private} MB private, ${m.mb} MB working set, ${m.count} processes, all documents closed`;
  });

  await step("Closing with unsaved work asks, then ends cleanly", async () => {
    if (!alive(app.pid)) await start();
    await j.run("file.newBlank.vector");
    await drawRect();
    await j.until(() => window.openfini.doc.saved === false, "the unsaved mark");
    await closeButton();
    await j.click("text=Close window");
    await j.until(() => window.jt.dialog(), "the question");
    await sleep(400);
    await shot("unsaved");
    await j.click("text=Cancel");
    await sleep(1000);
    ok(alive(app.pid) && (await j.eval(() => window.openfini.docs.length > 0)), "the window closes after Cancel");
    await close(true);
    return "no processes left";
  });

  await step("Uninstall", async () => {
    if (alive(app.pid)) await stop();
    await run(join(root, "uninstall.exe"), ["/S", `_?=${root}`], { timeout: 120000, windowsVerbatimArguments: true });
    ok(!existsSync(exe) && !existsSync(join(root, "bin")), "program files are left");
    const left = await ps(`@((Test-Path HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OpenFini), ([Environment]::GetEnvironmentVariable('Path','User') -match 'OpenFini')) -join ','`);
    ok(left === "False,False", `left in the registry (entry, PATH): ${left}`);
    ok(existsSync(join(project, "notes.md")), "the documents are gone");
  }, { always: true });

  await step("No errors in the console", async () => {
    const bad = [...new Set(consoles.flat())];
    ok(!bad.length, `${bad.length} different errors: ${bad.slice(0, 5).join(" | ").slice(0, 800)}`);
  });

  const { stdout } = await run("where", ["latexmk"]).catch(() => ({ stdout: "" }));
  note("latexmkrc is ignored", stdout ? "latexmk is installed here, but this test has no step for it yet" : "latexmk is not on this runner");
}

/** Ends only what this test started. */
async function stop() {
  cdp?.close();
  if (app && alive(app.pid)) await run("taskkill", ["/PID", String(app.pid), "/T", "/F"]).catch(() => {});
  await sleep(1500);
}

try {
  await main();
} catch (err) {
  if (!err.reported) rows.push({ name: "The test itself", result: "failed", detail: err.message, seconds: 0 }), console.error(err);
} finally {
  await stop();
  shell?.kill();
  const failed = rows.filter((r) => r.result === "failed").length;
  const cell = (s) => String(s || "").replace(/[\\|]/g, "\\$&").replace(/\s+/g, " ");
  const table = [`### OpenFini ${opt.version} on Windows ${process.arch}: ${failed ? `${failed} failed` : "passed"} (${Math.round((Date.now() - t0) / 60000)} min)`, "", "| Step | Result | Seconds | Details |", "| --- | --- | ---: | --- |",
    ...rows.map((r) => `| ${cell(r.name)} | ${r.result === "failed" ? "**failed**" : r.result} | ${r.seconds} | ${cell(r.detail)} |`), ""].join("\n");
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "result.md"), table);
  await writeFile(join(out, "result.json"), JSON.stringify({ version: opt.version, arch: process.arch, rows }, null, 2));
  await writeFile(join(out, "console.txt"), [...new Set(consoles.flat())].join("\n\n"));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, table);
  console.log(`\n${table}`);
  process.exit(failed ? 1 : 0);
}
