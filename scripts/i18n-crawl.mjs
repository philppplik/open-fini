// Finds texts that stay English at runtime: opens the studios, menus, context menus, panels, tools, dialogs and settings
// of the real app in a headless browser, with every translation wrapped in ⟦…⟧. A visible text without these marks did
// not come from the catalog. Complements scripts/i18n-lint.mjs, which reads the source. See docs/i18n.md ▸ The guard.
//
//   npm run i18n:crawl                       every area
//   npm run i18n:crawl -- vector settings    only areas whose name contains one of the words
//   npm run i18n:crawl -- --root dist        another build of the app
//   npm run i18n:crawl -- --cut 400          German labels that are cut off or reach out of their box at a window width
//   CHROME_PATH=/usr/bin/chromium npm run i18n:crawl
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { launchBrowser, newPage, sleep } from "./lib/cdp.mjs";
import { Journey } from "./lib/journey.mjs";
import { isName } from "./lib/ui-texts.mjs";
import { installState, officeFixture } from "../tests/journeys/lib.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Commands that leave the page, need a person or take the app apart. */
const SKIP = /^voice\.|reload|safeMode|resetApp|print|quit|fullscreen|popout|newWindow|closeAll|present|signIn|desktop|lock$|theme|language|preferences|placeFiles/i;

