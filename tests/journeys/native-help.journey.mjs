// A refused action of the desktop side in plain words, with a pretended desktop app (platform/native-refusal.js,
// ui/vibe/native-help.js). The real one is checked by scripts/desktop-app-test.mjs.

/** Puts a desktop side into the page: `answers` per command, an answer starting with "!" is a refusal. */
const desktop = (j, label, answers) => j.eval((name, list) => {
  window.said = [];
  window.__TAURI__ = {
    core: { invoke: async (cmd) => {
      window.said.push(cmd);
      const a = list[cmd] ?? null;
      if (typeof a === "string" && a.startsWith("!")) throw a.slice(1);
      return a;
    } },
    event: { listen: async () => () => {} },
    window: { getCurrentWindow: () => ({ label: name }) },
  };
}, label, answers);
const page = async (j, tab) => {
  await j.eval((id) => window.openfini.emit("dialog", { id: "preferences", section: "ai", tab: id }), tab);
  await j.until(() => document.querySelector("sl-dialog[open] .of-vset .of-vcard"), "the page");
};
const STATUS = { supported: true, platform: "windows", screenPermission: true, accessibilityPermission: true, grant: null, stopShortcut: "Ctrl+Alt+Shift+Esc", defaultDeny: [] };

/** Before the page starts: a desktop window whose calls are kept, and where its close button stands in every frame. */
const desktopWindow = `(() => {
  const nothing = async () => () => {};
  const win = new Proxy({ label: "popout-1" }, { get: (o, k) => k in o ? o[k] : k === "then" ? undefined : ["close", "minimize", "maximize", "unmaximize"].includes(k) ? async () => void calls.push(k) : /^(on|listen|once)/.test(String(k)) ? nothing : async () => false });
  const calls = (window.calls = []);
  window.__TAURI_INTERNALS__ = {};
  window.__TAURI__ = { core: { invoke: async () => null, Channel: class {} }, event: { listen: nothing, emit: nothing }, window: { getCurrentWindow: () => win, availableMonitors: async () => [] }, webviewWindow: { getAllWebviewWindows: async () => [win] } };
  const wrong = (window.wrong = []);
  let frames = 0;
  const look = () => {
    const c = document.querySelector('[data-wc="close"]');
    if (c) {
      const hit = document.elementFromPoint(innerWidth - 23, 12);
      const kind = hit?.closest("[data-wc]")?.dataset.wc || hit?.className;
      if (kind !== "close") wrong.push(kind + " after " + frames + " frames");
      if (!frames++) c.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    }
    window.looked = frames;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

export const journeys = [
  {
    name: "window-buttons-stand-still",
    options: { studio: "vector" },
    async run(j) {
      await j.s("Page.addScriptToEvaluateOnNewDocument", { source: desktopWindow });
      await j.s("Emulation.setDeviceMetricsOverride", { width: 1028, height: 779, deviceScaleFactor: 1, mobile: false });
      for (const query of ["studio=vector&notour", "popout=vector&pid=abc123&notour"]) {
        j.query = query;
        await j.load();
        await j.until(() => window.looked > 100, "a hundred frames");
        const { wrong, calls } = await j.eval(() => ({ wrong: window.wrong, calls: window.calls }));
        j.ok(!wrong.length, `another element stands where the close button belongs (${query}): ${wrong.slice(0, 3)} (${wrong.length} frames)`);
        j.ok(calls.join() === "close", `a click in the first frame closes: ${calls}`);
      }
    },
  },
  {
    name: "native-refusal-says-what-helps",
    options: { studio: "vector", lang: "de" },
    async run(j) {
      const acl = (cmd) => `!Command ${cmd} not allowed by ACL`;
      await desktop(j, "main", { computer_status: acl("computer_status"), mcp_server_status: acl("mcp_server_status") });
      await page(j, "computer");
      await j.until(() => document.querySelector("sl-dialog[open] .of-refusal"), "the reason on the page");
      await j.click("text=Computernutzung und MCP testen");
      await j.until(() => /fehl/.test(document.querySelector("[data-native-check] [role=status]").textContent), "the result of the check");
      const text = await j.eval(() => document.querySelector("sl-dialog[open]").innerText);
      j.ok(!/ACL/.test(text), "no raw text on the page");
      j.ok(text.includes("Von OpenFini abgelehnt") && text.includes("Nach Updates suchen"), `who refused and what helps: ${text.slice(0, 600)}`);
      await j.key("Escape");
      await j.until(() => !window.jt.dialog(), "the settings to close");
      await j.eval(() => window.openfini.toast("Command computer_input not allowed by ACL", "danger"));
      await j.until(() => document.querySelector("sl-alert .of-toast-action"), "the message with its button");
      j.ok(!/ACL/.test(await j.eval(() => document.querySelector("sl-alert").innerText)), "no raw text in the message");
      // in a chat: the card of the call says it without being opened
      const card = await j.eval(async () => {
        const [cards, help, tool] = await Promise.all(["/src/ui/vibe/tool-cards.js", "/src/ui/vibe/native-help.js", "/src/vibe/tools/computer.js"].map((m) => import(m)));
        const said = await tool.computerInvoke("computer_status").then(() => "", (e) => e.forAssistant);
        const list = cards.createToolCards({ settings: () => ({}), describeRefusal: (r) => help.refusalCard(window.openfini, r) });
        const body = document.body.appendChild(document.createElement("div"));
        list.add({ body, tail: null }, "1", "computer", { action: "screenshot" });
        list.end("1", said, true, 5);
        return { said, shown: body.querySelector(".of-refusal")?.innerText };
      });
      j.ok(card.shown?.includes("Von OpenFini abgelehnt"), `the card in the chat: ${JSON.stringify(card)}`);
      j.ok(card.said.includes('"retry":false') && !/ACL/.test(card.said), `the reason for the assistant: ${card.said}`);
    },
  },
  {
    name: "native-check-names-what-is-missing",
    options: { studio: "vector" },
    async run(j) {
      const grant = { id: 1, scope: "view", expiresInMs: 60000, paused: null, actions: 0, maxActions: 600 };
      await desktop(j, "main", { computer_status: STATUS, computer_policy: { deny: [], allow: [] }, computer_audit: [], computer_grant_request: grant, computer_screenshot: { width: 640, height: 360 }, mcp_server_start: "!The MCP server could not open port 4000: in use (os error 10048)" });
      await j.eval(async () => (await import("/src/vibe/store.js")).vibeStore.saveSettings({ computerUse: { enabled: true } }));
      await page(j, "computer");
      await j.click("text=Test computer use and MCP");
      await j.until(() => /missing/.test(document.querySelector("[data-native-check] [role=status]").textContent), "the result of the check");
      const rows = await j.eval(() => Object.fromEntries([...document.querySelectorAll("[data-native-check] [role=listitem]")].map((e) => [e.querySelector(".of-vmem__text > span").textContent, `${e.dataset.state} ${e.querySelector(".of-refusal")?.dataset.code || ""}`.trim()])));
      j.equal(JSON.stringify(rows), JSON.stringify({ "Computer use in the desktop app": "ok", "Computer use is switched on": "ok", "Your permission": "ok", "See the screen": "ok", "Mouse and keyboard": "skipped", "MCP server": "refused port", Agents: "skipped" }), "the steps");
      j.ok((await j.eval(() => window.said)).includes("computer_stop"), "the session of the check ends");
    },
  },
  {
    name: "native-settings-in-a-second-window",
    options: { studio: "vector" },
    async run(j) {
      await desktop(j, "popout-1", {});
      for (const tab of ["computer", "mcp"]) {
        await page(j, tab);
        await j.until(() => window.jt.find("text=Open in the main window"), `the way to the main window (${tab})`);
        await j.key("Escape");
        await j.until(() => !window.jt.dialog(), "the settings to close");
      }
      j.equal((await j.eval(() => window.said)).filter((c) => /^(computer|mcp)_/.test(c)).length, 0, "calls this window may not make");
    },
  },
];
