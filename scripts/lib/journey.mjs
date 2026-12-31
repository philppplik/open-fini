// Scripted journeys: the real app in a headless browser, driven with real mouse and keyboard events. Used by
// scripts/journeys.mjs (npm run journeys); how to write one is described in docs/testing-journeys.md. No dependencies.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { evaluate, newPage, sleep } from "./cdp.mjs";
import { scriptLiteral } from "../../app/src/engine/web/local-serve.js";

const VIEW = { width: 1280, height: 800 };
const MODS = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 };
// key name → [code, virtual key code, text]
const KEYS = {
  Enter: ["Enter", 13, "\r"], Escape: ["Escape", 27], Tab: ["Tab", 9], Backspace: ["Backspace", 8], Delete: ["Delete", 46], Space: ["Space", 32, " "],
  ArrowLeft: ["ArrowLeft", 37], ArrowUp: ["ArrowUp", 38], ArrowRight: ["ArrowRight", 39], ArrowDown: ["ArrowDown", 40],
  Home: ["Home", 36], End: ["End", 35], PageUp: ["PageUp", 33], PageDown: ["PageDown", 34], F2: ["F2", 113], F5: ["F5", 116],
};
const PUNCTUATION = { "[": ["BracketLeft", 219], "]": ["BracketRight", 221], ";": ["Semicolon", 186], "'": ["Quote", 222], ",": ["Comma", 188], ".": ["Period", 190], "/": ["Slash", 191], "\\": ["Backslash", 220], "=": ["Equal", 187], "-": ["Minus", 189] };

/** Protocol fields of one key ("a", "Enter", "]"). */
export function keyFields(key) {
  if (KEYS[key]) return { key: key === "Space" ? " " : key, code: KEYS[key][0], vk: KEYS[key][1], text: KEYS[key][2] };
  if (PUNCTUATION[key]) return { key, code: PUNCTUATION[key][0], vk: PUNCTUATION[key][1], text: key };
  if (/^[a-z]$/i.test(key)) return { key: key.toLowerCase(), code: `Key${key.toUpperCase()}`, vk: key.toUpperCase().charCodeAt(0), text: key.toLowerCase() };
  if (/^\d$/.test(key)) return { key, code: `Digit${key}`, vk: key.charCodeAt(0), text: key };
  throw new Error(`unknown key ${key}`);
}

/** Splits "Mod+Shift+Z" into { modifiers, key }; Mod is Ctrl (Cmd on macOS). */
export function parseChord(chord, mac = process.platform === "darwin") {
  const parts = chord.split("+");
  const key = parts.pop();
  let modifiers = 0;
  for (const p of parts) modifiers |= MODS[p === "Mod" ? (mac ? "Meta" : "Ctrl") : p] || 0;
  return { modifiers, key };
}

// Runs in the page before the app: helpers every journey can use as window.jt.
export const PAGE_HELPERS = `(() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  // every element, open shadow roots included, in document order
  const all = (root = document, out = []) => { for (const el of root.querySelectorAll("*")) { out.push(el); if (el.shadowRoot) all(el.shadowRoot, out); } return out; };
  const top = () => [...document.querySelectorAll("sl-dialog[open]")].pop() || document;
  window.jt = {
    visible, all,
    /** The visible element for a CSS selector or for "text=Label" (the deepest one whose whole text or label matches). */
    find(what, within) {
      const root = within ? document.querySelector(within) : null;
      if (!what.startsWith("text=")) return [...(root || document).querySelectorAll(what)].find(visible) || null;
      const text = what.slice(5);
      const label = (el) => el.textContent.trim() === text || el.getAttribute("aria-label") === text || el.getAttribute("label") === text;
      for (const r of root ? [root] : [top(), document]) {
        const hit = [...r.querySelectorAll("*")].filter((el) => label(el) && visible(el)).pop();
        if (hit) return hit;
      }
      return null;
    },
    center(what, within) {
      const el = jt.find(what, within);
      if (!el) return null;
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    dialog: () => [...document.querySelectorAll("sl-dialog[open]")].pop() || null,
    frames: (n = 2) => new Promise((r) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : r()); step(); setTimeout(r, 250); }), // a hidden page gets no frames
  };
})()`;

/** One journey's page. All positions are CSS pixels of the window. */
export class Journey {
  constructor(page, { base, shots, log }) {
    this.page = page;
    this.s = page.s;
    this.base = base;
    this.shots = shots;
    this.log = log;
    this.errors = [];
    this.allowed = [/Blocked attempt to show a 'beforeunload'/]; // a reload with unsaved work, which a journey does on purpose
    this.step = 0;
    this.mouse = { x: 0, y: 0 };
  }

