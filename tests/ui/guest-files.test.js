// Programs ask again after others changed files that decide what runs (platform/programs.js), with a stand-in for the desktop side.
import test from "node:test";
import assert from "node:assert/strict";
import { requestTrust, mayStart, noteGuestFiles, findWorkspace, sameTree, programsRun } from "../../app/src/platform/programs.js";
import { runsPrograms, isCode } from "../../app/src/collab/shared-path.js";
import { secret } from "../../app/src/core/disk-text.js";

const top = { id: "1", path: "C:\\Work", trusted: true };
const site = { id: "2", path: "C:\\Work\\Site", trusted: true };
const other = { id: "3", path: "C:\\Work2", trusted: true };
const all = [top, site, other];
const calls = [];
let policy = true;
let native = true;
let running = [];
globalThis.window = {
  __TAURI__: {
    core: {
      Channel: class {},
      invoke: async (name, a) => {
        calls.push(name);
        if (name === "workspace_find") return { ...all.find((w) => w.path === a.path) };
        if (name === "workspace_trusted") return all.filter((w) => w.trusted);
        if (name === "proc_policy") return { policy: { trust: policy } };
        if (name === "proc_list") return running;
        if (name === "workspace_untrust") return void all.filter((w) => a.related && sameTree(w.path, all.find((x) => x.id === a.id).path)).forEach((w) => (w.trusted = false));
        if (name === "workspace_trust") return native && (all.find((w) => w.id === a.id).trusted = true);
      },
    },
  },
};
const may = async (w) => mayStart(await findWorkspace(w.path));

test("a guest's file takes the trust of folders above and below, and each asks once with the names", async () => {
  assert.ok(await may(site));
  assert.ok(await noteGuestFiles(site.path, [{ path: "package.json", who: ["Ben"] }]));
  assert.deepEqual([await may(top), await may(site), await may(other)], [false, false, true]);
  const asked = [];
  const ask = (answer) => async (o) => (asked.push(o.message), answer);
  assert.equal(await requestTrust(top, ask(false)), false);
  native = false;
  assert.equal(await requestTrust(top, ask(true)), false, "no in the system's question");
  native = true;
  assert.equal(await requestTrust(top, ask(true)), true);
  assert.equal(asked.length, 3, "after a no the next question names them again");
  for (const m of asked) assert.match(m, /Ben[^]*C:\/Work\/Site\/package\.json/);
  assert.ok(await may(top));
  assert.equal(await may(site), false, "the other folder still asks");
  assert.equal(await requestTrust(site, ask(true)), true);
  assert.match(asked[3], /\npackage\.json\n/);
  await noteGuestFiles(site.path, [{ path: "x.sh", who: ["Cleo"] }]);
  await requestTrust(site, ask(true));
  assert.ok(/Cleo[^]*x\.sh/.test(asked[4]) && !/Ben/.test(asked[4]), "what was agreed to is not asked again");
});

test("with the trust question switched off the names are still asked", async () => {
  policy = false;
  assert.ok(await may(site));
  await noteGuestFiles(site.path, [{ path: "Makefile", who: ["Ben"] }]);
  assert.equal(await may(site), false);
  policy = true;
});

test("a change during the question stays open; nothing is noted where nothing can run", async () => {
  await requestTrust(site, async () => (await noteGuestFiles(site.path, [{ path: "late.sh", who: ["Ben"] }]), true));
  assert.equal(await may(site), false);
  all.forEach((w) => (w.trusted = false));
  assert.equal(await noteGuestFiles(other.path, [{ path: "a.sh", who: ["Ben"] }], { ifOpen: true }), false);
});

test("a program in a folder around counts as running here", async () => {
  top.trusted = true;
  running = [{ workspace: "1" }];
  assert.ok(await programsRun(site.path));
  assert.ok(!(await programsRun(other.path)));
});

test("names of files that decide what runs, of code and of keys", () => {
  for (const p of ["gulpfile.js", "Gruntfile.coffee", "jakefile", ".pnpmfile.cjs", "pnpm-workspace.yaml", "lefthook.yml", ".pre-commit-config.yaml", "mise.toml", ".mise.local.toml", ".tool-versions", "tests/conftest.py", "manage.py", "noxfile.py", ".claude/settings.json", ".cursor/rules/a.mdc", ".mcp.json", "mcp.json", "CLAUDE.md", "sub/AGENTS.md", "package.json", ".vscode/tasks.json"]) assert.ok(runsPrograms(p), p);
  for (const p of ["src/index.js", "index.html", "notes.md", "a.py"]) assert.ok(!runsPrograms(p), p);
  for (const p of ["src/index.js", "a.mts", "b.py", "c.rb", "d.php"]) assert.ok(isCode(p), p);
  assert.ok(!isCode("a.css") && !isCode("a.json"));
  for (const p of [".git-credentials", ".aws/credentials", "x/.ssh/config", ".kube/config", ".docker/config.json", "service-account.json", "serviceAccountKey.json", "client_secret_1.apps.json", "my-app-firebase-adminsdk-x1.json", ".env"]) assert.ok(secret(p), p);
  for (const p of ["config.json", "docker/config.json", ".env.example", "src/credentials.js", "service.json"]) assert.ok(!secret(p), p);
});

test("the paths of Windows: a short name, the long prefix and upper or lower case lead to the same question", async () => {
  const long = "C:\\Users\\Runner Admin\\Documents\\Prüf Ordner\\Web Projekt";
  const w = { id: "9", path: long, trusted: true };
  all.push(w);
  const { invoke } = window.__TAURI__.core;
  // workspace_find resolves the path on the disk first (src-tauri/src/workspace.rs), so every spelling gives the folder
  window.__TAURI__.core.invoke = async (name, a) => (name === "workspace_find" ? { ...w } : invoke(name, a));
  assert.ok(await noteGuestFiles("C:\\Users\\RUNNER~1\\Documents\\PRFORD~1\\Web Projekt", [{ path: "package.json", who: ["Gast"] }]));
  for (const path of [long, `\\\\?\\${long}`, long.toLowerCase(), long.replace(/\\/g, "/")]) {
    assert.ok(sameTree(path, long), path);
    assert.equal(await mayStart({ ...w, path, trusted: true }), false, path);
    let said = "";
    assert.equal(await requestTrust({ ...w, path }, async (o) => ((said = o.message), false)), false);
    assert.match(said, /Gast[^]*\npackage\.json\n/, path);
  }
  window.__TAURI__.core.invoke = invoke;
});
