// The command line tool that comes with the desktop app (docs/adr/0038-installed-cli.md): the pieces that must agree
// (command names, bundler configuration, installer steps, workflows), and, with OFINI_BIN set, the built program.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { OFINI_BIN, COMMANDS } from "./_ofini-runner.js";
import { installationRows } from "../../cli/lib/setup.mjs";

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json"));

test("openfini knows every command of ofini", () => {
  const list = [...read("cli/native/src/commands.rs").matchAll(/^\s+"([a-z]+)",$/gm)].map((m) => m[1]).sort();
  const names = Object.entries(COMMANDS).flatMap(([name, c]) => [name, ...(c.aliases || [])]).sort();
  for (const name of names) assert.ok(list.includes(name), `${name} is missing in commands.rs`);
  const main = read("cli/lib/main.mjs");
  for (const name of list) assert.ok(names.includes(name) || new RegExp(`\\b${name}\\b`).test(main), `${name} is not a command`);
});

test("the bundler ships the program in every package", () => {
  const conf = JSON.parse(read("src-tauri/tauri.cli.conf.json"));
  assert.deepEqual(conf.bundle.externalBin, ["binaries/ofini"]);
  const { fragmentPaths, componentRefs } = conf.bundle.windows.wix;
  const wxs = read(`src-tauri/${fragmentPaths[0]}`);
  for (const id of componentRefs) assert.match(wxs, new RegExp(`<Component Id="${id}"`));
  assert.doesNotMatch(wxs, /\{\{/, "fragments are not rendered as templates");
  assert.equal(wxs.match(/FileId="Bin_ofini\.exe"/g).length, 2);
  assert.match(wxs, /<Environment [^>]*Name="PATH"[^>]*Part="last"[^>]*Permanent="no"/);
  assert.match(JSON.parse(read("package.json")).scripts["tauri:build"], /ofini-bin\.mjs && tauri build --config src-tauri\/tauri\.cli\.conf\.json/);
  const release = read(".github/workflows/release.yml");
  assert.match(release, /node scripts\/ofini-bin\.mjs --target \$\{\{ matrix\.target \}\}/);
  assert.match(release, /--config src-tauri\/tauri\.cli\.conf\.json/);
});

test("the Windows installer leaves the PATH to the program and survives a running one", () => {
  const nsh = read("src-tauri/windows/open-with.nsh");
  const hook = (name) => nsh.split(`!macro ${name}`)[1].split("!macroend")[0];
  assert.match(hook("NSIS_HOOK_PREINSTALL"), /OPENFINI_SET_ASIDE "\$INSTDIR\\ofini\.exe"/);
  assert.match(hook("NSIS_HOOK_POSTINSTALL"), /ofini\.exe" setup install --quiet/);
  assert.match(hook("NSIS_HOOK_PREUNINSTALL"), /\$UpdateMode <> 1[\s\S]*ofini\.exe" setup remove --quiet/);
  assert.doesNotMatch(nsh, /WriteRegExpandStr|"Environment"|"Path"/i);
});

test("doctor explains every state of the installation", () => {
  assert.deepEqual(installationRows(null).map((r) => r.severity), ["ok"]);
  const s = { state: "installed", dir: "/x/bin", onPath: true, other: null, app: "/x/app" };
  assert.deepEqual(installationRows(s).map((r) => r.severity), ["ok", "ok"]);
  assert.deepEqual(installationRows({ ...s, onPath: false, other: "/y/ofini" }).map((r) => r.code), ["install", "path", "path", "app"]);
  for (const state of ["missing", "broken", "outdated", "conflict", "move"]) assert.equal(installationRows({ ...s, state })[0].severity, "warning");
});

// ---- the built program

let dir;
let openfini;
const opts = { skip: OFINI_BIN ? false : "needs OFINI_BIN (node scripts/ofini-bin.mjs)" };
const win = process.platform === "win32";
const run = (exe, args, more = {}) => spawnSync(exe, args, { cwd: dir, encoding: "utf8", ...more });

before(() => {
  if (!OFINI_BIN) return;
  dir = join(mkdtempSync(join(tmpdir(), "ofini bin ")), "Entwürfe für Zoë");
  mkdirSync(dir);
  openfini = join(dir, win ? "openfini.exe" : "openfini");
  copyFileSync(OFINI_BIN, openfini);
});
after(() => dir && rmSync(join(dir, ".."), { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));

test("has the version of the app and needs no Node.js", opts, () => {
  const v = JSON.parse(run(OFINI_BIN, ["version", "--json"], { env: { SystemRoot: process.env.SystemRoot || "" } }).stdout);
  assert.equal(v.ofini, version);
  assert.ok(v.quickjs && !v.node);
});

test("new, info, convert, a world preview and a Proto export, with spaces and umlauts", opts, () => {
  const ok = (...args) => {
    const r = run(OFINI_BIN, args);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  ok("new", "sheet", "Übersicht 1.ofini", "--template", "budget");
  assert.match(ok("info", "Übersicht 1.ofini"), /kind\s+sheet/);
  ok("convert", "Übersicht 1.ofini", "aus gabe.csv");
  assert.match(readFileSync(join(dir, "aus gabe.csv"), "utf8"), /Monthly budget/);
  writeFileSync(join(dir, "Würfel.obj"), "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n");
  ok("world", "convert", "Würfel.obj", "Würfel.ofini");
  ok("world", "render", "Würfel.ofini", "--preview", "-o", "Würfel.png");
  assert.equal(readFileSync(join(dir, "Würfel.png")).subarray(1, 4).toString(), "PNG");
  ok("new", "proto", "App.ofini");
  ok("proto", "export", "App.ofini", "--format", "html", "-o", "aus");
  assert.ok(existsSync(join(dir, "aus")));
});

test("exit codes, pipes and a closed pipe", opts, async () => {
  assert.equal(run(OFINI_BIN, ["info", "missing.ofini"]).status, 3);
  assert.equal(run(OFINI_BIN, ["nonsense"]).status, 2);
  const child = spawn(OFINI_BIN, ["help", "--json"], { cwd: dir });
  child.stdout.destroy();
  assert.equal(await new Promise((r) => child.on("close", r)), 0);
});

test("ofini mcp answers a handshake over stdio", opts, () => {
  if (!existsSync(join(dir, "App.ofini"))) assert.equal(run(OFINI_BIN, ["new", "proto", "App.ofini"]).status, 0);
  const send = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  ];
  const r = run(OFINI_BIN, ["mcp", "--file", "App.ofini"], { input: send.map((m) => `${JSON.stringify(m)}\n`).join("") });
  const got = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(got.find((m) => m.id === 1).result.protocolVersion, "2025-06-18", r.stderr);
  assert.ok(got.find((m) => m.id === 2).result.tools.length > 3);
});

test("openfini runs commands and reports missing files", opts, () => {
  assert.match(run(openfini, ["version"]).stdout, new RegExp(`ofini ${version.replaceAll(".", "\\.")}`));
  const r = run(openfini, ["no such.ofini"]);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /no such\.ofini/);
  writeFileSync(join(dir, "there.txt"), "x");
  // a copy without an app cannot open files, and says so
  assert.notEqual(run(openfini, ["there.txt"]).status, 0);
});

test("setup changes nothing in a dry run and refuses a copy without an app", opts, () => {
  const s = JSON.parse(run(OFINI_BIN, ["setup", "--json"]).stdout);
  assert.equal(s.state, "portable");
  assert.equal(s.version, version);
  const r = run(OFINI_BIN, ["setup", "install", "--dry-run", "--json"]);
  assert.equal(JSON.parse(r.stdout).error.code, "portable");
  assert.notEqual(r.status, 0);
  if (!win) return;
  // the layout of the Windows installer
  const root = join(dir, "OpenFini");
  mkdirSync(root);
  copyFileSync(OFINI_BIN, join(root, "ofini.exe"));
  writeFileSync(join(root, "openfini.exe"), "");
  const plan = JSON.parse(run(join(root, "ofini.exe"), ["setup", "install", "--dry-run", "--json"]).stdout);
  assert.equal(plan.state, "missing");
  assert.deepEqual(plan.steps.map((x) => x.split(" ")[0]), ["create", "link", "link", "add"]);
  assert.ok(!existsSync(join(root, "bin")), basename(root));
});
