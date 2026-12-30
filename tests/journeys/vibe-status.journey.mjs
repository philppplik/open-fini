// The state of the assistant, as the person sees it (docs/vibe-studio.md ▸ "Watching the assistant work"): the state line,
// tool cards, plan, questions, waiting messages and the summary in the chat; the live transcript and the pointer elsewhere.
// The model is a script in the page: it goes on only when the journey says so. Nothing leaves the machine.
import { installState } from "./lib.mjs";

/** window.sim: turns are { text?, thinking?, calls?, stream? (ms the arguments of a call take), lost? (name of a call whose arguments never come), error? }; next() lets the model answer once. */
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
          if (a.pause) await new Promise((r) => setTimeout(r, a.pause));
          if (a.stream) {
            yield { type: "tool_call_start", id: call.id, name };
            await new Promise((r) => setTimeout(r, a.stream)); // the arguments arrive
            if (a.lost === name) continue;
          }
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
    await rest(j, "the pointer on the object", ".of-aimark");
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
    const toggle = async (what) => {
      await j.click(".of-aipill__hud");
      await j.click(`text=${what}`, { within: ".of-ctxmenu" });
    };
    await toggle("Live transcript");
    await j.until(() => document.querySelector(".of-aihud").hidden, "the transcript to go");
    await next(j);
    await j.until(() => document.querySelector(".of-aihud:not([hidden]) .of-aihud__acts"), "the question");
    j.ok(await j.eval(() => !document.activeElement.closest(".of-aihud")), "it does not take the focus");
    j.ok(!/Waiting|question/i.test(await j.eval(() => document.querySelector(".of-aicursor.is-in")?.innerText || "")), "the pointer does not pretend to work at the question");
    await j.shot("question");
    await j.click(".of-aihud__acts .of-btn");
    await j.until(() => document.querySelector(".of-aihud").hidden, "the question to go");
    await toggle("Live transcript");
    await j.until(hud, "the transcript again");
    await toggle("Pointer of the assistant");
    await j.until(() => !document.querySelector(".of-aicursor.is-in"), "the pointer to go");
    await toggle("Pointer of the assistant");
    await j.until(() => document.querySelector(".of-aicursor.is-in"), "the pointer again");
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