/** Things that are the same in every language or that belong to the test document. */
const SAME = [
  /^[\w./-]+\.\w{2,5}$/, // file names
  /^(https?:|\/|#|\.\/)/,
  /^((Ctrl|Shift|Alt|Strg|Umschalt|Cmd|Mod|Esc|Enter|Tab|Space|Del|Home|End|F\d+|[A-Z\d]|[^\p{L}\s])[+\s–/,-]*)+$/u, // keys
  /^[\d.,\s×x:%°()-]*(px|pt|mm|cm|in|dpi|ppi|fps|kB|KB|MB|GB|ms|s|em|rem|EV|K|°|RGB|sRGB|CMYK|Hz|kHz|dB|bit)?[\d.,\s×x:%°()]*$/,
  /^(Deutsch|English|Français|Español|Lorem|Inter|OpenFini)\b/,
  /^(Lab|HSL|HSB|fx)\b/, // color modes, function bar
  /^x\d\b|^[·\s]*x\d\.\w+$/, // the test documents
  /^\{\w+\}/, // file name pattern
  /^((Vector|Pixel|Layout|Code|Vibe|Office|Scene|Proto|World)([, ·]+|$))+$/, // studios
  /^(Dark Plus|Light Plus|Monokai|One Dark|Dracula|GitHub (Dark|Light)|Solarized (Dark|Light)|Nord|Night Owl|Gruvbox Dark|Tomorrow Night|Catppuccin Mocha|Quiet Light)$/, // color schemes
  /^(latexmk|(pdf|xe|lua)latex|tectonic|Microsoft [A-Z][a-z]+)\b/, // TeX programs, voices of Windows
];

const page = {
  /** Installs window.crawl: collects the texts in front of the user that have no marks. */
  // AI tool names and skill descriptions (.of-vtool, .of-vskill) are the words the model reads: English in every language.
  install: function () {
    const seen = new Map();
    const strip = (s) => {
      let out = "";
      let depth = 0;
      for (const c of s) c === "⟦" ? depth++ : c === "⟧" ? (depth = Math.max(0, depth - 1)) : depth || (out += c);
      return out;
    };
    const SKIP = "script,style,svg title,code,pre,kbd,samp,iframe,canvas,.cm-content,.cm-gutters,[contenteditable],[data-user-text],.of-doc-page,.of-canvas svg,.xterm,.of-assets__item,.of-diag__sec,.of-diag__row,.of-brand,.of-status__target,.of-vtool,.of-vskill,.of-vskills__tag,.of-vskills__tags,sl-option[value]:not([label]) .of-font";
    const place = (el) => {
      const parts = [];
      for (let e = el; e && parts.length < 3; e = e.parentElement || e.getRootNode()?.host) {
        const c = typeof e.className === "string" ? e.className.split(/\s+/).filter((x) => /^of-/.test(x))[0] : "";
        if (c || e.id || !parts.length) parts.unshift(c ? `.${c}` : e.id ? `#${e.id}` : e.localName);
      }
      return parts.join(" ");
    };
    const add = (s, el, how, area) => {
      const text = strip(String(s || "")).replace(/\s+/g, " ").trim();
      if (!/\p{L}{2}/u.test(text)) return;
      const key = text.slice(0, 200);
      if (!seen.has(key)) seen.set(key, `${area} · ${el ? place(el) : ""} ${how}`);
    };
    const ATTRS = ["title", "aria-label", "placeholder", "label", "help-text", "alt", "data-tip", "aria-description", "aria-roledescription"];
    window.crawl = {
      seen,
      add,
      scan(area, root = document.body) {
        const walk = (el) => {
          if (el.matches?.(SKIP)) return;
          const shown = el.getClientRects?.().length > 0 || el.localName === "sl-option" || el.localName === "option" || el.localName === "optgroup";
          if (shown || el === document.body) {
            for (const a of ATTRS) if (el.getAttribute?.(a)) add(el.getAttribute(a), el, `[${a}]`, area);
            for (const a of ["label", "helpText", "placeholder"]) if (el.localName.startsWith("sl-") && typeof el[a] === "string") add(el[a], el, `[${a}]`, area);
            for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) add(n.data, el, "", area);
          }
          for (const c of el.children) walk(c);
        };
        if (window.crawl.cut) return window.crawl.cutOff(area, root);
        walk(root);
        add(document.title.replace(/ — OpenFini$/, ""), null, "document title", area);
      },
      /** Texts that end in "…" or behind an edge, and controls outside the dialog or the window. */
      cutOff(area, root) {
        const W = window.innerWidth;
        for (const el of root.querySelectorAll("*")) {
          if (el.closest(SKIP) || el.closest("[contenteditable]") || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
          const text = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 90);
          if (!/\p{L}{3}/u.test(text) && !el.matches("select, input, sl-select, sl-input")) continue;
          const key = `${text} @ ${place(el)}`;
          const r = el.getBoundingClientRect();
          if (own && r.width > 2) {
            const range = document.createRange();
            range.selectNodeContents(el);
            const b = range.getBoundingClientRect();
            for (let p = el; p && p !== document.body; p = p.parentElement) {
              const cs = getComputedStyle(p);
              if (cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.position === "fixed") break;
              const q = p.getBoundingClientRect();
              const clips = cs.overflowX !== "visible" || p.matches("button, .of-btn, [role=tab]");
              if (clips && (b.right > q.right + 1.5 || b.left < q.left - 1.5) && !seen.has(key)) seen.set(key, `${area} · cut off by ${Math.round(Math.max(b.right - q.right, q.left - b.left))} px${el.title || el.dataset.tip ? ", with a tooltip" : ""}`);
              if (cs.overflowY === "hidden" && b.bottom > q.bottom + 4 && !seen.has(key)) seen.set(key, `${area} · cut off below by ${Math.round(b.bottom - q.bottom)} px`);
              if (clips) break;
            }
          }
          // the chosen entry of a list and the hint in an empty field have no box of their own: measure the words
          const field = el.matches("select") ? el.selectedOptions[0]?.label : el.matches("input:not([type=range]):not([type=color]):not([type=checkbox])") && !el.value ? el.placeholder : el.matches("sl-select, sl-input") ? el.shadowRoot?.querySelector("input")?.value || el.placeholder : "";
          if (field && r.width > 2) {
            const input = el.shadowRoot?.querySelector("input") || el;
            const cs = getComputedStyle(input);
            const pen = document.createElement("canvas").getContext("2d");
            pen.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            const room = input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
            const over = pen.measureText(field).width - room;
            const id = `${field} @ ${place(el)}`;
            if (room > 0 && over > 2 && !seen.has(id)) seen.set(id, `${area} · ${el.localName} too narrow by ${Math.round(over)} px`);
          }
          if (el.matches("button, input, select, sl-button, sl-select, sl-input") && r.right > W + 2 && !seen.has(key)) {
            let p = el.parentElement;
            while (p && !/auto|scroll/.test(getComputedStyle(p).overflowX)) p = p.parentElement;
            if (!p) seen.set(key, `${area} · outside the window by ${Math.round(r.right - W)} px`);
          }
        }
        for (const d of root.querySelectorAll?.("sl-dialog[open], dialog[open]") || []) {
          const body = d.shadowRoot?.querySelector("[part=body]") || d;
          const key = `dialog “${d.label || ""}” ${window.innerWidth}`;
          if (body.scrollWidth > body.clientWidth + 2 && !seen.has(key)) seen.set(key, `${area} · scrolls sideways by ${body.scrollWidth - body.clientWidth} px`);
        }
      },
      async close() {
        for (let i = 0; i < 6; i++) {
          const open = [...document.querySelectorAll("sl-dialog[open], dialog[open]")];
          if (!open.length) break;
          for (const d of open) d.hide ? d.hide() : d.close();
          await new Promise((r) => setTimeout(r, 60));
          for (const d of open) if (d.isConnected && i > 1) d.remove();
        }
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        for (const m of document.querySelectorAll(".of-ctx, .of-popup-menu")) m.remove();
      },
    };
    const app = window.openfini;
    app.on("toast", (x) => window.crawl.cut || add(x.message, null, "toast", window.crawl.area || ""));
    app.on("status", (x) => !window.crawl.cut && typeof x === "string" && add(x, null, "status", window.crawl.area || ""));
  },
  view: async function (area) {
    window.crawl.area = area;
    window.crawl.scan(area);
    const app = window.openfini;
    // menus
    for (const b of document.querySelectorAll(".of-menubar > *")) {
      b.click();
      await window.jt.frames(2);
      window.crawl.scan(`${area} menu`);
      for (const sub of document.querySelectorAll("[aria-haspopup=true][role=menuitem], .of-menu [aria-haspopup]")) {
        if (!sub.getClientRects().length || sub.closest(".of-menubar")) continue;
        sub.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false }));
        sub.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
        await window.jt.frames(1);
        window.crawl.scan(`${area} submenu`);
      }
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      document.body.click();
    }
    // the bar of options of every tool
    const { toolboxFor } = await import("/src/studios/index.js");
    const tools = (toolboxFor(app.studio) || []).flat(3).map((x) => x?.id || x?.toolId || x).filter((x) => typeof x === "string");
    for (const id of tools) {
      try {
        app.setTool(id);
      } catch {
        continue;
      }
      await window.jt.frames(1);
      window.crawl.scan(`${area} tool ${id}`);
    }
  },
  contexts: async function (area) {
    const done = new Set();
    const list = [...document.querySelectorAll("main *, .of-dock *, [class*=of-canvas], [role=tab], [role=treeitem], [role=option], [role=row], [role=listitem], .of-statusbar, .of-header *, canvas")];
    for (const el of list) {
      if (done.size > 70) break;
      const cls = `${el.localName}.${typeof el.className === "string" ? el.className.replace(/\bis-\S+/g, "").trim() : ""}`;
      const r = el.getBoundingClientRect();
      if (done.has(cls) || r.width < 4 || r.height < 4 || !el.isConnected) continue;
      done.add(cls);
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      await window.jt.frames(1);
      window.crawl.scan(`${area} context menu`);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }
    await window.crawl.close();
  },
  panels: async function () {
    const app = window.openfini;
    const { PANELS } = await import("/src/ui/panels/index.js");
    for (const [id, def] of Object.entries(PANELS)) {
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;left:0;top:0;width:320px;height:700px;overflow:auto;z-index:1";
      document.body.append(box);
      try {
        const p = def.create(app);
        box.append(p.el || p);
        p.show?.();
        await new Promise((r) => setTimeout(r, 250));
        window.crawl.scan(`panel ${id}`, box);
      } catch (err) {
        console.log(`panel ${id}: ${err.message}`);
      }
      box.remove();
    }
  },
  commandIds: (dialogs) => [...window.openfini.commands.values()].filter((c) => /…/.test(String(c.label)) === dialogs).map((c) => c.id),
  command: async function (id, area) {
    const app = window.openfini;
    window.crawl.area = `${area} ${id}`;
    if (!app.isEnabled(id)) return false;
    let r;
    try {
      r = app.run(id);
    } catch {
      return true;
    }
    if (r?.catch) r.catch(() => {});
    await new Promise((ok) => setTimeout(ok, 220));
    window.crawl.scan(`${area} ${id}`);
    // the tabs of a dialog
    const dlg = [...document.querySelectorAll("sl-dialog[open]")].pop();
    for (const tab of dlg?.querySelectorAll("[role=tab], sl-tab, .of-tabs button") || []) {
      tab.click();
      await window.jt.frames(2);
      window.crawl.scan(`${area} ${id}`, dlg);
    }
    await window.crawl.close();
    return true;
  },
  history: async function (area) {
    const doc = window.openfini.doc;
    for (const e of doc?.history?.entries || []) if (e.label) window.crawl.add((await import("/src/i18n/index.js")).tm?.(e.label) ?? e.label, null, "step name", area);
  },
  settingIds: async () => (await import("/src/ui/settings-dialog.js")).settingsSections(window.openfini).map((s) => s.id),
  settings: async function (id) {
    const app = window.openfini;
    const { settingsSections, settingsDialog } = await import("/src/ui/settings-dialog.js");
    for (const s of settingsSections(app).filter((x) => x.id === id)) {
      settingsDialog(app, s.id);
      await new Promise((r) => setTimeout(r, 500));
      window.crawl.scan(`settings ${s.id}`);
      for (const d of document.querySelectorAll("sl-dialog[open] details:not([open]), sl-dialog[open] sl-details:not([open])")) d.open = true;
      for (const tab of document.querySelectorAll("sl-dialog[open] [role=tab], sl-dialog[open] sl-tab")) {
        if (tab.id === "of-vset-voice") continue; // the speech functions end the page of a headless browser
        tab.click();
        await new Promise((r) => setTimeout(r, 200));
        window.crawl.scan(`settings ${s.id}`);
      }
      await window.crawl.close();
    }
  },
};

