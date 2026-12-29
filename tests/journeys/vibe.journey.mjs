// Vibe Studio: chats and what people typed survive switching chats, a second window and many chats.
import { installState } from "./lib.mjs";

const start = async () => {
  while (!window.openfini.vibe) await new Promise((r) => setTimeout(r, 25)); // Vibe loads when it is shown
  await window.openfini.vibe.ready;
  window.hub = window.openfini.vibeHub;
  window.said = (s = window.hub.active) => s.chat.messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);
};
const ask = async (j, text) => {
  await j.click(".of-composer__in");
  await j.type(text);
  await j.key("Enter");
  await j.until((t) => !window.hub.active.running && window.said().includes(t), "the answer", 10000, text);
};

export const journeys = [
  {
    // plan_work is not in the short list of tools, so it goes through call_tool; its agents must be able to work meanwhile
    name: "vibe-job-with-agents",
    options: {},
    async run(j) {
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(() => !!(window.openfini.vibe?.vs?.chat && window.openfini.vibeHub), "the chat", 20000);
      await j.eval(() => void window.openfini.vibeHub.active.send("Orchestrate a launch kit"));
      const made = () => { const types = []; for (const d of window.openfini.docs) d.walkAll((n) => void (n.type !== "group" && types.push(n.type))); return types.includes("ellipse") && types.includes("text"); };
      await j.until(made, "the work of both agents", 40000);
      await j.until(() => !window.openfini.vibeHub.active.running, "the end of the run", 20000);
    },
  },
  {
    name: "vibe-edit-then-other-chat",
    options: { studio: "vibe" },
    async run(j) {
      await installState(j);
      await j.eval(start);
      await ask(j, "hello one");
      const first = await j.eval(() => window.hub.active.chat.id);
      await j.eval(() => void window.hub.newChat());
      await ask(j, "hello two");
      // start to edit the message, then change your mind and write in the other chat
      await j.eval(() => [...document.querySelectorAll('.of-vmsg__actions [aria-label="Edit and resend"]')].pop().click());
      await j.eval(async (id) => void (await window.hub.open(id)), first);
      await j.eval(() => (document.querySelector(".of-composer__in").value = ""));
      await ask(j, "hello three");
      j.equal(await j.eval(() => window.said()), ["hello one", "hello three"], "the other chat keeps its messages");
    },
  },
  {
    name: "vibe-chats-of-two-windows",
    options: { studio: "vibe" },
    async run(j) {
      await installState(j);
      await j.eval(start);
      await ask(j, "hello one");
      await j.until(async () => (await (await import("/src/core/storage.js")).kvGet("vibe.chats"))?.length, "the stored chat");
      const titles = await j.eval(async () => {
        const { kvGet, kvSet } = await import("/src/core/storage.js");
        const { vibeStore } = await import("/src/vibe/store.js");
        const now = Date.now();
        // another window stored 90 chats meanwhile
        const list = Array.from({ length: 90 }, (_, i) => ({ id: `other-${i}`, title: `Other ${i}`, updated: now - 1000 * i, model: "" }));
        await kvSet("vibe.chats", [...list, ...(await kvGet("vibe.chats"))]);
        await vibeStore.saveChat(window.hub.active.chat);
        return (await kvGet("vibe.chats")).map((c) => c.title);
      });
      j.equal([titles.length, titles[0], titles.at(-1)], [91, "hello one", "Other 89"], "the list keeps the chats of both windows");
    },
  },
];
