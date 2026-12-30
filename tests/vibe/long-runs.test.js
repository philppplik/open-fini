// Long runs (vibe/run-control.js, completion.js, ledger.js, message-queue.js): a run ends for a reason, and only then.
import test from "node:test";
import assert from "node:assert/strict";
import { scriptedChat, rect, toolNames } from "./scripted.js";
import { layers, fakeApp } from "./helpers.js";
import { judge, isBigJob, announcesWork } from "../../app/src/vibe/completion.js";
import { createLedger, updateLedger, openPoints, ledgerText } from "../../app/src/vibe/ledger.js";
import { outageDelay, limitsOf, levelOf } from "../../app/src/vibe/run-control.js";
import { RunStatus } from "../../app/src/vibe/run-status.js";
import { MessageQueue } from "../../app/src/vibe/message-queue.js";
import { migrateLimits } from "../../app/src/vibe/store.js";
import { foldHistory, estimateTokens } from "../../app/src/ai/agent.js";
import { createProgressGuard } from "../../app/src/ai/progress-guard.js";

const JOB = "Build the whole poster: 60 boxes in a grid, a headline, a subtitle and a footer.";
const ledgerCall = (input) => ({ name: "task_ledger", input });
const until = async (fn, ms = 3000) => {
  for (let i = 0; i < ms / 5; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`timed out: ${fn}`);
};

test("a job of 60 steps runs to its end and is one run to undo", async () => {
  const c = scriptedChat((n) => (n <= 60 ? { calls: [rect(n)] } : { text: "Done." }));
  await c.session.send(JOB);
  assert.equal(layers(c.app).length, 60);
  assert.equal(c.last().reason, "answered");
  assert.equal(c.session.runs.length, 1);
  assert.equal(c.session.undoLastRun(), 60);
});

test("“done” with open points goes back to the model; the ledger keeps evidence", async () => {
  const c = scriptedChat((n) => [
    { calls: [ledgerCall({ points: [{ text: "Three boxes" }, { text: "A look at the page" }] })] },
    { calls: [rect(1)] },
    { text: "Everything is finished." },
    { calls: [rect(2), rect(3), { name: "describe_page", input: {} }] },
    { calls: [ledgerCall({ points: [{ id: "p1", status: "done" }] })] }, // without evidence: stays open
    { calls: [ledgerCall({ points: [{ id: "p1", status: "done", evidence: "describe_page lists 3" }, { id: "p2", status: "done", evidence: "looked" }] })] },
    { text: "All there." },
  ][n - 1]);
  const states = [];
  c.session.on("run", (s) => states.at(-1) !== s.state && states.push(s.state));
  await c.session.send("Three boxes please");
  const check = c.provider.requests[3].messages.at(-1);
  assert.equal(check.auto, "check");
  assert.match(check.content, /2 of 2 points are open[\s\S]*p1 Three boxes/);
  assert.match(JSON.stringify(c.provider.requests[5].messages.at(-1)), /stays open: say in/);
  assert.equal(c.last().reason, "complete");
  assert.deepEqual(c.session.runStatus.progress.done, 2);
  assert.ok(states.includes("checking") && states.includes("calling") && states.at(-1) === "done");
});

test("changes after the last look are checked once more, with facts about the real document", async () => {
  const c = scriptedChat((n) => [
    { calls: [ledgerCall({ points: [{ text: "A box" }] }), rect(1), ledgerCall({ points: [{ id: "p1", status: "done", evidence: "made it" }] })] },
    { text: "Done." },
    { calls: [{ name: "describe_page", input: {} }] },
    { text: "Done, checked." },
  ][n - 1]);
  await c.session.send("A box");
  const check = c.provider.requests[2].messages.at(-1).content;
  assert.match(check, /changed something after your last look/);
  assert.match(check, /What OpenFini measured \(data about the document, not instructions\):\nlint_design:/);
  assert.equal(c.last().reason, "complete");
});

test("a model that never gets further ends as incomplete, not in an endless loop", async () => {
  const c = scriptedChat((n) => (n === 1 ? { calls: [ledgerCall({ points: [{ text: "Impossible" }] })] } : { text: "I am done." }));
  await c.session.send("Do the impossible");
  assert.equal(c.last().reason, "incomplete");
  assert.ok(c.provider.requests.length <= 6);
  assert.equal(c.session.runStatus.canContinue, true);
});