  /** Errors that match one of these patterns do not fail the journey. Say why next to the call. */
  allow(...patterns) {
    this.allowed.push(...patterns);
  }

  /** Collects every error of the page in `errors`. */
  async watch() {
    this.page.on((method, p) => {
      if (method === "Runtime.exceptionThrown") this.errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
      else if (method === "Runtime.consoleAPICalled" && p.type === "error") this.errors.push(p.args.map((a) => a.value ?? a.description ?? "").join(" "));
      else if (method === "Page.javascriptDialogOpening") this.s("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}); // "Leave site?"
      else if (method === "Log.entryAdded" && p.entry.level === "error") this.errors.push(`${p.entry.text} ${p.entry.url || ""}`);
    });
    await this.s("Log.enable");
  }

  async open({ studio = "vector", lang = "en", theme = "light", view = VIEW, query = "", prefs = {} } = {}) {
    const { s } = this;
    await this.watch();
    await s("Emulation.setFocusEmulationEnabled", { enabled: true });
    await s("Page.bringToFront");
    await s("Emulation.setDeviceMetricsOverride", { ...view, deviceScaleFactor: 1, mobile: false });
    await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }] });
    const stored = JSON.stringify({ language: lang, theme, ...prefs });
    await s("Page.addScriptToEvaluateOnNewDocument", { source: `${PAGE_HELPERS};
      try { if (!localStorage.getItem("openfini.prefs.v1")) localStorage.setItem("openfini.prefs.v1", ${scriptLiteral(stored)}); } catch {}` });
    this.query = `studio=${studio}&notour${query ? `&${query}` : ""}`;
    await this.load();
  }

  async load() {
    await this.s("Page.navigate", { url: `${this.base}/?${this.query}` });
    await this.until(() => window.openfini?.cv && !document.querySelector(".of-splash"), "the app to start");
    await this.settle();
  }

  /** Runs a function in the page with JSON arguments. It sees `openfini` (the app) and `jt` (helpers). */
  eval(fn, ...args) {
    this.now = [...(this.now || []).slice(-2), String(fn).replace(/\s+/g, " ").slice(0, 120)];
    return evaluate(this.s, `(${fn})(...${JSON.stringify(args)})`);
  }

  /** Waits until a page function returns something truthy, and returns it (true for elements and documents). */
  async until(fn, what = String(fn), timeout = 15000, ...args) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      const v = await evaluate(this.s, `(async (v) => ((v = await v), v && (v.nodeType || v.history) ? true : v))((${fn})(...${JSON.stringify(args)}))`).catch((err) => ((last = err), null));
      if (v) return v;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${what}${last ? ` (${last.message.split("\n")[0]})` : ""}`);
  }

  settle() {
    return this.eval(() => window.jt.frames(3));
  }

  // ------------------------------------------------------------------ mouse and keyboard

  async #mouse(type, x, y, more = {}) {
    await this.s("Input.dispatchMouseEvent", { type, x, y, button: "none", buttons: 0, ...more });
    this.mouse = { x, y };
  }

  async at(target, within) {
    if (typeof target !== "string") return target;
    return this.until((w, i) => window.jt.center(w, i), `“${target}”${within ? ` in ${within}` : ""}`, 8000, target, within);
  }

  /** Clicks a CSS selector, "text=Label" or { x, y }. */
  async click(target, { within, count = 1, button = "left", modifiers = 0 } = {}) {
    const { x, y } = await this.at(target, within);
    await this.#mouse("mouseMoved", x, y, { modifiers });
    for (let i = 1; i <= count; i++) {
      await this.#mouse("mousePressed", x, y, { button, buttons: button === "right" ? 2 : 1, clickCount: i, modifiers });
      await this.#mouse("mouseReleased", x, y, { button, clickCount: i, modifiers });
    }
    await this.settle();
  }

  async drag(from, to, { steps = 6, modifiers = 0 } = {}) {
    const a = await this.at(from);
    const b = await this.at(to);
    await this.#mouse("mouseMoved", a.x, a.y, { modifiers });
    await this.#mouse("mousePressed", a.x, a.y, { button: "left", buttons: 1, clickCount: 1, modifiers });
    for (let i = 1; i <= steps; i++) await this.#mouse("mouseMoved", a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps, { button: "left", buttons: 1, modifiers });
    await this.#mouse("mouseReleased", b.x, b.y, { button: "left", clickCount: 1, modifiers });
    await this.settle();
  }

  /** Presses a shortcut or key: "Mod+Z", "Enter", "v". */
  async key(chord, times = 1) {
    this.now = [...(this.now || []).slice(-2), `key ${chord}`];
    const { modifiers, key } = parseChord(chord);
    const { vk, text, ...f } = keyFields(key);
    const plain = !(modifiers & ~MODS.Shift);
    const out = { ...f, modifiers, windowsVirtualKeyCode: vk };
    if (modifiers & MODS.Shift && /^[a-z]$/.test(f.key)) out.key = f.key.toUpperCase();
    for (let i = 0; i < times; i++) {
      await this.s("Input.dispatchKeyEvent", { type: plain && text ? "keyDown" : "rawKeyDown", ...out, ...(plain && text ? { text: modifiers ? text.toUpperCase() : text } : {}) });
      await this.s("Input.dispatchKeyEvent", { type: "keyUp", ...out });
    }
    await this.settle();
  }

  /** Types text into whatever has the focus. */
  async type(text) {
    await this.s("Input.insertText", { text });
    await this.settle();
  }

  // ------------------------------------------------------------------ the app

  /** Runs an app command and waits for it. */
  async run(id, args) {
    const ok = await this.eval(async (c, a) => {
      if (!window.openfini.commands.has(c)) throw new Error(`no command ${c}`);
      if (!window.openfini.isEnabled(c)) return false;
      await window.openfini.run(c, a);
      return true;
    }, id, args);
    if (!ok) throw new Error(`the command ${id} is disabled`);
    await this.settle();
  }

  /** Opens a file as if it was dropped on the window. `data` is text or a Uint8Array. */
  async openFile(name, data, type = "") {
    const b64 = Buffer.from(data).toString("base64");
    await this.eval(async (n, b, mime) => {
      const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
      const { openDroppedFiles } = await import("/src/ui/open-drop.js");
      await openDroppedFiles(window.openfini, [{ path: n, file: new File([bytes], n, { type: mime }) }]);
    }, name, b64, type);
    await this.settle();
  }

  /** A point of the active page (page units) as window pixels. */
  point(x, y) {
    return this.eval((px, py) => {
      const [sx, sy] = window.openfini.pageToScreen(px, py);
      const r = (window.openfini.cv.stage).getBoundingClientRect();
      return { x: r.left + sx, y: r.top + sy };
    }, x, y);
  }

  // ------------------------------------------------------------------ checks

  ok(value, message) {
    if (!value) throw new Error(message);
  }

  equal(actual, expected, message) {
    const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
    if (a !== b) throw new Error(`${message}: expected ${b?.slice(0, 300)}, got ${a?.slice(0, 300)}`);
  }

  async shot(name) {
    if (!this.shots) return;
    const { data } = await this.s("Page.captureScreenshot", { format: "png" });
    await mkdir(this.shots, { recursive: true });
    await writeFile(join(this.shots, `${this.name}-${String(++this.step).padStart(2, "0")}-${name}.png`), Buffer.from(data, "base64"));
  }

  checkErrors() {
    const bad = this.errors.filter((e) => !this.allowed.some((p) => p.test(e)));
    if (bad.length) throw new Error(`${bad.length} error(s) in the console:\n    ${[...new Set(bad)].slice(0, 5).join("\n    ")}`);
  }
}

/** A browser that stopped answering must not hold up the whole run: opening and closing a page have limits, too. */
export function within(promise, ms, what) {
  let timer;
  return Promise.race([promise, new Promise((_, no) => (timer = setTimeout(() => no(Object.assign(new Error(`${what}: no answer from the browser after ${ms / 1000} s`), { stalled: true })), ms)))]).finally(() => clearTimeout(timer));
}

/** Runs one journey in its own browser context (fresh storage). Returns { name, ms, error }. */
export async function runJourney(cdp, def, { base, shots, log = () => {}, timeout = 60000 }) {
  const t0 = Date.now();
  let page;
  try {
    page = await within(newPage(cdp), 20000, "opening a page");
  } catch (error) {
    return { name: def.name, ms: Date.now() - t0, error };
  }
  const j = new Journey(page, { base, shots, log });
  j.name = def.name;
  let timer;
  let error = null;
  try {
    const work = (async () => {
      await j.open(def.options);
      await def.run(j);
      await j.shot("end");
      j.checkErrors();
    })();
    work.catch(() => {}); // after a timeout the rest of the journey fails on the closed page
    await Promise.race([work, new Promise((_, no) => (timer = setTimeout(() => no(Object.assign(new Error(`took longer than ${timeout / 1000} s; the last steps were:\n    ${(j.now || []).join("\n    ")}`), { stalled: true })), timeout)))]);
  } catch (err) {
    error = err;
    await within(j.shot("failed"), 15000, "picture").catch(() => {});
    if (j.errors.length) err.message += `\n  console: ${[...new Set(j.errors)].slice(0, 5).join("\n           ")}`;
  } finally {
    clearTimeout(timer);
    await within(page.close(), 15000, "closing a page").catch(() => {});
  }
  return { name: def.name, ms: Date.now() - t0, error };
}
