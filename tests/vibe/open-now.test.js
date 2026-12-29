// What a small request takes along by itself: only what it is about, only what the person lets the assistant read, and
// never a file that usually holds keys. All names and values are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { WebProject, attachWeb } from "../../app/src/core/web.js";
import { codeAnchor } from "../../app/src/collab/anchors.js";
import { getComments } from "../../app/src/ui/collab/comments-host.js";
import { openLabels, openNow, withOpen } from "../../app/src/vibe/tools/open-now.js";
import { createOpenFiniTools } from "../../app/src/vibe/tools/index.js";
import { vibeStore } from "../../app/src/vibe/store.js";
import { codeUI, fakeApp } from "./helpers.js";
import { scriptedChat } from "./scripted.js";

const KEY = "INVENTED-KEY-123";
function site(files, page = "index.html") {
  const app = fakeApp({ doc: false });
  const doc = new Doc({ name: "Site", width: 800, height: 600 });
  doc.web = new WebProject({ entry: page });
  for (const [path, text] of Object.entries(files)) doc.web.files.set(path, { path, mime: "text/plain", text });
  attachWeb(doc);
  app.openDoc(doc);
  app.studio = "code";
  codeUI(app);
  return { app, doc };
}
const PAGE = "<html><body><h1>Hello</h1></body></html>";
const SECRETS = [".env", ".env.local", "server.key", "cert.pem", "credentials.json", "config/secrets.yaml", ".npmrc"];

test("a file with keys is never sent along: open, selected, or commented on", async () => {
  for (const path of SECRETS) {
    const text = `<p>${KEY}</p>`;
    const open = site({ [path]: text }, path);
    open.app.codeUI.page = path;
    open.app.codeUI.selection = { file: path, path: [0] };
    open.app.prefs.aiReadSecrets = true; // read_file may open it when asked; along with a request it still stays here
    assert.ok(!(await openNow(open.app, "Change the text")).includes(KEY), `${path} open`);

    const { app, doc } = site({ "index.html": PAGE, [path]: text });
    app.codeUI.selection = { file: path, path: [0] };
    (await getComments(app)).addThread(doc, codeAnchor({ path, from: { line: 1, col: 0 }, to: null, quote: text }), "Please change this", { nick: "Ann", color: "#e11d48" });
    const sent = await openNow(app, "Do what the comment asks");
    assert.ok(!sent.includes(KEY), `${path} commented`);
    assert.match(sent, /Please change this/);
    assert.match(sent, /usually holds keys or passwords: not sent/);
  }
});

test("the comment tools do not read lines of a file with keys either", async () => {
  const { app, doc } = site({ "index.html": PAGE, ".env": `TOKEN=${KEY}` });
  app.hideSecrets = true;
  const c = await getComments(app);
  const th = c.addThread(doc, codeAnchor({ path: ".env", from: { line: 1, col: 0 }, to: null, quote: `TOKEN=${KEY}` }), "Rotate it", { nick: "Ann", color: "#e11d48" });
  const tools = createOpenFiniTools(app, { skills: [], toolNames: () => [], lookup: () => null });
  for (const [name, input] of [["list_comments", {}], ["get_comment_context", { thread_id: th.id }]]) {
    const out = JSON.stringify(await tools.find((t) => t.name === name).run(input, {}));
    assert.ok(!out.includes(KEY), name);
    assert.match(out, /Rotate it/, name);
  }
});

test("a tool that is switched off is not replaced by sending its content along", async () => {
  const { app, doc } = site({ "index.html": PAGE });
  (await getComments(app)).addThread(doc, codeAnchor({ path: "index.html", from: { line: 1, col: 0 }, to: null }), "Shorter", { nick: "Ann", color: "#e11d48" });
  const ask = "Change the headline as the comment asks";
  assert.match(await openNow(app, ask), /Hello[\s\S]*Shorter/);
  assert.doesNotMatch(await openNow(app, ask, (n) => n !== "read_file"), /whole file/); // a comment still shows its line, as list_comments does
  assert.doesNotMatch(await openNow(app, ask, (n) => n !== "list_comments"), /Shorter/);
  assert.equal(await openNow(app, ask, () => false), "");
});

test("nothing goes along when the request is not about the document", async () => {
  const { app } = site({ "index.html": PAGE });
  for (const q of ["What is the capital of France?", "Hi!", "Thank you", "What can you do?", "How many days are in a leap year?", "Was ist die Hauptstadt von Frankreich?", "Wie viele Tage hat ein Schaltjahr?", "Danke dir", "Delete my account", "Set a timer", "Wo wohnst du?"]) assert.equal(await openNow(app, q), "", q);
  for (const q of ["Change the headline", "Make it blue", "Welche Farbe hat der Knopf?", "Mach es größer", "Ändere die Überschrift"]) assert.match(await openNow(app, q), /Hello/, q);
});

test("the chat can say what went along, and the switch also stops what older messages took along", async () => {
  const { app, doc } = site({ "index.html": PAGE });
  (await getComments(app)).addThread(doc, codeAnchor({ path: "index.html", from: { line: 1, col: 0 }, to: null }), "Shorter", { nick: "Ann", color: "#e11d48" });
  assert.deepEqual(openLabels(await openNow(app, "Resolve the comment")), [{ kind: "file", name: "index.html" }, { kind: "comments", n: 1 }]);
  assert.deepEqual(withOpen([{ role: "user", content: "Hi", open: "[Open now] x" }], false), [{ role: "user", content: "Hi" }]);

  const c = scriptedChat((n) => (n === 1 ? { calls: [{ name: "add_shape", input: { type: "rect", x: 0, y: 0, w: 10, h: 10, name: "Box" } }] } : { text: "Done." }));
  const seen = [];
  c.session.on("open", (m) => seen.push(openLabels(m.open)));
  await c.session.send("Add a box.");
  await c.session.send("Make the box blue");
  assert.deepEqual(seen.at(-1), [{ kind: "layers", n: 1 }]);
  vibeStore.settings.sendOpen = false;
  try {
    await c.session.send("Make the box red");
    assert.equal(seen.length, 1);
    assert.doesNotMatch(JSON.stringify(c.provider.requests.at(-1).messages), /\[Open now\]/);
  } finally {
    vibeStore.settings.sendOpen = true;
  }
});