/** Documents to look at: name → function that runs in the page. */
const vectorDoc = async () => {
  const app = window.openfini;
  await window.jt.tool("create_document", { width: 800, height: 600, name: "x1" }).catch(() => app.newDoc({ name: "x1" }));
  const doc = app.doc;
  const { makeNode } = await import("/src/core/doc.js").catch(() => ({}));
  void makeNode, doc;
  await window.jt.tool("add_shape", { shape: "rect", x: 50, y: 50, width: 200, height: 100, fill: "#336699", name: "x2" }).catch(() => {});
  await window.jt.tool("add_text", { text: "x3", x: 300, y: 80, name: "x3" }).catch(() => {});
  app.setSelection?.([...app.doc.page.layers || app.doc.page.children || []].slice(0, 1).map((n) => n.id ?? n));
};

const AREAS = {
  empty: { studio: "vector" },
  vector: { studio: "vector", make: vectorDoc, panels: true, commands: true },
  pixel: { studio: "pixel", make: vectorDoc, commands: true },
  layout: { studio: "layout", make: vectorDoc, commands: true },
  code: {
    studio: "code",
    commands: true,
    make: async () => {
      const app = window.openfini;
      app.newDoc({ name: "x1" });
      app.setStudio("code");
      const { workspaceFor } = await import("/src/ui/code/workspace.js");
      workspaceFor(app, app.doc).createProject({ "index.html": "<!doctype html>\n<html><head><title>x</title></head><body><h1>x1</h1></body></html>\n", "style.css": "h1 { color: red }\n" });
      await window.jt.frames(6);
    },
  },
  vibe: { studio: "vibe", commands: true },
  document: { studio: "office", office: "document", commands: true },
  sheet: { studio: "office", office: "sheet", commands: true },
  slides: { studio: "office", office: "slides", commands: true },
  board: { studio: "office", office: "board", commands: true },
  scene: { studio: "scene", office: "scene", commands: true },
  proto: { studio: "proto", office: "proto", commands: true },
  world: { studio: "world", commands: true, make: async () => {
    (await import("/src/world/host.js")).newWorld(window.openfini, { starter: "studio" });
    await new Promise((r) => setTimeout(r, 1500));
  } },
  settings: { studio: "vector", settings: true },
};