// the pointer travels: from the control of an action to its object, with motion switched on
const rest = (j, what, sel) => j.until((s) => {
  const c = document.querySelector(".of-aicursor.is-in.is-resting");
  if (!c) return false;
  if (!s) return true;
  const a = c.querySelector(".of-aicursor__arrow").getBoundingClientRect();
  const r = document.querySelector(s)?.getBoundingClientRect();
  return r && a.left >= r.left - 6 && a.left <= r.right + 6 && a.top >= r.top - 6 && a.top <= r.bottom + 6;
}, what, 15000, sel);
const wordsFit = () => {
  const l = document.querySelector(".of-aicursor__label").getBoundingClientRect();
  const a = document.querySelector(".of-canvasarea").getBoundingClientRect();
  return l.left >= a.left - 1 && l.right <= innerWidth + 1 && l.top >= 0 && l.bottom <= innerHeight ? "" : JSON.stringify([l, a]);
};
const MOVES = { lowPower: "off" }; // "auto" saves energy on a computer with few cores, and then the pointer stands still
const pointer = [["", { view: WIDE, prefs: MOVES }], ["-dark", { view: WIDE, theme: "dark", prefs: MOVES }], ["-390", { view: { width: 390, height: 780 }, prefs: MOVES }], ["-still", { view: WIDE }]].map(([name, options]) => ({
  name: `vibe-pointer${name}`,
  options,
  async run(j) {
    const still = name === "-still";
    if (!still) await j.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await installState(j);
    await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
    const long = "Picture area with a very long name for a layer";
    await j.eval(model, [
      { text: "I start with the picture area.", calls: [box(long, 560)], stream: 450 },
      { calls: [["add_text", { text: "Summer market", x: 60, y: 60, fontSize: 48, name: "Headline" }]] },
      { calls: Array.from({ length: 8 }, (_, i) => box(`Dot ${i}`, 40 + i * 60, { y: 400, w: 30, h: 30 })) },
      { calls: [["ask_user", { question: "Which color?", options: ["Violet", "Green"] }]] },
      { text: "Done." },
    ]);
    await j.eval(() => window.sim.hub.active.setOverrides({ approval: "auto", autonomy: "ask" }));
    // every trip of the pointer, noted where it starts: the way itself, not a picture of it
    await j.eval(() => {
      window.trips = [];
      window.tails = 0;
      new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => (window.tails += n.className === "of-aitrail")))).observe(document.body, { childList: true });
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, o) {
        if (this.matches?.(".of-aicursor")) window.trips.push({ ms: o.duration, n: frames.length, from: frames[0].transform, to: frames.at(-1).transform, mid: frames[frames.length >> 1].transform, props: Object.keys(frames[0]).join(), words: this.innerText });
        return animate.call(this, frames, o);
      };
      window.clicks = 0;
      for (const e of ["click", "pointerdown", "focusin"]) document.addEventListener(e, () => window.clicks++, true);
    });
    await j.eval(() => window.sim.send("Make a flyer"));
    const button = (id) => j.eval((s) => { const r = document.querySelector(`.of-toolbox [data-tool="${s}"]`).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }, id);
    const xy = (s) => s.match(/-?[\d.]+(?=px)/g).map(Number);
    const on = ([x, y], [l, t, r, b]) => x >= l && x <= r && y >= t && y <= b;
    await next(j);
    await rest(j, "the object", ".of-aimark");
    if (still) {
      j.equal(await j.eval(() => window.trips.length), 0, "it does not travel");
      j.equal(await j.eval(() => window.tails), 0, "and leaves no trail");
      j.equal(await j.eval(() => document.querySelector(".of-aicursor").getAnimations({ subtree: true }).filter((a) => a.playState === "running").length), 0, "and nothing moves");
    } else {
      const [a, b] = await j.eval(() => window.trips);
      const rect = await button("rect");
      j.ok(on(xy(a.to), rect), `first to the rectangle tool ${JSON.stringify([a, rect])}`);
      j.ok(b && !on(xy(b.to), rect), `then on to the object ${JSON.stringify(b)}`);
      j.ok((await j.eval(() => window.tails)) >= 2, "each trip leaves a trail");
      j.ok(/^transform(,offset)?$/.test(a.props) && a.ms <= 250 && b.ms <= 250, `one short animation of the transform ${JSON.stringify([a, b])}`);
      const [p, q, m] = [b.from, b.to, b.mid].map(xy);
      j.ok(Math.abs((q[0] - p[0]) * (m[1] - p[1]) - (q[1] - p[1]) * (m[0] - p[0])) / Math.hypot(q[0] - p[0], q[1] - p[1]) > 8, "on a curve");
    }
    j.equal(await j.eval(wordsFit), "", "the words are inside of the work area");
    const words = await j.eval(() => window.trips[1]?.words || document.querySelector(".of-aicursor__words").textContent);
    j.ok(name === "-390" ? words === "Placing a rectangle" : words === "Placing “Picture area with a…”", `the verb stays (${words})`);
    await j.shot("object");
    await j.until(() => document.querySelector(".of-aicursor.is-thinking"), "the light while it thinks");
    j.equal(await j.eval(() => document.querySelector(".of-aicursor__words").textContent), "Thinking…");
    // the tip ends exactly at the point it shows, and stays there while the light breathes
    const mark = (sel) => {
      const line = document.querySelector(sel);
      const c = document.querySelector(".of-aicursor").getBoundingClientRect();
      const m = line.getScreenCTM();
      const has = (x, y) => line.isPointInStroke(new DOMPoint(c.left + x, c.top + y).matrixTransform(m.inverse()));
      return { tip: has(0.3, 0.3), beyond: has(-0.6, -0.6), at: [m.e, m.f].map((v) => v.toFixed(2)).join() };
    };
    const outline = still ? ".of-aicursor__calm" : ".of-aicursor__line"; // the still pointer has a second one
    const one = await j.eval(mark, outline);
    j.ok(one.tip && !one.beyond, `the tip is the point ${JSON.stringify(one)}`);
    if (!still) j.ok(await j.eval(() => document.querySelector(".of-aicursor__glow i").getAnimations().length === 1), "the light breathes");
    // the frame: outside of the thing, never together with the other mark, never in the way of a click
    const frame = await j.eval(() => {
      const f = document.querySelector(".of-aiframe.is-in");
      const [a, b] = [f?.firstChild, document.querySelector(".of-aimark")].map((x) => x?.getBoundingClientRect());
      return f && { events: getComputedStyle(f).pointerEvents, hidden: getComputedStyle(f).display, marks: [...document.querySelectorAll(".of-aimark")].filter((m) => getComputedStyle(m).visibility !== "hidden").length, around: !b || (a.left < b.left && a.top < b.top && a.right > b.right && a.bottom > b.bottom), moves: f.firstChild.getAnimations().length, trails: document.querySelectorAll(".of-aitrail").length };
    });
    j.ok(frame && frame.events === "none" && !frame.marks && frame.around && !frame.trails && frame.moves === (still ? 0 : 1), `the frame ${JSON.stringify(frame)}`);
    await j.eval(() => new Promise((r) => setTimeout(r, 500)));
    const two = await j.eval(mark, outline);
    j.ok(two.at === one.at, `the arrow stands still ${one.at} ${two.at}`);
    await j.shot("thinking");
    // fast actions: the run does not wait, the pointer leaves some out
    await next(j);
    await j.until(() => window.openfini.doc.history.entries.length > 1, "the text");
    await j.eval(() => ((window.trips.length = 0), (window.t0 = performance.now())));
    await next(j);
    await j.until(() => { let n = 0; window.openfini.doc.walkAll((x) => void (/^Dot/.test(x.name) && n++)); return n === 8; }, "all eight dots");
    await next(j);
    await j.until(() => window.sim.hub.active.pendingAsks.length, "the question");
    await rest(j, "the last dot", ".of-aimark");
    if (!still) j.ok((await j.eval(() => window.trips.length)) < 12, "not every one of eight fast steps has its own trips");
    j.ok(!/Waiting|question/i.test(await j.eval(() => document.querySelector(".of-aicursor__words").textContent)), "no work is pretended at the question");
    j.equal(await j.eval(() => window.clicks), 0, "no click and no focus from the pointer");
    j.equal(await j.eval(() => { const c = document.querySelector(".of-aicursor"); return `${getComputedStyle(c).pointerEvents} ${c.getAttribute("aria-hidden")}`; }), "none true");
    await j.shot("waiting");
    await j.eval(() => window.sim.hub.active.pendingAsks[0].resolve("Violet"));
    await next(j);
    await j.until(() => !window.sim.hub.active.running, "the end");
    await j.until(() => !document.querySelector(".of-aicursor"), "the pointer to go", 15000);
  },
}));

