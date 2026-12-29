// Settings ▸ Artificial intelligence ▸ Tools: OpenFini's built-in tools, your custom tools, and MCP servers.
import { N_, tm, t as tr } from "../../i18n/index.js";
import { h, empty, uid } from "../../core/util.js";
import { vibeStore } from "../../vibe/store.js";
import { TOOL_GROUPS } from "../../vibe/tools/index.js";
import { confirmDialog } from "../dialogs.js";
import { iconEl } from "../toolbox.js";
import { createMcpSignInRow } from "./account-ui.js";

const EXAMPLE = `// args = the arguments, openfini.call(tool, args) runs any OpenFini tool
const { width = 1080, height = 1080 } = args;
await openfini.call("new_document", { name: "Square post", width, height, studio: "vector" });
const bg = await openfini.call("add_shape", { type: "rect", x: 0, y: 0, w: width, h: height, fill: { type: "linear", angle: 135, stops: [{ color: "#7c6df2" }, { color: "#38bdf8" }] } });
return { background: bg.id };`;

export function createToolsPanel(vs) {
  const { app, session } = vs;
  const el = h("div.of-vtools");

  async function render() {
    empty(el);
    const s = vibeStore.settings;
    const all = await session.toolList().catch(() => []);
    const names = new Set(all.map((t) => t.name));
    // ---- built-in tools
    const builtin = h("div.of-vcard", h("div.of-vcard__head", h("strong", `${tr("OpenFini tools")} (${[...names].filter((n) => Object.values(TOOL_GROUPS).flat().includes(n)).length})`)), h("p.of-hint", tr("Everything the assistant can do inside your studios. Turn off what you do not want it to touch.")), h("p.of-hint", tr("A small job starts with the most used tools of the open studio; the assistant looks up the others when it needs them. “Always” sends a group with every request, which makes free and local models slower.")));
    for (const [group, list] of Object.entries(TOOL_GROUPS)) {
      const off = list.every((n) => s.disabledTools.includes(n));
      const how = h("select.of-vfield__in", { "aria-label": tr("{group}: when the assistant gets these tools", { group: tr(group) }) },
        ...[["auto", N_("When needed")], ["always", N_("Always")], ["off", N_("Off")]].map(([v, label]) => h("option", { value: v }, tr(label))));
      how.value = off ? "off" : (s.pinnedGroups || []).includes(group) ? "always" : "auto";
      how.addEventListener("change", async () => {
        const rest = s.disabledTools.filter((n) => !list.includes(n));
        await vibeStore.saveSettings({
          // back from Off, single tools that were switched off before are on again
          disabledTools: how.value === "off" ? [...rest, ...list] : off ? rest : s.disabledTools,
          pinnedGroups: [...(s.pinnedGroups || []).filter((g) => g !== group), ...(how.value === "always" ? [group] : [])],
        });
        render();
      });
      const det = h("details.of-vgroup", h("summary", `${tr(group)} (${list.length})`));
      for (const n of list) {
        const t = all.find((x) => x.name === n) || { name: n, description: "" };
        const sw = h("sl-switch", { size: "small", "aria-label": n });
        sw.checked = !s.disabledTools.includes(n);
        sw.addEventListener("sl-change", () => vibeStore.saveSettings({ disabledTools: sw.checked ? s.disabledTools.filter((x) => x !== n) : [...s.disabledTools, n] }));
        det.append(h("div.of-vtool", h("div", h("code", n), h("small", (t.description || "").split(". ")[0].slice(0, 110))), sw));
      }
      builtin.append(h("div.of-vgrouprow", det, how));
    }
    const along = h("sl-switch", { size: "small" }, tr("Send along what is open"));
    along.checked = s.sendOpen !== false;
    along.addEventListener("sl-change", () => vibeStore.saveSettings({ sendOpen: along.checked }));
    el.append(h("div.of-vcard", along, h("p.of-hint", tr("A small request takes the open page, the selection and the open comments along when it is about them, so the answer comes sooner. The chat shows what was sent. Files that usually hold keys or passwords are never sent this way."))));
    el.append(builtin);

    // ---- tools added by extensions (always ask for approval; the origin is shown)
    const extTools = app.extensions?.vibeToolInfos() || [];
    if (extTools.length) {
      const card = h("div.of-vcard", h("div.of-vcard__head", h("strong", `${tr("Extension tools")} (${extTools.length})`)), h("p.of-hint", tr("Added by installed extensions. Each one asks for your approval before it runs. Manage extensions under Studio ▸ Extensions.")));
      for (const t of extTools) {
        const sw = h("sl-switch", { size: "small", "aria-label": t.name });
        sw.checked = !s.disabledTools.includes(t.name);
        sw.addEventListener("sl-change", () => vibeStore.saveSettings({ disabledTools: sw.checked ? s.disabledTools.filter((x) => x !== t.name) : [...s.disabledTools, t.name] }));
        card.append(h("div.of-vtool", h("div", h("code", t.name), h("small", `${tr("From extension “{name}”", { name: t.extName })} (${t.ext}) — ${(t.description || "").slice(0, 90)}`)), sw));
      }
      el.append(card);
    }

    // ---- custom tools
    const custom = h("div.of-vcard", h("div.of-vcard__head", h("strong", tr("Your tools")), h("button.of-btn", { type: "button", onclick: () => editTool(null) }, iconEl("plus-lg"), tr("New tool"))), h("p.of-hint", tr("Small JavaScript functions that can call OpenFini's tools. They run in a sandbox and ask before each run. Vibe can also write them for you.")));
    for (const t of vibeStore.customTools) {
      const sw = h("sl-switch", { size: "small" });
      sw.checked = t.enabled !== false;
      sw.addEventListener("sl-change", () => vibeStore.saveCustomTools(vibeStore.customTools.map((x) => (x.name === t.name ? { ...x, enabled: sw.checked } : x))));
      custom.append(h("div.of-vtool", h("div", h("code", t.name), h("small", t.description)), h("div.of-vrow", h("button.of-btn", { type: "button", onclick: () => editTool(t) }, tr("Edit")), sw)));
    }
    if (!vibeStore.customTools.length) custom.append(h("div.of-empty", tr("No custom tools yet.")));
    el.append(custom);

    // ---- MCP
    const mcp = h("div.of-vcard", h("div.of-vcard__head", h("strong", tr("MCP servers")), h("button.of-btn", { type: "button", onclick: () => editMcp(null) }, iconEl("plus-lg"), tr("Add"))), h("p.of-hint", tr("Connect any Model Context Protocol server that speaks HTTP: its tools appear next to OpenFini's. Programs that run locally (such as REA) connect through the bundled gateway — see below.")));
    for (const srv of vibeStore.mcpServers) {
      const sw = h("sl-switch", { size: "small" });
      sw.checked = srv.enabled !== false;
      sw.addEventListener("sl-change", () => vibeStore.saveMcp(vibeStore.mcpServers.map((x) => (x.id === srv.id ? { ...x, enabled: sw.checked } : x))));
      const status = h("small", srv.url);
      mcp.append(h("div.of-vtool", h("div", h("strong", srv.name), status), h("div.of-vrow", h("button.of-btn", { type: "button", onclick: async () => { status.textContent = tr("Connecting…"); try { const t = await session.mcpStatus(srv); status.textContent = `${tr("{n, plural, one {# tool} other {# tools}}", { n: t.length })}: ${t.slice(0, 4).map((x) => x.name).join(", ")}${t.length > 4 ? "…" : ""}`; } catch (e) { status.textContent = e.status === 401 ? tr("This server asks for a sign-in: use Sign in.") : tm(e.message); const nt = await import("../node-tools.js"); if (/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(srv.url || "") && nt.looksUnreachable(e)) status.append(" ", h("button.of-btn", { type: "button", onclick: () => nt.nodeToolDialog(app, "mcp-gateway") }, tr("How to start the gateway"))); } } }, tr("Test")), h("button.of-btn", { type: "button", onclick: () => editMcp(srv) }, tr("Edit")), createMcpSignInRow(vs, srv, status, render), sw)));
    }
    if (!vibeStore.mcpServers.length) mcp.append(h("div.of-empty", tr("No MCP servers connected.")));
    mcp.append(h("details.of-vgroup", h("summary", tr("Connect a local program (stdio) — for example REA")), h("div.of-vhow", h("p", tr("Browsers cannot start programs. The gateway in this repository starts any stdio MCP server and exposes it on 127.0.0.1:")), h("pre", "npm run mcp:gateway -- --port 3939 -- node _vendor/rea/scripts/rea.mjs"), h("p", tr("Then add the server here with the URL {url}. The gateway only listens on your own machine and only allows this app's origin.", { url: "http://127.0.0.1:3939/mcp" })))));
    el.append(mcp);
  }

  function editTool(t) {
    const name = h("input.of-vfield__in", { value: t?.name || "", placeholder: "snake_case_name", spellcheck: false });
    const desc = h("input.of-vfield__in", { value: t?.description || "", placeholder: tr("What it does and when to use it") });
    const schema = h("textarea.of-vfield__in.mono", { rows: 4, spellcheck: false }, JSON.stringify(t?.inputSchema || { type: "object", properties: { width: { type: "number" }, height: { type: "number" } } }, null, 2));
    const code = h("textarea.of-vfield__in.mono", { rows: 12, spellcheck: false }, t?.code || EXAMPLE);
    const err = h("div.of-vstatus.bad");
    for (const i of [name, desc, schema, code]) i.addEventListener("keydown", (e) => e.stopPropagation());
    const save = async () => {
      try {
        if (!/^[a-z][a-z0-9_]{2,40}$/.test(name.value)) throw new Error("The name must be snake_case (3–41 letters, digits, underscores).");
        const inputSchema = JSON.parse(schema.value);
        const rec = { name: name.value, description: desc.value, inputSchema, code: code.value, enabled: t?.enabled !== false };
        await vibeStore.saveCustomTools([...vibeStore.customTools.filter((x) => x.name !== (t?.name || rec.name) && x.name !== rec.name), rec]);
        render();
      } catch (e) {
        err.textContent = tm(e.message);
      }
    };
    el.replaceChildren(h("div.of-vform", h("strong", t ? tr("Edit tool") : tr("New tool")), h("label.of-vfield", h("span", tr("Name")), name), h("label.of-vfield", h("span", tr("Description")), desc), h("label.of-vfield", h("span", tr("Arguments (JSON Schema)")), schema), h("label.of-vfield", h("span", tr("Code (async function body)")), code), err, h("div.of-vrow", h("button.of-btn.of-btn--primary", { type: "button", onclick: save }, tr("Save")), h("button.of-btn", { type: "button", onclick: render }, tr("Cancel")), t ? h("button.of-btn", { type: "button", onclick: async () => { if (await confirmDialog({ title: "Delete tool", message: tr("Delete “{name}”?", { name: t.name }), ok: tr("Delete"), danger: true })) { await vibeStore.saveCustomTools(vibeStore.customTools.filter((x) => x.name !== t.name)); render(); } } }, tr("Delete")) : null)));
  }

  function editMcp(srv) {
    const name = h("input.of-vfield__in", { value: srv?.name || "", placeholder: "e.g. REA" });
    const url = h("input.of-vfield__in", { value: srv?.url || "", placeholder: tr("https://…/mcp or http://127.0.0.1:3939/mcp"), spellcheck: false });
    const auth = h("input.of-vfield__in", { type: "password", value: (srv?.headers?.Authorization || "").replace(/^Bearer /, ""), placeholder: tr("Optional bearer token"), autocomplete: "off" });
    for (const i of [name, url, auth]) i.addEventListener("keydown", (e) => e.stopPropagation());
    const status = h("div.of-vstatus");
    const rec = () => ({ id: srv?.id || uid("mcp"), name: name.value.trim() || "MCP server", url: url.value.trim(), headers: auth.value ? { Authorization: `Bearer ${auth.value.trim()}` } : {}, enabled: srv?.enabled !== false });
    el.replaceChildren(h("div.of-vform", h("strong", srv ? tr("Edit MCP server") : tr("Add MCP server")), h("label.of-vfield", h("span", tr("Name")), name), h("label.of-vfield", h("span", tr("URL (Streamable HTTP)")), url), h("label.of-vfield", h("span", tr("Token")), auth), status, h("div.of-vrow", h("button.of-btn.of-btn--primary", { type: "button", onclick: async () => {
      const r = rec();
      if (!/^https?:\/\//.test(r.url)) return (status.textContent = tr("Enter a full URL starting with http:// or https://"));
      status.textContent = tr("Connecting…");
      try {
        const tools = await session.mcpStatus(r);
        await vibeStore.saveMcp([...vibeStore.mcpServers.filter((x) => x.id !== r.id), r]);
        app.toast(tr("Connected to {name}: {n, plural, one {# tool} other {# tools}}.", { name: r.name, n: tools.length }), "success", 2400);
        render();
      } catch (e) {
        status.textContent = `${tm(e.message)} ${tr("(saved anyway so you can fix the URL later)")}`;
        await vibeStore.saveMcp([...vibeStore.mcpServers.filter((x) => x.id !== r.id), r]);
      }
    } }, tr("Save and test")), h("button.of-btn", { type: "button", onclick: render }, tr("Cancel")), srv ? h("button.of-btn", { type: "button", onclick: async () => { await vibeStore.saveMcp(vibeStore.mcpServers.filter((x) => x.id !== srv.id)); render(); } }, tr("Remove")) : null)));
  }

  vibeStore.on("change", (g) => ["settings", "tools", "mcp"].includes(g) && el.isConnected && !el.querySelector(".of-vform") && render());
  render();
  return { el, show: render };
}
