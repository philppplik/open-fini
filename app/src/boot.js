// Late bootstrap: session restore, service worker, URL params.
import { t } from "./i18n/index.js";
import { platform } from "./platform/index.js";
import { registerServiceWorker } from "./platform/pwa.js";
import { log } from "./core/log.js";
import { parsePopoutParams } from "./platform/popout.js";
import { hasStudio } from "./studios/registry.js";
import { atStart } from "./ui/welcome/when.js";

export async function boot(app) {
  const params = new URLSearchParams(location.search);
  log.info("app", `OpenFini started${app.safeMode ? " in safe mode" : ""}`);

  // ?popout=computer-indicator: the always-on-top bar of a computer use session (src-tauri/src/computer.rs). It shows
  // no document data, so it comes before the app lock and everything else.
  if (params.get("popout") === "computer-indicator") {
    (await import("./ui/vibe/computer-indicator.js")).bootComputerIndicator(app);
    return;
  }

  // app lock: ask for the passphrase before anything reads the autosaved session (ui/app-lock.js)
  try {
    const { kvGetRaw } = await import("./core/storage.js");
    if (await kvGetRaw("applock")) {
      app.launch?.reveal(); // the passphrase prompt must be visible: drop the launch screen (and show the desktop window) first
      await (await import("./ui/app-lock.js")).gate(app);
    }
  } catch (err) {
    log.error("security", "The app lock could not be checked", err);
  }
  if (app.safeMode) import("./ui/error-indicator.js").then((m) => m.installSafeBanner(app));
  const studio = params.get("studio");
  const popout = parsePopoutParams(location.search);
  // ?popout=collab: the Collaboration window, a remote view of the main window's room (docs/collaboration.md, ADR 0030)
  const collabPopout = popout?.studio === "collab";
  if (collabPopout) {
    (await import("./ui/collab/remote-view.js")).bootCollabWindow(app, popout);
    return;
  }
  const windowing = await import("./ui/popout.js"); // pop-out windows, document handoff, shared prefs (docs/multi-window.md)
  windowing.installWindowing(app);
  if (popout) await windowing.bootPopout(app, popout);
  else if (studio && hasStudio(studio)) app.setStudio(studio);
  if (studio === "export") app.run("file.export"); // legacy launcher shortcut: Export is a popup now

  // optional update check (off by default, at most once a day)
  // the MCP server for coding agents (desktop app, off by default, main window only; mcp/host.js)
  if (!popout && app.prefs.mcpServer && window.__TAURI__) setTimeout(() => import("./mcp/host.js").then((m) => m.autoStartMcp(app)).catch(() => {}), 1500);
  setTimeout(() => import("./ui/update-check.js").then((m) => m.maybeAutoCheck(app)).catch(() => {}), 4000);

  // returning from "Sign in with OpenRouter"
  if (params.get("vibe_oauth") === "openrouter" && params.has("code")) import("./vibe/oauth.js").then((m) => m.finishOAuth(app, params));

  // returning from "Sign in" to an OAuth-protected MCP server (web/PWA redirect flow)
  if (params.get("vibe_oauth") === "mcp" && (params.has("code") || params.has("error"))) import("./vibe/account-auth.js").then((m) => m.finishMcpSignIn(app, params));

  // AI context-menu functions (loaded in the background; they only show when AI features are enabled)
  import("./vibe/quick-actions.js").then((m) => (app.aiQuick = m));

  // extensions (sandboxed add-ons) load in the background, see docs/extensions.md
  app.extensionsReady = import("./extensions/index.js").then((m) => m.initExtensions(app)).catch((err) => {
    console.error("[extensions]", err);
    app.extensions = null;
  });

  // welcome and studio tour invitations, What's new (never blocks; skipped for automation and ?notour)
  import("./ui/onboarding.js").then((m) => m.installOnboarding(app));

  // drop files or folders anywhere on the window to open them
  import("./ui/open-folder.js").then((m) => m.installDropToOpen(app));

  // open files handed over by the OS (file association, "Open with", launch arguments, PWA file handler, share target)
  const handed = import("./platform/open-router.js").then((m) => m.installOpenWith(app)).catch((err) => console.warn("OpenFini: open-with is unavailable", err));

  // user-supplied fonts saved on this device
  try {
    const { kvGet } = await import("./core/storage.js");
    const { registerFont } = await import("./core/fonts.js");
    const saved = (await kvGet("fonts")) || [];
    for (const [name, bytes] of saved) {
      await registerFont(name, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      app.fonts.set(name, bytes);
    }
  } catch {
    /* fonts are optional */
  }

  if (!app.docs.length && !params.has("fresh") && app.prefs.restoreSession !== false && !app.safeMode) await app.restoreSession?.();
  if (!popout) windowing.recoverPopouts(app).catch(() => {});
  // the start screen stays in front until there is something finished behind it, but not for long
  const slow = new Promise((r) => setTimeout(r, 6000));
  await Promise.race([slow, welcomeAtStart(app, handed, params, !!popout).then(() => import("./ui/settled.js")).then((m) => m.settled()).catch((err) => log.warn("app", "The start took a shortcut", err))]);

  if (!popout) platform.setTitle?.("OpenFini"); // a second window has a number (ui/popout.js)
  if (!platform.isDesktop && "serviceWorker" in navigator && location.protocol.startsWith("http") && location.hostname !== "localhost" && !app.safeMode && app.network.allowed("update")) {
    registerServiceWorker?.({
      onUpdate: async (applyUpdate) => {
        const { confirmDialog } = await import("./ui/dialogs.js");
        const ok = await confirmDialog({
          title: t("Update available"),
          message: t("A new version of OpenFini is ready. Your work is autosaved on this device and will be restored after the update."),
          ok: t("Update now"),
          cancel: "Later",
        });
        if (ok) {
          if (app.prefs.autosave) await app.autosaveNow?.();
          applyUpdate();
        }
      },
    });
  }
}

/** The welcome window, or what the settings say instead, once it is certain that no file is on its way. */
async function welcomeAtStart(app, handed, params, popout) {
  let opened = false; // also a file that is closed again at once
  const off = app.on("docs", () => (opened = true));
  await handed;
  if (await app.openingFiles?.()) opened = true;
  off();
  const answer = opened || app.openedByLink ? "empty" : atStart({ prefs: app.prefs, docs: app.docs.length, params, automated: navigator.webdriver === true, popout: popout || !!app.popout, safeMode: app.safeMode });
  if (answer === "window") await app.run("file.welcome", { first: !app.prefs.toursSeen?.welcome && !Object.keys(app.prefs.kindUse || {}).length });
  else if (answer === "document") await import("./catalog/start.js").then((m) => m.startEmpty(app, app.prefs.emptyStart)).catch((err) => app.toast(err.message, "danger"));
}