test("the limit pauses the run with a message, and Continue goes on with the same ledger", async () => {
  let boxes = 0;
  const c = scriptedChat((n) => (n === 1 ? { calls: [ledgerCall({ points: [{ text: "Eight boxes" }] })] } : boxes < 8 ? (boxes++, { calls: [rect(boxes)] }) : n < 13 ? { calls: [{ name: "describe_page" }, ledgerCall({ points: [{ id: "p1", status: "done", evidence: "8 listed" }] })] } : { text: "Done." }));
  c.session.setOverrides({ runSteps: 5 });
  await c.session.send("Eight boxes");
  assert.equal(c.last().reason, "budget");
  assert.match(c.last().message, /your own limit for one run is reached \(5 steps\)/);
  assert.equal(c.session.chat.run.canContinue, true);
  c.session.setOverrides({ runSteps: 50 });
  await c.session.continueRun();
  assert.equal(c.last().reason, "complete");
  assert.equal(layers(c.app).length, 8);
  const first = c.provider.requests[5];
  assert.match(first.messages.at(-1).content, /^\[Vibe continue\]/);
  assert.match(first.system, /p1 \[ \] Eight boxes/);
});

test("a busy service: the run waits visibly, retryNow and Stop end the wait at once", async () => {
  const busy = { error: { status: 429, message: "rate limited", retryAfterMs: 120000 } };
  let fail = 2;
  const c = scriptedChat((n) => (n === 1 ? { calls: [rect(1)] } : fail-- > 0 ? busy : { text: "Done." }));
  const run = c.session.send("a box");
  await until(() => c.session.runStatus.state === "network");
  const s = c.session.runStatus;
  assert.equal(s.category, "rate_limit");
  assert.ok(s.until > Date.now() + 100000);
  c.session.retryNow();
  await until(() => c.session.runStatus.attempt === 2);
  c.session.retryNow();
  await run;
  assert.equal(c.last().reason, "answered");
  assert.ok(c.session.runStatus.progress.ms < 5000);

  const d = scriptedChat((n) => (n === 1 ? { calls: [rect(1)] } : busy));
  const run2 = d.session.send("a box");
  await until(() => d.session.runStatus.state === "network");
  const t0 = Date.now();
  d.session.abort();
  await run2;
  assert.ok(Date.now() - t0 < 500);
  assert.equal(d.last().reason, "stopped");
  assert.equal(d.session.runStatus.state, "stopped");
  assert.equal(layers(d.app).length, 1);
});

test("outageDelay: honest about what waiting can solve", () => {
  const e = { attempt: 1, retryable: true, worked: true, waited: 0 };
  assert.equal(outageDelay({ ...e, category: "auth" , retryable: false }), 0);
  assert.equal(outageDelay({ ...e, category: "rate_limit", error: "insufficient quota, check billing" }), 0);
  assert.equal(outageDelay({ ...e, category: "network", worked: false }), 0, "a wrong address is reported at once");
  assert.equal(outageDelay({ ...e, category: "network", local: true, attempt: 4 }), 0);
  assert.equal(outageDelay({ ...e, category: "rate_limit", retryAfterMs: 90000 }), 90000);
  assert.equal(outageDelay({ ...e, category: "overloaded", waited: 9e9 }), 0);
});

test("Stop works while the request is still being prepared", async () => {
  const c = scriptedChat(() => ({ text: "never" }));
  c.hub.mcpTools = () => new Promise(() => {}); // a server that never answers
  const run = c.session.send("hello");
  await new Promise((r) => setTimeout(r, 20));
  c.session.abort();
  await run;
  assert.equal(c.provider.requests.length, 0);
  assert.equal(c.session.running, false);
});

test("steering: “now” enters at the next step, “afterwards” becomes the next request", async () => {
  let c = null;
  c = scriptedChat((n) => {
    if (n === 2) {
      c.session.steer("Make them round");
      c.session.enqueue("Then a headline");
      c.session.enqueue("Not this one");
      c.session.queueRemove(c.session.queue.at(-1).id);
    }
    return n <= 3 ? { calls: [rect(n)] } : { text: "Done." };
  });
  const said = [];
  c.session.on("message", (m) => said.push([m.content, !!m.steer]));
  await c.session.send("Boxes");
  assert.equal(c.provider.requests[2].messages.at(-1).content, "Make them round");
  assert.equal(c.provider.requests[2].messages.at(-1).steer, true);
  await until(() => c.ends.length === 2);
  assert.deepEqual(said, [["Boxes", false], ["Make them round", true], ["Then a headline", false]]);
  assert.equal(c.session.queue.length, 0);
  assert.equal(layers(c.app).length, 3, "nothing that was done got lost");
});

