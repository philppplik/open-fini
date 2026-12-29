import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { explain, NativeRefusal, refusalIn, refusalText, plainly, RAW } from "../../app/src/platform/native-refusal.js";
import { mayAsk, nativeCall, openInMain, serveDoor, isMainWindow } from "../../app/src/platform/native-door.js";

const code = (raw, info) => explain(raw, info)?.code;

test("raw native texts become a reason", () => {
  assert.equal(code("Command computer_status not allowed by ACL", { main: false }), "window");
  assert.equal(code("Command computer_status not allowed by ACL", { main: true }), "build");
  assert.equal(code("Command computer_status not found", { main: false }), "build");
  assert.equal(code("Computer use can only be driven from the main window.", { main: false }), "window");
  assert.equal(code("The MCP server could not open port 4000: Der Zugriff ist unzulässig. (os error 10013)"), "port");
  assert.equal(code("Zugriff verweigert (os error 5)"), "folder-system");
  assert.equal(code("gesperrt (os error 32)"), "in-use");
  assert.equal(code("Dieses Programm wurde durch eine Gruppenrichtlinie geblockt. (os error 1260)"), "blocked");
  assert.equal(code("(os error 53)"), undefined);
  assert.equal(explain("“Task Manager” runs with administrator rights. Windows does not let OpenFini send input to elevated windows; the user has to do this step.").app, "Task Manager");
  assert.equal(explain("The layer does not exist."), null);
});

test("every refusal of the desktop side is known", () => {
  const src = readFileSync(new URL("../../src-tauri/src/computer.rs", import.meta.url), "utf8").split("mod tests {")[0];
  const dialog = src.slice(src.indexOf("pub fn dialog_text"), src.indexOf("pub fn dialog_answer"));
  const texts = [...src.replace(dialog, "").replace(/^\s*\/\/.*$/gm, "").matchAll(/"([A-Z“][^"\n]{25,})"/g)].map((m) => m[1]);
  assert.ok(texts.length > 20, `${texts.length} texts found`);
  // mistakes in a call are for the assistant alone
  const own = /is not a key|At most|A click count|Scroll by|Type 1 to|is not on any display|target window could not be brought|before changing the app lists|No display was found|Unknown settings pane|The action failed|control characters|no such display|region is outside the display|unexpected size|did not finish in time/;
  assert.deepEqual(texts.filter((x) => !own.test(x) && !explain(x)), []);
});

test("the assistant gets the reason as data and is told to stop", () => {
  const e = new NativeRefusal(explain("Command computer_input not allowed by ACL", { main: false }));
  assert.doesNotMatch(e.message, RAW);
  assert.doesNotMatch(e.forAssistant, /ACL/);
  assert.match(e.forAssistant, /Do not send this call again/);
  assert.deepEqual(refusalIn(e.forAssistant), { code: "window", by: "openfini", app: "", cmd: "computer_input" });
  assert.equal(refusalText(refusalIn(e.forAssistant)).fix, "main");
  assert.equal(refusalIn('Refusal: {"code":"constructor"}'), null);
  assert.equal(refusalIn(new NativeRefusal(explain("Actions are coming too fast. Wait a moment, take a screenshot and continue.")).forAssistant), null);
});

test("other failures keep their text", async () => {
  await assert.rejects(plainly(() => Promise.reject("The folder does not exist.")), /^Error: The folder does not exist\.$/);
});

test("what a second window may ask for", () => {
  assert.equal(mayAsk("computer_policy_set", { deny: [] }), null);
  assert.equal(mayAsk("computer_resume", {}), null);
  assert.equal(mayAsk("mcp_server_start", {}), null);
  assert.equal(mayAsk("toString", {}), null);
  assert.deepEqual(mayAsk("computer_grant_request", { scope: "control", minutes: 5, autoLowRisk: true, locale: "de" }), { scope: "control", minutes: 5, locale: "de" });
  const click = { action: { type: "click", x: 1, y: 1 } };
  assert.equal(mayAsk("computer_input", click, { autoLowRisk: false }), null);
  assert.deepEqual(mayAsk("computer_input", click, { autoLowRisk: true }), click);
  assert.equal(mayAsk("computer_input", { action: { type: "type", text: "x" } }, { autoLowRisk: true }), null);
  assert.ok(mayAsk("computer_input", { ...click, confirmed: true }, null));
});

// ---- two windows: `window` is the one that acts at the moment. The native side between them as in
// src-tauri/src/native_door.rs: it adds the label of the asking window and passes answers back.

class Channel {
  onmessage = () => {};
}
let main = null; // the channel the main window opened
const waiting = new Map();
function windowAs(label, calls) {
  globalThis.window = { __TAURI__: {
    core: { Channel, invoke: async (cmd, args) => {
      if (cmd === "native_door_ask" && label !== "main") {
        if (!main) return void args.answers.onmessage({ type: "gone" });
        const key = waiting.size + 1;
        waiting.set(key, args.answers);
        // messages between windows are copies, and the main window acts in its own page
        const mine = globalThis.window;
        globalThis.window = main.window;
        return void main.questions.onmessage({ key, from: label, message: structuredClone(args.message) }).finally(() => (globalThis.window = mine));
      }
      if (label !== "main") throw `Command ${cmd} not allowed by ACL`;
      if (cmd === "native_door_open") return void (main = { questions: args.questions, window: globalThis.window });
      if (cmd === "native_door_answer") return void waiting.get(args.key).onmessage(args.answer);
      calls.push([cmd, args]);
      if (cmd === "computer_cursor") throw "There is no computer use session.";
      return cmd === "computer_status" ? { supported: true, grant: null } : null;
    } },
    window: { getCurrentWindow: () => ({ label, setFocus: async () => calls.push(["focus"]) }) },
  } };
}
afterEach(() => {
  main = null;
  waiting.clear();
  delete globalThis.window;
});
/** The main window with its door open; after that `window` is the second one. */
async function twoWindows(label = "popout-1") {
  const calls = [];
  const events = [];
  windowAs("main", calls);
  await serveDoor({ emit: (...a) => events.push(a) });
  windowAs(label, calls);
  return { calls, events };
}

test("a second window asks the main window", async () => {
  const { calls } = await twoWindows();
  assert.equal(isMainWindow(), false);
  assert.deepEqual(await nativeCall("computer_status"), { supported: true, grant: null });
  assert.deepEqual(calls, [["computer_status", {}]]);
  await assert.rejects(nativeCall("computer_cursor"), (e) => e.refusal.code === "no-session");
  await assert.rejects(nativeCall("computer_policy_set", { deny: [], allow: [] }), (e) => e.refusal.code === "window");
  assert.ok(!calls.some(([c]) => c === "computer_policy_set"));
});

test("a second window opens the settings in the main window", async () => {
  const { calls, events } = await twoWindows();
  await openInMain("mcp");
  assert.deepEqual(calls, [["focus"]]);
  assert.deepEqual(events, [["dialog", { id: "preferences", section: "ai", tab: "mcp" }]]);
});

test("without a main window the text says so", async () => {
  windowAs("popout-1", []);
  await assert.rejects(nativeCall("computer_status"), (e) => e.refusal.code === "main-gone");
});

test("only a second window gets an answer", async () => {
  const { calls } = await twoWindows("panel-1");
  await assert.rejects(nativeCall("computer_status"), (e) => e.refusal.code === "window");
  assert.deepEqual(calls, []);
});

test("no message of this kind travels between pages", () => {
  const src = readFileSync(new URL("../../app/src/platform/native-door.js", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(src, /BroadcastChannel|localStorage|postMessage/);
});
