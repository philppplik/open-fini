// What one small job costs: change a headline in a website and resolve the comment that asked for it. Counts requests and
// the tokens of each request, split into system prompt, tools, state and history, and times every step.
//
//   node scripts/vibe-cost.mjs [--root <folder of another version>] [--json]      a scripted model, no network
//   import { job, table } from "./vibe-cost.mjs"                                   job({ root, stream }) with a real model
//
// Tokens are estimated as characters / 4, like in the app. The scripted model takes the shortest way the instructions of
// that version allow, so real models need at least that many requests.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const tok = (x) => Math.ceil((typeof x === "string" ? x : JSON.stringify(x ?? "")).length / 4);
const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Harbor Bakery</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="top"><a href="/">Harbor Bakery</a><nav><a href="#menu">Menu</a><a href="#visit">Visit</a></nav></header>
  <main>
    <section class="hero">
      <h1>Welcome to our website</h1>
      <p>Bread and cakes, baked every morning in the old harbor.</p>
      <a class="button" href="#visit">Find us</a>
    </section>
${["Rye bread", "Cinnamon roll", "Apple cake", "Seeded loaf", "Lemon tart", "Butter pretzel"].map((n) => `    <article class="card"><h2>${n}</h2><p>Made by hand with flour from the mill next door.</p><span class="price">3.50</span></article>`).join("\n")}
  </main>
  <footer id="visit"><p>Quay 4, open from 7 to 17.</p></footer>
