// Settings ▸ Artificial intelligence ▸ MCP server (docs/mcp-server.md): who works in OpenFini from outside and what it
// may do. Turns the server on or off (desktop app only, off by default); one card per agent with its permission
// profile, its documents, what it did last (with undo) and pause, block, forget. "Connect an agent" makes a connection
// with a token of its own and shows the setup to copy once; the app keeps only the hash of the token. The server itself is mcp/host.js (loaded here on first use) and
// src-tauri/src/mcp_server.rs.
import { h, empty } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { copyText } from "./tool-cards.js";
import { checkCard } from "./native-help.js";
import { confirmDialog, openDialog } from "../dialogs.js";

const PROFILES = [
  ["look", N_("Look only"), N_("Reads the documents below and takes pictures. Changes nothing.")],
  ["work", N_("Work with me"), N_("Changes the documents you allowed. Asks you before it saves files, uses the internet or sends something.")],
  ["docs", N_("Free in chosen documents"), N_("As “Work with me”, but it also exports files and takes steps without undo in the documents you allowed, without asking.")],
  ["free", N_("Free"), N_("Reads and changes every open document, except those you denied. It still asks before it sends, publishes or uses the internet.")],
];
const WARNING = {
  docs: N_("Until the time is over, “{name}” saves files and takes steps that cannot be undone in the documents you allowed, without asking you. Text inside a document can try to steer an agent."),
  free: N_("Until the time is over, “{name}” reads and changes everything that is open in OpenFini, including documents you open later, without asking you. In a folder on your computer it changes the files themselves. Text inside a document can try to steer an agent. Close documents it should not see."),
};
const NOT_UNDONE = {
  gone: N_("This change was undone already, or it is too old."),
  later: N_("Something was changed after this step. Undo that first with Edit ▸ Undo."),
  closed: N_("The document is closed."),
};
const TIMES = [["hour", N_("For one hour")], ["today", N_("Until midnight")]];
const endOf = (time) => (time === "today" ? new Date().setHours(24, 0, 0, 0) : Date.now() + 3600 * 1000);
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** What to copy into each program: [label, key of clientConfigs]. The first one is for everybody, the others are ways around. */
const RUN = N_("Run this in a terminal");
const PROGRAMS = {
  claude: ["Claude Code", [[RUN, "claudeCode"], [N_("Or, without the ofini command"), "claudeCodeHttp"]]],
  codex: ["Codex", [[N_("Add this to the file {file}"), "codex", "~/.codex/config.toml"]]],
  cursor: ["Cursor", [[N_("Add this to the file {file}"), "cursor", "~/.cursor/mcp.json"]]],
  vscode: ["VS Code", [[N_("Run “MCP: Open User Configuration” in VS Code and add this"), "vscode"], [N_("Token, when VS Code asks for it"), "token"]]],
  ofini: [N_("The ofini command"), [[N_("macOS and Linux: run this, then “ofini app list”"), "bash"], [N_("Windows PowerShell: run this, then “ofini app list”"), "powershell"]]],
  other: [N_("Another program"), [[N_("Address and header for its MCP settings"), "other"]]],
};
const SCOPES = [["read", N_("Read only")], ["write", N_("Read and change")], ["deny", N_("Denied")]];