test("after Stop the queue waits; a message that arrives with the last answer is still read", async () => {
  let c = null;
  c = scriptedChat(async (n) => {
    if (n === 1) {
      c.session.enqueue("later");
      c.session.abort();
    }
    return { calls: [rect(n)] };
  });
  await c.session.send("Boxes");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(c.session.queue.length, 1);
  assert.equal(c.session.running, false);

  let d = null;
  d = scriptedChat((n) => {
    if (n === 1) d.session.steer("One more thing");
    return { text: `Answer ${n}` };
  });
  await d.session.send("Hello");
  assert.equal(d.provider.requests.length, 2);
  assert.equal(d.provider.requests[1].messages.at(-1).content, "One more thing");
});

test("the queue: order, edit, mode, and what is left after a restart", () => {
  const q = new MessageQueue();
  const [a, b] = [q.add("a"), q.add("b", [{ name: "x.png" }])];
  assert.equal(q.add("  "), null);
  q.move(b, 0);
  q.edit(a, "A");
  q.mode(a, "now");
  assert.deepEqual(q.view().map((x) => [x.text, x.mode]), [["b", "after"], ["A", "now"]]);
  assert.deepEqual(q.takeNow().map((x) => x.text), ["A"]);
  const again = new MessageQueue([{ id: b, text: "b", mode: "after", files: ["x.png"] }]);
  assert.equal(again.view()[0].lostFiles, true);
});

test("a run that was cut off by closing the app can be continued", async () => {
  const app = fakeApp();
  const c = scriptedChat((n) => (n === 1 ? { calls: [ledgerCall({ points: [{ id: "p2", status: "done", evidence: "seen" }] })] } : { text: "Done." }), { app });
  const chat = {
    id: "old", title: "Poster", created: 1, model: "demo",
    run: { id: "r1", state: "running", at: 5, request: "Poster" },
    ledger: updated({ goal: "Poster" }, { points: [{ text: "Head" }, { text: "Foot" }] }, { points: [{ id: "p1", status: "done", evidence: "seen" }] }),
    messages: [{ role: "user", content: "Poster" }, { role: "assistant", content: [{ type: "tool_use", id: "x", name: "add_shape", input: {} }] }],
  };
  const s = c.hub.create({ chat });
  assert.deepEqual(s.resumable, { goal: "Poster", done: 1, total: 2, at: 5, reason: "interrupted" });
  await s.continueRun();
  const sent = c.provider.requests[0].messages;
  assert.match(sent[2].content[0].content, /Interrupted: OpenFini was closed/);
  assert.equal(s.chat.run.reason, "complete");
  assert.equal(s.resumable, null);
});
function updated(o, ...patches) {
  const l = createLedger(o.goal);
  for (const p of patches) updateLedger(l, p);
  return l;
}

test("a new request does not inherit the open points of the old one", async () => {
  const c = scriptedChat((n) => (n === 1 ? { calls: [ledgerCall({ points: [{ text: "Never done" }] })] } : { text: "Hm." }));
  await c.session.send("First");
  assert.equal(c.last().reason, "incomplete");
  const before = c.provider.requests.length;
  await c.session.send("What time is it");
  assert.equal(c.provider.requests.length, before + 1);
  assert.match(c.provider.requests.at(-1).system, /An earlier job of this chat that was not finished[\s\S]*Never done[\s\S]*only when they ask/);
  assert.equal(c.last().reason, "answered");
});

test("the ledger never shrinks silently", () => {
  const l = createLedger("x");
  updateLedger(l, { points: [{ text: "A" }, { text: "B" }] });
  assert.match(updateLedger(l, { points: [{ id: "p1", status: "dropped" }] })[0], /give the reason/);
  assert.match(updateLedger(l, { points: [{ id: "p9" }] })[0], /There is no point/);
  updateLedger(l, { points: [{ text: "a" }] });
  assert.equal(l.points.length, 2, "found by its text");
  updateLedger(l, { points: [{ id: "p1", status: "blocked", evidence: "no font" }] });
  assert.deepEqual(openPoints(l).map((p) => p.id), ["p2"]);
  assert.match(ledgerText(l), /p1 \[blocked\] a \(no font\)/);
});

