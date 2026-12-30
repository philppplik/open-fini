// The extension host: installed extensions, their sandboxes, contributions (commands, menus, panels, themes, …),
// activation events and the handlers behind the `openfini` API. Everything an extension can do goes through
// `createDispatcher` (permission checks, limits) and the same tool layer the Vibe assistant uses.
import { Emitter } from "../core/util.js";
import { log as coreLog } from "../core/log.js";
import { kvGet, kvSet, kvDelete } from "../core/storage.js";
import { platform } from "../platform/index.js";
import { registerTheme } from "../ui/themes.js";
import { PANELS, registerPanel } from "../ui/panels/index.js";
import { STUDIOS, onStudioRegistered } from "../studios/index.js";
import { validateManifest, checkPackageFiles, API_VERSION, STUDIO_IDS } from "./manifest.js";
import { localizeManifest, loadMessages } from "./i18n.js";
import { localeTag, t, t as tr, N_ } from "../i18n/index.js";
import { createDispatcher, RpcError, v } from "./rpc.js";
import { classifyTool, vibeToolName, findShortcutConflict, hasPermission, originOf } from "./permissions.js";
import { buildMainDocument, buildPanelDocument } from "./html.js";
import { RUNTIME_SRC } from "./runtime-src.js";
import { KIT_SRC } from "./kit-src.js";
import { createSandbox } from "./sandbox.js";
import { recordHang, WATCHDOG } from "./watchdog.js";
import { historyMark, mergeSince } from "./history.js";

export const FALLBACK_HOST_VERSION = "0.4.0";
const INDEX_KEY = "ext:index";
const MAX_LOGS = 200;
const dec = new TextDecoder();
const THEME_VARS = ["--of-font", "--of-mono", "--of-radius", "--of-radius-sm", "--of-accent", "--of-accent-strong", "--of-accent-soft", "--of-danger", "--of-ok", "--of-bg-app", "--of-bg-bar", "--of-bg-panel", "--of-bg-raised", "--of-bg-input", "--of-border", "--of-border-soft", "--of-text", "--of-text-dim", "--of-text-faint", "--of-hover", "--of-active"];
const KIND_VARIANT = { info: "primary", success: "success", warning: "warning", error: "danger" };
/** Texts of the shared controls (kit-src.js); an extension does not have to translate them. */
const KIT_TEXT = [N_("Preview"), N_("More options"), N_("Something went wrong."), N_("No document is open"), N_("Open or create a document to use this panel.")];
const kitText = () => Object.fromEntries(KIT_TEXT.map((text) => [text, t(text)]));
const jsonSafe = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));
/** The dock definitions a panel of `studio` belongs to: the studio's own, or one per Office app (ui/studios `docks`). */
const dockDefsOf = (studio) => {
  const s = STUDIOS[studio]; // Proto and World are there only when they are switched on
  return s ? [[studio, s], ...Object.entries(s.docks || {}).map(([k, def]) => [`${studio}:${k}`, def])] : [];
};
const slugId = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Offline-mode kill switch of the security work (core/network.js), with a tiny fallback while it is absent. */
export function networkAllowed(app, url) {
  if (typeof app.network?.allowed === "function") return !!app.network.allowed("extension", url);
  return app.prefs?.offlineMode !== true;
}

