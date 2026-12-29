// The code that runs INSIDE every extension frame (background frame and panels): it exposes the versioned
// `openfini` API object and speaks the RPC protocol with the host (see rpc.js). It is written as a normal
// function so it is syntax-checked and minified with the app; the host serializes it with toString().
// It never runs in the app's own context. `__OFX_CFG` is defined by the script that precedes it.
// It runs in two places: a dedicated Worker started by the extension's relay frame (background scripts, see html.js;
// the host can then stop a runaway loop) or directly in a frame (panels, and background scripts when the frame cannot
// start a worker). In a worker there is no document and the relay frame forwards every message.
/* eslint-disable no-undef */
function runtime() {
  const CFG = __OFX_CFG;
  const G = globalThis;
  const inWorker = typeof document === "undefined";
  const CALL_TIMEOUT = 11 * 60_000; // longer than every host-side limit; only frees promises the host never answers
  const pending = new Map();
  const commands = new Map();
  const tools = new Map();
  const assetFns = new Map(); // assets.registerSource: id -> { search, load }
  const engineFns = new Map(); // engines.register: id -> { run, stop? }
  const events = new Map();
  const listeners = { message: new Set(), settings: new Set() };
  let seq = 0;
  let settings = CFG.settings || {};
  const send = inWorker ? (m) => G.postMessage({ ofx: 1, ...m }) : (m) => parent.postMessage({ ofx: 1, ...m }, "*");
  const call = (m, p) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Object.assign(new Error(`${m} got no answer`), { code: "TIMEOUT" }));
      }, CALL_TIMEOUT);
      pending.set(id, { resolve, reject, timer });
      send({ t: "req", id, m, p: p || {} });
    });
  const fmt = (a) => a.map((x) => (typeof x === "string" ? x : x instanceof Error ? x.stack || x.message : (() => { try { return JSON.stringify(x); } catch { return String(x); } })())).join(" ");
  const log = (level, ...a) => send({ t: "log", level, text: fmt(a).slice(0, 4000) });
  for (const k of ["log", "info", "warn", "error", "debug"]) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      orig(...a);
      log(k === "log" || k === "debug" ? "info" : k, ...a);
    };
  }
  addEventListener("error", (e) => log("error", e.message || "Script error", e.filename ? `(${e.lineno}:${e.colno})` : ""));
  addEventListener("unhandledrejection", (e) => log("error", "Unhandled rejection:", e.reason));

  const applyTheme = (vars) => {
    if (inWorker) return;
    for (const [k, v] of Object.entries(vars || {})) document.documentElement.style.setProperty(k, v);
  };
  applyTheme(CFG.theme);

  // Texts of the package's locales/<code>.json; the English text is the key. Same placeholder and plural syntax as the app,
  // without nesting: "Fill {n, plural, one {# layer} other {# layers}} with {what}".
  const messages = CFG.messages || {};
  const locale = CFG.locale || "en-US";
  const translate = (text, params) => {
    const src = String(messages[text] ?? text);
    if (!params) return src;
    const show = (v) => (typeof v === "number" ? v.toLocaleString(locale) : String(v ?? ""));
    return src.replace(/\{(\w+),\s*plural,\s*((?:=?\w+\s*\{[^{}]*\}\s*)+)\}|\{(\w+)\}/g, (m, name, forms, plain) => {
      if (plain) return plain in params ? show(params[plain]) : m;
      const n = Number(params[name]);
      const all = Object.fromEntries([...forms.matchAll(/(=?\w+)\s*\{([^{}]*)\}/g)].map((x) => [x[1], x[2]]));
      return (all[`=${n}`] ?? all[new Intl.PluralRules(locale).select(n)] ?? all.other ?? "").replace(/#/g, show(n));
    });
  };
  /** Translates the static HTML of a panel: every text and label that has a translation. */
  const translatePage = () => {
    document.documentElement.lang = locale;
    if (!Object.keys(messages).length) return;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = n.data.trim();
      if (text && messages[text] && !/^(script|style)$/i.test(n.parentNode.nodeName)) n.data = n.data.replace(text, () => messages[text]);
    }
    for (const el of document.body.querySelectorAll("[title],[placeholder],[aria-label]")) for (const a of ["title", "placeholder", "aria-label"]) if (messages[el.getAttribute(a)]) el.setAttribute(a, messages[el.getAttribute(a)]);
  };

  async function invoke(m, p) {
    switch (m) {
      case "command.run": {
        const fn = commands.get(p.id);
        if (typeof fn !== "function") throw new Error(`Command “${p.id}” has no handler. Call openfini.commands.register("${p.id}", fn) while activating.`);
        return (await fn(p.args)) ?? null;
      }
      case "tool.run": {
        const fn = tools.get(p.name);
        if (typeof fn !== "function") throw new Error(`Vibe tool “${p.name}” has no handler.`);
        return (await fn(p.args)) ?? null;
      }
      case "engine.run": {
        const e = engineFns.get(p.id);
        if (!e) throw new Error(`Engine “${p.id}” has no handler.`);
        if (p.op === "stop") return (await e.stop?.()) ?? null;
        return (await e.run(...(p.args || []))) ?? null;
      }
      case "asset.run": {
        const s = assetFns.get(p.id);
        if (!s) throw new Error(`Asset source “${p.id}” has no handler.`);
        return (await (p.op === "search" ? s.search(p.arg) : s.load(p.arg))) ?? null;
      }
      case "event":
        for (const fn of events.get(p.name) || []) try { fn(p.payload); } catch (e) { log("error", e); }
        return null;
      case "settings":
        settings = p.values;
        for (const fn of listeners.settings) try { fn(settings); } catch (e) { log("error", e); }
        return null;
      case "theme":
        applyTheme(p.vars);
        return null;
      case "message":
        for (const fn of listeners.message) try { fn(p.data); } catch (e) { log("error", e); }
        return null;
      case "deactivate":
        if (typeof G.deactivate === "function") await G.deactivate();
        return null;
      case "ping":
        return "pong";
      default:
        throw new Error(`Unknown host call ${m}`);
    }
  }

  addEventListener("message", async (e) => {
    const d = e.data;
    if ((!inWorker && e.source !== parent) || !d || d.ofx !== 1) return;
    if (d.t === "res") {
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      clearTimeout(p.timer);
      if (d.ok) p.resolve(d.r);
      else p.reject(Object.assign(new Error(d.e?.message || "Call failed"), { code: d.e?.code }));
    } else if (d.t === "inv") {
      try {
        send({ t: "ires", id: d.id, ok: true, r: await invoke(d.m, d.p || {}) });
      } catch (err) {
        send({ t: "ires", id: d.id, ok: false, e: { code: "EXT_ERROR", message: String((err && err.message) || err).slice(0, 600) } });
      }
    }
  });

  // navigator.clipboard is closed to frames of another origin, the older command is not
  const copyText = async (text) => {
    if (inWorker) throw new Error("ui.copyText works in panels only.");
    const back = document.activeElement;
    const area = document.createElement("textarea");
    area.value = String(text);
    area.setAttribute("aria-hidden", "true");
    area.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      /* not allowed here */
    }
    area.remove();
    back?.focus?.();
    return ok;
  };

  const need = (v, name) => {
    if (typeof v !== "function") throw new TypeError(`${name} must be a function`);
  };
  const api = {
    apiVersion: 1,
    extension: Object.freeze({ id: CFG.id, version: CFG.version, panel: CFG.panelId || null }),
    commands: {
      register(id, fn) {
        need(fn, "handler");
        commands.set(id, fn);
        return call("commands.register", { id });
      },
      execute: (id, args) => call("commands.execute", { id, args }),
    },
    ui: {
      showMessage: (text, kind = "info") => call("ui.showMessage", { text: String(text), kind }),
      confirm: (text, opts = {}) => call("ui.confirm", { text: String(text), ...opts }),
      prompt: (label, opts = {}) => call("ui.prompt", { label: String(label), ...opts }),
      form: (spec) => call("ui.form", spec),
      openPanel: (id) => call("ui.openPanel", { id }),
      setStatus: (text) => call("ui.setStatus", { text: String(text) }),
      /** Panels only, right after a click or key: copies text and tells whether it worked. */
      copyText,
    },
    document: {
      info: () => call("document.info"),
      pageInfo: () => call("document.pageInfo"),
      readSelection: () => call("document.readSelection"),
      readLayers: (opts) => call("document.readLayers", opts || {}),
      listTools: () => call("document.listTools"),
      callTool: (name, args) => call("document.callTool", { name, args: args || {} }),
      place: (opts) => call("document.place", opts || {}),
      export: (opts) => call("document.export", opts || {}),
      /** Runs `fn` so that all its document changes are one undo step (commands already are). */
      async group(label, fn) {
        need(fn, "fn");
        const id = await call("document.beginGroup", { label: String(label) });
        try {
          return await fn();
        } finally {
          if (id) await call("document.endGroup", { id });
        }
      },
    },
    i18n: {
      /** Language of the app, e.g. "de-DE". */
      locale,
      /** Translates an English text with locales/<code>.json of the package. */
      t: translate,
    },
    panel: {
      /** What setState stored for this panel since OpenFini started, or null: a panel is loaded again whenever it moves. */
      getState: () => call("panel.getState"),
      setState: (value) => call("panel.setState", { value }),
    },
    studio: { current: () => call("studio.current"), list: () => call("studio.list"), set: (id) => call("studio.set", { id }) },
    storage: {
      get: (key, fallback) => call("storage.get", { key }).then((v) => (v === null || v === undefined ? fallback : v)),
      set: (key, value) => call("storage.set", { key, value }),
      delete: (key) => call("storage.delete", { key }),
      keys: () => call("storage.keys"),
      clear: () => call("storage.clear"),
    },
    settings: {
      get: (key) => settings[key],
      getAll: () => ({ ...settings }),
      onChange(fn) {
        need(fn, "listener");
        listeners.settings.add(fn);
        return () => listeners.settings.delete(fn);
      },
    },
    network: { fetch: (url, init) => call("network.fetch", { url: String(url), init: init || {} }) },
    files: {
      open: (opts) => call("files.open", opts || {}),
      save: (opts) => call("files.save", opts),
    },
    events: {
      on(name, fn) {
        need(fn, "listener");
        if (!events.has(name)) {
          events.set(name, new Set());
          call("events.subscribe", { event: name }).catch((e) => { events.delete(name); log("error", e.message); });
        }
        events.get(name).add(fn);
        return () => events.get(name)?.delete(fn);
      },
    },
    vibe: {
      registerTool(def, handler) {
        const spec = typeof def === "string" ? { name: def } : def;
        const fn = handler || spec.handler;
        need(fn, "handler");
        tools.set(spec.name, fn);
        const { handler: _h, ...plain } = spec;
        return call("vibe.registerTool", plain);
      },
      registerSkill: (def) => call("vibe.registerSkill", def),
    },
    engines: {
      /** { kind: "stt"|"tts"|"search"|"rag-loader"|"ocr", id, label, local, extensions?, endpoint?, run(input, options), stop? } */
      register(def) {
        need(def && def.run, "run");
        engineFns.set(def.id, { run: def.run, stop: def.stop });
        const { run: _r, stop: _s, ...plain } = def;
        return call("engines.register", plain);
      },
    },
    assets: {
      /** { id, name, description?, url?, search({ query, limit }) -> [{ id, name, set, author, license, url }], load({ id }) -> { svg, mono } } */
      registerSource(def) {
        need(def && def.search, "search");
        need(def && def.load, "load");
        assetFns.set(def.id, { search: def.search, load: def.load });
        const { search: _s, load: _l, ...plain } = def;
        return call("assets.registerSource", plain);
      },
    },
    messages: {
      post: (data) => call("messages.post", { data }),
      onMessage(fn) {
        need(fn, "listener");
        listeners.message.add(fn);
        return () => listeners.message.delete(fn);
      },
    },
    log: (...a) => log("info", ...a),
  };
  const freeze = (o) => {
    for (const v of Object.values(o)) if (v && typeof v === "object") freeze(v);
    return Object.freeze(o);
  };
  if (!inWorker && typeof G.__ofxKit === "function") api.kit = G.__ofxKit(api);
  Object.defineProperty(G, "openfini", { value: freeze(api), writable: false, configurable: false });

  G.__ofxBoot = async () => {
    try {
      if (G.__ofxLoadError) throw G.__ofxLoadError;
      if (CFG.panel && !inWorker) {
        translatePage();
        // the app never sees the keys pressed in a frame: undo right after a click in the panel has to work anyway
        addEventListener("keydown", (e) => {
          if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented || /^(textarea|select)$/i.test(e.target.nodeName) || (e.target.nodeName === "INPUT" && /^(text|number|search|url|email)$/.test(e.target.type))) return;
          const k = e.key.toLowerCase();
          const tool = k === "z" ? (e.shiftKey ? "redo" : "undo") : k === "y" ? "redo" : "";
          if (!tool) return;
          e.preventDefault();
          call("document.callTool", { name: tool, args: {} }).catch(() => {});
        });
      }
      if (!CFG.panel && typeof G.activate === "function") await G.activate(G.openfini);
      send({ t: "ready", mode: inWorker ? "worker" : "frame" });
    } catch (err) {
      send({ t: "ready", error: String((err && err.message) || err).slice(0, 600) });
    }
  };
}

export const RUNTIME_SRC = `(${runtime.toString()})()`;
