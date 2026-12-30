// The buttons under Vibe's message field: one row at every width, nothing moves while typing or when a run starts, the rest is in
// the menu behind "…", and thinking is there only for a model that can be set.
import { installState } from "./lib.mjs";

const MODEL = "vendor/flint-latest-with-a-long-name:free";

/** Everything the person can see in the row. */
const row = (j) => j.eval(() => {
  const bar = document.querySelector(".of-composer__bar");
  const all = [...bar.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => ({ cls: b.className, r: b.getBoundingClientRect(), name: b.getAttribute("aria-label") || b.innerText }));
  const mid = all.map((b) => b.r.top + b.r.height / 2);
  return {
    over: bar.scrollWidth - bar.clientWidth,
    spread: Math.max(...mid) - Math.min(...mid),
    names: all.map((b) => b.name),
    left: Object.fromEntries(all.filter((b) => !/__send|__later/.test(b.cls)).map((b) => [b.name, Math.round(b.r.left)])),
    has: (["__model", "__mode", "__think", "__more", "__send"]).filter((c) => all.some((b) => b.cls.includes(c))),
  };
});
const width = (j, px) => j.eval((w) => { document.querySelector(".of-vchat").style.cssText = `width:${w}px;max-width:${w}px;flex:none`; }, px).then(() => j.settle());

export const journeys = [["", { lang: "de", theme: "dark" }], ["-390", { lang: "de", theme: "light", view: { width: 390, height: 780 } }], ["-300", { lang: "de", theme: "light", view: { width: 300, height: 780 } }], ["-en", { lang: "en", theme: "light" }]].map(([n, o]) => ({
  name: `vibe-input${n}`,
  timeout: 120000,
  options: { view: { width: 1280, height: 860 }, prefs: { aiEnabled: true, tours: false }, ...o },
  async run(j) {
    await installState(j);
    await j.eval(async (model) => {
      const { vibeStore } = await import("/src/vibe/store.js");
      await vibeStore.load();
      await vibeStore.saveProvider({ id: "or", preset: "openrouter", label: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1", apiKey: "k" });
      const hub = (await import("/src/vibe/hub.js")).getVibeHub(window.openfini);
      hub.thinking.listed("or", [{ id: model, think: { levels: ["low", "high"], off: true, standard: "auto" } }, { id: "vendor/plain", think: null }]);
      window.sent = [];
      hub.providerFor = async () => ({
        async *stream(r, { signal } = {}) {
          window.sent.push(r);
          while (!signal?.aborted) await new Promise((ok) => setTimeout(ok, 30));
          yield { type: "done", message: { role: "assistant", content: [{ type: "text", text: "x" }] }, stopReason: "end" };
        },
      });
      window.hub = hub;
      await vibeStore.saveSettings({ activeProvider: "or", model, approval: "auto" });
      window.openfini.setStudio("vibe");
    }, MODEL);
    await j.until(() => document.querySelector(".of-composer__think:not([hidden])"), "the thinking button of a model that has it");

    const phone = /\d/.test(n); // the window itself is narrow
    const widths = phone ? [o.view.width] : [1000, 640, 520, 440, 380, 340, 300];
    for (const w of widths) {
      if (!phone) await width(j, w);
      const r = await row(j);
      await j.shot(`${w}`);
      const lamp = await j.eval(() => { const b = document.querySelector(".of-composer__think"); return b.offsetParent ? b.innerText.trim() : null; });
      j.ok(!lamp || lamp === (n === "-en" ? "Thinking automatic" : "Nachdenken: automatisch"), `thinking has its name or only the lamp: ${lamp}`);
      j.ok(r.over <= 0 && r.spread < 4, `one row at ${w} px: ${JSON.stringify(r)}`);
      for (const c of ["__model", "__mode", "__send"]) j.ok(r.has.includes(c), `${c} is there at ${w} px`);
    }

    // a run starts and the person writes: only Stop, "Afterwards" and Send change
    const before = await row(j);
    await j.eval(() => void window.hub.active.send("Go").catch(() => {}));
    await j.until(() => window.sent.length && document.querySelector(".of-composer__send.running:not([hidden])"), "Stop");
    j.equal((await row(j)).left, before.left, "nothing moves when a run starts");
    await j.click(".of-composer__in");
    await j.type("Mach es heller");
    const typed = await row(j);
    j.equal(typed.left, before.left, "nothing moves while typing");
    j.ok(typed.over <= 0 && typed.spread < 4, "still one row with Stop and Send");
    await j.shot("run");
    await j.eval(() => { window.hub.active.abort(); const i = document.querySelector(".of-composer__in"); i.value = ""; i.dispatchEvent(new Event("input")); });

    // the menu, with the keyboard
    j.ok(before.has.includes("__more"), "the rest is behind “…”");
    j.ok(await j.eval(() => document.querySelector(".of-composer__dot").hidden), "no dot while everything is at its default");
    await j.eval(() => document.querySelector(".of-composer__more").focus());
    await j.key("Enter");
    await j.until(() => document.querySelector(".of-ctxmenu.open")?.contains(document.activeElement), "the menu has the focus");
    await j.until(() => { const r = document.querySelector(".of-ctxmenu.open").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }, "the whole menu is on the screen", 3000);
    await j.shot("menu");
    j.ok(await j.eval(() => [...document.querySelectorAll(".of-ctxmenu.open sl-menu-item")].every((x) => { const p = x.shadowRoot.querySelector(".menu-item__label"); return p.scrollWidth <= p.clientWidth + 1; })), "no entry is cut off");
    const thinking = n === "-en" ? "Thinking" : "Nachdenken";
    j.ok(await j.eval((s) => document.querySelector(".of-ctxmenu.open").innerText.includes(s), thinking), "thinking is in the menu");
    await j.key("Escape");
    j.ok(await j.eval(() => document.activeElement.classList.contains("of-composer__more")), "the focus goes back");

    // a choice belongs to the model, is sent, and shows as a dot
    await j.eval((m) => window.hub.thinking.choose("or", m, "high"), MODEL);
    await j.until(() => !document.querySelector(".of-composer__dot").hidden, "the dot");
    j.equal(await j.eval((m) => window.hub.thinking.effortFor("or", m), MODEL), { effort: "high" }, "what is sent");
    await j.eval(async () => (await import("/src/vibe/store.js")).vibeStore.saveSettings({ model: "vendor/plain" }));
    await j.until(() => document.querySelector(".of-composer__think").hidden, "no thinking for a model without it");
    j.ok(await j.eval(() => document.querySelector(".of-composer__dot").hidden), "and no dot");
    j.equal(await j.eval(async () => (await window.hub.thinking.effortFor("or", "vendor/plain")) ?? null), null, "nothing is sent");
  },
}));