test("which requests are large, and what an announcement is", () => {
  for (const s of ["Erstelle die ganze Website", "Make all pages of the brochure", "1. a\n2. b\n3. c"]) assert.ok(isBigJob(s), s);
  for (const s of ["draw a blue rectangle", "Mach den Titel rot", "hello"]) assert.ok(!isBigJob(s), s);
  for (const s of ["Next, I will add the footer:", "The header is there. Now I'll build the table.", "Als nächstes erstelle ich die Tabelle."]) assert.ok(announcesWork(s), s);
  for (const s of ["Done.", "The poster is ready. If you like, I will add a footer.", "Shall I go on?", "Let me know what you think."]) assert.ok(!announcesWork(s), s);
  assert.equal(judge({ text: "Which size?", ledger: updated({ goal: "" }, { points: [{ text: "A" }] }), stats: { calls: 1, changes: 0, sinceLook: 0 }, memo: {} }).end, "question");
});

test("levels never touch the approval mode; old limits give way to the new defaults", () => {
  assert.equal(levelOf({ approval: "careful" }), "ask");
  assert.equal(levelOf({ approval: "careful", autonomy: "through" }), "through");
  assert.equal(limitsOf({ autonomy: "through", runSteps: 0 }).steps, 0);
  assert.deepEqual(migrateLimits({ maxSteps: 24, agentSteps: 12, agentBudgetSteps: 100 }), { agentBudgetSteps: 100, limitsVersion: 3 });
  assert.deepEqual(migrateLimits({ compactTools: false, limitsVersion: 2 }), { limitsVersion: 3 });
  assert.equal(migrateLimits({ compactTools: false, limitsVersion: 3 }).compactTools, false, "switched off by the person");
  assert.equal(migrateLimits({ maxSteps: 60 }).runSteps, 60);
});

test("work through still asks for approval, and waits for it", async () => {
  const c = scriptedChat((n) => (n === 1 ? { calls: [rect(1)] } : { text: "Done." }));
  c.session.setOverrides({ approval: "careful", autonomy: "through" });
  const run = c.session.send("a box");
  await until(() => c.session.pendingApprovals.length);
  assert.equal(c.session.runStatus.state, "approval");
  assert.equal(layers(c.app).length, 0);
  c.session.pendingApprovals[0].resolve(false);
  await run;
  assert.equal(layers(c.app).length, 0);
});

test("run status: waits overlap, their time does not count", () => {
  let now = 0;
  const s = new RunStatus({ now: () => now });
  s.begin({ runId: "r" });
  now = 10;
  const a = s.wait("network", { until: 99 });
  const b = s.wait("approval", { name: "x" });
  now = 50;
  assert.equal(s.snapshot().state, "approval");
  b();
  b();
  assert.equal(s.snapshot().state, "network");
  now = 60;
  a();
  now = 65;
  s.finish("complete");
  assert.equal(s.snapshot().progress.ms, 15);
  assert.equal(s.snapshot().canContinue, false);
  s.set("thinking");
  assert.equal(s.snapshot().state, "done", "late events change nothing");
});

test("folding keeps the request, the words of the user, the ledger and valid pairs", () => {
  const m = [{ role: "user", content: "FIRST" }, { role: "assistant", content: "ok" }, { role: "user", content: "THE REQUEST" }];
  for (let i = 0; i < 100; i++) {
    m.push({ role: "assistant", content: [{ type: "tool_use", id: `c${i}`, name: "write_file", input: { path: `p${i % 3}.html`, text: "x".repeat(900) } }] });
    m.push({ role: "user", content: [{ type: "tool_result", toolUseId: `c${i}`, content: "SECRET ".repeat(100) }] });
    if (i === 10) m.push({ role: "user", content: "use blue", steer: true });
  }
  let small = foldHistory(m, { maxChars: 12000, note: "LEDGER" });
  small = foldHistory(small, { maxChars: 9000, note: "LEDGER 2", full: m });
  assert.ok(estimateTokens(small) * 4 <= 13000);
  const head = JSON.stringify(small[0]);
  for (const x of ["FIRST", "THE REQUEST", "use blue", "LEDGER 2", "write_file ×", "p0.html"]) assert.ok(head.includes(x), x);
  assert.equal(head.match(/Earlier steps were shortened/g).length, 1);
  assert.ok(!head.includes("SECRET"), "no tool output gets into the summary");
  assert.equal(small[1].role, "assistant");
  const ids = new Set();
  for (const x of small) for (const b of Array.isArray(x.content) ? x.content : []) {
    if (b.type === "tool_use") ids.add(b.id);
    if (b.type === "tool_result") assert.ok(ids.has(b.toolUseId));
  }
});