export class ExtensionHost extends Emitter {
  constructor(app) {
    super();
    this.app = app;
    this.exts = new Map();
    this.hostVersion = FALLBACK_HOST_VERSION;
    this.safeMode = false;
    this.toolMap = null;
    this._toolsPromise = null;
    const throttled = (name, payload) => {
      for (const ext of this.exts.values()) {
        if (ext.state === "disabled" || !ext.subs.has(name) || ext.pendingEvents.has(name)) continue;
        ext.pendingEvents.add(name);
        setTimeout(() => {
          ext.pendingEvents.delete(name);
          this.#broadcast(ext, "event", { name, payload: payload() });
        }, 120);
      }
    };
    app.on("docchange", (ev) => throttled("documentChanged", () => ({ label: ev?.label || null, structure: !!ev?.structure, rev: app.doc?.rev ?? 0 })));
    app.on("doc", () => throttled("documentChanged", () => ({ switched: true, rev: app.doc?.rev ?? 0 })));
    app.on("selection", () => throttled("selectionChanged", () => ({ ids: app.selection.map((n) => n.id) })));
    app.on("studio", (id) => {
      throttled("studioChanged", () => ({ studio: app.studio }));
      this.#fire(`onStudio:${id}`);
    });
    app.on("prefs", () => requestAnimationFrame(() => this.#pushTheme()));
    app.on("locale", () => this.#relocalize());
  }

  // ------------------------------------------------------------------ loading and persistence

  async load() {
    try {
      const info = await fetch("./build-info.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (info?.version && /^\d+\.\d+\.\d+/.test(info.version)) this.hostVersion = info.version;
    } catch {
      /* development build */
    }
    this.safeMode = this.app.prefs.extensionsEnabled === false || !!this.app.safeMode;
    const ids = (await kvGet(INDEX_KEY)) || [];
    for (const id of ids) {
      const rec = await kvGet(`ext:rec:${id}`);
      if (rec?.raw) this.#add(rec);
    }
    this.app.emit("commands");
    this.emit("change");
    this.#fireStart();
    if ([...this.exts.values()].some((e) => e.valid && e.manifest.permissions.some((p) => p.startsWith("document.")))) this.#tools().catch(() => {});
  }

  async #persist(ext) {
    const ids = [...this.exts.keys()];
    await kvSet(INDEX_KEY, ids);
    await kvSet(`ext:rec:${ext.id}`, ext.rec);
  }

  list() {
    return [...this.exts.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  get(id) {
    return this.exts.get(id) || null;
  }

  /** The app's language changed: names, menus and open panels of every extension follow. */
  #relocalize() {
    this.quiet = true; // the dock is drawn once at the end, so that every open panel keeps its place and stays in front
    for (const old of [...this.exts.values()]) {
      if (!old.valid) continue;
      this.#unregister(old);
      const ext = this.#add(old.rec);
      Object.assign(ext, { logs: old.logs, dirHandle: old.dirHandle, watch: old.watch, watching: old.watching, panelState: old.panelState });
    }
    this.quiet = false;
    this.#announce();
    this.emit("change");
    this.#fireStart();
  }

  /** Validates the stored record again (manifest, files, engine) and creates the runtime entry. */
  #add(rec) {
    const res = validateManifest(localizeManifest(rec.raw, rec.files, localeTag()), { hostVersion: this.hostVersion }); // %key% placeholders from locales/<code>.json
    const fileErrors = res.ok ? checkPackageFiles(res.manifest, Object.keys(rec.files || {})) : [];
    const errors = [...res.errors.map((e) => e.message), ...fileErrors];
    const manifest = res.manifest;
    const granted = (rec.granted || []).filter((p) => manifest?.permissions.includes(p));
    rec.granted = granted;
    const ext = {
      id: rec.id,
      name: manifest?.name || rec.raw?.name || rec.id,
      rec,
      manifest,
      valid: !errors.length,
      state: errors.length ? "invalid" : rec.enabled === false ? "disabled" : "inactive",
      error: errors.length ? errors.slice(0, 5).join("\n") : null,
      frame: null,
      panels: new Set(),
      panelEls: new Set(), // { el, open } of the panels in the dock, to show why one is empty after a stop
      panelState: new Map(), // openfini.panel.setState, by panel id
      subs: new Set(),
      pendingEvents: new Set(),
      logs: [],
      unreg: [],
      declared: new Set(),
      dynTools: new Map(),
      dynSkills: [],
      engineOffs: new Map(), // engine id -> unregister (engines.register)
      assetOffs: new Map(), // asset source id -> unregister (assets.registerSource)
      data: null,
      crashes: 0,
      stops: [],
      hung: false,
      scope: null,
      activating: null,
      registered: false,
    };
    if (this.safeMode && ext.valid) ext.state = "disabled";
    ext.dispatcher = createDispatcher({
      handlers: this.#handlers(ext),
      granted: granted,
      toolKind: async (name) => {
        const map = await this.#tools();
        return map.has(name) ? classifyTool(map.get(name)) : "denied";
      },
      onViolation: (kind) => this.#kill(ext, `it broke a limit (${kind})`),
      onCall: (m, ok, ms) => ms > 5000 && !/^(ui.(form|prompt|confirm)|files.)/.test(m) && this.#log(ext, "warn", `${m} took ${Math.round(ms / 100) / 10} s`),
    });
    this.exts.set(ext.id, ext);
    if (ext.valid && ext.state !== "disabled") this.#register(ext);
    else if (!ext.valid) this.#log(ext, "error", `Invalid extension: ${ext.error}`);
    return ext;
  }

  #log(ext, level, text) {
    ext.logs.push({ t: Date.now(), level, text });
    if (ext.logs.length > MAX_LOGS) ext.logs.shift();
    coreLog.log(level === "info" ? "info" : level, "extensions", `[${ext.id}] ${text}`);
    this.emit("log", ext);
  }

  // ------------------------------------------------------------------ contributions

  #register(ext) {
    if (ext.registered) return;
    ext.registered = true;
    const { app } = this;
    const c = ext.manifest.contributes;
    const keys = new Map(c.keybindings.map((k) => [k.command, k]));
    for (const cmd of c.commands) {
      const full = `ext:${ext.id}:${cmd.id}`;
      let shortcut;
      const kb = keys.get(cmd.id);
      if (kb) {
        const conflict = findShortcutConflict([...app.commands.values()], kb.key, kb.studios || cmd.studios);
        if (conflict) this.#log(ext, "warn", `Shortcut ${kb.key} for “${cmd.title}” was not set: it is already used by ${conflict}.`);
        else shortcut = kb.key;
      }
      app.registerCommand(full, {
        label: cmd.title,
        icon: cmd.icon,
        studios: cmd.studios,
        shortcut,
        ext: ext.id,
        enabled: (a) => (cmd.requires === "document" ? !!a.doc : cmd.requires === "selection" ? !!a.doc && a.selection.length > 0 : true),
        run: (a, args) => {
          this.runCommand(ext.id, cmd.id, args);
        },
      });
      ext.unreg.push(() => app.commands.delete(full));
    }
    for (const p of c.panels) {
      const open = `ext:${ext.id}:panel:${p.id}`; // for the command palette; the menu lists panels itself
      app.registerCommand(open, { label: c.panels.length > 1 ? t("{name}: Open {panel}", { name: ext.name, panel: p.title }) : t("{name}: Open Panel", { name: ext.name }), icon: p.icon, studios: p.studios, ext: ext.id, run: () => void this.openPanel(ext.id, p.id) });
      ext.unreg.push(() => app.commands.delete(open));
      const pid = `ext:${ext.id}:${p.id}`; // the saved panel layout refers to it, so it stays the same
      registerPanel(pid, { title: p.title, icon: p.icon, ext: ext.id, create: () => this.#panel(ext, p) });
      // Panels start closed: with twenty extensions the dock would be nothing but tabs. The menu entry, the manager and
      // the extension itself open them, and the saved layout remembers it.
      const places = [];
      const place = (studio) => {
        for (const [, def] of p.studios.includes(studio) ? dockDefsOf(studio) : []) {
          const loc = p.location || (studio === "code" ? "top" : "bottom");
          places.push([def, loc]);
          def[loc] = [...(def[loc] || []), pid];
          def.closed = [...(def.closed || []), pid];
        }
      };
      p.studios.forEach(place);
      ext.unreg.push(onStudioRegistered((def) => places.some(([d]) => d === def) || place(def.id)));
      ext.declared.add(`panel:${p.id}`);
      ext.panelIds ||= new Map();
      ext.panelIds.set(p.id, pid);
      ext.unreg.push(() => {
        delete PANELS[pid];
        app.dock?.forget?.(pid);
        for (const [def, loc] of places) {
          def[loc] = def[loc].filter((x) => x !== pid);
          def.closed = def.closed.filter((x) => x !== pid);
        }
      });
    }
    for (const t of c.themes) {
      const tid = `x${[...ext.id].reduce((h, ch) => ((h << 5) + h + ch.charCodeAt(0)) >>> 0, 5381).toString(36).slice(0, 5)}-${slugId(t.id)}`.slice(0, 40).replace(/-+$/, "");
      try {
        const off = registerTheme({ id: tid, name: t.label, group: ext.name, description: tr("From the extension {name}", { name: ext.name }), light: { vars: t.light }, dark: { vars: t.dark } }, { replace: true });
        ext.unreg.push(off);
      } catch (err) {
        this.#log(ext, "warn", `Theme “${t.label}” was rejected: ${err.message}`);
      }
    }
    this.#announce();
  }

  #unregister(ext) {
    if (!ext.registered) return;
    ext.registered = false;
    ext.panelEls.clear();
    for (const off of ext.unreg.splice(0)) {
      try {
        off();
      } catch (err) {
        console.error(err);
      }
    }
    this.#stopFrames(ext);
    this.#announce();
  }

  /** Menus, the dock and the assistant take over what is registered now. */
  #announce() {
    if (this.quiet) return;
    this.app.emit("commands");
    this.app.dock?.render?.();
    this.app.emit("extensions:vibe");
  }

  #enabled(ext) {
    return ext.valid && ext.registered && ext.state !== "disabled";
  }

