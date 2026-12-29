// A scripted model for engine tests: it answers each request with what `script(n, request)` returns.
//   { text?, thinking?, calls?: [{ name, input }], usage?: { input, output }, stop?, error?: { status, message, retryAfterMs } }
import { ProviderError } from "../../app/src/ai/util.js";
import { VibeHub } from "../../app/src/vibe/hub.js";
import { fakeApp } from "./helpers.js";

export function scriptedProvider(script) {
  let n = 0;
  let id = 0;
  const requests = [];
  return {
    requests,
    async *stream(request, { signal } = {}) {
      const step = ++n;
      requests.push({ ...request, messages: [...request.messages] });
      await new Promise((r) => setTimeout(r, 0));
      if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      const a = (await script(step, request, signal)) || {};
      if (a.error) throw new ProviderError(a.error.message || "failed", { retryable: true, ...a.error });
      const content = [];
      if (a.thinking) yield { type: "thinking", delta: a.thinking };
      if (a.text) {
        yield { type: "text", delta: a.text };
        content.push({ type: "text", text: a.text });
      }
      for (const c of a.calls || []) {
        const call = { id: `c${++id}`, name: c.name, input: c.input || {} };
        yield { type: "tool_call", ...call };
        content.push({ type: "tool_use", ...call });
      }
      yield { type: "usage", input: a.usage?.input ?? 1000, output: a.usage?.output ?? 100 };
      yield { type: "done", message: { role: "assistant", content }, stopReason: a.stop || (a.calls ? "tool_use" : "end") };
    },
  };
}

/** A hub whose active chat talks to the scripted model. */
export function scriptedChat(script, { app = fakeApp(), studio = "vector" } = {}) {
  const hub = new VibeHub(app);
  app.studio = studio;
  const provider = scriptedProvider(script);
  hub.providerFor = async () => provider;
  const session = hub.active;
  const ends = [];
  session.on("done", (r) => ends.push(r));
  session.on("error", (e) => ends.push({ stopReason: "threw", error: String(e?.message || e) }));
  return { app, hub, session, provider, ends, last: () => ends.at(-1) };
}

export const rect = (i) => ({ name: "add_shape", input: { type: "rect", x: i * 10, y: 10, w: 8, h: 8, name: `Box ${i}` } });
export const toolNames = (s) => s.chat.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_use").map((b) => b.name);
