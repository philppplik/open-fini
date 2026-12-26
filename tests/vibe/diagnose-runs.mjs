// Where do runs end? Plays typical situations of a long job with a scripted model and prints how each one ended.
//   node tests/vibe/diagnose-runs.mjs
// Not a test: the numbers go into pull requests. The behavior itself is covered by long-runs.test.js.
import { scriptedChat, rect, toolNames } from "./scripted.js";
import { layers } from "./helpers.js";

const JOB = "Build the whole poster: 60 boxes in a grid, a headline, a subtitle and a footer. Work until everything is there.";
const box = (n, max = 60) => (n <= max ? { calls: [rect(n)] } : { text: "Done." });

const cases = {
  "60 steps of work": () => scriptedChat((n) => box(n)),
  "model says done after 3 of 60": () => scriptedChat((n) => (n === 4 ? { text: "I have finished the poster." } : box(n > 4 ? n - 1 : n))),
  "model announces the next step without a call": () => scriptedChat((n) => (n === 5 ? { text: "Next, I will add the footer:" } : box(n > 5 ? n - 1 : n, 10))),
  "answer cut off (max tokens)": () => scriptedChat((n) => (n === 5 ? { text: "Now the text for the", stop: "max_tokens" } : box(n > 5 ? n - 1 : n, 10))),
  "context full at step 10": () => scriptedChat((n, r) => (JSON.stringify(r.messages).length > 3000 ? { error: { status: 400, code: "context_length_exceeded", message: "maximum context length exceeded", retryable: false } } : box(n, 20))),
  "busy service, four times": () => scriptedChat((n) => (n >= 5 && n <= 8 ? { error: { status: 529, message: "Overloaded", retryAfterMs: 5 } } : box(n > 8 ? n - 4 : n, 10))),
  "sub-agent needs 20 steps": () => {
    let child = 0;
    return scriptedChat((n, r) => {
      if (/sub-agent with the role/.test(r.system || "")) return ++child <= 20 ? { calls: [rect(child)] } : { text: "All 20 boxes." };
      const said = JSON.stringify(r.messages);
      if (!said.includes("\"name\":\"spawn_agent\"")) return { calls: [{ name: "spawn_agent", input: { role: "boxes", task: "20 boxes", tools: ["design"] } }] };
      if (!said.includes("\"name\":\"wait_agent\"")) return { calls: [{ name: "wait_agent", input: {} }] };
      return { text: "Done." };
    });
  },
  "the same wrong call for ever": () => scriptedChat(() => ({ calls: [{ name: "set_style", input: { ids: ["nope"], fill: "#fff" } }] })),
};

for (const [name, make] of Object.entries(cases)) {
  const c = make();
  const t = setTimeout(() => c.session.abort(), 20000);
  await c.session.send(JOB).catch((e) => c.ends.push({ stopReason: "threw", error: e.message }));
  clearTimeout(t);
  const e = c.last() || {};
  console.log(`${name.padEnd(46)} ${String(e.reason || e.stopReason).padEnd(12)} model steps ${String(c.provider.requests.length).padStart(4)}  boxes ${String(layers(c.app).length).padStart(3)}  calls ${toolNames(c.session).length}${e.error ? `  ${String(e.error).slice(0, 60)}` : ""}`);
}
process.exit(0);
