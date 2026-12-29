// A small job in the real Code studio: the request already holds the page and the comment, one call changes the text and
// settles the comment (docs/vibe-studio.md ▸ "Small jobs"). The model is a script in the page.
import { installState } from "./lib.mjs";

export const journeys = [
  {
    name: "vibe-small-job",
    options: { view: { width: 1280, height: 900 }, lang: "de" },
    timeout: 90000,
    async run(j) {
      await installState(j);
      const r = await j.eval(async () => {
        const app = window.openfini;
        await window.jt.tool("create_website", { template: "blank", name: "Bakery" });
        const path = app.doc.web.entry;
        const html = app.doc.web.text(path);
        const tag = "<h1>Welcome</h1>";
        await window.jt.tool("write_file", { path, content: /<h1/.test(html) ? html.replace(/<h1[^>]*>[\s\S]*?<\/h1>/, tag) : html.replace(/<body[^>]*>/, (b) => `${b}\n  ${tag}`) });
        const line = app.doc.web.text(path).split("\n").findIndex((l) => l.includes(tag)) + 1;
        const { added } = await window.jt.tool("add_comment", { text: "Say “Fresh bread” here.", at: { path, line } });
        const { getVibeHub } = await import("/src/vibe/hub.js");
        const hub = getVibeHub(app);
        const seen = [];
        hub.providerFor = async () => ({
          async *stream(request) {
            seen.push({ parts: [request.system, request.tools, request.messages].map((x) => Math.round(JSON.stringify(x).length / 4)), names: request.tools.map((x) => x.name).join(" "), size: JSON.stringify([request.system, request.tools, request.messages]).length / 4, open: JSON.stringify(request.messages).includes(added) && JSON.stringify(request.messages).includes("<h1>Welcome</h1>") });
            const calls = seen.length === 1 ? [{ type: "tool_use", id: "c1", name: "edit_file", input: { path, oldText: "Welcome", newText: "Fresh bread", resolves: added } }] : [];
            for (const c of calls) yield { ...c, type: "tool_call" };
            if (!calls.length) yield { type: "text", delta: "Done." };
            yield { type: "done", message: { role: "assistant", content: calls.length ? calls : [{ type: "text", text: "Done." }] }, stopReason: calls.length ? "tool_use" : "end" };
          },
        });
        await hub.active.send("Change the headline as the comment asks and resolve the comment.");
        const { threads } = await window.jt.tool("list_comments", { status: "all" });
        return { seen, text: app.doc.web.text(path).includes("<h1>Fresh bread</h1>"), status: threads.find((t) => t.id === added)?.status, ran: JSON.stringify(hub.active.chat.messages).slice(0, 1500) };
      });
      j.ok(r.seen[0].open, "the first request has the page and the comment");
      j.ok(r.text, `the headline is changed: ${r.ran}`);
      j.equal(r.status, "resolved", "the comment is resolved");
      j.equal(r.seen.length, 2, "two requests");
      j.ok(r.seen[0].size < 4000, `the first request has ${Math.round(r.seen[0].size)} tokens: ${r.seen[0].parts} ${r.seen[0].names}`);
      // the chat says what went along, word for word when opened
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(() => /index\.html/.test(document.querySelector(".of-vsent summary")?.textContent || ""), "the line about what was sent along");
      await j.shot("sent-along");
      await j.eval(() => (document.querySelector(".of-vsent").open = true));
      j.ok(await j.eval(() => /<h1>Welcome<\/h1>/.test(document.querySelector(".of-vsent pre").textContent)), "the page as it was sent");
      await j.shot("sent-along-open");
      await j.eval(async () => (await import("/src/ui/vibe/settings-ai.js")).openAiSettings?.(window.openfini, "tools"));
      await j.until(() => !!document.querySelector(".of-vgrouprow select")?.offsetWidth, "the groups with their choice");
      await j.shot("groups");
    },
  },
];