export function createMcpServerPanel(vs) {
  const { app } = vs;
  const el = h("div.of-vweb");
  let M = null;
  let off = null;
  let check = null; // stays, with its result, when the page is drawn again
  const draft = { program: "claude", name: "" };
  let fresh = null; // { id, name, program, token }: the connection just made, the only place where its token is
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
    const label = nameOf(c);
    const card = h("div.of-vcard", { role: "group", "aria-label": label },
      h("div.of-vcard__head", h("strong", iconEl(c.connected ? "check-circle" : "circle"), " ", label), h("span.of-hint", { role: "status" }, status)));

    if (c.said && c.said !== c.name) card.append(h("p.of-hint", t("The program calls itself “{name}”.", { name: c.said })));
    if (c.earlier) card.append(h("p.of-hint", t("Every program you set up before this version uses this connection. Connect each one again above, then forget this one.")));

    const profile = h("select.of-select", { "aria-label": t("What {name} may do", { name: nameOf(c) }), disabled: c.blocked || undefined }, ...PROFILES.map(([v, l]) => h("option", { value: v, selected: v === c.profile || undefined }, t(l))));
    profile.addEventListener("change", () => choose(mod, c, profile.value).then(render, (e) => (fail(e), render())));
    card.append(h("div.of-vmem__row", h("span", t("It may")), profile, c.until ? h("span.of-hint", t("until {time}", { time: clock(c.until) })) : null),
      h("p.of-hint", t(PROFILES.find(([v]) => v === c.profile)[2])));
    if (c.confirm) {
      card.append(h("div.of-vmem__row", { role: "status" }, h("span", t("It connected again and works as “Work with me” until you confirm.")),
        act("check-lg", t("Confirm…"), t("Give the new connection this permission too."), () => choose(mod, c, c.profile, c.until))));
    }

    const docs = h("div.of-vmem__list", { role: "list", "aria-label": t("Documents of {name}", { name: nameOf(c) }) });
    for (const d of c.docs) {
      const sel = h("select.of-select", { "aria-label": t("Access of {name} to {document}", { name: nameOf(c), document: d.title }), disabled: c.blocked || undefined }, ...SCOPES.map(([v, l]) => h("option", { value: v, selected: v === d.scope || undefined }, t(l))));
      sel.addEventListener("change", () => mod.setDocScope(app, c.id, d.id, sel.value).then(render, fail));
      docs.append(h("div.of-vmem__item", { role: "listitem" }, iconEl("file-earmark"), h("div.of-vmem__text", h("span", d.title), h("small", d.open ? t("Open now") : t("Not open"))),
        h("div.of-vmem__acts", sel, act("x-lg", t("Revoke"), t("Forget the answer for this document: the agent asks again when it uses it."), () => mod.setDocScope(app, c.id, d.id, null)))));
    }
    if (!c.docs.length) docs.append(h("p.of-hint", c.blocked ? t("Blocked for every document.") : t("No document allowed yet. OpenFini asks you when the agent uses one.")));
    card.append(docs);

    if (steps.length) {
      const list = h("div.of-vmem__list", { role: "list", "aria-label": t("Latest steps of {name}", { name: nameOf(c) }) });
      for (const e of steps.slice(0, 20)) {
        const what = [clock(e.at), e.docTitle, e.ok ? "" : t("failed: {error}", { error: e.error || "" }), e.undone ? t("undone") : ""].filter(Boolean).join(" · ");
        list.append(h("div.of-vmem__item", { role: "listitem" }, iconEl(e.scope === "read" ? "eye" : "pencil"), h("div.of-vmem__text", h("span", e.title), h("small", what)),
          e.run && !e.undone ? h("div.of-vmem__acts", act("arrow-counterclockwise", t("Undo"), t("Take this change back"), async () => {
            const r = await mod.undoActivity(e.id);
            if (!r.undone) throw new Error(t(NOT_UNDONE[r.code] || NOT_UNDONE.gone));
          })) : null));
      }
      const box = h("details", { open: openSteps.has(c.id) || undefined }, h("summary", t("Latest steps ({n})", { n: steps.length })), list);
      box.addEventListener("toggle", () => (box.open ? openSteps.add(c.id) : openSteps.delete(c.id)));
      card.append(box);
    }

    card.append(h("div.of-vmem__row",
      c.blocked ? null : act(c.paused ? "play" : "pause", c.paused ? t("Continue") : t("Pause"), c.paused ? t("Let this agent work again.") : t("Stop this agent for now. Its permissions stay."), () => mod.setClientPaused(app, c.id, !c.paused)),
      act(c.blocked ? "unlock" : "slash-circle", c.blocked ? t("Unblock") : t("Block"), c.blocked ? t("Let this agent ask again for each document.") : t("Refuse this agent for every document without asking."), () => mod.setClientBlocked(app, c.id, !c.blocked)),
      c.earlier ? null : act("arrow-repeat", t("New setup…"), t("Make a new token for this agent and show its setup again. The old token ends; the permissions stay."), () => renew(mod, c)),
      act("trash", t("Forget"), t("End this connection and all its permissions. The agent must be set up again."), () => forget(mod, c))));
    return card;
  }
  const openSteps = new Set();
  const nameOf = (c) => (c.earlier ? t("Earlier connection") : c.name);

  async function forget(mod, c) {
    if (!(await confirmDialog({ title: t("Forget {name}?", { name: nameOf(c) }), message: t("Its token stops working at once and its permissions are deleted. To use it again, set it up again."), ok: t("Forget"), danger: true }))) return;
    if (fresh?.id === c.id) fresh = null;
    await mod.forgetClient(app, c.id);
  }
  async function renew(mod, c) {
    if (!(await confirmDialog({ title: t("New setup for {name}?", { name: c.name }), message: t("Its old token stops working at once. Copy the new setup into the program. Its permissions stay."), ok: t("Create new setup"), danger: true }))) return;
    fresh = { program: draft.program, ...(await mod.renewConnection(app, c.id)) };
  }

  const programSelect = (value, onPick) => {
    const sel = h("select.of-select", { "aria-label": t("Program") }, ...Object.entries(PROGRAMS).map(([v, [l]]) => h("option", { value: v, selected: v === value || undefined }, t(l))));
    sel.addEventListener("change", () => onPick(sel.value));
    return sel;
  };

  /** Makes a connection, or shows the setup of the one just made. */
  function connectCard(mod, status) {
    if (fresh) {
      const cfg = mod.clientConfigs(status, fresh.token);
      const done = h("button.of-btn.of-btn--sm", { type: "button" }, iconEl("check-lg"), t("Done"));
      done.addEventListener("click", () => {
        fresh = null;
        render().catch(fail);
      });
      return h("div.of-vcard", { role: "group", "aria-label": t("Setup for {name}", { name: fresh.name }) }, h("div.of-vcard__head", h("strong", t("Setup for {name}", { name: fresh.name })), done),
        h("p.of-hint", { role: "status" }, t("Copy this now: it is shown only once. It contains the secret token of this agent, so do not share it.")),
        h("div.of-vmem__row", h("span", t("Program")), programSelect(fresh.program, (v) => {
          fresh.program = v;
          render().catch(fail);
        })),
        ...PROGRAMS[fresh.program][1].map(([label, key, file]) => copyRow(t(label, { file }), cfg[key])));
    }
    const name = h("input.of-vfield__in", { type: "text", maxlength: 36, value: draft.name, placeholder: t(PROGRAMS[draft.program][0]), "aria-label": t("Name in OpenFini") });
    name.addEventListener("input", () => (draft.name = name.value));
    const make = h("button.of-btn.of-btn--sm", { type: "button" }, iconEl("plus-lg"), t("Create setup"));
    make.addEventListener("click", async () => {
      make.disabled = true;
      try {
        fresh = { program: draft.program, ...(await mod.addConnection(app, draft.name.trim() || t(PROGRAMS[draft.program][0]))) };
        draft.name = "";
        await render();
      } catch (e) {
        make.disabled = false;
        fail(e);
      }
    });
    return h("div.of-vcard", h("strong", t("Connect an agent")),
      h("p.of-hint", t("Each agent gets a connection of its own, so you can allow, pause or forget it by itself.")),
      h("div.of-vmem__row", h("span", t("Program")), programSelect(draft.program, (v) => {
        draft.program = v;
        name.placeholder = t(PROGRAMS[v][0]);
      })),
      h("div.of-vmem__row", h("span", t("Name in OpenFini")), name, make));
  }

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
    if (!WARNING[profile]) return mod.setProfile(app, c.id, profile);
    const time = h("select.of-select", { "aria-label": t("How long") }, ...TIMES.map(([v, l]) => h("option", { value: v }, t(l))));
    const left = until > Date.now() ? until : 0;
    const label = PROFILES.find(([v]) => v === profile)[1];
    await new Promise((done) => {
      openDialog({
        title: t("“{profile}” for {name}?", { profile: t(label), name: nameOf(c) }),
        body: h("div", h("p.of-dialog__text", t(WARNING[profile], { name: nameOf(c) })), left ? h("p.of-hint", t("until {time}", { time: clock(left) })) : time),
        buttons: [
          { label: N_("Cancel"), onClick: (close) => close() },
          { label: N_("Allow"), variant: "danger", onClick: (close) => {
            mod.setProfile(app, c.id, profile, left || endOf(time.value)).catch(fail);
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
      h("p.of-hint", t("Lets coding agents such as Claude Code, Cursor or Codex work in your open documents, in every studio. Only programs on this computer can connect, and only with a token you create here. OpenFini asks you before an agent uses a document. Every change is one undo step.")),
      !desktop ? h("p.of-hint", t("Not available in the browser: a web page cannot open a port. Use the OpenFini desktop app, or run “ofini mcp --file work.ofini” in a terminal on a saved file.")) : sw,
      running ? h("p", { role: "status" }, t("Running at {url}", { url: status.url })) : null));
    if (!desktop) return;
    el.append((check ||= checkCard(app)));

    if (running) el.append(connectCard(mod, status));

    // agents: who is connected, what it may do, what it did
    const clients = mod.mcpClients();
    const activity = mod.mcpActivity();
    if (clients.length) for (const c of clients) el.append(agentCard(mod, c, activity.filter((e) => e.agent === c.id)));
    else el.append(h("div.of-vcard", h("strong", t("Agents")), h("p.of-hint", t("No agent is set up yet. When one wants to use a document, OpenFini asks you whether it may read it, or read and change it."))));

    const port = h("sl-input", { size: "small", type: "number", min: "1024", max: "65535", label: t("Port"), "help-text": t("Empty: a random free port, chosen once and then kept. Programs set up with an address need the new one."), value: status?.port ? String(status.port) : "" });
    port.addEventListener("sl-change", () => {
      const v = Number(port.value);
      if (port.value && !(v >= 1024 && v <= 65535)) return fail(new Error(t("Choose a port from 1024 to 65535.")));
      mod.setPort(app, port.value ? v : null).then(render, fail);
    });
    el.append(h("div.of-vcard", h("strong", t("Connection")), port));

    el.append(h("p.of-hint", t("Agents read the texts in your documents; text written by other people can try to steer them. Look at what an agent changed, and undo it if needed.")));
  }

  return {
    el,
    show() {
      fresh = null;
      render().catch(fail);
    },
  };
}
