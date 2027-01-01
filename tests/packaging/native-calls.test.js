// Every call the page makes to the desktop side must be allowed for the windows it can run in, or a release build answers
// "not allowed by ACL". This reads the calls out of the source; a new API needs a line in API below.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const files = readdirSync(new URL("app/src/", root), { recursive: true }).map((f) => `app/src/${String(f).replaceAll("\\", "/")}`).filter((f) => f.endsWith(".js") && !/\/locales\/|\.gen\.js$/.test(f));
const source = new Map(files.map((f) => [f, read(f).replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")]));
const manifest = [...read("src-tauri/build.rs").matchAll(/^\s*"(\w+)",$/gm)].map((m) => m[1]);
const allowed = (window) => new Set(readdirSync(new URL("src-tauri/capabilities/", root)).map((f) => JSON.parse(read(`src-tauri/capabilities/${f}`))).filter((c) => c.windows.includes(window)).flatMap((c) => c.permissions.map((p) => p.identifier || p)));

// JavaScript API → permission (null: runs in the page). Members of core:default need no line in a capability.
const DEFAULT = "core:default";
const API = {
  "core.invoke": null, "core.Channel": null, "app.getVersion": DEFAULT, "event.listen": DEFAULT, "event.emitTo": DEFAULT, "path.join": DEFAULT, "path.pictureDir": DEFAULT,
  "window.getCurrentWindow": null, "window.availableMonitors": "core:window:allow-available-monitors", "webviewWindow.WebviewWindow": "core:webview:allow-create-webview-window", "webviewWindow.getAllWebviewWindows": DEFAULT,
  "fs.readFile": "fs:allow-read-file", "fs.writeFile": "fs:allow-write-file", "fs.readDir": "fs:allow-read-dir", "fs.stat": "fs:allow-stat",
  "dialog.open": "dialog:allow-open", "dialog.save": "dialog:allow-save", "opener.openUrl": "opener:allow-open-url",
  "clipboardManager.readImage": "clipboard-manager:allow-read-image", "clipboardManager.writeImage": "clipboard-manager:allow-write-image",
  "updater.check": "updater:default", "process.relaunch": "process:allow-restart",
};
// methods of a window object
const WINDOW = { isDecorated: "is-decorated", isMaximized: "is-maximized", minimize: "minimize", maximize: "maximize", unmaximize: "unmaximize", close: "close", destroy: "destroy", setTitle: "set-title", setFocus: "set-focus", show: "show", unminimize: "unminimize" };
// only the main window may do these, so only these files may name them (the last one runs in the indicator)
const MAIN_ONLY = /^(computer|mcp_server)_|^panel_window_close$|^native_door_(open|answer)$/;
const MAIN_FILES = ["app/src/platform/native-door.js", "app/src/mcp/host.js", "app/src/ui/docking/windows.js", "app/src/ui/vibe/panel-computer.js", "app/src/ui/vibe/native-help.js", "app/src/vibe/tools/computer.js", "app/src/vibe/hub.js", "app/src/ui/vibe/computer-indicator.js"];

test("every command the page names is allowed where it runs", () => {
  const main = allowed("main");
  const second = allowed("popout-*");
  const has = (set, cmd) => set.has(`allow-${cmd.replaceAll("_", "-")}`);
  const seen = new Set();
  for (const [file, text] of source) {
    for (const [, cmd] of text.matchAll(/["'`]([a-z]+(?:_[a-z]+)+)["'`]/g)) {
      if (!manifest.includes(cmd)) continue;
      seen.add(cmd);
      if (/^native_door_(ask|main_window)$/.test(cmd)) assert.ok(has(second, cmd), cmd);
      else assert.ok(has(main, cmd), `${file} calls ${cmd}, which the main window may not`);
      if (MAIN_ONLY.test(cmd)) assert.ok(MAIN_FILES.includes(file), `${file} calls ${cmd}: use nativeCall() of platform/native-door.js`);
      else assert.ok(has(second, cmd), `${file} calls ${cmd}, which a second window may not`);
    }
    if (text.includes("__TAURI__")) for (const [, cmd] of text.matchAll(/\binvoke\??\.?\(\s*["'`](\w+[_|]\w+)["'`]/g)) assert.ok(manifest.includes(cmd), `${file} calls ${cmd}, which the desktop side does not have`);
  }
  // the page side comes with the voice settings; the line fails as soon as a file names it, and goes then
  const coming = ["local_ai_hear"];
  assert.deepEqual(manifest.filter((c) => !seen.has(c)), coming, "commands nobody calls");
});

test("every plugin and window call of the page is allowed in the main and in a second window", () => {
  const windows = [allowed("main"), allowed("popout-*")];
  let found = 0;
  const need = (permission, what) => {
    found++;
    for (const w of windows) assert.ok(!permission || w.has(permission), `${what} needs ${permission} in src-tauri/capabilities/default.json`);
  };
  for (const [file, text] of source) {
    if (!text.includes("__TAURI__")) continue;
    for (const [, space, name] of text.matchAll(/(?:__TAURI__|\btauri|\bapi\(\)|\bT|tauri\(\))\??\.(app|core|event|path|window|webviewWindow|fs|dialog|opener|clipboardManager|updater|process|image|menu|tray|shell|http|notification|globalShortcut|webview)\??\.(\w+)/g)) {
      assert.ok(Object.hasOwn(API, `${space}.${name}`), `${file} uses ${space}.${name}: add it to API with its permission`);
      need(API[`${space}.${name}`], `${file}: ${space}.${name}`);
    }
    const named = [...text.matchAll(/getCurrentWindow\??\.?\(\)\??\.(\w+)\(/g), ...(file.endsWith("window-controls.js") ? text.matchAll(/\bcall\("(\w+)"/g) : [])];
    for (const [, name] of named) {
      if (name === "setTitle" || Object.hasOwn(WINDOW, name)) need(`core:window:allow-${WINDOW[name]}`, `${file}: ${name}()`);
      else assert.fail(`${file} uses the window method ${name}: add it to WINDOW with its permission`);
    }
  }
  assert.ok(found > 15, `only ${found} calls found`);
});