// how far behind the work the pointer is, for 40 quick steps: all in one answer (the app has no time to paint in between),
// one after the other without an early name, and one after the other with it (the arguments stream for a moment)
const late = {
  name: "vibe-pointer-late",
  timeout: 120000,
  options: { view: WIDE, prefs: MOVES },
  async run(j) {
    await j.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await installState(j);
    await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
    let n = 0;
    const dot = () => (n++, box(`Dot ${n}`, 40 + ((n * 7) % 12) * 60, { y: 40 + ((n * 5) % 9) * 60, w: 30, h: 30 }));
    const list = (k, f) => Array.from({ length: k }, f);
    await j.eval(model, [{ calls: [dot()] }, { calls: list(40, dot) }, ...list(40, () => ({ thinking: "Next.", calls: [dot()], pause: 250 })), ...list(40, () => ({ thinking: "Next.", calls: [dot()], stream: 250 })), { text: "Done." }]);
    await j.eval(() => window.sim.hub.active.setOverrides({ approval: "auto", autonomy: "alone" }));
    await j.eval(() => {
      const { hub } = window.sim;
      const list = (window.steps = []);
      hub.steps.on("step", () => {
        const s = { n: Infinity, t: performance.now(), there: null, seen: 0 };
        queueMicrotask(() => (s.n = hub.live?.me.places || 0)); // the live view has counted it by then
        requestAnimationFrame(() => setTimeout(() => (s.seen = performance.now()))); // painted: now the person can see it
        list.push(s);
      });
      setInterval(() => {
        for (const s of list) if (s.there === null && s.n <= hub.live?.cursor?.arrived) s.there = performance.now(); // there, or at a newer one
      }, 4);
    });
    const run = async (turns) => {
      await j.eval((k) => {
        window.steps.length = 0;
        for (let i = 0; i < k; i++) window.sim.next();
      }, turns);
      await j.until(() => window.steps.length === 40 && window.steps.every((s) => s.there !== null), "the pointer to be there", 60000);
      const all = await j.eval(() => window.steps.map((s) => [s.there - s.t, Math.max(0, s.there - s.seen)]));
      const sorted = [0, 1].map((i) => all.map((x) => Math.round(x[i])).sort((a, b) => a - b));
      const text = ["change", "visible"].map((k, i) => `${k} ${sorted[i][20]} (90 %: ${sorted[i][36]}, most: ${sorted[i][39]})`).join(", ");
      return { text, middle: sorted[0][20] };
    };
    await j.eval(() => window.sim.send("Many dots"));
    await next(j);
    await rest(j, "the first dot", ".of-aimark");
    for (const [what, turns] of [["one answer", 1], ["no early name", 40], ["early name", 40]]) {
      const { text, middle } = await run(turns);
      console.log(`pointer behind the ${what}, ms after the`, text);
      j.ok(middle < 700, `the pointer keeps up (${what}: ${text})`); // about 250 on a quiet computer; before 1.4.0-beta.4: 1700 and more
    }
    // new things come in with the pointer, and nothing of that stays
    await j.until(() => !document.querySelector(".of-aicover"), "no cover to be left");
  },
};

