// What a person sees when the desktop side refused something: what, by whom, and one button that helps
// (platform/native-refusal.js knows the reasons). Also the check "Test computer use and MCP" of the settings.
//
// Public API
//   refusalCard(app, refusal) → HTMLElement      a card for a chat or a settings page
//   refusalToast(app, message) → toast | null    a raw native text as a readable message with a button (ui/shell.js)
//   sideWindowCard(app, tab) → HTMLElement       in a second window: this page is in the main window
//   checkCard(app) → HTMLElement                 the check with its result
//   runCheck(app, onRow) → rows                  { label, state: "ok" | "refused" | "skipped", detail, refusal }
// Invariants: the check asks for a session in the system dialog like everybody else, takes one small picture that goes
// nowhere, moves nothing, and ends a session or a server it started itself.
import { h, empty } from "../../core/util.js";
import { t, tm, locale } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { NativeRefusal, RAW, refusalText } from "../../platform/native-refusal.js";
import { isMainWindow, nativeCall, openInMain, showMain, technical, explainHere } from "../../platform/native-door.js";
import { computerAvailable, whileTesting } from "../../vibe/tools/computer.js";
import { normalizeComputerUse } from "../../vibe/computer-policy.js";
import { vibeStore } from "../../vibe/store.js";

const PANES = { "mac-screen": "screen", "mac-accessibility": "accessibility" };

async function fix(app, id) {
  try {
    if (id === "update") return app.run("help.checkUpdates");
    if (id === "show-main") return await showMain();
    if (PANES[id] && isMainWindow()) return await nativeCall("computer_open_settings", { pane: PANES[id] });
    const tab = id === "mcp" || id === "files" ? id : "computer";
    if (isMainWindow() || tab === "files") app.emit("dialog", { id: "preferences", section: "ai", tab });
    else await openInMain(tab);
  } catch (err) {
    app.toast(err?.message || String(err), "danger", 8000);
  }
}

export function refusalCard(app, refusal) {
  const r = refusalText(refusal);
  return h("div.of-refusal", { role: "note", "data-code": refusal.code },
    h("div.of-refusal__title", iconEl("shield-lock"), h("strong", r.title), h("span.of-refusal__by", r.by)),
    h("p", r.text),
    refusal.cmd ? h("small.of-refusal__step", t("Step: {step}", { step: refusal.cmd })) : null,
    h("div.of-vmem__row", r.fix ? h("button.of-btn.of-btn--sm", { type: "button", onclick: () => fix(app, r.fix) }, r.fixLabel) : null, copyButton(app, () => technical(refusal))));
}

/** For a report: only facts about the app and the step (platform/native-door.js ▸ technical). */
function copyButton(app, read) {
  return h("button.of-btn.of-btn--sm", { type: "button", onclick: async () => {
    try {
      await navigator.clipboard.writeText(await read());
      app.toast("Copied.", "success", 1500);
    } catch {
      app.toast(t("Could not copy to the clipboard."), "warning", 3000);
    }
  } }, iconEl("clipboard"), t("Copy technical details"));
}

const OS_ERROR = /\s*\(os error \d+\)/i;
export function refusalToast(app, message) {
  const refusal = explainHere(message);
  if (!refusal) return null;
  const r = refusalText(refusal);
  const action = r.fix && { label: r.fixLabel, run: () => fix(app, r.fix) };
  return { message: RAW.test(message) ? `${r.title}. ${r.text}${refusal.cmd ? ` ${t("Step: {step}", { step: refusal.cmd })}` : ""}` : `${message.replace(OS_ERROR, "").trim()} ${r.text}`, action };
}

export function sideWindowCard(app, tab) {
  return h("div.of-vcard", h("strong", tab === "mcp" ? t("MCP server") : t("Computer use")),
    h("p.of-hint", tab === "mcp" ? t("The MCP server runs in the main window of OpenFini, and agents work in the documents that are open there.") : t("These settings are in the main window of OpenFini. The assistant of this window can use the computer too: it asks the main window, where you pause and stop it.")),
    h("button.of-btn.of-btn--primary", { type: "button", onclick: () => openInMain(tab).catch((err) => app.toast(err.message, "danger", 8000)) }, t("Open in the main window")));
}

// ---------------------------------------------------------------------------------- the check