async function crawlArea(browser, name, def, base, catalog, cut) {
  const p = await newPage(browser.cdp);
  const j = new Journey(p, { base, log: () => {} });
  const found = new Map();
  let ran = 0;
  try {
    if (!cut) await p.s("Fetch.enable", { patterns: [{ urlPattern: "*locales/de.json*" }] });
    p.on((method, x) => {
      if (method === "Fetch.requestPaused") p.s("Fetch.fulfillRequest", { requestId: x.requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: catalog }).catch(() => {});
    });
    await j.open({ studio: def.studio, lang: "de", ...(cut ? { view: { width: cut, height: 850 } } : {}), prefs: { tourDone: true } });
    await installState(j);
    await j.eval(page.install);
    if (cut) await j.eval(() => (window.crawl.cut = true));
    if (def.office) await j.eval(officeFixture, def.office);
    if (def.make) await j.eval(def.make);
    if (def.studio !== "office" && def.make) await j.eval((s) => window.openfini.studio !== s && window.openfini.setStudio(s), def.studio);
    await sleep(700);
    await j.eval(page.view, name);
    await j.eval(page.contexts, name);
    if (def.panels) await j.eval(page.panels);
    if (def.settings) {
      for (const id of await j.eval(page.settingIds)) {
        const ok = await Promise.race([j.eval(page.settings, id), sleep(20000).then(() => "no answer")]);
        if (ok === "no answer") console.log(`  settings ${id}: no answer`);
      }
    }
    if (def.commands) {
      for (const dialogs of cut ? [true] : [true, false]) {
        for (const id of (await j.eval(page.commandIds, dialogs)).filter((x) => !SKIP.test(x))) {
          const ok = await Promise.race([j.eval(page.command, id, name).catch((err) => err), sleep(6000).then(() => new Error("no answer"))]);
          if (ok instanceof Error) console.log(`  ${name}: ${id}: ${ok.message.split("\n")[0]}`);
          else if (ok) ran++;
        }
      }
      if (!cut) await j.eval(page.history, name);
    }
  } catch (err) {
    console.log(`  ${name}: ${err.message.split("\n")[0]}`);
  } finally {
    for (const [k, v] of await Promise.race([j.eval(() => [...window.crawl.seen]).catch(() => []), sleep(10000).then(() => [])])) found.set(k, v);
    await p.close().catch(() => {});
  }
  return { found, ran };
}