  /** Menu entries (command ids and ad-hoc items) that extensions add to the menu `label` in `studio`. */
  menuItems(label, studio) {
    const out = [];
    for (const ext of this.exts.values()) {
      if (!this.#enabled(ext)) continue;
      const c = ext.manifest.contributes;
      for (const m of c.menus) {
        if (m.menu !== label || (m.studios && !m.studios.includes(studio))) continue;
        const cmd = c.commands.find((x) => x.id === m.command);
        if (cmd?.studios && !cmd.studios.includes(studio)) continue;
        out.push(`ext:${ext.id}:${m.command}`);
      }
      if (label === "File") {
        const run = (fn) => () => fn().catch((err) => this.app.toast(err.message, "danger", 5000));
        const tpl = c.templates.map((t) => ({ label: t.label, run: run(() => this.newFromTemplate(ext.id, t.id)) }));
        const imp = c.importers.map((i) => ({ label: i.title, run: run(() => this.pickAndImport(ext.id, i)) }));
        const exp = c.exporters.map((i) => ({ label: i.title, run: () => this.runCommand(ext.id, i.command) }));
        if (tpl.length) out.push({ label: t("New from {name}", { name: ext.name }), items: tpl });
        if (imp.length) out.push({ label: t("Import with {name}", { name: ext.name }), items: imp });
        if (exp.length) out.push({ label: t("Export with {name}", { name: ext.name }), items: exp });
      }
    }
    return out.length ? ["-", ...out] : [];
  }

  /** Submenu of every extension's commands for the Studio menu. */
  commandMenu(studio) {
    const out = [];
    for (const ext of this.exts.values()) {
      if (!this.#enabled(ext)) continue;
      const items = ext.manifest.contributes.commands.filter((c) => !c.studios || c.studios.includes(studio)).map((c) => `ext:${ext.id}:${c.id}`);
      const panels = ext.manifest.contributes.panels.filter((p) => p.studios.includes(studio)).map((p) => ({ label: t("Open Panel"), icon: p.icon, run: () => this.openPanel(ext.id, p.id) }));
      if (items.length || panels.length) out.push({ label: ext.name, items: [...panels, ...(panels.length && items.length ? ["-"] : []), ...items] });
    }
    return out;
  }

  /** Shows a panel of an extension (the first one by default), in the first studio that has it when this one does not. */
  openPanel(id, panelId) {
    const ext = this.exts.get(id);
    const def = ext && this.#enabled(ext) && ext.manifest.contributes.panels.find((x) => !panelId || x.id === panelId);
    if (!def) return false;
    if (!def.studios.includes(this.app.studio)) {
      const to = def.studios.find((s) => STUDIOS[s]);
      if (!to) return false;
      this.app.setStudio(to);
    }
    this.app.dock?.reveal(ext.panelIds.get(def.id));
    return true;
  }

  /** Code studio snippets of all enabled extensions for one language. */
  snippets(language) {
    const out = [];
    for (const ext of this.exts.values()) if (this.#enabled(ext)) for (const s of ext.manifest.contributes.snippets) if (s.language === language) out.push({ ...s, ext: ext.id });
    return out;
  }

  // ------------------------------------------------------------------ activation

  /** Starts the extensions that offer asset sources; the Assets panel calls it when it opens. */
  activateAssets() {
    this.#fire("onAssets");
  }

  /** The events that already happened, for extensions that were just loaded, installed or switched on. */
  #fireStart() {
    this.#fire("onStartup");
    this.#fire(`onStudio:${this.app.studio}`);
    if (this.app.assetsShown) this.#fire("onAssets");
  }

  #fire(event) {
    for (const ext of this.exts.values()) {
      if (this.#enabled(ext) && ext.manifest.main && ext.state === "inactive" && ext.manifest.activationEvents.includes(event)) this.activate(ext.id).catch(() => {});
    }
  }

  themeVars() {
    const cs = getComputedStyle(document.documentElement);
    const out = {};
    for (const k of THEME_VARS) {
      const val = cs.getPropertyValue(k).trim();
      if (val) out[k] = val;
    }
    return out;
  }
  #pushTheme() {
    const vars = this.themeVars();
    for (const ext of this.exts.values()) this.#broadcast(ext, "theme", { vars });
  }

  frames(ext) {
    return [ext.frame, ...ext.panels].filter((f) => f?.alive);
  }
  #broadcast(ext, m, p, except) {
    for (const f of this.frames(ext)) if (f !== except) f.invoke(m, p, 5000).catch(() => {});
  }

