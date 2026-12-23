// Settings ▸ Artificial intelligence ▸ MCP server (docs/mcp-server.md): who works in OpenFini from outside and what it
// may do. Turns the server on or off (desktop app only, off by default); one card per agent with its permission
// profile, its documents, what it did last (with undo) and pause, block, forget; ready-to-copy setup for Claude Code,
// Cursor, VS Code and Codex; port and token below. The server itself is mcp/host.js (loaded here on first use) and
// src-tauri/src/mcp_server.rs.
import { h, empty } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { copyText } from "./tool-cards.js";
import { confirmDialog, openDialog } from "../dialogs.js";

const PROFILES = [
  ["look", N_("Look only"), N_("Reads the documents below and takes pictures. Changes nothing.")],
  ["work", N_("Work with me"), N_("Changes the documents you allowed. Asks you before it saves files, uses the internet or sends something.")],
  ["docs", N_("Free in chosen documents"), N_("As “Work with me”, but it also exports files and takes steps without undo in the documents you allowed, without asking.")],
  ["free", N_("Free"), N_("Reads and changes every open document, except those you denied. It still asks before it sends, publishes or uses the internet.")],
];
const WARNING = {
  docs: N_("Until the time is over, “{name}” saves files and takes steps that cannot be undone in the documents you allowed, without asking you. Text inside a document can try to steer an agent."),
  free: N_("Until the time is over, “{name}” reads and changes everything that is open in OpenFini, including documents you open later, without asking you. Text inside a document can try to steer an agent. Close documents it should not see."),
};
const NOT_UNDONE = {
  gone: N_("This change was undone already, or it is too old."),
  later: N_("Something was changed after this step. Undo that first with Edit ▸ Undo."),
  closed: N_("The document is closed."),
};
const TIMES = [["hour", N_("For one hour")], ["today", N_("Until midnight")]];
const endOf = (time) => (time === "today" ? new Date().setHours(24, 0, 0, 0) : Date.now() + 3600 * 1000);
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const SCOPES = [["read", N_("Read only")], ["write", N_("Read and change")], ["deny", N_("Denied")]];