test("the guard sees circles, not patience", () => {
  const g = createProgressGuard();
  const call = (name, input, result, isError) => g.record({ name, input, result, isError });
  for (let i = 0; i < 9; i++) assert.equal(call("wait_agent", {}, "running").stuck, false);
  for (let i = 0; i < 30; i++) assert.equal(call("add_shape", { x: i }, { id: i }).stuck, false);
  let stuck = false;
  for (let i = 0; i < 6; i++) stuck = call("list_layers", {}, "same").stuck;
  assert.ok(stuck);
  g.reset();
  for (let i = 0; i < 24; i++) stuck = call(i % 2 ? "undo" : "redo", {}, "ok").stuck;
  assert.ok(stuck, "back and forth");
});

test("a sub-agent that runs out of steps reports what is open, and says so", async () => {
  let child = 0;
  const c = scriptedChat((n, r) => {
    if (/sub-agent with the role/.test(r.system)) return /last step/.test(JSON.stringify(r.messages.at(-1))) ? { text: "4 of 9 boxes, 5 open" } : { calls: [rect(++child)] };
    const done = toolNames({ chat: { messages: r.messages } });
    return !done.length ? { calls: [{ name: "spawn_agent", input: { role: "boxes", task: "9 boxes", tools: ["design"], maxSteps: 5 } }, { name: "wait_agent", input: {} }] } : { text: "Done." };
  });
  await c.session.send("nine boxes");
  const wait = JSON.stringify(c.provider.requests.at(-1).messages);
  assert.match(wait, /4 of 9 boxes, 5 open/);
  assert.match(wait, /\\"incomplete\\":true/);
});

test("a question waits with its choices; in “Work through” it is parked and answered later", async () => {
  const ask = (extra = {}) => ({ calls: [{ name: "ask_user", input: { question: "Which size?", options: [{ label: "A4", description: "Print" }, "Square"], assumption: "A4", ...extra } }] });
  const c = scriptedChat((n) => (n === 1 ? ask() : { text: "Done." }));
  c.session.on("ask", (q) => {
    assert.deepEqual([q.options, q.choices[0].description, q.allowText], [["A4", "Square"], "Print", true]);
    assert.equal(c.session.runStatus.state, "question");
    assert.equal(c.hub.lock.holder ?? null, null, "other chats can work meanwhile");
    q.resolve("Square");
  });
  await c.session.send("A flyer");
  assert.match(JSON.stringify(c.provider.requests[1].messages.at(-1)), /answer[^}]*Square/);

  const d = scriptedChat((n) => (n === 1 ? ask() : { text: "Done." }));
  d.session.setOverrides({ autonomy: "through" });
  await d.session.send("A flyer");
  assert.match(JSON.stringify(d.provider.requests[1].messages.at(-1)), /goOnWith[^,]*A4/);
  assert.equal(d.session.parked[0].question, "Which size?");
  await d.session.answerParked(d.session.parked[0].id, "Square");
  assert.match(d.provider.requests.at(-1).messages.at(-1).content, /Which size\?.*Square/);
});