  #config(ext, extra = {}) {
    return { id: ext.id, version: ext.manifest.version, apiVersion: API_VERSION, settings: this.settingsOf(ext), theme: this.themeVars(), locale: localeTag(), messages: { ...kitText(), ...loadMessages(ext.rec.files, localeTag()) }, ...extra };
  }

  async activate(id) {
    const ext = this.exts.get(id);
    if (!ext || !ext.valid) throw new Error(`Extension “${id}” is not installed or invalid.`);
    if (ext.state === "disabled") throw new Error(`Extension “${ext.name}” is disabled.`);
    if (ext.state === "active") return ext;
    if (ext.activating) return ext.activating;
    ext.activating = (async () => {
      ext.state = "activating";
      ext.error = null;
      this.emit("change");
      try {
        const files = ext.rec.files;
        if (ext.manifest.main) {
          if (ext.manifest.permissions.some((p) => p.startsWith("document."))) await this.#tools();
          const doc = buildMainDocument({ config: this.#config(ext), runtimeSrc: RUNTIME_SRC, mainCode: dec.decode(files[ext.manifest.main]) });
          const sb = this.#sandbox(ext, doc, `Extension ${ext.name}`);
          ext.frame = sb;
          const r = await Promise.race([sb.ready, new Promise((res) => setTimeout(() => res({ error: "it did not finish starting within 10 seconds" }), 10_000))]);
          if (r.error) throw new Error(`“${ext.name}” could not start: ${r.error}`);
          if (r.mode !== "worker") this.#log(ext, "warn", "This browser could not start a worker for the extension; it runs in its frame and a runaway loop can freeze the window.");
        }
        ext.state = "active";
        this.#log(ext, "info", "Activated");
      } catch (err) {
        this.#log(ext, "error", err.message);
        ext.frame?.destroy();
        ext.frame = null;
        ext.state = "error";
        ext.error = err.message;
        throw err;
      } finally {
        ext.activating = null;
        this.emit("change");
      }
      return ext;
    })();
    return ext.activating;
  }

  #sandbox(ext, doc, label, hidden = true) {
    return createSandbox({
      doc,
      label,
      hidden,
      onRequest: (m, sb) => ext.dispatcher.dispatch(m, { sandbox: sb }),
      onLog: (lv, t) => this.#log(ext, lv, t),
      onHang: (sb) => this.#kill(ext, "it stopped responding", { hang: true, where: sb === ext.frame ? `background script, ${sb.mode}` : "panel" }),
      onViolation: (kind) => this.#kill(ext, `it broke a limit (${kind})`),
    });
  }

  #stopFrames(ext) {
    ext.frame?.destroy();
    ext.frame = null;
    for (const p of ext.panels) p.destroy();
    this.#endGroup(ext);
    ext.panels.clear();
    ext.subs.clear();
    ext.declaredTools = null;
    for (const off of ext.engineOffs?.values() || []) off();
    ext.engineOffs?.clear();
    for (const off of ext.assetOffs?.values() || []) off();
    ext.assetOffs?.clear();
  }

  /**
   * Stops a misbehaving extension: destroys its frames (which terminates its worker), logs it to the app log and tells
   * the user with Restart / Disable. Three stops within the hang window (watchdog.js) disable it.
   */
  #kill(ext, reason, { hang = false, where = "" } = {}) {
    if (ext.state === "error" || ext.state === "disabled") return;
    this.#stopFrames(ext);
    for (const p of ext.panelEls) this.#stoppedPanel(ext, p);
    ext.state = "error";
    ext.hung = hang;
    ext.error = `Stopped: ${reason}.`;
    const h = recordHang(ext.stops, Date.now());
    ext.stops = h.times;
    ext.crashes = h.count;
    this.#log(ext, "error", `${ext.error}${where ? ` (${where})` : ""} Stop ${h.count} of ${WATCHDOG.maxHangs} within ${WATCHDOG.hangWindowMs / 60_000} minutes.`);
    if (h.disable) {
      this.setEnabled(ext.id, false).catch(() => {});
      this.app.toast(t("The extension “{name}” was disabled because it stopped responding or broke its limits {count} times.", { name: ext.name, count: h.count }), "danger", 10_000, { label: t("Extensions"), run: () => this.app.run?.("ext.manage") });
    } else {
      const msg = hang ? t("The extension “{name}” is not responding and was stopped.", { name: ext.name }) : t("The extension “{name}” was stopped: {reason}.", { name: ext.name, reason });
      this.app.toast(msg, "warning", 12_000, [
        { label: t("Restart"), run: () => this.restart(ext.id).catch((err) => this.app.toast(err.message, "danger", 5000)) },
        { label: t("Disable"), run: () => this.setEnabled(ext.id, false).catch(() => {}) },
      ]);
    }
    this.emit("change");
  }

  /** Starts a stopped extension again (Restart in the "not responding" notification and the manager). */
  async restart(id) {
    const ext = this.exts.get(id);
    if (!ext || ext.state === "disabled") return;
    await this.reload(id);
    if (ext.manifest?.main && ext.state === "inactive") await this.activate(id);
  }

  async deactivate(id) {
    const ext = this.exts.get(id);
    if (!ext) return;
    try {
      await ext.frame?.invoke("deactivate", {}, 2000);
    } catch {
      /* it may be gone already */
    }
    this.#stopFrames(ext);
    if (ext.state === "active" || ext.state === "error") ext.state = "inactive";
    this.emit("change");
  }

  // ------------------------------------------------------------------ running things

  async #undoScope(ext, label, fn) {
    const end = this.#beginScope(ext, label);
    try {
      return await fn();
    } finally {
      end?.();
    }
  }

  /** Starts folding history entries into one step; returns the function that ends it, or null inside an open scope. */
  #beginScope(ext, label) {
    const app = this.app;
    const doc = app.doc;
    if (ext.scope || !doc) return null;
    const scope = (ext.scope = { doc });
    const mark = historyMark(doc.history);
    const open = [...app.docs];
    return () => {
      if (ext.scope !== scope) return;
      ext.scope = null;
      if (app.docs.includes(doc) && mergeSince(doc.history, mark, label)) app.emit("render");
      // a document the extension opened: what it put there is one step too
      for (const d of app.docs) if (!open.includes(d) && d.history) mergeSince(d.history, { before: null }, label);
    };
  }

  /**
   * `document.group(label, fn)` of a panel: one undo step for several tool calls. The function runs in the sandbox, so
   * the host only gets its start and end; a group that never ends is closed after a minute or with the frames.
   */
  #beginGroup(ext, label) {
    const end = this.#beginScope(ext, `${ext.name}: ${label}`);
    if (!end) return null; // inside a command or another group: already one step
    const id = (ext.groupSeq = (ext.groupSeq || 0) + 1);
    const timer = setTimeout(() => this.#endGroup(ext, id), 60_000);
    ext.group = { id, end: () => (clearTimeout(timer), end()) };
    return id;
  }
  #endGroup(ext, id = ext.group?.id) {
    if (!ext.group || ext.group.id !== id) return;
    const { end } = ext.group;
    ext.group = null;
    end();
  }

  /** The style and transform tools select what they changed (useful for the assistant); an extension keeps the selection. */
  async #keepSelection(name, args, run) {
    const { app } = this;
    const doc = app.doc;
    const before = app.selection.slice();
    const res = await run();
    const keeps = Array.isArray(args?.ids) && !/^select|^delete|^duplicate|group|boolean/.test(name);
    if (keeps && before.length && app.doc === doc && before.every((n) => doc.find?.(n.id) === n) && before.some((n, i) => app.selection[i] !== n)) app.select(before);
    return res;
  }

  async runCommand(id, cmdId, args, { strict = false } = {}) {
    const ext = this.exts.get(id);
    const cmd = ext?.manifest?.contributes.commands.find((c) => c.id === cmdId);
    if (ext && !cmd && cmdId === "open" && this.openPanel(id)) return null; // every extension with a panel can be opened
    if (!ext || !cmd) throw new Error(`Unknown extension command ${id}:${cmdId}`);
    try {
      this.#fire(`onCommand:${cmdId}`);
      await this.activate(id);
      if (!ext.frame) throw new Error(`“${ext.name}” has no code to run.`);
      const res = await this.#undoScope(ext, `${ext.name}: ${cmd.title}`, () => ext.frame.invoke("command.run", { id: cmdId, args: jsonSafe(args) }, 10 * 60_000));
      return res;
    } catch (err) {
      this.#log(ext, "error", `${cmd.title}: ${err.message}`);
      if (strict) throw err; // the assistant gets the reason instead of a notification
      if (err.code !== "STOPPED") this.app.toast(`${ext.name}: ${err.message}`, "danger", 6000); // a stop has its own notification
      return null;
    }
  }

  async #tools() {
    if (this.toolMap) return this.toolMap;
    this._toolsPromise ||= import("../vibe/tools/index.js").then((m) => {
      this.toolMap = new Map(m.createOpenFiniTools(this.app, {}).map((t) => [t.name, t]));
      return this.toolMap;
    });
    return this._toolsPromise;
  }

  /** Runs one built-in tool by name with validated arguments (used for templates and the document API). */
  async runTool(name, args, { ext } = {}) {
    const map = await this.#tools();
    const tool = map.get(name);
    if (!tool || classifyTool(tool) === "denied") throw new RpcError("BAD_REQUEST", `Unknown or unavailable tool “${name}”.`);
    // the tools say it in the assistant's words ("use new_document first"); a person reads this one
    if (ext && !this.app.doc && !/^(new_document|create_website|\w+_new(_document)?|calculate|convert_\w+|date_calc|encode_text|decode_text|make_palette|type_scale|column_grid|render_markdown|list_\w+|get_document_info)$/.test(name)) throw new RpcError("NO_DOCUMENT", t("No document is open. Open or create one first."));
    const { validateSchema } = await import("../ai/agent.js");
    const errors = validateSchema(args, tool.inputSchema);
    if (errors.length) throw new RpcError("BAD_REQUEST", `Invalid arguments for ${name}: ${errors.slice(0, 3).join("; ")}`);
    const run = () => (ext ? this.#keepSelection(name, args, () => tool.run(args, {})) : tool.run(args, {}));
    return jsonSafe(ext ? await this.#undoScope(ext, `${ext.name}: ${name}`, run) : await run());
  }

  // ------------------------------------------------------------------ settings and storage

  settingsOf(ext) {
    const out = {};
    for (const [k, def] of Object.entries(ext.manifest?.contributes.settings?.properties || {})) out[k] = ext.rec.settings?.[k] ?? def.default;
    return out;
  }

  async setSetting(id, key, value) {
    const ext = this.exts.get(id);
    const def = ext?.manifest.contributes.settings?.properties[key];
    if (!def) throw new Error(`Unknown setting ${key}`);
    if (typeof value !== def.type) throw new Error(`${def.title} must be a ${def.type}.`);
    if (def.enum && !def.enum.includes(value)) throw new Error(`${def.title} must be one of ${def.enum.join(", ")}.`);
    if (def.type === "number") value = Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, value));
    ext.rec.settings = { ...ext.rec.settings, [key]: value };
    await this.#persist(ext);
    this.#broadcast(ext, "settings", { values: this.settingsOf(ext) });
  }

  async #data(ext) {
    return (ext.data ||= (await kvGet(`ext:data:${ext.id}`)) || {});
  }
  async #saveData(ext) {
    const size = JSON.stringify(ext.data).length;
    if (size > 1024 * 1024) throw new RpcError("QUOTA", "The extension's storage is full (1 MB).");
    await kvSet(`ext:data:${ext.id}`, ext.data);
  }

  // ------------------------------------------------------------------ the API handlers

  #handlers(ext) {
    const { app } = this;
    const H = {};
    const interactive = (fn) => Object.assign(fn, { interactive: true });
    const local = (id) => ext.manifest.contributes.commands.find((c) => c.id === id);
    H["commands.register"] = (p) => {
      const id = v.str(p.id, "id", { max: 64 });
      if (!local(id)) throw new RpcError("BAD_REQUEST", `The command “${id}” is not declared in contributes.commands of the manifest.`);
      return null;
    };
    H["commands.execute"] = async (p, meta) => {
      const id = v.str(p.id, "id", { max: 140 });
      if (local(id)) return jsonSafe(await this.runCommand(ext.id, id, p.args));
      if (!hasPermission(ext.dispatcher.granted, "commands")) throw new RpcError("PERMISSION_DENIED", 'Running other commands needs the "commands" permission.');
      if (!app.commands.has(id)) throw new RpcError("BAD_REQUEST", `Unknown command “${id}”.`);
      return { ok: !!(await app.run(id, p.args)) };
    };
    H["ui.showMessage"] = (p) => {
      const text = v.str(p.text, "text", { max: 500 });
      app.toast(`${ext.name}: ${text}`, KIND_VARIANT[v.oneOf(p.kind ?? "info", "kind", Object.keys(KIND_VARIANT))], 3600);
      return null;
    };
    H["ui.confirm"] = interactive(async (p) => {
      const { confirmDialog } = await import("../ui/dialogs.js");
      return !!(await confirmDialog({ title: v.str(p.title ?? ext.name, "title", { max: 80 }), message: v.str(p.text, "text", { max: 800 }), ok: v.str(p.ok ?? "OK", "ok", { max: 30 }), cancel: v.str(p.cancel ?? "Cancel", "cancel", { max: 30 }) }));
    });
    H["ui.prompt"] = interactive(async (p) => {
      const { promptDialog } = await import("../ui/dialogs.js");
      return promptDialog({ title: v.str(p.title ?? ext.name, "title", { max: 80 }), label: v.str(p.label, "label", { max: 200 }), value: v.str(p.value ?? "", "value", { max: 1000 }), ok: v.str(p.ok ?? "OK", "ok", { max: 30 }) });
    });
    H["ui.form"] = interactive(async (p) => {
      const { formDialog } = await import("../ui/extensions/dialogs.js");
      return formDialog({ title: v.str(p.title ?? ext.name, "title", { max: 80 }), description: v.str(p.description ?? "", "description", { max: 400 }), ok: v.str(p.ok ?? "OK", "ok", { max: 30 }), fields: v.arr(p.fields, "fields", { max: 24 }) });
    });
    H["ui.openPanel"] = (p) => {
      const id = v.str(p.id, "id", { max: 64 });
      const def = ext.manifest.contributes.panels.find((x) => x.id === id);
      const pid = ext.panelIds?.get(id);
      if (!def || !pid) throw new RpcError("BAD_REQUEST", `The panel “${id}” is not declared in contributes.panels.`);
      this.openPanel(ext.id, id);
      return null;
    };
    H["ui.setStatus"] = (p) => (app.status(v.str(p.text, "text", { max: 200 })), null);
    H["document.info"] = () => this.runTool("get_document_info", {});
    H["document.pageInfo"] = () => {
      const d = app.doc;
      const pg = app.page;
      if (!d) return null;
      if (!pg) return { name: d.name, index: 0, count: 0, width: 0, height: 0, dpi: 96, kind: d.web ? "website" : d.office?.kind || "", studio: app.studio, website: !!d.web };
      return { name: d.name, index: d.pages.indexOf(pg), count: d.pages.length, width: Math.round(pg.w), height: Math.round(pg.h), dpi: d.dpi || 96, kind: d.web ? "website" : d.office?.kind || "design", studio: app.studio, website: !!d.web };
    };
    H["document.readSelection"] = () => this.runTool("get_selection", {});
    H["document.readLayers"] = (p) => this.runTool("list_layers", v.obj(p));
    H["document.listTools"] = async () => [...(await this.#tools()).values()].filter((t) => classifyTool(t) !== "denied").map((t) => ({ name: t.name, description: t.description, readOnly: !!t.readOnly, inputSchema: t.inputSchema }));
    H["document.callTool"] = (p) => this.runTool(v.str(p.name, "name", { max: 64 }), v.obj(p.args, "args"), { ext });
    H["document.beginGroup"] = (p) => this.#beginGroup(ext, v.str(p.label ?? "Edit", "label", { max: 80, min: 1 }));
    H["document.endGroup"] = (p) => (this.#endGroup(ext, v.num(p.id, "id", { min: 0, max: 1e9 })), null);
    H["document.place"] = async (p) => {
      const { placeForExtension } = await import("./place-api.js");
      return this.#undoScope(ext, `${ext.name}: ${String(p?.name || "Drawing").slice(0, 60)}`, () => placeForExtension(app, p, (name, args) => this.runTool(name, args)));
    };
    H["document.export"] = async (p) => (await import("./export-api.js")).exportForExtension(app, p);
    H["panel.getState"] = (_p, meta) => jsonSafe(ext.panelState.get(this.#panelOf(ext, meta)));
    H["panel.setState"] = (p, meta) => {
      const value = jsonSafe(p.value);
      if (JSON.stringify(value).length > 64 * 1024) throw new RpcError("QUOTA", "The state of a panel may be at most 64 KB.");
      ext.panelState.set(this.#panelOf(ext, meta), value);
      return null;
    };
    H["studio.current"] = () => app.studio;
    H["studio.list"] = () => STUDIO_IDS.filter((id) => STUDIOS[id]).map((id) => ({ id, label: STUDIOS[id].label }));
    H["studio.set"] = (p) => (app.setStudio(v.oneOf(p.id, "id", STUDIO_IDS.filter((id) => STUDIOS[id]))), null);
    H["storage.get"] = async (p) => jsonSafe((await this.#data(ext))[v.str(p.key, "key", { max: 100, min: 1 })]);
    H["storage.set"] = async (p) => {
      const data = await this.#data(ext);
      const key = v.str(p.key, "key", { max: 100, min: 1 });
      const val = jsonSafe(p.value);
      if (JSON.stringify(val).length > 256 * 1024) throw new RpcError("QUOTA", "A single value may be at most 256 KB.");
      if (!(key in data) && Object.keys(data).length >= 200) throw new RpcError("QUOTA", "At most 200 keys.");
      data[key] = val;
      await this.#saveData(ext);
      return null;
    };
    H["storage.delete"] = async (p) => {
      delete (await this.#data(ext))[v.str(p.key, "key", { max: 100, min: 1 })];
      await this.#saveData(ext);
      return null;
    };
    H["storage.keys"] = async () => Object.keys(await this.#data(ext));
    H["storage.clear"] = async () => {
      ext.data = {};
      await this.#saveData(ext);
      return null;
    };
    H["settings.get"] = (p) => jsonSafe(this.settingsOf(ext)[p.key]);
    H["settings.getAll"] = () => this.settingsOf(ext);
    H["theme.get"] = () => this.themeVars();
    H["network.fetch"] = interactive((p) => this.#fetch(ext, p));
    H["files.open"] = interactive(async (p) => {
      const exts = v.arr(p.extensions ?? [], "extensions", { max: 20 }).map((e) => v.str(e, "extension", { max: 10, re: /^\.?[A-Za-z0-9]+$/ }).replace(/^\./, ""));
      const files = await platform.openFiles({ accept: exts.length ? [{ description: v.str(p.description ?? "Files", "description", { max: 60 }), extensions: exts }] : undefined, multiple: p.multiple === true });
      return files.slice(0, 20).map((f) => {
        if (f.bytes.length > 16 * 1024 * 1024) throw new RpcError("TOO_LARGE", `“${f.name}” is larger than 16 MB.`);
        return { name: f.name, mime: f.mime, size: f.bytes.length, data: f.bytes };
      });
    });
    H["files.save"] = interactive(async (p) => {
      const name = v.str(p.name, "name", { max: 120, min: 1, re: /^[^\\/:*?"<>|\0]+$/ });
      const data = typeof p.data === "string" ? new TextEncoder().encode(p.data) : p.data instanceof Uint8Array ? p.data : p.data instanceof ArrayBuffer ? new Uint8Array(p.data) : null;
      if (!data) throw new RpcError("BAD_REQUEST", "data must be a string or a Uint8Array.");
      if (data.length > 32 * 1024 * 1024) throw new RpcError("TOO_LARGE", "Files may be at most 32 MB.");
      const res = await platform.saveFile({ suggestedName: name, bytes: data, mime: v.str(p.mime ?? "application/octet-stream", "mime", { max: 100 }) });
      return { saved: !!res, name: res?.name ?? null };
    });
    H["events.subscribe"] = (p) => (ext.subs.add(p.event), null);
    H["vibe.registerTool"] = (p) => {
      const name = v.str(p.name, "name", { max: 41, re: /^[a-z][a-z0-9_]{1,40}$/ });
      const decl = ext.manifest.contributes.vibeTools.find((t) => t.name === name);
      if (!decl) {
        if (ext.dynTools.size >= 20 && !ext.dynTools.has(name)) throw new RpcError("QUOTA", "At most 20 Vibe tools.");
        const schema = p.inputSchema ?? { type: "object", properties: {} };
        if (typeof schema !== "object" || schema.type !== "object" || JSON.stringify(schema).length > 8000) throw new RpcError("BAD_REQUEST", "inputSchema must be a JSON Schema object (type: object, < 8 KB).");
        ext.dynTools.set(name, { name, description: v.str(p.description, "description", { max: 600, min: 10 }), inputSchema: schema });
      }
      app.emit("extensions:vibe");
      return null;
    };
    H["vibe.registerSkill"] = (p) => {
      if (ext.dynSkills.length >= 20) throw new RpcError("QUOTA", "At most 20 skills.");
      const skill = { name: v.str(p.name, "name", { max: 60, min: 2 }), description: v.str(p.description ?? "", "description", { max: 300 }), body: v.str(p.body, "body", { max: 20000, min: 10 }) };
      ext.dynSkills = [...ext.dynSkills.filter((s) => s.name !== skill.name), skill];
      app.emit("extensions:vibe");
      return null;
    };
    // speech, search, knowledge-base loader and OCR engines (platform/engines.js, docs/engines.md); they live as long
    // as the background script runs and are removed with its frame
    H["engines.register"] = async (p) => {
      if (!ext.frame) throw new RpcError("BAD_REQUEST", "Register engines from the background script (main.js).");
      if (ext.engineOffs.size >= 10 && !ext.engineOffs.has(p?.id)) throw new RpcError("QUOTA", "At most 10 engines.");
      const kind = v.str(p.kind, "kind", { max: 20 });
      const decl = { id: v.str(p.id, "id", { max: 40, re: /^[a-z0-9][a-z0-9._-]{0,39}$/ }), label: v.str(p.label ?? p.id, "label", { max: 80 }), local: p.local === true, extensions: p.extensions, mimes: p.mimes, endpoint: p.endpoint };
      const { engines, extensionEngine } = await import("../platform/engines.js");
      let engine;
      try {
        engine = extensionEngine(kind, decl, (id, args, op = "run") => ext.frame ? ext.frame.invoke("engine.run", { id, op, args }, 120_000) : Promise.reject(new Error(`The extension “${ext.name}” is not running.`)), { id: ext.id, name: ext.name });
      } catch (err) {
        throw new RpcError("BAD_REQUEST", err.message);
      }
      ext.engineOffs.get(decl.id)?.();
      ext.engineOffs.set(decl.id, engines.register(kind, engine));
      this.#log(ext, "info", `Registered the ${kind} engine “${decl.label}”${decl.local ? " (on this device)" : ""}`);
      return { id: engine.id };
    };
    // sources of the Assets panel; like engines they live as long as the background script runs
    H["assets.registerSource"] = async (p) => {
      if (!ext.frame) throw new RpcError("BAD_REQUEST", "Register asset sources from the background script (main.js).");
      if (ext.assetOffs.size >= 5 && !ext.assetOffs.has(p?.id)) throw new RpcError("QUOTA", "At most 5 asset sources.");
      const decl = { id: v.str(p.id, "id", { max: 40, re: /^[a-z0-9][a-z0-9-]{0,39}$/ }), name: v.str(p.name, "name", { max: 60, min: 2 }), description: v.str(p.description ?? "", "description", { max: 300 }), url: v.str(p.url ?? "", "url", { max: 500 }) };
      const [{ assetSources }, { extensionSource }] = await Promise.all([import("../assets/sources.js"), import("../assets/extension-source.js")]);
      if (!ext.frame) throw new RpcError("BAD_REQUEST", "The extension was stopped.");
      const invoke = (op, arg) => (ext.frame ? ext.frame.invoke("asset.run", { id: decl.id, op, arg }, 30_000) : Promise.reject(new Error(`The extension “${ext.name}” is not running.`)));
      ext.assetOffs.get(decl.id)?.();
      ext.assetOffs.set(decl.id, assetSources(app).register(extensionSource({ id: ext.id, name: ext.name }, decl, invoke)));
      this.#log(ext, "info", `Added the asset source “${decl.name}”`);
      return null;
    };
    H["messages.post"] = (p, meta) => (this.#broadcast(ext, "message", { data: jsonSafe(p.data) }, meta?.sandbox), null);
    return H;
  }

  /** `openfini.network.fetch`: granted origins only, https (or localhost), no cookies, no redirects, capped size. */
  async #fetch(ext, p) {
    const url = v.str(p.url, "url", { max: 2000 });
    const origin = originOf(url);
    if (!origin) throw new RpcError("BAD_REQUEST", "Only http(s) URLs can be fetched.");
    if (!networkAllowed(this.app, url)) throw new RpcError("OFFLINE", "Network access is blocked: offline mode is on (Settings ▸ Security and privacy).");
    const init = v.obj(p.init, "init");
    const method = v.oneOf((init.method || "GET").toUpperCase(), "method", ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
    const headers = {};
    for (const [k, val] of Object.entries(v.obj(init.headers, "headers"))) {
      if (/^(cookie|host|origin|referer|user-agent|proxy-|sec-)/i.test(k)) continue;
      headers[k.slice(0, 100)] = v.str(String(val), "header", { max: 2000 });
    }
    const body = init.body === undefined || init.body === null ? undefined : v.str(init.body, "body", { max: 1024 * 1024 });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30_000);
    try {
      const res = await fetch(url, { method, headers, body: method === "GET" || method === "HEAD" ? undefined : body, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store", signal: ctl.signal });
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > 5 * 1024 * 1024) throw new RpcError("TOO_LARGE", "The response is larger than 5 MB.");
      const out = { ok: res.ok, status: res.status, headers: Object.fromEntries([...res.headers].slice(0, 40)) };
      if (init.responseType === "bytes") out.data = buf;
      else out.text = dec.decode(buf);
      this.#log(ext, "info", `fetch ${method} ${origin} → ${res.status}`);
      return out;
    } catch (err) {
      if (err instanceof RpcError) throw err;
      throw new RpcError("NETWORK", err.name === "AbortError" ? "The request timed out." : `Request failed: ${err.message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  // ------------------------------------------------------------------ panels

  #panelOf(ext, meta) {
    const id = [...ext.panels].find((sb) => sb === meta?.sandbox)?.panelId;
    if (!id) throw new RpcError("BAD_REQUEST", "Only a panel has a state; a background script uses storage.");
    return id;
  }

  /** In place of a stopped panel: what happened and a way to go on, instead of an empty area. */
  #stoppedPanel(ext, { el }) {
    const box = document.createElement("div");
    box.className = "of-extpanel__stopped";
    box.setAttribute("role", "alert");
    const title = document.createElement("strong");
    title.textContent = t("{name} was stopped", { name: ext.name });
    const text = document.createElement("p");
    text.textContent = t("It did not answer or used too much. Your document is not affected.");
    const again = document.createElement("sl-button");
    again.size = "small";
    again.textContent = t("Restart");
    again.addEventListener("click", () => this.restart(ext.id).catch((err) => this.app.toast(err.message, "danger", 5000)));
    box.append(title, text, again);
    el.replaceChildren(box);
  }

  #panel(ext, p) {
    const el = document.createElement("div");
    el.className = "of-extpanel";
    const doc = buildPanelDocument({ config: this.#config(ext, { panelId: p.id }), runtimeSrc: RUNTIME_SRC, kitSrc: KIT_SRC, html: dec.decode(ext.rec.files[p.html]), htmlPath: p.html, files: ext.rec.files });
    const sb = this.#sandbox(ext, doc, `${ext.name}: ${p.title}`, false);
    sb.frame.className = "of-extpanel__frame";
    sb.frame.dataset.ext = ext.id;
    el.append(sb.frame);
    sb.panelId = p.id;
    ext.panels.add(sb);
    ext.panelEls.add({ el });
    return { el };
  }

  // ------------------------------------------------------------------ Vibe

  async vibeToolDefs() {
    const out = [];
    for (const ext of this.exts.values()) {
      if (!this.#enabled(ext) || !hasPermission(ext.dispatcher.granted, "vibe")) continue;
      const tools = [...ext.manifest.contributes.vibeTools, ...ext.dynTools.values()];
      for (const t of tools) {
        out.push({
          name: vibeToolName(ext.id, t.name),
          description: /* i18n-ignore: the model reads it */ `${t.description} (extension tool from “${ext.name}”)`,
          inputSchema: t.inputSchema,
          origin: { type: "extension", id: ext.id, name: ext.name },
          needsApproval: () => tr("Run the tool “{tool}” from the extension “{name}”?", { tool: t.name, name: ext.name }),
          run: async (input) => {
            await this.activate(ext.id);
            const { validateSchema } = await import("../ai/agent.js");
            const errors = validateSchema(input ?? {}, t.inputSchema);
            if (errors.length) throw new Error(`Invalid arguments: ${errors.slice(0, 3).join("; ")}`);
            const res = await this.#undoScope(ext, `${ext.name}: ${t.name}`, () => ext.frame.invoke("tool.run", { name: t.name, args: jsonSafe(input ?? {}) }, 120_000));
            const text = JSON.stringify(res ?? null);
            if (text.length > 200_000) throw new Error("The tool returned more than 200 KB.");
            return res;
          },
        });
      }
    }
    return out;
  }

  vibeToolInfos() {
    const out = [];
    for (const ext of this.exts.values()) {
      if (!this.#enabled(ext)) continue;
      for (const t of [...ext.manifest.contributes.vibeTools, ...ext.dynTools.values()]) out.push({ name: vibeToolName(ext.id, t.name), description: t.description, ext: ext.id, extName: ext.name, active: ext.state === "active" });
    }
    return out;
  }

  async vibeSkills() {
    const { parseSkill } = await import("../ai/skills.js");
    const out = [];
    for (const ext of this.exts.values()) {
      if (!this.#enabled(ext) || !hasPermission(ext.dispatcher.granted, "vibe")) continue;
      for (const s of ext.manifest.contributes.vibeSkills) {
        const text = s.file ? dec.decode(ext.rec.files[s.file]) : `---\nname: ${JSON.stringify(s.name)}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}`;
        out.push({ ...parseSkill(text), origin: { type: "extension", id: ext.id, name: ext.name } });
      }
      for (const s of ext.dynSkills) out.push({ ...parseSkill(`---\nname: ${JSON.stringify(s.name)}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}`), origin: { type: "extension", id: ext.id, name: ext.name } });
    }
    return out;
  }

  // ------------------------------------------------------------------ templates and file handlers

  /** The templates of the enabled extensions, for the catalog (catalog/extensions.js). */
  templates() {
    return [...this.exts.values()].filter((e) => this.#enabled(e)).flatMap((ext) => ext.manifest.contributes.templates.map((template) => ({ ext, template, open: () => this.newFromTemplate(ext.id, template.id) })));
  }

  async newFromTemplate(id, tid) {
    const ext = this.exts.get(id);
    const t = ext?.manifest.contributes.templates.find((x) => x.id === tid);
    if (!t) throw new Error("Unknown template.");
    if (t.kind === "website") {
      const files = {};
      for (const [path, src] of Object.entries(t.files)) files[path] = dec.decode(ext.rec.files[src]);
      await this.runTool("create_website", { name: t.label, files });
      return;
    }
    await this.runTool("new_document", { name: t.label, width: t.width, height: t.height, studio: t.studio });
    for (const [i, s] of t.steps.entries()) {
      try {
        await this.runTool(s.tool, s.args);
      } catch (err) {
        throw new Error(`Template step ${i + 1} (${s.tool}) failed: ${err.message}`);
      }
    }
  }

  #importerFor(name) {
    const e = String(name).split(".").pop().toLowerCase();
    for (const ext of this.exts.values()) {
      if (!this.#enabled(ext)) continue;
      const imp = ext.manifest.contributes.importers.find((i) => i.extensions.includes(e));
      if (imp) return { ext, imp };
    }
    return null;
  }
  hasImporter(name) {
    return !!this.#importerFor(name);
  }

  /** Hands a file to the extension that registered an importer for its type. Returns true when handled. */
  async importFile(file) {
    const hit = this.#importerFor(file.name);
    if (!hit) return false;
    this.#fire(`onFileType:${file.name.split(".").pop().toLowerCase()}`);
    await this.activate(hit.ext.id);
    await this.#undoScope(hit.ext, `${hit.ext.name}: Import ${file.name}`, () => hit.ext.frame.invoke("command.run", { id: hit.imp.command, args: { name: file.name, mime: file.mime || "", size: file.bytes.length, data: file.bytes } }, 5 * 60_000));
    return true;
  }

  async pickAndImport(id, imp) {
    const files = await platform.openFiles({ accept: [{ description: imp.title, extensions: imp.extensions }], multiple: false });
    for (const f of files) await this.importFile(f);
  }

  // ------------------------------------------------------------------ install, update, remove

  /** Validates package files. Returns {manifest, warnings, existing} or throws one readable Error. */
  inspect(files) {
    const mf = files["openfini-extension.json"];
    if (!mf) throw new Error("The package has no openfini-extension.json at its top level.");
    let raw;
    try {
      raw = JSON.parse(dec.decode(mf).replace(/^﻿/, ""));
    } catch (err) {
      throw new Error(`openfini-extension.json is not valid JSON: ${err.message}`);
    }
    const res = validateManifest(localizeManifest(raw, files, localeTag()), { hostVersion: this.hostVersion });
    const missing = res.ok ? checkPackageFiles(res.manifest, Object.keys(files)) : [];
    const errors = [...res.errors.map((e) => e.message), ...missing];
    if (errors.length) throw new Error(`This extension cannot be installed:\n${errors.slice(0, 8).map((e) => `• ${e}`).join("\n")}`);
    return { manifest: res.manifest, raw, warnings: res.warnings.map((w) => w.message), existing: this.exts.get(res.manifest.id) || null };
  }

  /**
   * Installs or updates an extension after the user consented.
   * @param {{files: Record<string, Uint8Array>, source: object, dirHandle?: any}} pkg
   * @param {(info: {manifest: object, existing: object|null, warnings: string[], source: object, newPermissions: string[]}) => Promise<boolean>} ask
   */
  async install(pkg, ask) {
    const { manifest, raw, warnings, existing } = this.inspect(pkg.files);
    const prev = existing?.rec.granted || [];
    const newPermissions = manifest.permissions.filter((p) => !prev.includes(p));
    const silent = existing && !newPermissions.length && pkg.source?.type === "unpacked";
    if (!silent) {
      if (typeof ask !== "function") throw new Error("Installing an extension needs the user's consent.");
      if (!(await ask({ manifest, existing, warnings, source: pkg.source, newPermissions }))) return null;
    }
    const rec = {
      id: manifest.id,
      raw, // the manifest as written; it is validated again every time the extension loads
      files: pkg.files,
      enabled: existing ? existing.rec.enabled !== false : true,
      granted: manifest.permissions.slice(),
      settings: existing?.rec.settings || {},
      source: pkg.source || { type: "file" },
      installedAt: existing?.rec.installedAt || Date.now(),
      updatedAt: Date.now(),
    };
    if (existing) {
      this.#unregister(existing);
      this.exts.delete(manifest.id);
    }
    const ext = this.#add(rec);
    if (existing) ext.panelState = existing.panelState;
    else this.#startClosed(ext);
    ext.dirHandle = pkg.dirHandle || existing?.dirHandle || null;
    await this.#persist(ext);
    this.#log(ext, "info", `${existing ? `Updated to ${manifest.version}` : `Installed ${manifest.version}`} (${rec.source.type})`);
    this.emit("change");
    if (ext.state === "inactive") {
      this.#fireStart();
    }
    return { id: manifest.id, updated: !!existing };
  }

  /** A layout the person arranged before this extension existed does not open its panels. */
  #startClosed(ext) {
    const cz = this.app.customize;
    const stored = this.app.prefs?.layout || {};
    if (!cz) return;
    for (const p of ext.manifest.contributes.panels) {
      const pid = ext.panelIds?.get(p.id);
      for (const [key] of p.studios.flatMap(dockDefsOf)) if (pid && stored[key] && !(stored[key].hidden || []).includes(pid)) cz.setLayout(key, { ...stored[key], hidden: [...(stored[key].hidden || []), pid] }, { keepDock: true });
    }
  }

  async uninstall(id) {
    const ext = this.exts.get(id);
    if (!ext) return;
    this.#unregister(ext);
    this.exts.delete(id);
    clearInterval(ext.watch);
    await kvDelete(`ext:rec:${id}`);
    await kvDelete(`ext:data:${id}`);
    await kvSet(INDEX_KEY, [...this.exts.keys()]);
    coreLog.log("info", "extensions", `Uninstalled ${id}`);
    this.emit("change");
  }

  async setEnabled(id, on) {
    const ext = this.exts.get(id);
    if (!ext) return;
    ext.rec.enabled = !!on;
    if (!ext.valid) return;
    if (on) {
      ext.state = "inactive";
      ext.error = null;
      ext.crashes = 0;
      ext.stops = [];
      ext.hung = false;
      this.#register(ext);
      this.#fireStart();
    } else {
      this.#unregister(ext);
      ext.state = "disabled";
    }
    await this.#persist(ext);
    this.#log(ext, "info", on ? "Enabled" : "Disabled");
    this.emit("change");
  }

  async setGranted(id, perms) {
    const ext = this.exts.get(id);
    if (!ext?.valid) return;
    ext.rec.granted = perms.filter((p) => ext.manifest.permissions.includes(p));
    ext.dispatcher.setGranted(ext.rec.granted);
    await this.#persist(ext);
    this.emit("change");
    this.app.emit("extensions:vibe");
  }

  /** Restarts an extension (re-reads the folder for unpacked extensions). */
  async reload(id) {
    const ext = this.exts.get(id);
    if (!ext) return;
    if (ext.dirHandle) {
      const files = await readDirHandle(ext.dirHandle);
      await this.install({ files, source: { type: "unpacked", name: ext.dirHandle.name }, dirHandle: ext.dirHandle }, null);
      return;
    }
    const wasActive = ext.state === "active";
    this.#unregister(ext);
    ext.state = ext.valid ? (ext.rec.enabled === false ? "disabled" : "inactive") : "invalid";
    ext.error = ext.valid ? null : ext.error;
    if (ext.valid && ext.rec.enabled !== false) this.#register(ext);
    if (wasActive || ext.manifest?.activationEvents.includes("onStartup")) this.activate(id).catch(() => {});
    this.emit("change");
  }

  /** Developer mode: poll an unpacked folder (File System Access API) and hot-reload on change. */
  watch(id, on) {
    const ext = this.exts.get(id);
    if (!ext?.dirHandle) return false;
    clearInterval(ext.watch);
    ext.watching = !!on;
    if (on) {
      let sig = null;
      ext.watch = setInterval(async () => {
        try {
          const s = await dirSignature(ext.dirHandle);
          if (sig && s !== sig) await this.reload(id).catch((err) => this.#log(ext, "error", `Hot reload failed: ${err.message}`));
          sig = s;
        } catch (err) {
          this.#log(ext, "warn", `Watching stopped: ${err.message}`);
          clearInterval(ext.watch);
          ext.watching = false;
          this.emit("change");
        }
      }, 1500);
    }
    this.emit("change");
    return true;
  }

  /** Downloads a package (https only, or http://localhost while developing) and unpacks it. */
  async fetchPackage(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      throw new Error("That is not a valid URL.");
    }
    const loop = u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
    if (u.protocol !== "https:" && !loop) throw new Error("Extensions can only be downloaded over https.");
    if (!networkAllowed(this.app, u.href)) throw new Error("Network access is blocked: offline mode is on (Settings ▸ Security and privacy).");
    const res = await fetch(u.href, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (!res.ok) throw new Error(`The download failed (HTTP ${res.status}).`);
    const len = +res.headers.get("content-length") || 0;
    if (len > 24 * 1024 * 1024) throw new Error("The package is larger than 24 MB.");
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 24 * 1024 * 1024) throw new Error("The package is larger than 24 MB.");
    const { unpackExtension } = await import("./zip.js");
    return { files: unpackExtension(bytes), source: { type: "url", url: u.href } };
  }
}

// ------------------------------------------------------------------ folders (developer mode)

async function* walkDir(handle, prefix = "") {
  for await (const [name, h] of handle.entries()) {
    if (/^(\.git|node_modules|\.DS_Store)$/.test(name)) continue;
    if (h.kind === "directory") yield* walkDir(h, `${prefix}${name}/`);
    else yield [`${prefix}${name}`, h];
  }
}

export async function readDirHandle(handle) {
  const files = {};
  let n = 0;
  let total = 0;
  for await (const [path, fh] of walkDir(handle)) {
    if (++n > 500) throw new Error("The folder has more than 500 files.");
    const f = await fh.getFile();
    total += f.size;
    if (total > 24 * 1024 * 1024) throw new Error("The folder is larger than 24 MB.");
    files[path] = new Uint8Array(await f.arrayBuffer());
  }
  return files;
}

async function dirSignature(handle) {
  const parts = [];
  for await (const [path, fh] of walkDir(handle)) {
    const f = await fh.getFile();
    parts.push(`${path}:${f.size}:${f.lastModified}`);
  }
  return parts.sort().join("|");
}