</body>
</html>
`;
const CSS = Array.from({ length: 40 }, (_, i) => `.rule${i} { color: #334455; padding: ${i}px; }`).join("\n");
export const HEADLINE = "Fresh bread from the harbor";

/** Runs the job in the version at `root`. `stream(request, options, api)` answers as a model; without it a scripted one does. */
export async function job({ root = ".", stream = null, model = "scripted", settings = {}, request = null, readOnly = false } = {}) {
  const at = (p) => import(pathToFileURL(resolve(root, p)).href);
  const { VibeHub } = await at("app/src/vibe/hub.js");
  const { vibeStore } = await at("app/src/vibe/store.js");
  const { fakeApp, codeUI } = await at("tests/vibe/helpers.js");
  const { getComments } = await at("app/src/ui/collab/comments-host.js");
  const { codeAnchor } = await at("app/src/collab/anchors.js");
  const { WebProject, attachWeb } = await at("app/src/core/web.js");
  const { Doc } = await at("app/src/core/doc.js");
  const ai = await at("app/src/ai/index.js");
  const app = fakeApp({ doc: false });
  const doc = new Doc({ name: "Bakery", width: 1280, height: 800 });
  doc.web = new WebProject({ entry: "index.html" });
  doc.web.files.set("index.html", { path: "index.html", mime: "text/html", text: HTML });
  doc.web.files.set("style.css", { path: "style.css", mime: "text/css", text: CSS });
  attachWeb(doc);
  app.openDoc(doc);
  app.studio = "code";
  app.docStudio = () => "code";
  codeUI(app);
  if (readOnly) app.codeUI.editors.applyChanges = () => false;
  const comments = await getComments(app);
  const line = HTML.split("\n").findIndex((l) => l.includes("<h1>")) + 1;
  const thread = comments.addThread(doc, codeAnchor({ path: "index.html", from: { line, col: 0 }, to: null, quote: "<h1>Welcome to our website</h1>" }), `Please change this headline to “${HEADLINE}”.`, { nick: "Mia", color: "#cc5500" });
  Object.assign(vibeStore.settings, settings);
  const steps = [];
  const hub = new VibeHub(app);
  const session = hub.active;
  let last = performance.now();
  hub.providerFor = async () => ({
    async *stream(req, opt) {
      const s = { system: tok(req.system), tools: tok(req.tools), count: req.tools?.length || 0, history: tok(req.messages), own: performance.now() - last, calls: [] };
      steps.push(s);
      const t0 = performance.now();
      for await (const ev of (stream || scripted(steps.length, thread.id, s))(req, opt, ai)) {
        if (s.first == null && ["text", "thinking", "tool_call", "tool_call_start"].includes(ev.type)) s.first = performance.now() - t0;
        if (ev.type === "tool_call") s.calls.push(ev.name === "call_tool" ? `call_tool:${ev.input?.name}` : ev.name);
        if (ev.type === "usage") Object.assign(s, { input: ev.input, output: ev.output, cached: ev.cachedInput });
        if (ev.type === "done") s.ms = performance.now() - t0;
        yield ev;
      }
      last = performance.now();
    },
  });
  let end = null;
  session.on("done", (r) => (end = r));
  session.on("error", (e) => (end = { stopReason: "threw", error: String(e?.message || e) }));
  let waits = 0;
  session.on("event", (e) => e.type === "retry" && waits++);
  session.overrides = { activeProvider: "demo", model };
  const t0 = performance.now();
  await session.send(request || "Change the headline as the comment asks and resolve the comment.");
  const after = doc.web.text("index.html");
  const done = { headline: after.includes(`<h1>${HEADLINE}</h1>`), rest: after.replace(HEADLINE, "Welcome to our website") === HTML, resolved: !!comments.threads(doc).find((t) => t.id === thread.id)?.resolved };
  return { steps, waits, ms: performance.now() - t0, done, end: end?.stopReason, error: end?.error, answer: session.chat.messages.at(-1) };
}

/** The shortest way: with the state in the request and one tool for both, else look, edit, look again, answer, resolve. */
const scripted = (n, id, s) => async function* (req) {
  const has = (name) => req.tools.some((t) => t.name === name);
  const edit = { path: "index.html", oldText: "Welcome to our website", newText: HEADLINE };
  const known = JSON.stringify(req.messages).includes("<h1>Welcome to our website</h1>") && JSON.stringify(req.messages).includes(id);
  const fast = known && /resolves/.test(JSON.stringify(req.tools.find((t) => t.name === "edit_file")));
  const way = fast
    ? [["edit_file", { ...edit, resolves: id }]]
    : [["list_comments", {}], ["read_file", { path: "index.html" }], ["edit_file", edit], ["read_file", { path: "index.html" }], ["reply_comment", { thread_id: id, text: "Done." }], ["resolve_comment", { thread_id: id }]];
  const next = way[n - 1];
  const content = [];
  if (next) {
    const call = has(next[0]) ? { name: next[0], input: next[1] } : { name: "call_tool", input: { name: next[0], args: next[1] } };
    yield { type: "tool_call", id: `c${n}`, ...call };
    content.push({ type: "tool_use", id: `c${n}`, ...call });
  } else {
    yield { type: "text", delta: "The headline is changed and the comment is resolved." };
    content.push({ type: "text", text: "The headline is changed and the comment is resolved." });
  }
  yield { type: "done", message: { role: "assistant", content }, stopReason: next ? "tool_use" : "end" };
};

export function table({ steps }) {
  const sec = (x) => (x == null ? "" : (x / 1000).toFixed(1));
  return ["step  system  tools (n)     history  total   first s  answer s  own ms  calls", ...steps.map((s, i) => [String(i + 1).padEnd(5), String(s.system).padStart(6), `${s.tools} (${s.count})`.padStart(12), String(s.history).padStart(9), String(s.system + s.tools + s.history).padStart(7), sec(s.first).padStart(8), sec(s.ms).padStart(9), s.own.toFixed(0).padStart(7), ` ${s.calls.join(", ") || "answer"}`].join(" "))].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf("--root");
  const r = await job({ root: i > 0 ? process.argv[i + 1] : "." });
  if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 1));
  else {
    console.log(table(r));
    console.log(`${r.steps.length} requests, ${r.steps.reduce((n, s) => n + s.system + s.tools + s.history, 0)} tokens sent. Headline ${r.done.headline ? "changed" : "NOT changed"}, rest ${r.done.rest ? "untouched" : "TOUCHED"}, comment ${r.done.resolved ? "resolved" : "NOT resolved"}. End: ${r.end}${r.error ? ` (${r.error})` : ""}`);
  }
  process.exit(0);
}
