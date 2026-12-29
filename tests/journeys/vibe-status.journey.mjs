// The state of the assistant, as the person sees it (docs/vibe-studio.md ▸ "Watching the assistant work"): the state line,
// tool cards, plan, questions, waiting messages and the summary in the chat; the live transcript and the pointer elsewhere.
// The model is a script in the page: it goes on only when the journey says so. Nothing leaves the machine.
import { installState } from "./lib.mjs";

/** window.sim: turns are { text?, thinking?, calls?, error? }; next() lets the model answer once. */
function model(turns) {
  return (async () => {
    const [{ getVibeHub }, { ProviderError }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/util.js")]);
    const hub = getVibeHub(window.openfini);
    let n = 0;
    const gates = [];
    let open = 0;
    const gate = () => (open > 0 ? void open-- : new Promise((r) => gates.push(r)));
    hub.providerFor = async () => ({
      async *stream(request, { signal } = {}) {
        await Promise.race([gate(), new Promise((r) => signal?.addEventListener("abort", r, { once: true }))]);
        if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        const a = turns.shift() || { text: "Done." };
        if (a.error) throw new ProviderError(a.error, { retryable: false, status: 529, category: "overloaded" });
        const content = [];
        if (a.thinking) yield { type: "thinking", delta: a.thinking };
        for (const part of (a.text || "").match(/[\s\S]{1,12}/g) || []) {
          yield { type: "text", delta: part };
          await new Promise((r) => setTimeout(r, 5));
        }
        if (a.text) content.push({ type: "text", text: a.text });
        for (const [name, input] of a.calls || []) {
          const call = { id: `c${++n}`, name, input };
          yield { type: "tool_call", ...call };
          content.push({ type: "tool_use", ...call });
        }
        yield { type: "done", message: { role: "assistant", content }, stopReason: a.calls ? "tool_use" : "end" };
      },
    });
    window.sim = { hub, next: () => void (gates.length ? gates.shift()() : open++), send: (text) => void hub.active.send(text).catch(() => {}) };
  })();
}
const next = (j) => j.eval(() => window.sim.next());
const state = (j, want) => j.until((w) => window.sim.hub.active.runStatus.state === w, `the state ${want}`, 15000, want);
const line = () => document.querySelector(".of-vnow:not(.hidden)")?.innerText.replace(/\s+/g, " ") || "";
const says = (j, text) => j.until((w) => (document.querySelector(".of-vnow:not(.hidden)")?.innerText || "").includes(w), `“${text}” in the state line`, 15000, text);
/** Everything in the chat stays inside its column, and what waits for the person is on screen. */
const fits = () => [".of-vnow", ".of-vqueue", ".of-vend", ".of-composer", ".of-ask:not(.resolved)", ".of-approval"].flatMap((s) => [...document.querySelectorAll(s)]).filter(window.jt.visible).every((e) => {
  const r = e.getBoundingClientRect();
  return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && e.scrollWidth <= e.clientWidth + 1;
});
const box = (name, x, more = {}) => ["add_shape", { type: "rect", x, y: 40, w: 120, h: 80, name, ...more }];

const TURNS = [
  { thinking: "A flyer needs a headline, a picture and a date.", text: "I will set up the **flyer** in three steps.\n\n", calls: [["update_plan", { steps: [{ text: "Headline and date", status: "active" }, { text: "Picture area", status: "pending" }, { text: "Check the print size", status: "pending" }] }], ["task_ledger", { points: [{ text: "The headline is at least 40 pt" }, { text: "The date is on page 1" }] }]] },
  { calls: [["set_style", { ids: ["nothing-here"], fill: "#ff0000" }]] },
  { calls: [["set_style", { ids: ["$first"], fill: "#7c4dff" }], box("Picture area", 60)] },
  { calls: [["ask_user", { question: "Which format do you need?", options: [{ label: "A5", description: "Handout, 148 × 210 mm" }, { label: "A4", description: "Notice board, 210 × 297 mm" }] }]] },
  { error: "Overloaded" },
  { text: "The size is set. Here is what I did:\n\n- Headline and date\n- Picture area", calls: [["task_ledger", { points: [{ id: "p1", status: "done", evidence: "48 pt" }, { id: "p2", status: "blocked", evidence: "no date given" }], open: ["The date is missing"] }], box("Frame", 200)] },
  { calls: [["describe_page", {}], ["suggest_capability", { id: "higgsfield", reason: "A short video of the market could go with the flyer." }]] },
  { text: "The flyer is ready. Only the date is missing." },
];

const chat = [["", { view: { width: 1280, height: 860 } }], ["-dark", { view: { width: 1280, height: 860 }, theme: "dark" }], ["-390", { view: { width: 390, height: 780 } }], ["-german", { view: { width: 1280, height: 860 }, lang: "de" }]].map(([name, options]) => ({
  name: `vibe-status-chat${name}`,
  options,
  async run(j) {
    const en = options.lang !== "de";
    await installState(j);
    const first = await j.eval(async () => {
      await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" });
      await window.jt.tool("add_text", { text: "Summer market", x: 60, y: 60, fontSize: 48 });
      return window.openfini.page.root.children[0].id;
    });
    await j.eval(model, JSON.parse(JSON.stringify(TURNS).replace("$first", first)));
    await j.eval(() => window.openfini.setStudio("vibe"));
    await j.until(() => document.querySelector(".of-composer"), "the chat");
    await j.eval(() => window.sim.hub.active.setOverrides({ approval: "auto", autonomy: "ask" }));
    await j.eval(() => window.sim.send("Make a flyer for the summer market"));
    await state(j, "thinking");
    await j.until(line, "the state line");
    if (en) await says(j, "Thinking");
    await j.shot("thinking");
    await next(j);
    await j.until(() => document.querySelector(".of-vnow__plan:not([hidden])")?.innerText.trim() === "0/3", "the plan");
    j.ok(await j.eval(() => !document.querySelector(".of-vmsg__text").textContent.includes("**")), "no raw Markdown");
    await next(j);
    await j.until(() => document.querySelector('.of-tcall[data-status="error"]'), "the failed card");
    await next(j);
    await j.until(() => document.querySelector('.of-tcall[data-status="corrected"]'), "the failed card to become corrected");
    await j.click(".of-vnow__plan");
    await j.until(() => document.querySelectorAll(".of-vnow__list li").length === 5, "steps and points");
    j.ok(await j.eval(fits), "the open plan fits");
    await j.shot("working");
    await j.click(".of-vnow__plan");
    // a question: loud, on screen, and still reachable after scrolling away
    await next(j);
    await state(j, "question");
    await j.until(() => document.querySelector(".of-ask:not(.resolved)"), "the question");
    await j.until(fits, "the question on screen");
    j.equal(await j.eval(() => document.querySelector(".of-vnow").dataset.tone), "ask", "the line asks for attention");
    await j.shot("question");
    if (await j.eval(() => { const s = document.querySelector(".of-vchat__scroll"); return s.scrollHeight > s.clientHeight + 150; })) {
      await j.eval(() => (document.querySelector(".of-vchat__scroll").scrollTop = 0));
      await j.until(() => window.jt.visible(document.querySelector(".of-vnow__row > .of-btn")), "the way back to the question");
      await j.click(".of-vnow__row > .of-btn");
      await j.until(fits, "the question on screen again");
    }
    await j.click(".of-ask__choice");
    // the service is busy: said, with a countdown
    await state(j, "thinking");
    await next(j);
    await state(j, "network");
    await j.until(() => document.querySelector(".of-vnow").dataset.tone === "wait", "the wait in the line");
    await j.shot("network");
    j.ok(await j.eval(fits), "the wait fits");
    await j.eval(() => window.sim.hub.view.retryNow());
    await state(j, "thinking");
    // writing while it works: now with Enter, afterwards with Ctrl+Enter
    await j.click(".of-composer__in");
    await j.type("Use A5 landscape");
    await j.key("Enter");
    await j.type("Then make a poster of it");
    await j.key("Ctrl+Enter");
    await j.type("And a web banner");
    await j.click(".of-composer__later");
    await j.until(() => document.querySelectorAll(".of-vqueue li").length === 3, "the waiting messages");
    j.equal(await j.eval(() => window.sim.hub.active.queue.map((x) => x.mode).join()), "now,after,after", "their modes");
    await j.click('.of-vqueue li:nth-child(3) .of-vqueue__up');
    j.equal(await j.eval(() => window.sim.hub.active.queue.map((x) => x.text).join("|")), "Use A5 landscape|And a web banner|Then make a poster of it", "a new order");
    await j.click(".of-vqueue li:nth-child(2) .of-vqueue__text");
    await j.key("Ctrl+A");
    await j.type("And a banner");
    await j.key("Enter");
    j.equal(await j.eval(() => window.sim.hub.active.queue[1].text), "And a banner", "edited in place");
    j.ok(await j.eval(fits), "the waiting messages fit");
    j.ok(await j.eval(() => window.jt.visible(document.querySelector(".of-composer__send.running"))), "Stop is there");
    await j.shot("queue");
    await j.eval(() => window.sim.hub.active.queue.slice(1).forEach((x) => window.sim.hub.active.queueRemove(x.id)));
    await next(j);
    await j.until(() => document.querySelector(".of-vmsg__steer"), "the message said while it worked");
    for (let i = 0; i < 6 && (await j.eval(() => window.sim.hub.active.running)); i++) {
      await next(j);
      await j.eval(() => new Promise((r) => setTimeout(r, 400)));
    }
    await j.until(() => !window.sim.hub.active.running, "the end");
    await j.until(() => document.querySelector(".of-vend[data-reason]") && document.querySelector(".of-vsum"), "the summary");
    j.ok(await j.eval(() => /date/i.test(document.querySelector(".of-vend[data-reason]").innerText)), "the open point is named");
    j.ok(await j.eval(() => { const c = document.querySelector(".of-vsuggest"); return /https:\/\/mcp\.higgsfield/.test(c?.innerText) && c.scrollWidth <= c.clientWidth + 1; }), "the suggestion with its address");
    j.equal(await j.eval(line), "", "the state line is gone");
    await j.eval(() => new Promise((r) => setTimeout(r, 200)));
    await j.shot("summary");
    j.ok(await j.eval(() => ![...document.querySelectorAll(".of-vchat sl-spinner, .of-vchat__thread .of-shimmer")].some(window.jt.visible)), "nothing looks busy any more");
  },
}));

const hud = () => document.querySelector(".of-aihud:not([hidden])");
const elsewhere = [["", { view: { width: 1280, height: 800 } }], ["-dark", { view: { width: 1280, height: 800 }, theme: "dark" }], ["-390", { view: { width: 390, height: 780 } }]].map(([name, options]) => ({
  name: `vibe-status-hud${name}`,
  options,
  async run(j) {
    await installState(j);
    await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
    await j.eval(model, [
      { text: "I start with the picture area and put the headline under it.", calls: [box("Picture area", 60)] },
      { text: "Now the frame.", calls: [box("Frame", 300)] },
      { calls: [["ask_user", { question: "Which color should the frame have?", options: ["Violet", "Green"] }]] },
      { calls: [box("Footer", 60, { y: 400 })] },
      { text: "All three parts are in place." },
    ]);
    await j.eval(() => window.sim.hub.active.setOverrides({ approval: "auto", autonomy: "ask" }));
    await j.eval(() => window.sim.send("Draw a frame"));
    await next(j);
    await j.until(() => /picture area and put/.test(document.querySelector(".of-aihud:not([hidden])")?.innerText) && document.querySelectorAll(".of-aihud p.is-step").length === 1, "the live transcript");
    await j.until(() => document.querySelector(".of-aicursor.is-in"), "the pointer");
    const tip = await j.eval(() => {
      const c = document.querySelector(".of-aicursor__arrow").getBoundingClientRect();
      const m = document.querySelector(".of-aimark").getBoundingClientRect();
      return { x: c.left, y: c.top, m: m.toJSON() };
    });
    j.ok(tip.x > tip.m.left && tip.x < tip.m.right && tip.y > tip.m.top && tip.y < tip.m.bottom, `the pointer is on the object (${JSON.stringify(tip)})`);
    j.ok(await j.eval(() => { const r = document.querySelector(".of-aihud").getBoundingClientRect(); const p = document.querySelector(".of-aipill").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && (r.bottom <= p.top || r.top >= p.bottom || r.right <= p.left || r.left >= p.right) && !document.activeElement.closest(".of-aihud"); }), "inside the window, not on the pill, without the focus");
    await j.shot("live");
    await next(j);
    await j.until(() => document.querySelectorAll(".of-aihud p.is-step").length === 2, "the second step");
    // switched off: gone, but a question still comes through and can be answered here
    await j.click(".of-aipill__hud");
    await j.until(() => document.querySelector(".of-aihud").hidden, "the transcript to go");
    await next(j);
    await j.until(() => document.querySelector(".of-aihud:not([hidden]) .of-aihud__acts"), "the question");
    j.ok(await j.eval(() => !document.activeElement.closest(".of-aihud")), "it does not take the focus");
    j.ok(!/Waiting|question/i.test(await j.eval(() => document.querySelector(".of-aicursor.is-in")?.innerText || "")), "the pointer does not pretend to work at the question");
    await j.shot("question");
    await j.click(".of-aihud__acts .of-btn");
    await j.until(() => document.querySelector(".of-aihud").hidden, "the question to go");
    await j.click(".of-aipill__hud");
    await j.until(hud, "the transcript again");
    // by keyboard: move, back, larger
    await j.eval(() => document.querySelector(".of-aihud__grip").focus());
    const at = () => Math.round(document.querySelector(".of-aihud").getBoundingClientRect().top);
    const before = await j.eval(at);
    await j.key("ArrowUp", 4);
    j.ok((await j.eval(at)) < before, "moved up");
    await j.key("Home");
    j.equal(await j.eval(at), before, "back in its place");
    await next(j);
    await j.until(() => document.querySelectorAll(".of-aihud p.is-step").length >= 3, "the third step");
    await j.click('.of-aihud [aria-expanded="false"]');
    await j.until(() => document.querySelector(".of-aihud.is-open"), "more lines");
    await j.until(() => {
      const a = document.querySelector(".of-aihud").getBoundingClientRect();
      const b = document.querySelector(".of-aicursor.is-in .of-aicursor__label")?.getBoundingClientRect();
      return !b || a.left >= b.right || a.right <= b.left || a.top >= b.bottom || a.bottom <= b.top;
    }, "the transcript beside the words of the pointer");
    await j.shot("open");
    await next(j);
    await j.until(() => !window.sim.hub.active.running, "the end");
    await j.until(() => document.querySelector(".of-aihud").hidden && !document.querySelector(".of-aicursor.is-in"), "the calm afterwards", 15000);
  },
}));

// the pill of the assistant and the pill of the selection share one row (ui/pill-row.js)
const WIDE = { width: 1280, height: 800 };
const pills = [["", { view: WIDE }], ["-dark", { view: WIDE, theme: "dark" }], ["-german", { view: WIDE, lang: "de" }], ["-390", { view: { width: 390, height: 780 } }], ["-390-german", { view: { width: 390, height: 780 }, lang: "de" }]].map(([name, options]) => ({
  name: `vibe-pills${name}`,
  options,
  async run(j) {
    await installState(j);
    await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
    await j.eval(model, [{ text: "I start with the picture area.", calls: [box("Picture area with a very long name for a layer", 60)] }, { text: "Done." }]);
    await j.eval(() => window.sim.hub.active.setOverrides({ approval: "auto" }));
    await j.eval(() => window.sim.send("Draw a frame"));
    await next(j);
    const boxes = () => {
      const r = (s) => [...document.querySelectorAll(s)].filter(window.jt.visible).map((e) => e.getBoundingClientRect())[0]?.toJSON();
      return { ai: r(".of-aipill"), sel: r(".of-toolpill.is-in"), row: r(".of-pills"), hud: r(".of-aihud"), area: r(".of-canvasarea"), foot: r(".of-status") };
    };
    for (const studio of ["vector", "layout", "pixel"]) {
      await j.eval(async (s) => {
        await window.openfini.setStudio(s);
        const { doc } = window.openfini;
        let first;
        doc.walkAll((n) => void (n.name?.startsWith("Picture") && (first = n)));
        window.openfini.select([first]);
      }, studio);
      await j.until(() => document.querySelector(".of-toolpill.is-in") && document.querySelector(".of-aipill:not(.hidden)"), `both pills in ${studio}`);
      await j.eval(() => new Promise((r) => setTimeout(r, 700)));
      const b = await j.eval(boxes);
      const seen = JSON.stringify(b);
      j.ok(b.ai.top === b.sel.top && b.ai.height === b.sel.height && b.ai.right < b.sel.left, `side by side, one height, in ${studio} ${seen}`);
      j.ok(Math.abs((b.ai.left + b.sel.right) / 2 - (b.area.left + b.area.right) / 2) <= 1, `centered over the work area in ${studio} ${seen}`);
      j.ok(b.ai.left >= b.area.left && b.sel.right <= b.area.right + 1 && b.sel.bottom <= b.foot.top && (!b.hud || b.hud.bottom <= b.ai.top || b.hud.top >= b.ai.bottom), `inside, and nothing covered, in ${studio} ${seen}`);
      await j.shot(studio);
    }
    // a pixel selection has five actions: they stay reachable
    await j.eval(() => window.openfini.run("select.all"));
    await j.until(() => document.querySelector(".of-toolpill.is-in[data-kind=pixel-selection]"), "the pill of the pixel selection");
    await j.eval(() => new Promise((r) => setTimeout(r, 700)));
    const b = await j.eval(boxes);
    j.ok(b.ai.left >= b.area.left && b.sel.right <= b.area.right + 1 && (b.ai.top === b.sel.top || b.ai.bottom <= b.sel.top) && b.sel.bottom <= b.foot.top, `a tidy stack at the least ${JSON.stringify(b)}`);
    await j.shot("pixel-selection");
    await next(j);
    await j.until(() => !document.querySelector(".of-aipill:not(.hidden)"), "the end");
  },
}));

export const journeys = [...chat, ...elsewhere, ...pills];
