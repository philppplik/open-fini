// Settings ▸ Artificial intelligence ▸ MCP server (docs/mcp-server.md, task T12): turn the Proto Studio's MCP server
// on or off (desktop app only, off by default), the port, the token (show, copy, rotate), the clients the user allowed
// or denied per design (change, revoke, block a client) and ready-to-copy configurations for Claude Code, Cursor and VS Code. The server itself is
// proto/mcp-host.js (loaded here on first use) and src-tauri/src/mcp_server.rs.
import { h, empty } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { copyText } from "./tool-cards.js";
import { confirmDialog } from "../dialogs.js";

const SCOPES = [["read", N_("Read only")], ["write", N_("Read and change")], ["deny", N_("Denied")]];

export function createMcpServerPanel(vs) {
  const { app } = vs;
  const el = h("div.of-vweb");
  let M = null;
  let off = null;
  const fail = (err) => app.toast(err?.message || String(err), "danger", 6000);
  const load = async () => (M ||= await import("../../proto/mcp-host.js"));

  const copyRow = (label, text) => {
    const b = h("button.of-btn.of-btn--sm", { type: "button" }, iconEl("clipboard"), t("Copy"));
    b.addEventListener("click", async () => app.toast((await copyText(text)) ? t("Copied.") : t("Could not copy."), "success", 1500));
    return h("div.of-vcard", h("div.of-vcard__head", h("strong", label), b), h("pre.of-mcp__code", text));
  };

  async function render() {
    const mod = await load();
    off ||= mod.onMcpChange(() => el.isConnected && render());
    const desktop = mod.mcpAvailable();
    const status = desktop ? await mod.mcpStatus() : null;
    const running = !!status && mod.mcpRunning();
    empty(el);

    const sw = h("sl-switch", { size: "small", disabled: !desktop }, t("Run the MCP server"));
    sw.checked = running;
    sw.addEventListener("sl-change", () => (sw.checked ? mod.startMcp(app) : mod.stopMcp(app)).then(render, (e) => (fail(e), render())));
    el.append(h("div.of-vcard", h("strong", t("MCP server")),
      h("p.of-hint", t("Lets coding agents such as Claude Code, Cursor or VS Code read your open Proto designs (outline, layers, tokens, components, screenshots, generated code) and, if you allow it, change them. Off by default. It listens on this computer only (127.0.0.1 and ::1) and needs a secret token; each client must be allowed once per design, and stays read-only until you allow changes. Every change is one undo step and is listed in the AI log.")),
      !desktop ? h("p.of-hint", t("Not available in the browser: a web page cannot open a port. Use the OpenFini desktop app, or run “ofini mcp --file design.ofini” in a terminal on a saved design.")) : sw,
      running ? h("p", { role: "status" }, t("Running at {url}", { url: status.url })) : null));
    if (!desktop) return;

    // port and token
    const token = mod.mcpToken();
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
      h("p.of-hint", t("Keep the token secret: it is the key to your designs. The endpoint file for “ofini mcp” holds it too and is readable by your user account only."))));

    // clients and their grants per design
    const clients = mod.mcpClients();
    const list = h("div.of-vmem__list", { role: "list" });
    for (const c of clients) {
      const status = c.blocked ? t("Blocked") : c.asking ? t("Waiting for your answer") : c.connected ? t("Connected") : t("Not connected");
      const block = h("button.of-btn.of-btn--sm", { type: "button", title: c.blocked ? t("Let this client ask again for each design.") : t("Refuse this client for every design without asking.") }, iconEl(c.blocked ? "unlock" : "slash-circle"), c.blocked ? t("Unblock") : t("Block"));
      block.addEventListener("click", () => mod.setClientBlocked(app, c.name, !c.blocked).then(render, fail));
      const revoke = h("button.of-btn.of-btn--sm", { type: "button", title: t("Forget this client and all its designs: it is disconnected and asks again next time.") }, iconEl("trash"), t("Revoke all"));
      revoke.addEventListener("click", () => mod.forgetClient(app, c.name).then(render, fail));
      const designs = h("div.of-vmem__list", { role: "list", "aria-label": t("Designs of {name}", { name: c.name }) });
      for (const d of c.docs) {
        const sel = h("select.of-select", { "aria-label": t("Access of {name} to {design}", { name: c.name, design: d.title }), disabled: c.blocked || undefined }, ...SCOPES.map(([v, l]) => h("option", { value: v, selected: v === d.scope || undefined }, t(l))));
        sel.addEventListener("change", () => mod.setDocScope(app, c.name, d.id, sel.value).then(render, fail));
        const forget = h("button.of-btn.of-btn--sm", { type: "button", title: t("Forget the answer for this design: the client asks again when it uses it.") }, iconEl("x-lg"), t("Revoke"));
        forget.addEventListener("click", () => mod.setDocScope(app, c.name, d.id, null).then(render, fail));
        designs.append(h("div.of-vmem__item", { role: "listitem" }, iconEl("easel"), h("div.of-vmem__text", h("span", d.title), h("small", d.open ? t("Open") : t("Not open"))), h("div.of-vmem__acts", sel, forget)));
      }
      if (!c.docs.length) designs.append(h("p.of-hint", c.blocked ? t("Blocked for every design.") : t("No design allowed yet. The client asks when it uses a design.")));
      list.append(h("div.of-vmem__item", { role: "listitem" }, iconEl(c.connected ? "check-circle" : "circle"), h("div.of-vmem__text", h("span", c.name), h("small", status), designs), h("div.of-vmem__acts", block, revoke)));
    }
    el.append(h("div.of-vcard", h("strong", t("Clients")), clients.length ? list : h("p.of-hint", t("No client has connected yet. When a client wants to use a design, OpenFini asks you whether it may read, or read and change, that design. Each design is asked separately."))));

    // configurations
    if (running && token) {
      const cfg = mod.clientConfigs(status, token);
      el.append(h("p.of-hint", t("Copy one of these into your agent. The stdio variant needs the ofini command (docs/cli.md) and reads the address and token from the app, so it keeps working after a new token.")),
        copyRow(t("Claude Code (HTTP)"), cfg.claudeCode), copyRow(t("Claude Code (through ofini)"), cfg.claudeCodeStdio), copyRow(t("Cursor (.cursor/mcp.json)"), cfg.cursor), copyRow(t("VS Code (.vscode/mcp.json)"), cfg.vscode));
    }
    el.append(h("p.of-hint", t("Agents read layer names and texts of your designs; text written by other people can try to steer them. Review what an agent changes, and undo it with Edit ▸ Undo if needed.")));
  }

  return { el, show: () => render().catch(fail) };
}