// a call that is announced and then does not come, or fails: no words of a step that never was
const dropped = {
  name: "vibe-pointer-dropped",
  options: { view: WIDE, prefs: MOVES },
  async run(j) {
    await j.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await installState(j);
    await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
    await j.eval(model, [{ calls: [box("Card", 60)] }, { calls: [box("Second", 180)], stream: 900 }, { calls: [box("Lost", 300), ["describe_page", {}]], stream: 900, lost: "add_shape" }, { calls: [["add_shape", { type: "nothing" }]], stream: 900 }, { calls: [["ask_user", { question: "Go on?", options: ["Yes", "No"] }]] }, { text: "Done." }]);
    await j.eval(() => window.sim.hub.active.setOverrides({ approval: "auto", autonomy: "ask" }));
    await j.eval(() => window.sim.send("Make a card"));
    const words = () => document.querySelector(".of-aicursor.is-in .of-aicursor__label:not([hidden])")?.textContent || "";
    const quietly = (what) => j.until(() => !/Placing/.test(document.querySelector(".of-aicursor.is-in .of-aicursor__label:not([hidden])")?.textContent || ""), what);
    await next(j); // the pointer is loaded with the first step
    await rest(j, "the card", ".of-aimark");
    await new Promise((r) => setTimeout(r, 700)); // no quick steps: then it takes the way over the tool
    await next(j);
    await rest(j, "the tool, while the arguments still arrive", '.of-toolbox [data-tool="rect"]');
    j.ok(/^Placing/.test(await j.eval(words)), "it says what is known");
    j.equal(await j.eval(() => window.openfini.page.root.children.length), 1, "and nothing has happened yet");
    await rest(j, "the object", ".of-aimark");
    await new Promise((r) => setTimeout(r, 700));
    await next(j);
    await rest(j, "the tool again", '.of-toolbox [data-tool="rect"]');
    await quietly("no words after the call was lost");
    j.equal(await j.eval(() => window.openfini.page.root.children.length), 2, "the lost call did nothing");
    await next(j);
    await next(j);
    await j.until(() => window.sim.hub.active.pendingAsks.length, "the question");
    await quietly("no words after the call failed");
    await j.eval(() => window.sim.hub.active.pendingAsks[0].resolve("Yes"));
    await next(j);
    await j.until(() => !window.sim.hub.active.running, "the end");
  },
};

// several helpers at the same time: a pointer for each, with its own color and name, and one again when only one is left
const helpers = {
  name: "vibe-pointer-helpers",
  options: { view: WIDE, prefs: MOVES },
  async run(j) {
    await j.s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await installState(j);
    await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
    const spawn = (role) => ["spawn_agent", { role, task: `Draw the ${role}`, tools: ["add_shape"] }];
    const dots = Array.from({ length: 6 }, (_, i) => ({ calls: [box(`Dot ${i}`, 60 + i * 110, { y: 80 + (i % 2) * 300 })] }));
    await j.eval(model, [{ calls: [spawn("Header"), spawn("Footer"), ["wait_agent", {}]] }, ...dots, { text: "Header is ready." }, { text: "Footer is ready." }, { text: "Done." }]);
    await j.eval(() => window.sim.hub.active.setOverrides({ approval: "auto", autonomy: "alone" }));
    await j.eval(() => window.sim.send("Two parts at once"));
    await next(j);
    await j.until(() => window.sim.hub.live?.extra && window.sim.hub.active.runStatus.agents?.length === 2, "both helpers and the code of their pointers"); // a busy computer needs a while
    const names = () => [...document.querySelectorAll(".of-aicursor.is-in")].map((c) => c.innerText).filter((x) => /^(Header|Footer): /.test(x));
    for (let i = 0; i < 4; i++) {
      await next(j);
      await new Promise((r) => setTimeout(r, 150));
    }
    await j.until((f) => new Function(`return (${f})()`)().length === 2, "a pointer for each helper", 15000, String(names));
    await new Promise((r) => setTimeout(r, 500));
    await j.shot("two");
    const looks = await j.eval(() => [...document.querySelectorAll(".of-aicursor.is-in .of-aicursor__label")].map((l) => getComputedStyle(l).backgroundColor));
    j.equal(new Set(looks).size, looks.length, "each has its own color");
    for (let i = 0; i < 5; i++) await next(j);
    await j.until(() => !window.sim.hub.active.running, "the end");
    await j.until((f) => !new Function(`return (${f})()`)().length, "the helpers' pointers to go", 15000, String(names));
  },
};