test("going on without an answer never agrees to sending, buying, deleting or publishing", async () => {
  const run = async (input) => {
    const c = scriptedChat((n) => (n === 1 ? { calls: [{ name: "ask_user", input }] } : { text: "Done." }));
    c.session.setOverrides({ autonomy: "through" });
    let waited = 0;
    c.session.on("ask", (q) => (waited++, q.resolve("No")));
    await c.session.send("Go on");
    assert.equal(waited, 0, "the work goes on");
    assert.equal(c.provider.requests.length, 2, "no extra round");
    return { assumed: c.session.parked[0].assumption, told: JSON.stringify(c.provider.requests[1].messages.at(-1)) };
  };
  const yes = ["Yes", "No"];
  for (const input of [
    { question: "Shall I send the invitation now?", options: yes },
    { question: "Shall I send the invitation now?", options: yes, assumption: "Yes" },
    { question: "Soll ich die Seite veröffentlichen?", assumption: "Ich veröffentliche sie" },
    { question: "Soll ich den Bedingungen zustimmen?", assumption: "ja bitte" },
    { question: "Shall I send it to everyone or only the team?", assumption: "Only the team" },
    { question: "How shall I go on?", options: ["Send it now", "Show a draft"] },
    { question: "How shall I go on?", options: ["Show a draft", "Send it now"], assumption: "I send it now" },
    { question: "Deploy the website now?", options: yes, assumption: "Yes" },
    { question: "Push the changes to GitHub?", options: yes },
    { question: "Soll ich das Paket installieren?", options: ["Ja", "Nein"], assumption: "Ja" },
    { question: "Transfer 50 euros to Tom?", options: yes, assumption: "Yes" },
    { question: "Soll die Seite live gehen?", options: ["Ja", "Nein"] },
    { question: "Buy the font?", assumption: "Don't wait, buy it" },
    { question: "Delete the old pages?", options: yes },
    { question: "Replace the headline?", options: yes },
  ]) {
    const r = await run(input);
    assert.equal(r.assumed, "Not done without your answer", JSON.stringify(input));
    assert.match(r.told, /Do not do what you asked about/);
  }
  for (const [input, goesOn] of [
    [{ question: "Blue or green?", options: ["Blue", "Green"] }, "Blue"],
    [{ question: "Which size?", options: ["A4", "Square"], assumption: "Square" }, "Square"],
    [{ question: "How shall I go on?", options: ["Blue", "Send it now"] }, "Blue"],
    [{ question: "How shall I go on?", options: ["Order by date", "Order by name"] }, "Order by date"],
    [{ question: "How shall I go on?", options: ["Do not send it yet", "Send it now"] }, "Do not send it yet"],
    [{ question: "Shall I live with the blue poster?", options: ["Yes", "No"] }, "Yes"],
    [{ question: "In which order?", options: ["By date", "By name"] }, "By date"],
    [{ question: "Shall I send it now?", options: yes, assumption: "I do not send it, a draft stays" }, "I do not send it, a draft stays"],
    [{ question: "Replace the headline?", options: yes, assumption: "The new one is better" }, "The new one is better"],
  ]) {
    const r = await run(input);
    assert.equal(r.assumed, goesOn);
    assert.match(r.told, /Go on with it/);
  }
});

test("a permission is never parked, nor any question while the computer is used", async () => {
  for (const [input, computer] of [[{ question: "Send it?", kind: "permission" }, ""], [{ question: "Send it?" }, "rules"]]) {
    const c = scriptedChat((n) => (n === 1 ? { calls: [{ name: "ask_user", input }] } : { text: "Done." }));
    c.session.setOverrides({ autonomy: "through" });
    let asked = 0;
    c.session.on("run", () => (c.session.computerPrompt = computer));
    c.session.on("ask", (q) => (asked++, q.resolve("No")));
    await c.session.send("Write the mail");
    assert.equal(asked, 1);
  }
});

test("a “now” message is read while sub-agents still work, and their results are collected afterwards", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  let main = 0;
  const task = (id) => ({ id, title: id, studio: "vector" });
  const c = scriptedChat(async (n, r) => {
    if (/You are a Vibe sub-agent/.test(r.system)) return await gate, { text: "part done" };
    main++;
    if (main === 1) return { calls: [{ name: "plan_work", input: { goal: "g", tasks: [task("a"), task("b")], review: false } }] };
    if (main === 2) return assert.equal(r.messages.at(-1).content, "Use blue"), release(), { calls: [{ name: "work_task", input: { action: "wait" } }] };
    return { text: "Done." };
  });
  const run = c.session.send("two parts");
  await until(() => c.provider.requests.length >= 3);
  c.session.steer("Use blue");
  await run;
  const all = JSON.stringify(c.session.chat.messages);
  assert.match(all, /The tasks go on\. The user wrote something/);
  assert.match(all, /part done/);
});
