// A model that cannot see pictures: the chat goes on with the text, says so in one calm line, and offers another model.
import { installState } from "./lib.mjs";

const journey = (name, options) => ({
  name,
  options,
  async run(j) {
    await installState(j);
    await j.eval(async () => {
      const [{ getVibeHub }, { ProviderError }, { ModelLimits, withLimits, countImages }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/util.js"), import("/src/ai/model-limits.js")]);
      const hub = getVibeHub(window.openfini);
      window.asked = [];
      const provider = withLimits({
        async *stream(r) {
          window.asked.push(countImages(r.messages));
          if (window.asked.at(-1)) throw new ProviderError("No endpoints found that support image input", { status: 404, retryable: false });
          yield { type: "text", delta: "I read your words and go on without the picture." };
          yield { type: "done", message: { role: "assistant", content: [{ type: "text", text: "I read your words and go on without the picture." }] }, stopReason: "end" };
        },
      }, new ModelLimits(), "svc");
      hub.providerFor = async () => provider;
      window.openfini.setStudio("vibe");
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
      await hub.active.send("Build a poster like this sketch", [new File([bytes], "sketch.png", { type: "image/png" })]);
    });
    j.equal(await j.eval(() => window.asked), [1, 0], "one more try, without the picture");
    await j.until(() => document.querySelectorAll(".of-vnote .of-btn").length === 1, "one line with a way out");
    j.ok(await j.eval(() => !document.querySelector(".of-vend[data-reason=error]")), "the run did not fail");
    await j.shot("line");
    await j.click(".of-vnote .of-btn");
    await j.until(() => window.jt.visible(document.querySelector(".of-modelpop")), "the list of models");
    j.ok(await j.eval(() => { const r = document.querySelector(".of-modelpop").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0; }), "the list fits");
  },
});

export const journeys = [journey("vibe-blind-model", { view: { width: 1280, height: 860 } }), journey("vibe-blind-model-390", { view: { width: 390, height: 780 }, lang: "de", theme: "dark" })];
