// A small job is quick: few tools, short instructions, and what is open comes with the request (scripts/vibe-cost.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { job, HEADLINE } from "../../scripts/vibe-cost.mjs";
import { ESSENTIAL_STUDIO, ESSENTIAL_TOOLS } from "../../app/src/vibe/tool-sets.js";
import { essentialTools } from "../../app/src/vibe/script-lib.js";
import { TOOL_GROUPS, createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { withOpen } from "../../app/src/vibe/tools/open-now.js";
import { aboutDocument, isSmallJob } from "../../app/src/vibe/small-job.js";
import { rect, scriptedChat } from "./scripted.js";
import { fakeApp } from "./helpers.js";
import { vibeStore } from "../../app/src/vibe/store.js";

const size = (s) => s.system + s.tools + s.history;
const names = (r) => r.tools.map((t) => t.name);

test("change a headline and resolve its comment: two requests, the first below 4,000 tokens", async () => {
  const r = await job();
  assert.deepEqual(r.done, { headline: true, rest: true, resolved: true });
  assert.equal(r.steps.length, 2);
  assert.ok(size(r.steps[0]) < 4000, `${size(r.steps[0])} tokens`);
});

test("every studio: the short list exists and stays below 3,900 tokens", () => {
  const all = createOpenFiniTools(fakeApp(), { skills: [], toolNames: () => [], lookup: () => null });
  const by = new Map(all.map((t) => [t.name, t]));
  for (const [studio, list] of Object.entries(ESSENTIAL_STUDIO)) {
    for (const n of [...ESSENTIAL_TOOLS, ...list]) assert.ok(by.has(n), `${studio}: ${n}`);
    const tokens = [...essentialTools(TOOL_GROUPS, studio)].reduce((n, x) => n + JSON.stringify({ name: x, description: by.get(x).description, inputSchema: by.get(x).inputSchema }).length, 0) / 4;
    assert.ok(tokens <= 3900, `${studio}: about ${Math.round(tokens)} tokens`);
  }
});

test("a large request gets everything a large one had", async () => {
  const c = scriptedChat(() => ({ text: "Done." }));
  await c.session.send("Create a complete brand kit with every page of the website from start to finish.");
  assert.ok(names(c.provider.requests[0]).includes("spawn_agent"));
  assert.match(c.provider.requests[0].system, /task_ledger/);
});

test("a small job that grows gets the full list, and nothing that was listed goes away", async () => {
  const c = scriptedChat((n) => (n < 9 ? { calls: [rect(n)] } : { text: "Done." }));
  await c.session.send("Add a few boxes.");
  const [first] = c.provider.requests;
  const last = c.provider.requests.at(-1);
  assert.ok(!names(first).includes("task_ledger"));
  assert.ok(names(last).includes("task_ledger"));
  for (const n of names(first)) assert.ok(names(last).includes(n), n);
});

test("the start of every request stays the same, so services can reuse what they have read", async () => {
  const c = scriptedChat((n) => (n < 4 ? { calls: [rect(n)] } : { text: "Done." }));
  await c.session.send("Add a few boxes.");
  const seen = c.provider.requests.map((r) => JSON.stringify([r.system, r.tools]));
  assert.equal(new Set(seen).size, 1);
  assert.equal(new Set(c.provider.requests.map((r) => JSON.stringify(r.messages[0]))).size, 1);
});

test("what is open is sent as data and is not shown as words of the person", async () => {
  const c = scriptedChat(() => ({ calls: null, text: "Which color do you like?" })); // claims nothing: "Done." would be asked about (claims.js)
  await c.session.send("Make it bigger.");
  await c.session.send("Add a box.");
  const shown = c.session.chat.messages.filter((m) => m.role === "user").map((m) => m.content);
  assert.deepEqual(shown, ["Make it bigger.", "Add a box."]);
  assert.deepEqual(withOpen([{ role: "user", content: "Hi", open: "[Open now] x" }]), [{ role: "user", content: [{ type: "text", text: "Hi" }, { type: "text", text: "[Open now] x" }] }]);
});

test("in a shared room an edit that answers a comment asks first", () => {
  const app = fakeApp();
  const edit = createOpenFiniTools(app, { skills: [], toolNames: () => [], lookup: () => null }).find((t) => t.name === "edit_file");
  const call = { path: "index.html", oldText: "a", newText: HEADLINE, resolves: "c1" };
  assert.ok(!edit.needsApproval(call));
  app.collab = { session: { state: "open" } };
  assert.match(String(edit.needsApproval(call)), /shared with the room/);
  assert.ok(!edit.needsApproval({ ...call, resolves: undefined }));
});

test("a group that is set to Always is listed from the first request on", async () => {
  const c = scriptedChat(() => ({ text: "Done." }));
  const [group, list] = Object.entries(TOOL_GROUPS).find(([, l]) => l.includes("make_palette"));
  vibeStore.settings.pinnedGroups = [group];
  try {
    await c.session.send("Add a box.");
    for (const n of list) assert.ok(names(c.provider.requests[0]).includes(n), n);
  } finally {
    vibeStore.settings.pinnedGroups = [];
  }
});

const ONLY_LOOK_SMALL = [
  "Change the logo everywhere", "Make it nicer", "Translate the page", "Add a contact page", "Make the site responsive", "Fix the layout",
  "Replace the colors on all slides", "Add dark mode", "Turn this into a presentation", "Make the header more modern", "Add a gallery and a form, then export it", "Set every price in euros", "Clean this up",
  "Mach es schöner", "Übersetze die Seite", "Ändere das Logo überall", "Setze alle Überschriften in Blau", "Mach daraus eine Präsentation", "Füge einen Blog hinzu und veröffentliche ihn", "Kürze die Texte", "Räum die Ebenen auf", "Lösche die anderen Ebenen", "Und jetzt das Gleiche nochmal", "Do the same again",
];
const SMALL = [
  "Change this headline to “Fresh bread every day”", "Make the box blue", "Make the headline bigger", "Delete the second button", "Change the headline as the comment asks and resolve the comment.", "Rename the layer to “Create everything better”", "Where is the logo?", "Move the circle to the left",
  "Ändere die Überschrift in „Alles neu“ und schließe den Kommentar", "Mach den Kreis grün", "Mach die Schrift etwas größer", "Lösche den Knopf", "Füge ein Rechteck ein", "Welche Farbe hat der Knopf?", "Zentriere den Titel",
];

test("requests that only look small get everything; plain single changes are small", () => {
  assert.deepEqual(ONLY_LOOK_SMALL.filter(isSmallJob), []);
  assert.deepEqual(SMALL.filter((x) => !isSmallJob(x)), []);
});

/** Sends one small request; `script` answers. Returns what every request listed and said. */
async function grow(script, during) {
  const c = scriptedChat((n) => (during?.(n, c), script(n)));
  await c.session.send("Add a box.");
  return c.provider.requests.map((r) => ({ many: names(r).includes("task_ledger"), rules: /Larger jobs/.test(r.system) }));
}
const few = { many: false, rules: false };
const all = { many: true, rules: true };
const done = { text: "Which color do you like?" };

test("the long list and the long instructions come with the next request after a first sign", async () => {
  const signs = {
    "a tool that is not listed": { name: "make_palette", input: { base: "#ff0000" } },
    "a tool that does not exist": { name: "paint_house", input: {} },
    "a search for tools": { name: "find_tools", input: { query: "spreadsheet" } },
    "a skill that is not there": { name: "use_skill", input: { name: "nothing" } },
    "a tool that fails": { name: "set_style", input: { ids: ["nothing-here"], fill: "#ff0000" } },
  };
  for (const [what, call] of Object.entries(signs)) assert.deepEqual(await grow((n) => (n === 1 ? { calls: [call] } : done)), [few, all], what);
});

test("a second studio and a message in between count, too", async () => {
  const studio = await grow((n) => (n < 3 ? { calls: [rect(n)] } : done), (n, c) => n === 2 && (c.app.studio = "pixel"));
  assert.deepEqual([studio[0], studio.at(-1)], [few, all]);
  const message = await grow((n) => (n < 3 ? { calls: [rect(n)] } : done), (n, c) => n === 1 && c.session.messages.add("And do it on the other pages, too.", [], "now"));
  assert.deepEqual([message[0], message[1]], [few, all]);
});

test("a comment is settled only when the edit really happened", async () => {
  const r = await job({ readOnly: true });
  assert.deepEqual([r.done.headline, r.done.resolved], [false, false]);
});

test("the commas German asks for do not make a job large; a list of jobs still does", () => {
  for (const s of ["Ändere die Überschrift so, wie es der Kommentar verlangt, und erledige den Kommentar.", "Trage in B6 eine Formel ein, die B2 bis B5 zusammenzählt.", "Please change the title, as the comment asks, and resolve the comment."]) assert.equal(isSmallJob(s), true, s);
  for (const s of ["Ändere den Titel, die Farbe, das Logo und den Fuß.", "Change the title, the color, the logo and the footer.", "Trage alle Umsätze ein, und gestalte die Seite neu."]) assert.equal(isSmallJob(s), false, s);
});

test("a long line is read at once, and “make this blue” is still about the document", () => {
  const long = [`${"make it that ".repeat(8000)}`, `${"mach das ".repeat(8000)}`, "“".repeat(100000), "„".repeat(100000), "«".repeat(100000)];
  for (const s of long) {
    const t0 = performance.now();
    assert.equal(aboutDocument(s), false);
    isSmallJob(s);
    assert.ok(performance.now() - t0 < 500, `${s.slice(0, 12)}: ${Math.round(performance.now() - t0)} ms`);
  }
  for (const s of ["make this one blue", "please make it a bit bigger", "Mach es größer", "färbe sie rot"]) assert.equal(aboutDocument(s), true, s);
  for (const s of ["make tea", "blue, make it", "make it\nblue", "Mach das Radio an"]) assert.equal(aboutDocument(s), false, s);
});