export async function runCheck(app, onRow = () => {}) {
  const rows = [];
  const add = (row) => (rows.push(row), onRow(row), row.state === "ok");
  const step = async (label, run) => {
    try {
      const detail = await run();
      return add({ label, state: "ok", detail: typeof detail === "string" ? detail : "" });
    } catch (err) {
      const refusal = err instanceof NativeRefusal ? err.refusal : explainHere(err);
      return add({ label, state: "refused", detail: refusal ? "" : tm(err?.message || String(err)), refusal });
    }
  };
  const skip = (label, detail) => add({ label, state: "skipped", detail });
  const refuse = (code) => {
    throw new NativeRefusal({ code, by: "", app: "", cmd: "", raw: "" });
  };
  const screen = t("See the screen");
  const input = t("Mouse and keyboard");

  let st = null;
  const reached = await step(t("Computer use in the desktop app"), async () => {
    st = await nativeCall("computer_status");
    if (!st.supported) refuse("unsupported");
  });
  const cfg = normalizeComputerUse(vibeStore.settings.computerUse);
  const on = reached && (await step(t("Computer use is switched on"), () => cfg.enabled || refuse("off")));
  let grant = st?.grant || null;
  const mine = on && !grant;
  if (on) {
    await whileTesting(async () => {
      try {
        const allowed = await step(t("Your permission"), async () => {
          grant ||= await nativeCall("computer_grant_request", { scope: "control", minutes: 1, autoLowRisk: false, locale: locale() });
          if (!grant) refuse("declined");
          return grant.scope === "control" ? t("View and control") : t("View only");
        });
        if (!allowed) return;
        await step(screen, async () => {
          const shot = await nativeCall("computer_screenshot", { maxPx: 640 });
          return t("One small picture was taken and thrown away ({w} × {h}).", { w: shot.width, h: shot.height });
        });
        if (grant.scope !== "control") return skip(input, t("Not tested: you allowed viewing only."));
        await step(input, async () => {
          const [x, y] = await nativeCall("computer_cursor");
          // to where the pointer is already; over OpenFini itself the refusal proves that the way there works
          await nativeCall("computer_input", { action: { type: "move", x, y }, confirmed: true }).catch((err) => {
            if (err?.refusal?.code !== "own") throw err;
          });
        });
      } finally {
        if (mine && grant) await nativeCall("computer_stop").catch(() => {});
      }
    });
  }
  if (!rows.some((r) => r.label === screen)) {
    skip(screen, t("Not tested: a step before it is missing."));
    skip(input, t("Not tested: a step before it is missing."));
  }

  const mcp = await import("../../mcp/host.js");
  await step(t("MCP server"), async () => {
    const r = await mcp.testMcp();
    return r.running ? t("Running at {url}", { url: r.url }) : t("It can start. It is switched off at the moment.");
  });
  const clients = mcp.mcpClients();
  if (!clients.length) skip(t("Agents"), t("No agent is set up yet."));
  for (const c of clients) {
    if (c.blocked) add({ label: c.name, state: "refused", detail: t("You blocked this agent. Allow it again on the page “MCP server”.") });
    else if (c.paused) add({ label: c.name, state: "refused", detail: t("You paused this agent. Resume it on the page “MCP server”.") });
    else add({ label: c.name, state: "ok", detail: c.connected ? t("Connected") : t("Allowed, not connected at the moment") });
  }
  return rows;
}

const ICON = { ok: "check-circle", refused: "exclamation-triangle", skipped: "dash" };
export function checkCard(app) {
  const list = h("div.of-vmem__list", { role: "list" });
  const sum = h("p", { role: "status" });
  let rows = [];
  const copy = copyButton(app, async () => `${await technical()}\n${rows.map((r) => `${r.state} · ${r.label}${r.refusal ? ` · ${r.refusal.cmd} · ${r.refusal.code} · ${r.refusal.raw}` : ""}`).join("\n")}`);
  copy.hidden = true;
  const run = h("button.of-btn", { type: "button" }, iconEl("check2-circle"), t("Test computer use and MCP"));
  run.addEventListener("click", async () => {
    run.disabled = true;
    empty(list);
    sum.textContent = t("Testing…");
    try {
      rows = await runCheck(app, (r) => list.append(h("div.of-vmem__item", { role: "listitem", "data-state": r.state }, iconEl(ICON[r.state]),
        h("div.of-vmem__text", h("span", r.label), r.detail ? h("small", r.detail) : null, r.refusal ? refusalCard(app, r.refusal) : null))));
      const missing = rows.filter((r) => r.state === "refused").length;
      sum.textContent = missing ? t("{n, plural, one {# thing is missing.} other {# things are missing.}}", { n: missing }) : t("Everything that was tested works.");
    } catch (err) {
      sum.textContent = tm(err?.message || String(err));
    }
    run.disabled = false;
    copy.hidden = !list.childElementCount;
  });
  return h("div.of-vcard", { "data-native-check": "" }, h("strong", t("Test")),
    h("p.of-hint", t("Tries every step and says what is missing. A system dialog asks for your permission; one small picture of the screen is taken and thrown away, and nothing is clicked or typed.")),
    h("div.of-vmem__row", run, copy), sum, list);
}
