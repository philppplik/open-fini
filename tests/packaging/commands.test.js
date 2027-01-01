// The desktop app's own commands must be listed in three places: generate_handler! (src-tauri/src/lib.rs), the app
// manifest (src-tauri/build.rs) and the main window's capability (allow-<command>). A command missing from the last two
// is refused at run time without a compile error, so this test keeps them in sync.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("every Tauri command is in the manifest and the default capability", () => {
  const lib = read("src-tauri/src/lib.rs");
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(lib)[1];
  const commands = [...handler.matchAll(/(?:\w+::)*(\w+),?/g)].map((m) => m[1]).filter(Boolean).sort();
  const manifest = [...read("src-tauri/build.rs").matchAll(/^\s*"(\w+)",$/gm)].map((m) => m[1]).sort();
  const own = (file) => JSON.parse(read(`src-tauri/capabilities/${file}`)).permissions.filter((p) => typeof p === "string" && p.startsWith("allow-")).map((p) => p.slice(6).replace(/-/g, "_"));
  // computer use has its own capability for the main window only (docs/vibe-computer-use.md); everything else is in default.json
  const computer = own("computer-use.json");
  // so has the Proto Studio's MCP server (docs/mcp-server.md)
  const mcp = own("mcp-server.json");
  // and the process host with the workspace folders (docs/security.md, "Programs and the terminal")
  const programs = own("programs.json");
  // and the files of project folders with the linked files of a single page (docs/security.md, "Files of opened folders")
  const files = own("project-files.json");
  // and the local models (docs/local-models.md)
  const local = own("local-models.json");
  // and closing torn-off panel windows (docs/adr/0033-docking-layout.md)
  const panels = own("panel-windows.json");
  const allowed = [...own("default.json"), ...computer, ...mcp, ...programs, ...files, ...local, ...panels, ...own("native-door-main.json"), ...own("native-door-ask.json")].sort();
  assert.deepEqual(manifest, commands, "build.rs COMMANDS must match generate_handler!");
  assert.deepEqual(allowed, commands, "capabilities/default.json, computer-use.json, mcp-server.json, programs.json, project-files.json, local-models.json, panel-windows.json and native-door-*.json must allow every command, once");
  assert.deepEqual(panels, ["panel_window_close"]);
  // a second window may only ask, and only the main window answers (docs/vibe-computer-use.md ▸ More than one window)
  const door = (file) => (({ windows, permissions }) => [windows, permissions])(JSON.parse(read(`src-tauri/capabilities/${file}`)));
  assert.deepEqual(door("native-door-ask.json"), [["popout-*"], ["allow-native-door-ask", "allow-native-door-main-window"]]);
  assert.deepEqual(door("native-door-main.json"), [["main"], ["allow-native-door-open", "allow-native-door-answer"]]);
  assert.ok(mcp.every((c) => c.startsWith("mcp_server_")) && commands.filter((c) => c.startsWith("mcp_server_")).every((c) => mcp.includes(c)), "every mcp_server_ command lives in mcp-server.json only");
  assert.ok(computer.every((c) => c.startsWith("computer_")) && commands.filter((c) => c.startsWith("computer_")).every((c) => computer.includes(c)), "every computer_ command lives in computer-use.json only");
  const inFolder = (c) => /^(linked_\w+|workspace_(list|read|stat|write|mkdir|rename|remove|watch|unwatch))$/.test(c);
  assert.ok(files.every(inFolder) && commands.filter(inFolder).every((c) => files.includes(c)), "every file command of a folder lives in project-files.json only");
  const native = (c) => /^(proc|workspace)_/.test(c) && !inFolder(c);
  assert.ok(local.every((c) => c.startsWith("local_ai_")) && commands.filter((c) => c.startsWith("local_ai_")).every((c) => local.includes(c)), "every local_ai_ command lives in local-models.json only");
  assert.ok(programs.every(native) && commands.filter(native).every((c) => programs.includes(c)), "every proc_ and workspace_ command lives in programs.json only");
});

test("computer use commands are granted to the main window only, the indicator gets status, pause, resume and stop", () => {
  const use = JSON.parse(read("src-tauri/capabilities/computer-use.json"));
  assert.deepEqual(use.windows, ["main"]);
  const indicator = JSON.parse(read("src-tauri/capabilities/computer-indicator.json"));
  assert.deepEqual(indicator.windows, ["computer-indicator"]);
  assert.deepEqual(indicator.permissions.filter((p) => p.startsWith("allow-")).sort(), ["allow-computer-pause", "allow-computer-resume", "allow-computer-status", "allow-computer-stop"]);
  for (const file of ["default.json", "splash.json"]) {
    const cap = JSON.parse(read(`src-tauri/capabilities/${file}`));
    assert.ok(!cap.permissions.some((p) => typeof p === "string" && p.includes("computer")), `${file} must not grant computer use`);
  }
});

test("the MCP server commands are granted to the main window only", () => {
  const cap = JSON.parse(read("src-tauri/capabilities/mcp-server.json"));
  assert.deepEqual(cap.windows, ["main"]);
  for (const file of ["default.json", "splash.json", "computer-indicator.json"]) {
    const other = JSON.parse(read(`src-tauri/capabilities/${file}`));
    assert.ok(!other.permissions.some((p) => typeof p === "string" && p.includes("mcp-server")), `${file} must not grant the MCP server`);
  }
});
