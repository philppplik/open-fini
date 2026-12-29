// The assistant says that it did something and did nothing: the person sees it, calmly (docs/vibe-studio.md ▸ When a run ends).
import { installState } from "./lib.mjs";

const journey = (name, options, [request, claim, words]) => ({
  name,
  options,
  async run(j) {
    await installState(j);
    await j.eval(async (request, claim, words) => {
      const { getVibeHub } = await import("/src/vibe/hub.js");
      const hub = getVibeHub(window.openfini);
      window.openfini.setStudio("vibe");
      while (!document.querySelector(".of-composer")) await new Promise((r) => setTimeout(r, 50));
      window.answer = words;
      hub.providerFor = async () => ({
        async *stream() {
          yield { type: "text", delta: window.answer };
          yield { type: "done", message: { role: "assistant", content: [{ type: "text", text: window.answer }] }, stopReason: "end" };
        },
      });
      await hub.active.send(request);
      window.first = [document.querySelectorAll(".of-vnothing").length, document.querySelectorAll(".of-vend").length];
      window.answer = claim;
      await hub.active.send(request);
    }, request, claim, words);
    j.equal(await j.eval(() => window.first), [1, 0], "one line, no card");
    await j.until(() => document.querySelector('.of-vend[data-reason="incomplete"] .of-btn'), "the repeated claim ends as unfinished, with Continue");
    j.ok(await j.eval((c) => !document.querySelector(".of-vibechat, .of-center, body").innerText.includes(c + c), claim), "two answers of one run are two paragraphs");
    await j.shot("end");
    j.ok(await j.eval(() => { const r = document.querySelector(".of-vend").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), "it fits");
  },
});

export const journeys = [
  journey("vibe-nothing", { view: { width: 1280, height: 860 } }, ["Add the total below the list", "I've added the total below the list.", "The total below the list."]),
  journey("vibe-nothing-390", { view: { width: 390, height: 780 }, lang: "de", theme: "dark" }, ["Füge unter der Liste die Summe ein", "Ich habe die Summe unter der Liste eingefügt.", "Die Summe unter der Liste."]),
];
