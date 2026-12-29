// Settings ▸ Artificial intelligence ▸ Models: connections to AI providers (OpenRouter, OpenAI, Anthropic, DeepSeek, xAI, Gemini, Groq,
// Ollama and any OpenAI-compatible endpoint), keys, default models and the key vault.
import { h, empty } from "../../core/util.js";
import { vibeStore } from "../../vibe/store.js";
import { PROVIDER_PRESETS, createPkce, openRouterAuthUrl, isHttpUrl, badBaseUrlMessage, resetLocalBackoff } from "../../ai/index.js";
import { promptDialog, confirmDialog } from "../dialogs.js";
import { platform } from "../../platform/index.js";
import { iconEl } from "../toolbox.js";
import { t } from "../../i18n/index.js";
import { createRoutesCard, createHealthRow } from "./panel-routes.js";
import { createOllamaTools } from "./ollama-ui.js";

const mask = (k) => (k ? `${k.slice(0, 4)}…${k.slice(-3)}` : "no key");

export function createModelsPanel(vs) {
  const { app, session } = vs;
  const el = h("div.of-vmodels");

  // models OpenFini downloads and runs itself have a page of their own
  const toLocal = () => import("./settings-ai.js").then((m) => m.openLocalModels(app));

  function field(label, control, hint) {
    return h("label.of-vfield", h("span", label), control, hint ? h("small", hint) : null);
  }

  function accountForm(existing) {
    const f = h("div");
    import("./account-ui.js").then((m) => f.replaceChildren(m.createAccountForm(vs, existing, render)));
    return f;
  }

  function form(existing) {
    if (existing?.preset === "openai-account") return accountForm(existing);
    const preset0 = PROVIDER_PRESETS.find((p) => p.id === (existing?.preset || "openrouter"));
    const presetSel = h("select.of-vfield__in", PROVIDER_PRESETS.map((p) => h("option", { value: p.id, selected: p.id === preset0.id }, p.label)));
    const label = h("input.of-vfield__in", { value: existing?.label || preset0.label, spellcheck: false });
    const url = h("input.of-vfield__in", { value: existing?.baseUrl || preset0.baseUrl, spellcheck: false, placeholder: "https://…/v1" });
    const key = h("input.of-vfield__in", { type: "password", value: existing ? vibeStore.getKey(existing.id) : "", placeholder: preset0.needsKey === false ? "Not needed" : "Paste your API key", autocomplete: "off", spellcheck: false });
    // custom endpoints: choose the API dialect and send extra headers (gateways, company proxies, local servers)
    const kindSel = h("select.of-vfield__in", h("option", { value: "openai", selected: (existing?.kind || preset0.kind) === "openai" }, "OpenAI-compatible (Chat Completions)"), h("option", { value: "anthropic", selected: (existing?.kind || preset0.kind) === "anthropic" }, "Anthropic-compatible (Messages)"));
    const headersIn = h("textarea.of-vfield__in", { rows: 3, spellcheck: false, placeholder: "X-Org-Id: my-team\nx-api-version: 2" });
    headersIn.value = Object.entries(existing?.headers || {}).map(([k, v]) => `${k}: ${v}`).join("\n");
    headersIn.addEventListener("keydown", (e) => e.stopPropagation());
    const parseHeaders = () => {
      const out = {};
      for (const line of headersIn.value.split("\n")) {
        const m = line.match(/^\s*([A-Za-z0-9-]+)\s*:\s*(.+?)\s*$/);
        if (m && !/^(host|content-length|connection)$/i.test(m[1])) out[m[1]] = m[2];
      }
      return out;
    };
    const kindRow = field("API type", kindSel, "How the server expects requests.");
    const customRows = h("div", kindRow, field("Extra headers", headersIn, "One per line, Name: value (for OpenAI: OpenAI-Organization and OpenAI-Project, both optional). Stored with the connection; do not put secrets here: use the key field."));
    const keyLink = h("a.of-vlink", { href: "#" }, "Get a key");
    const status = h("div.of-vstatus");
    const onPreset = () => {
      const p = PROVIDER_PRESETS.find((x) => x.id === presetSel.value);
      if (p.id === "openai-account" && !existing) return el.replaceChildren(accountForm(null));
      if (!existing) {
        label.value = p.label;
        url.value = p.baseUrl;
      }
      key.placeholder = p.needsKey === false ? "Not needed" : "Paste your API key";
      keyLink.style.display = p.keyUrl ? "" : "none";
      keyLink.onclick = (e) => {
        e.preventDefault();
        import("../links.js").then((m) => m.openLink(p.keyUrl));
      };
      note.textContent = p.note || "";
      customRows.style.display = p.id === "custom" || p.id === "openai" ? "" : "none";
      kindRow.style.display = p.id === "custom" ? "" : "none";
    };
    const note = h("p.of-hint", preset0.note || "");
    presetSel.addEventListener("change", onPreset);
    const save = async () => {
      const p = PROVIDER_PRESETS.find((x) => x.id === presetSel.value);
      if (!isHttpUrl(url.value)) throw new Error(badBaseUrlMessage(url.value.trim()));
      const rec = await vibeStore.saveProvider({ id: existing?.id, preset: p.id, label: label.value.trim() || p.label, kind: p.id === "custom" ? kindSel.value : p.kind, headers: p.id === "custom" || p.id === "openai" ? parseHeaders() : (existing?.headers || {}), baseUrl: url.value.trim().replace(/\/+$/, ""), apiKey: key.value.trim() });
      return rec;
    };
    const test = h("button.of-btn", { type: "button" }, "Save and test");
    test.addEventListener("click", async () => {
      status.replaceChildren(h("sl-spinner"), " Connecting…");
      try {
        const rec = await save();
        resetLocalBackoff(); // an explicit test always asks the server again
        const prov = await session.providerFor(rec.id);
        const models = await prov.listModels();
        status.replaceChildren(iconEl("check-circle-fill"), ` Connected — ${models.length} model${models.length === 1 ? "" : "s"} available.`);
        status.className = "of-vstatus ok";
        if (!vibeStore.settings.model || !vibeStore.settings.activeProvider) {
          const pick = (PROVIDER_PRESETS.find((x) => x.id === rec.preset)?.models || [])[0] || models[0]?.id || "";
          await vibeStore.saveSettings({ activeProvider: rec.id, model: pick });
        }
      } catch (err) {
        status.replaceChildren(iconEl("exclamation-triangle-fill"), ` ${err.message}`);
        status.className = "of-vstatus bad";
      }
    });
    // Ollama: detect, test with a verdict, per-OS fix, models with capabilities, pull
    const ollamaBox = h("div");
    const ollamaFor = (id) => {
      empty(ollamaBox);
      if (id !== "ollama" && id !== "ollama-cloud") return;
      ollamaBox.append(createOllamaTools({ getBase: () => url.value.trim(), setBase: (v) => (url.value = v), getKey: () => key.value.trim(), cloud: id === "ollama-cloud" }).el);
    };
    presetSel.addEventListener("change", () => ollamaFor(presetSel.value));
    ollamaFor(preset0.id);
    const rows = [field("Provider", presetSel), field("Name", label), field("Base URL", url, "OpenAI-compatible servers: the URL that ends in /v1. Ollama: the server address, e.g. http://127.0.0.1:11434."), customRows, field("API key", key, "Stored on this device only. Sent only to the base URL above."), h("div.of-vrow", keyLink), note];
    if (preset0.id === "openrouter" || !existing) {
      if (!platform.isDesktop) {
        rows.push(h("button.of-btn", { type: "button", onclick: async () => {
          if (!app.network.allowed("oauth")) return app.toast(app.network.message("oauth"), "warning", 5000);
          const pk = await createPkce();
          const { savePending, pendingStores } = await import("../../vibe/oauth-pending.js");
          try {
            await savePending("vibe.pkce", pk, pendingStores());
          } catch {
            return app.toast(t("This browser blocks the storage the sign-in needs during the redirect. Allow site data for OpenFini or use the desktop app."), "warning", 6000);
          }
          location.href = openRouterAuthUrl({ callbackUrl: `${location.origin}${location.pathname}?vibe_oauth=openrouter`, challenge: pk.challenge });
        } }, iconEl("box-arrow-in-right"), "Sign in with OpenRouter"));
      }
    }
    rows.push(ollamaBox, h("div.of-vrow", test, h("button.of-btn", { type: "button", onclick: render }, "Close")), status);
    onPreset();
    return h("div.of-vform", ...rows);
  }

  /** File picker for an opencode.json(c); proposes connections without reading any key (ai/providers/opencode.js). */
  function importOpenCode() {
    const input = h("input", { type: "file", accept: ".json,.jsonc,application/json", hidden: true });
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      try {
        const { parseOpenCodeConfig } = await import("../../ai/providers/opencode.js");
        const r = parseOpenCodeConfig(await file.text());
        const fresh = r.connections.filter((c) => !vibeStore.providers.some((p) => p.baseUrl === c.baseUrl));
        if (!fresh.length) return app.toast(r.connections.length ? "These connections already exist." : `No importable providers found.${r.warnings[0] ? ` ${r.warnings[0]}` : ""}`, "warning", 6000);
        const msg = `Create ${fresh.length} connection(s): ${fresh.map((c) => c.label).join(", ")}?\n\nNo keys are imported. Open each connection afterwards and paste its API key.${r.warnings.length ? `\n\nNotes:\n- ${r.warnings.slice(0, 5).join("\n- ")}` : ""}`;
        if (!(await confirmDialog({ title: "Import from opencode.json", message: msg, ok: "Create" }))) return;
        for (const c of fresh) await vibeStore.saveProvider({ preset: c.preset, label: c.label, kind: c.kind, baseUrl: c.baseUrl, headers: c.headers });
        app.toast(`Created ${fresh.length} connection(s). Add the API keys with Edit.`, "success", 5000);
        render();
      } catch (e) {
        app.toast(`Could not import: ${e.message}`, "danger", 6000);
      }
    });
    document.body.append(input);
    input.click();
  }

  async function render() {
    empty(el);
    const s = vibeStore.settings;
    el.append(h("p.of-vlead", "Use your own accounts: nothing is routed through OpenFini servers (there are none). Pick any provider — you are never locked in."));
    if (vibeStore.locked) {
      el.append(h("div.of-vcard", h("strong", "API keys are locked"), h("p.of-hint", "You protected your keys with a passphrase."), h("button.of-btn.of-btn--primary", { type: "button", onclick: async () => {
        const p = await promptDialog({ title: "Unlock API keys", label: "Passphrase", type: "password", ok: "Unlock" });
        if (!p) return;
        try {
          await vibeStore.unlock(p);
          render();
        } catch {
          app.toast("That passphrase did not unlock the keys.", "danger", 2400);
        }
      } }, "Unlock")));
    }
    el.append(h("div.of-vcard", h("div.of-vcard__head", h("strong", t("Private AI on this device")), h("button.of-btn", { type: "button", onclick: toLocal }, t("Open"))), h("p.of-hint", t("Runs on your own computer: free, without an account, also offline. Your chats are not sent to any AI provider."))));
    const list = h("div.of-vcard");
    list.append(h("div.of-vcard__head", h("strong", "Connections"), h("div.of-vrow", h("button.of-btn", { type: "button", title: "Create connections from an OpenCode config file (keys are never read)", onclick: importOpenCode }, iconEl("box-arrow-in-down"), "Import opencode.json"), h("button.of-btn", { type: "button", onclick: () => el.replaceChildren(form(null)) }, iconEl("plus-lg"), "Add"))));
    list.append(h("div.of-vconn", h("div", h("strong", "Demo (offline)"), h("small", "Built-in scripted assistant — no key, no network")), h("button.of-btn", { type: "button", onclick: () => vibeStore.saveSettings({ activeProvider: null, model: "demo" }) }, s.activeProvider ? "Use" : "Active")));
    for (const p of vibeStore.providers) {
      if (p.preset === "openfini-local") {
        list.append(h("div.of-vconn", h("div", h("strong", t(p.label)), h("small", t("Runs on this computer — no key, no network"))), h("button.of-btn", { type: "button", onclick: toLocal }, t("Models"))));
        continue;
      }
      list.append(h("div.of-vconn", h("div", h("strong", p.label), h("small", p.preset === "openai-account" ? `${p.baseUrl} · ${(JSON.parse(vibeStore.getKey(p.id) || "{}").email) || "signed in"}` : `${p.baseUrl} · ${mask(vibeStore.getKey(p.id))}`), createHealthRow(vs, p)), h("div.of-vrow", h("button.of-btn", { type: "button", onclick: () => el.replaceChildren(form(p)) }, "Edit"), h("button.of-btn", { type: "button", onclick: async () => { if (await confirmDialog({ title: "Remove connection", message: `Remove “${p.label}” and its key from this device?`, ok: "Remove", danger: true })) { await vibeStore.removeProvider(p.id); render(); } } }, "Remove"))));
    }
    el.append(list);
    el.append(createRoutesCard(vs));

    // default models
    const provSel = (value, onChange, none) => {
      const sel = h("select.of-vfield__in", h("option", { value: "" }, none), vibeStore.providers.map((p) => h("option", { value: p.id, selected: p.id === value }, p.label)));
      sel.addEventListener("change", () => onChange(sel.value || null));
      return sel;
    };
    const text = (value, onChange, ph) => {
      const i = h("input.of-vfield__in", { value: value || "", placeholder: ph, spellcheck: false });
      i.addEventListener("change", () => onChange(i.value.trim()));
      i.addEventListener("keydown", (e) => e.stopPropagation());
      return i;
    };
    el.append(h("div.of-vcard", h("strong", "Image generation"), h("p.of-hint", "Used by the generate_image and edit_image tools (OpenAI image models, OpenRouter image models, …)."), field("Provider", provSel(s.imageProvider, (v) => vibeStore.saveSettings({ imageProvider: v }), "Off")), field("Model", text(s.imageModel, (v) => vibeStore.saveSettings({ imageModel: v }), "e.g. gpt-image-1"))));
    el.append(h("div.of-vcard", h("strong", "Knowledge search (optional)"), h("p.of-hint", "Without an embedding model, knowledge search uses keyword ranking on your device. With one, it also uses semantic search."), field("Provider", provSel(s.embedProvider, (v) => vibeStore.saveSettings({ embedProvider: v }), "Keywords only")), field("Model", text(s.embedModel, (v) => vibeStore.saveSettings({ embedModel: v }), "e.g. text-embedding-3-small"))));

    const instr = h("textarea.of-vfield__in", { rows: 3, placeholder: "e.g. Always use our brand colors. Answer in German.", spellcheck: true });
    instr.value = s.extraInstructions || "";
    instr.addEventListener("change", () => vibeStore.saveSettings({ extraInstructions: instr.value.trim() }));
    instr.addEventListener("keydown", (e) => e.stopPropagation());
    const steps = h("input.of-vfield__in", { type: "number", min: 0, max: 5000, value: s.runSteps ?? "", placeholder: t("Automatic") });
    steps.addEventListener("change", () => vibeStore.saveSettings({ runSteps: steps.value.trim() === "" ? null : Math.max(0, Math.min(5000, Math.round(Number(steps.value)) || 0)) }));
    steps.addEventListener("keydown", (e) => e.stopPropagation());
    const shots = h("input", { type: "checkbox", checked: s.sendScreenshots !== false });
    shots.addEventListener("change", () => vibeStore.saveSettings({ sendScreenshots: shots.checked }));
    el.append(h("div.of-vcard", h("strong", "Assistant behavior"), h("p.of-hint", "Applies to every chat and to right-click AI actions."), field("Standing instructions", instr, "Added to every request."), field(t("Steps in one run"), steps, t("Empty: Vibe chooses by how independently it works. 0: no limit. When a limit is reached, the run pauses and you can continue it.")), h("label.of-vrow", shots, h("span", "Let the assistant look at screenshots of my pages (sent to the provider)"))));

    // engine: concurrent chats, sub-agents, skills (vibe/hub.js, vibe/agents.js)
    const num = (key, min, max, def) => {
      const i = h("input.of-vfield__in", { type: "number", min, max, value: String(s[key] ?? def) });
      i.addEventListener("change", () => vibeStore.saveSettings({ [key]: Math.max(min, Math.min(max, Math.round(Number(i.value)) || def)) }));
      i.addEventListener("keydown", (e) => e.stopPropagation());
      return i;
    };
    const check = (key, label) => {
      const c = h("input", { type: "checkbox", checked: s[key] !== false });
      c.addEventListener("change", () => vibeStore.saveSettings({ [key]: c.checked }));
      return h("label.of-vrow", c, h("span", label));
    };
    const usage = [...(vs.hub?.sessions.values() || [])].filter((x) => x.usage.input || x.usage.output);
    el.append(h("div.of-vcard", h("strong", "Engine"), h("p.of-hint", "Several chats can run at the same time, each can start sub-agents for parallel parts of a job. Edits to the same document are queued so they never interleave inside one step."),
      field("Chats running at the same time", num("maxChats", 1, 8, 4)),
      field("Sub-agents running at once per chat", num("maxAgents", 1, 6, 3), "More are queued."),
      field("Sub-agent model", text(s.agentModel, (v) => vibeStore.saveSettings({ agentModel: v }), "Same as the chat"), "A cheaper or faster model id on the chat's provider, e.g. gpt-4o-mini."),
      field("Steps per sub-agent", num("agentSteps", 1, 400, 40)),
      field("Sub-agent budget per request (steps)", num("agentBudgetSteps", 4, 5000, 400), "All sub-agents of one request share it; they are stopped when it is spent."),
      check("enforceSkillTools", "Enforce tool restrictions of skills that ask for it (enforce-tools)"),
      check("suggestSkills", "Suggest a matching skill while I type"),
      (() => {
        const c = h("input", { type: "checkbox", checked: s.compactTools === true });
        c.addEventListener("change", () => vibeStore.saveSettings({ compactTools: c.checked }));
        return h("label.of-vrow", c, h("span", "Compact tool list: send only the tools for what is open; the assistant looks up the others when it needs them (fewer tokens per request)"));
      })(),
      usage.length ? h("p.of-hint", `Tokens this session: ${usage.map((x) => `${x.chat.title.slice(0, 24)}: ${(x.usage.input + x.usage.output).toLocaleString("en-US")}`).join(" · ")}`) : null,
      h("button.of-btn", { type: "button", onclick: () => app.toast(`Stopped ${vs.hub?.stopAll() || 0} AI task(s).`, "primary", 1500) }, iconEl("stop-fill"), "Stop all AI tasks"),
    ));

    const vault = h("div.of-vcard", h("strong", "Key protection"), h("p.of-hint", vibeStore.settings.vault ? "Your keys are encrypted with your passphrase (AES-GCM). You unlock them once per session." : "Keys are stored unencrypted in this browser's or app's private storage. Add a passphrase to encrypt them."), h("button.of-btn", { type: "button", onclick: async () => {
      if (vibeStore.settings.vault) {
        if (await confirmDialog({ title: "Remove passphrase", message: "Store the keys without a passphrase again?", ok: "Remove" })) await vibeStore.setVault("");
      } else {
        const p = await promptDialog({ title: "Protect keys", label: "New passphrase (you cannot recover it)", type: "password", ok: "Protect" });
        if (p) await vibeStore.setVault(p);
      }
      render();
    } }, vibeStore.settings.vault ? "Remove passphrase" : "Set a passphrase…"));
    el.append(vault);
  }

  vibeStore.on("change", (g) => (g === "providers" || g === "settings") && el.isConnected && !el.querySelector(".of-vform") && render());
  render();
  return { el, show: render };
}
