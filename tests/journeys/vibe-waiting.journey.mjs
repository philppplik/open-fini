// The person always sees what they are waiting for (docs/vibe-studio.md ▸ "Where the time goes"): the model by its name, a
// service that limits the requests, a way to another model that is never taken by itself, and where the time went.
// The service is a script in the page. Nothing leaves the machine.
import { installState } from "./lib.mjs";

function service() {
  return (async () => {
    const [{ getVibeHub }, { ProviderError }, { vibeStore }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/util.js"), import("/src/vibe/store.js")]);
    const hub = getVibeHub(window.openfini);
    await vibeStore.saveProvider({ id: "test", label: "Test service", kind: "openai", baseUrl: "https://test.invalid/v1" });
    const w = (window.wait = { hub, asked: [], busy: true, go: null });
    hub.providerFor = async () => ({
      listModels: async () => [
        { id: "lab/small:free", name: "Small", tools: true, contextWindow: 128000, pricing: { promptPerM: 0, completionPerM: 0 } },
        { id: "lab/tiny:free", name: "Tiny", tools: false, contextWindow: 128000 },
        { id: "lab/large", name: "Large", tools: true, contextWindow: 128000, pricing: { promptPerM: 3, completionPerM: 9 } },
      ],
      async *stream(request, { signal } = {}) {
        w.asked.push(request.model);
        if (w.busy) throw new ProviderError("temporarily rate-limited upstream", { status: 429, retryable: true, category: "rate_limit", retryAfterMs: 30000 });
        await Promise.race([new Promise((r) => (w.go = r)), new Promise((r) => signal?.addEventListener("abort", r, { once: true }))]);
        if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        yield { type: "text", delta: "The headline is changed." };
        yield { type: "usage", input: 7400, output: 90 };
        yield { type: "done", message: { role: "assistant", content: [{ type: "text", text: "The headline is changed." }] }, stopReason: "end" };
      },
    });
    hub.active.setOverrides({ activeProvider: "test", model: "lab/big:free" });
    window.openfini.prefs.aiEnabled = true;
    void hub.active.send("Change the headline").catch(() => {});
  })();
}
const line = () => document.querySelector(".of-vnow:not(.hidden)")?.innerText.replace(/\s+/g, " ") || "";
const swap = () => [...document.querySelectorAll(".of-vnow__row > .of-btn")].find((b) => window.jt.visible(b) && !b.classList.contains("of-btn--primary"));

const sizes = [["", { view: { width: 1280, height: 860 } }], ["-dark", { view: { width: 1280, height: 860 }, theme: "dark" }], ["-390", { view: { width: 390, height: 780 } }], ["-german", { view: { width: 1280, height: 860 }, lang: "de" }]];
export const journeys = sizes.map(([name, options]) => ({
  name: `vibe-waiting${name}`,
  options,
  async run(j) {
    const en = options.lang !== "de";
    await installState(j);
    await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
    await j.eval(() => window.openfini.setStudio("vibe"));
    await j.until(() => document.querySelector(".of-composer"), "the chat");
    await j.eval(service);
    await j.until(() => document.querySelector(".of-vnow")?.dataset.tone === "wait", "the wait");
    if (en) j.ok(/Too many people use this free model right now\. Next try in \d+ s/.test(await j.eval(line)), "why, and how long");
    await j.until(swap, "the offer of another model");
    j.ok(await j.eval(() => { const r = document.querySelector(".of-vnow").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && document.querySelector(".of-vnow").scrollWidth <= document.querySelector(".of-vnow").clientWidth + 1; }), "the line fits");
    j.ok(await j.eval(() => document.querySelector(".of-vnow__text").clientWidth > 200), "the words have room");
    await j.shot("limited");
    j.equal(await j.eval(() => new Set(window.wait.asked).size), 1, "no other model by itself");
    await j.eval(`() => (${swap})().click()`);
    await j.until(() => document.querySelector(".of-ctxmenu sl-menu-item"), "the menu");
    const menu = await j.eval(() => document.querySelector(".of-ctxmenu sl-menu-item").innerText);
    j.ok(/Small/.test(menu) && !/Tiny|Large/.test(menu), `only free models that can work: ${menu}`);
    await j.shot("other-model");
    await j.eval(() => (window.wait.busy = false));
    await j.eval(() => [...document.querySelectorAll(".of-ctxmenu sl-menu-item")].find((b) => /Small/.test(b.innerText)).click());
    await j.until(() => window.wait.asked.at(-1) === "lab/small:free", "the other model is asked");
    await j.until((w) => (document.querySelector(".of-vnow:not(.hidden)")?.innerText || "").includes(w), "who is being waited for", 15000, en ? "Waiting for small to answer" : "Warten auf die Antwort von small");
    j.ok(await j.eval(() => !document.querySelector(".of-vend")), "going on is not told as stopped");
    await j.shot("asked");
    await j.eval(() => window.wait.go());
    await j.until(() => !window.wait.hub.active.running, "the end");
    await j.until(() => document.querySelector(".of-vusage summary"), "where the time went");
    if (en) j.ok(/^1 step, \d+ s: \d+ s until the model began to answer/.test(await j.eval(() => document.querySelector(".of-vusage summary").innerText)), "the longest part first");
    await j.click(".of-vusage summary");
    j.ok(await j.eval(() => /7[,.]400/.test(document.querySelector(".of-vusage").innerText)), "tokens in the details");
    await j.shot("timing");
  },
}));