export async function crawl({ root = join(repo, "app"), words = [], names = [], cut = 0 } = {}) {
  const de = JSON.parse(await readFile(join(root, "src/i18n/locales/de.json"), "utf8"));
  const catalog = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(de).map(([k, v]) => [k, `⟦${v}⟧`])))).toString("base64");
  const server = createServer({ root });
  await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
  server.keepAliveTimeout = 120000;
  const browser = await launchBrowser(["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1", "--disable-gpu"]);
  const all = new Map();
  try {
    for (const [name, def] of Object.entries(AREAS)) {
      if (words.length && !words.some((w) => name.includes(w))) continue;
      const t0 = Date.now();
      const { found, ran } = await crawlArea(browser, name, def, `http://localhost:${server.address().port}`, catalog, cut);
      let n = 0;
      for (const [text, where] of found) {
        if (all.has(text)) continue;
        if (!cut && (isName(text) || names.includes(text) || SAME.some((re) => re.test(text)))) continue;
        all.set(text, where);
        console.log(`${JSON.stringify(text)}\t${where}`);
        n++;
      }
      console.log(`${name}: ${n} new texts, ${ran} commands (${Math.round((Date.now() - t0) / 1000)} s)`);
    }
  } finally {
    await browser.close();
    server.closeAllConnections?.();
    server.close();
  }
  return all;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--root");
  const root = i >= 0 ? resolve(args.splice(i, 2)[1]) : undefined;
  const c = args.indexOf("--cut");
  const cut = c >= 0 ? Number(args.splice(c, 2)[1]) || 1280 : 0;
  const all = await crawl({ root, words: args, cut });
  console.log(cut ? `${all.size} places are cut off at ${cut} px.` : `${all.size} visible texts did not come from the catalog.`);
}