export function createMcpServerPanel(vs) {
  const { app } = vs;
  const el = h("div.of-vweb");
  let M = null;
  let off = null;
  const fail = (err) => app.toast(err?.message || String(err), "danger", 6000);
  const load = async () => (M ||= await import("../../mcp/host.js"));

  const copyRow = (label, text) => {
    const b = h("button.of-btn.of-btn--sm", { type: "button" }, iconEl("clipboard"), t("Copy"));
    b.addEventListener("click", async () => app.toast((await copyText(text)) ? t("Copied.") : t("Could not copy."), "success", 1500));
    return h("div.of-vcard", h("div.of-vcard__head", h("strong", label), b), h("pre.of-mcp__code", text));
  };

  /** One agent: status in words, what it may do, its documents and its latest steps. */
  function agentCard(mod, c, steps) {
    const act = (icon, label, title, fn, danger = false) => {
      const b = h("button.of-btn.of-btn--sm", { type: "button", title, class: danger ? "of-btn--danger" : undefined }, iconEl(icon), label);
      b.addEventListener("click", () => Promise.resolve(fn()).then(render, fail));
      return b;
    };
    const status = c.blocked ? t("Blocked") : c.asking ? t("Waiting for your answer") : c.paused ? t("Paused") : c.connected ? t("Connected") : t("Not connected");
    const card = h("div.of-vcard", { role: "group", "aria-label": c.name },
      h("div.of-vcard__head", h("strong", iconEl(c.connected ? "check-circle" : "circle"), " ", c.name), h("span.of-hint", { role: "status" }, status)));

    const profile = h("select.of-select", { "aria-label": t("What {name} may do", { name: c.name }), disabled: c.blocked || undefined }, ...PROFILES.map(([v, l]) => h("option", { value: v, selected: v === c.profile || undefined }, t(l))));
    profile.addEventListener("change", () => choose(mod, c, profile.value).then(render, (e) => (fail(e), render())));
    card.append(h("div.of-vmem__row", h("span", t("It may")), profile, c.until ? h("span.of-hint", t("until {time}", { time: clock(c.until) })) : null),
      h("p.of-hint", t(PROFILES.find(([v]) => v === c.profile)[2])));
    if (c.confirm) {
      card.append(h("div.of-vmem__row", { role: "status" }, h("span", t("It connected again and works as “Work with me” until you confirm.")),
        act("check-lg", t("Confirm…"), t("Give the new connection this permission too."), () => choose(mod, c, c.profile, c.until))));
    }

    const docs = h("div.of-vmem__list", { role: "list", "aria-label": t("Documents of {name}", { name: c.name }) });
    for (const d of c.docs) {
      const sel = h("select.of-select", { "aria-label": t("Access of {name} to {document}", { name: c.name, document: d.title }), disabled: c.blocked || undefined }, ...SCOPES.map(([v, l]) => h("option", { value: v, selected: v === d.scope || undefined }, t(l))));
      sel.addEventListener("change", () => mod.setDocScope(app, c.name, d.id, sel.value).then(render, fail));
      docs.append(h("div.of-vmem__item", { role: "listitem" }, iconEl("file-earmark"), h("div.of-vmem__text", h("span", d.title), h("small", d.open ? t("Open now") : t("Not open"))),
        h("div.of-vmem__acts", sel, act("x-lg", t("Revoke"), t("Forget the answer for this document: the agent asks again when it uses it."), () => mod.setDocScope(app, c.name, d.id, null)))));
    }
    if (!c.docs.length) docs.append(h("p.of-hint", c.blocked ? t("Blocked for every document.") : t("No document allowed yet. OpenFini asks you when the agent uses one.")));
    card.append(docs);

    if (steps.length) {
      const list = h("div.of-vmem__list", { role: "list", "aria-label": t("Latest steps of {name}", { name: c.name }) });
      for (const e of steps.slice(0, 20)) {
        const what = [clock(e.at), e.docTitle, e.ok ? "" : t("failed: {error}", { error: e.error || "" }), e.undone ? t("undone") : ""].filter(Boolean).join(" · ");
        list.append(h("div.of-vmem__item", { role: "listitem" }, iconEl(e.scope === "read" ? "eye" : "pencil"), h("div.of-vmem__text", h("span", e.title), h("small", what)),
          e.run && !e.undone ? h("div.of-vmem__acts", act("arrow-counterclockwise", t("Undo"), t("Take this change back"), async () => {
            const r = await mod.undoActivity(e.id);
            if (!r.undone) throw new Error(t(NOT_UNDONE[r.code] || NOT_UNDONE.gone));
          })) : null));
      }
      const box = h("details", { open: openSteps.has(c.name) || undefined }, h("summary", t("Latest steps ({n})", { n: steps.length })), list);
      box.addEventListener("toggle", () => (box.open ? openSteps.add(c.name) : openSteps.delete(c.name)));
      card.append(box);
    }

    card.append(h("div.of-vmem__row",
      c.blocked ? null : act(c.paused ? "play" : "pause", c.paused ? t("Continue") : t("Pause"), c.paused ? t("Let this agent work again.") : t("Stop this agent for now. Its permissions stay."), () => mod.setClientPaused(app, c.name, !c.paused)),
      act(c.blocked ? "unlock" : "slash-circle", c.blocked ? t("Unblock") : t("Block"), c.blocked ? t("Let this agent ask again for each document.") : t("Refuse this agent for every document without asking."), () => mod.setClientBlocked(app, c.name, !c.blocked)),
      act("trash", t("Forget"), t("Forget this agent and all its permissions: it is disconnected and asks again next time."), () => mod.forgetClient(app, c.name))));
    return card;
  }
  const openSteps = new Set();

  /** Paints again after a change, at most twice a second and never under an open choice of the person. */
  let timer = null;
  function later() {
    timer ||= setTimeout(() => {
      timer = null;
      if (!el.isConnected) return;
      if (el.contains(document.activeElement) && document.activeElement.matches("select, input, sl-input")) later();
      else render().catch(fail);
    }, 500);
  }

  /** Sets a profile. The two free ones say what they mean and need a time and a confirmation. */
  async function choose(mod, c, profile, until = 0) {
    if (!WARNING[profile]) return mod.setProfile(app, c.name, profile);
    const time = h("select.of-select", { "aria-label": t("How long") }, ...TIMES.map(([v, l]) => h("option", { value: v }, t(l))));
    const left = until > Date.now() ? until : 0;
    const label = PROFILES.find(([v]) => v === profile)[1];
    await new Promise((done) => {
      openDialog({
        title: t("“{profile}” for {name}?", { profile: t(label), name: c.name }),
        body: h("div", h("p.of-dialog__text", t(WARNING[profile], { name: c.name })), left ? h("p.of-hint", t("until {time}", { time: clock(left) })) : time),
        buttons: [
          { label: N_("Cancel"), onClick: (close) => close() },
          { label: N_("Allow"), variant: "danger", onClick: (close) => {
            mod.setProfile(app, c.name, profile, left || endOf(time.value)).catch(fail);
            close();
          } },
        ],
        width: 460,
        onClose: done,
      });
    });
  }

  async function render() {
    const mod = await load();
    off ||= mod.onMcpChange(later);
    const desktop = mod.mcpAvailable();
    const status = desktop ? await mod.mcpStatus() : null;
    const running = !!status && mod.mcpRunning();
    empty(el);

    const sw = h("sl-switch", { size: "small", disabled: !desktop }, t("Run the MCP server"));
    sw.checked = running;
    sw.addEventListener("sl-change", () => (sw.checked ? mod.startMcp(app) : mod.stopMcp(app)).then(render, (e) => (fail(e), render())));
    el.append(h("div.of-vcard", h("strong", t("MCP server")),
      h("p.of-hint", t("Lets coding agents such as Claude Code, Cursor or Codex work in your open documents, in every studio. Only programs on this computer can connect, and only with your secret token. OpenFini asks you before an agent uses a document. Every change is one undo step.")),
      !desktop ? h("p.of-hint", t("Not available in the browser: a web page cannot open a port. Use the OpenFini desktop app, or run “ofini mcp --file work.ofini” in a terminal on a saved file.")) : sw,
      running ? h("p", { role: "status" }, t("Running at {url}", { url: status.url })) : null));
    if (!desktop) return;
    const token = mod.mcpToken();

    // agents: who is connected, what it may do, what it did
    const clients = mod.mcpClients();
    const activity = mod.mcpActivity();
    if (clients.length) for (const c of clients) el.append(agentCard(mod, c, activity.filter((e) => e.agent === c.name)));
    else el.append(h("div.of-vcard", h("strong", t("Agents")), h("p.of-hint", t("No agent has connected yet. When one wants to use a document, OpenFini asks you whether it may read it, or read and change it."))));

    // configurations
    if (running && token) {
      const cfg = mod.clientConfigs(status, token);
      el.append(h("p.of-hint", t("Set up an agent: copy one of these into it. The ones through ofini need the ofini command (docs/cli.md) and read the address and token from the app, so they keep working after a new token.")),
        copyRow(t("Claude Code (through ofini)"), cfg.claudeCodeStdio), copyRow(t("Claude Code (HTTP)"), cfg.claudeCode), copyRow(t("Codex (~/.codex/config.toml, through ofini)"), cfg.codex), copyRow(t("Cursor (.cursor/mcp.json)"), cfg.cursor), copyRow(t("VS Code (.vscode/mcp.json)"), cfg.vscode));
    }
    // port and token
    const port = h("sl-input", { size: "small", type: "number", min: "1024", max: "65535", label: t("Port"), "help-text": t("Empty: a random free port, chosen once and then kept."), value: status?.port ? String(status.port) : "" });
    port.addEventListener("sl-change", () => {
      const v = Number(port.value);
      if (port.value && !(v >= 1024 && v <= 65535)) return fail(new Error(t("Choose a port from 1024 to 65535.")));
      mod.setPort(app, port.value ? v : null).then(render, fail);
    });
    const shown = h("code.of-mcp__token", token ? `${token.slice(0, 6)}…${token.slice(-4)}` : t("(created when the server starts)"));
    const copyTok = h("button.of-btn.of-btn--sm", { type: "button", disabled: !token }, iconEl("clipboard"), t("Copy token"));
    copyTok.addEventListener("click", async () => app.toast((await copyText(mod.mcpToken())) ? t("Copied.") : t("Could not copy."), "success", 1500));
    const rotate = h("button.of-btn.of-btn--sm", { type: "button", disabled: !token }, iconEl("arrow-repeat"), t("New token…"));
    rotate.addEventListener("click", async () => {
      if (await confirmDialog({ title: t("New token"), message: t("Clients configured with the old token stop working until you copy the new configuration into them. Continue?"), ok: t("Create new token"), danger: true })) mod.rotateToken(app).then(render, fail);
    });
    el.append(h("div.of-vcard", h("strong", t("Connection")), port, h("div.of-vmem__row", h("span", t("Token")), shown, copyTok, rotate),
      h("p.of-hint", t("Keep the token secret: it is the key to your documents. The endpoint file for “ofini mcp” holds it too and is readable by your user account only."))));

    el.append(h("p.of-hint", t("Agents read the texts in your documents; text written by other people can try to steer them. Look at what an agent changed, and undo it if needed.")));
  }

  return { el, show: () => render().catch(fail) };
}