// the table of controls (ai-anchors.js) points at things that are really there
const T1 = { type: "text", text: "Hi" };
const CONTROLS = {
  vector: [[["new_document", { studio: "vector" }], ["add_shape", { type: "rect", x: 10, y: 10, w: 90, h: 60, name: "Card" }]], ["add_shape", "add_text", "add_path", "set_style", "transform_layers", ["align_layers", { mode: "left" }], ["boolean_layers", { op: "union" }], "group_layers", ["reorder_layers", { action: "front" }], ["select_layers", { ids: ["$"] }], "delete_layers", "undo", "export_document", "new_document"]],
  layout: [[["new_document", { studio: "layout" }], ["add_shape", { type: "rect", x: 10, y: 10, w: 90, h: 60 }]], ["add_text", "add_table", "add_chart", "place_asset"]],
  pixel: [[["new_document", { studio: "pixel" }], ["add_pixel_layer", { name: "A" }]], ["add_pixel_layer", "crop_image", "apply_adjustment", "select_area", "remove_background"]],
  code: [[["create_website", { name: "Site" }]], [["edit_file", { path: "index.html" }], "git_status", "set_element_style"]],
  document: [[["office_new_document", { title: "A" }]], ["office_apply_format", "office_insert_table"]],
  sheet: [[["office_new", { kind: "sheet" }]], ["sheet_set_formula", "sheet_write_range", "sheet_format", "sheet_add_chart", "sheet_add_sheet"]],
  slides: [[["office_new", { kind: "slides" }]], ["slides_add_slide", "slides_add_shape", "slides_set_text", "slides_insert_chart"]],
  board: [[["office_new", { kind: "board" }]], [["board_add_shape", { shape: "ellipse" }], "board_add_sticky", "board_add_text", "board_add_connector", "board_arrange"]],
  scene: [[["scene_new", {}], ["scene_add_layer", T1]], [["scene_split", { id: "$" }], ["scene_trim_clip", { id: "$" }], "scene_keyframes", "scene_import_media", "scene_effect", "scene_markers", "scene_track"]],
  proto: [[["proto_new", {}], ["proto_create", { nodes: [{ type: "frame", name: "Card", w: 200, h: 100 }] }]], [["proto_create", { nodes: [{ type: "text" }] }], ["proto_update", { id: "$" }], "proto_variables"]],
  world: [[["world_new", { title: "Island" }]], ["world_create", "world_material", "world_edit"]],
};
const controls = Object.entries(CONTROLS).map(([studio, [make, calls]]) => ({
  name: `vibe-controls-${studio}`,
  options: { view: { width: 1440, height: 900 } },
  async run(j) {
    await installState(j);
    await j.eval(async (list) => {
      const app = window.openfini;
      app.setPref("labsProto", true);
      app.setPref("labsWorld", true);
      for (const x of list) await window.jt.tool(...x);
    }, make);
    let missing = null;
    await j.until(async (list) => {
      const { controlOf } = await import("/src/ui/vibe/ai-anchors.js");
      const app = window.openfini;
      let id = null;
      const m = app.doc.office?.model;
      if (m) id = Object.keys(m.clips || {})[0] || Object.values(m.nodes || {}).find((n) => n.name === "Card")?.id;
      else app.doc.walkAll?.((n) => void (id ||= n.name === "Card" ? n.id : null));
      const fill = (v) => JSON.parse(JSON.stringify(v).replaceAll('"$"', JSON.stringify(id)));
      window.missing = list.map((c) => (Array.isArray(c) ? c : [c, {}])).filter(([name, input]) => !controlOf({ name, input: fill(input) }, app)).map((c) => c[0]);
      return !window.missing.length;
    }, "a control for every action", 9000, calls).catch((e) => (missing = e));
    j.equal(await j.eval(() => window.missing), [], `without a control in ${studio}`);
    if (missing) throw missing;
  },
}));

export const journeys = [...chat, ...elsewhere, ...pills, ...pointer, late, dropped, helpers, ...controls];
