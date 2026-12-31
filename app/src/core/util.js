// Small, dependency-free helpers shared across OpenFini.

let counter = 0;
// Ids can end up in places where guessability matters (session keys, element ids shared between windows), so they come
// from the CSPRNG; without Web Crypto (very old engines) a clock-based value is the fallback.
import { t } from "../i18n/index.js";

const rand = () => {
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") return c.getRandomValues(new Uint32Array(1))[0].toString(36).padStart(6, "0").slice(-6);
  return (Date.now() % 2176782336).toString(36).padStart(6, "0");
};

/** Creates a short unique id such as `n_k3j9a2_1f`. */
export const uid = (prefix = "n") => `${prefix}_${rand()}${(counter++).toString(36)}`;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const round = (v, digits = 0) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
export const deg = (rad) => (rad * 180) / Math.PI;
export const rad = (d) => (d * Math.PI) / 180;

/** Deep clone for plain JSON-like data (arrays, objects, numbers, strings). */
export function clone(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = clone(v[i]);
    return out;
  }
  if (ArrayBuffer.isView(v)) return v.slice();
  const out = {};
  for (const k in v) {
    if (k.charCodeAt(0) === 95 /* _ */) continue; // runtime-only fields
    out[k] = clone(v[k]);
  }
  return out;
}

/** Structural equality for plain data. */
export function equal(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).filter((k) => k[0] !== "_");
  const kb = Object.keys(b).filter((k) => k[0] !== "_");
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!equal(a[k], b[k])) return false;
  return true;
}

export class Emitter {
  #h = new Map();
  on(type, fn) {
    let set = this.#h.get(type);
    if (!set) this.#h.set(type, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  }
  once(type, fn) {
    const off = this.on(type, (...a) => {
      off();
      fn(...a);
    });
    return off;
  }
  emit(type, payload) {
    const set = this.#h.get(type);
    if (set) for (const fn of [...set]) fn(payload);
  }
}

/** Runs `fn` at most once per animation frame. */
export function frameScheduler(fn) {
  let pending = false;
  return (...args) => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      fn(...args);
    });
  };
}

export function debounce(fn, ms) {
  let t = 0;
  const d = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  d.cancel = () => clearTimeout(t);
  d.flush = (...a) => {
    clearTimeout(t);
    fn(...a);
  };
  return d;
}

// What h() never makes, because names and values can come from documents, websites, rooms, extensions and AI answers:
// elements that run or load code, attributes that are read as HTML or code, script addresses, CSS that loads something.
const NO_TAG = /^(script|object|embed|base|meta|frame|frameset)$/i;
const NO_ATTR = /^(on|(srcdoc|innerhtml|outerhtml|csstext)$)/i;
const NO_CSS = /[\\<]|@import|(url|image|image-set|src)\s*\(/i;
const URL_ATTR = /^(xlink:)?(href|src|action|formaction|data|poster)$/i;
const unsafe = (k, v) =>
  NO_ATTR.test(k) ||
  (k === "style" && typeof v !== "object" && NO_CSS.test(v)) ||
  (URL_ATTR.test(k) && /^(javascript|vbscript):/i.test(String(v).replace(/[^!-~]/g, ""))); // browsers skip blanks and control characters

/**
 * Tiny hyperscript helper: h('div.class#id', {onclick, style:{}, dataset:{}}, child, ...)
 * Children may be strings, numbers, nodes, arrays (flattened) or null/false (skipped).
 * Unsafe attributes are left out (docs/security.md); set `frame.srcdoc` on the element where it is meant.
 */
export function h(tag, attrs, ...children) {
  let cls = "";
  let id = "";
  const m = /^([a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/.exec(tag);
  if (!m) throw new TypeError("h() needs an element name with classes and an id, for example div.card#first");
  const name = m[1] || "div";
  if (NO_TAG.test(name)) throw new TypeError(`h() does not make <${name}>`);
  for (const part of m[2].match(/[.#][\w-]+/g) || []) {
    if (part[0] === ".") cls += (cls ? " " : "") + part.slice(1);
    else id = part.slice(1);
  }
  const el = document.createElement(name);
  if (cls) el.className = cls;
  if (id) el.id = id;
  if (attrs && typeof attrs === "object" && !(attrs instanceof Node) && !Array.isArray(attrs)) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (/^on/i.test(k) && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (unsafe(k, v)) continue;
      else if (k === "class") el.className = (el.className ? el.className + " " : "") + v;
      else if (k === "style" && typeof v === "object") for (const p in v) unsafe(p) || (p[0] === "-" ? el.style.setProperty(p, v[p]) : (el.style[p] = v[p]));
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (k in el && k !== "list" && !k.includes("-")) {
        try {
          el[k] = v;
        } catch {
          el.setAttribute(k, v === true ? "" : v);
        }
      } else el.setAttribute(k, v === true ? "" : v);
    }
  } else if (attrs != null) children.unshift(attrs);
  appendChildren(el, children);
  // Shoelace keeps the real control in its shadow root, where a name on the element itself is not heard
  if (name.startsWith("sl-") && attrs?.["aria-label"]) customElements.whenDefined(name).then(() => el.updateComplete).then(() => el.shadowRoot?.querySelector("input,button")?.setAttribute("aria-label", el.getAttribute("aria-label")));
  return el;
}

function appendChildren(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) appendChildren(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** The nodes to hand to the DOM's own append() and replaceChildren(), which print null and false as words. */
export const kids = (...list) => list.filter((x) => x != null && x !== false);

export function empty(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function downloadName(name, ext) {
  const base = (name || "Untitled").replace(/[\\/:*?"<>|]+/g, "_").replace(/\.[a-z0-9]+$/i, "");
  return `${base}.${ext}`;
}

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Names of the keys as they are printed on keyboards and written in the texts of the interface. */
const KEYS = {
  Mod: () => t("key.ctrl", "Ctrl"), Shift: () => t("key.shift", "Shift"), Enter: () => t("key.enter", "Enter"), Space: () => t("key.space", "Space"),
  Backspace: () => t("key.backspace", "Backspace"), Delete: () => t("key.delete", "Delete"), Escape: () => "Esc", Home: () => t("key.home", "Home"), End: () => t("key.end", "End"),
  PageUp: () => t("key.pageUp", "Page Up"), PageDown: () => t("key.pageDown", "Page Down"), Click: () => t("key.click", "Click"),
  ArrowLeft: () => "←", ArrowRight: () => "→", ArrowUp: () => "↑", ArrowDown: () => "↓",
};
Object.assign(KEYS, { Ctrl: KEYS.Mod, Left: KEYS.ArrowLeft, Right: KEYS.ArrowRight, Up: KEYS.ArrowUp, Down: KEYS.ArrowDown });
const MAC_KEYS = { Ctrl: "⌘", Mod: "⌘", Shift: "⇧", Alt: "⌥", Enter: "↵", Backspace: "⌫", Delete: "⌦" };

/** Pretty keyboard shortcut text, e.g. "Ctrl+Shift+Z" / "⌘⇧Z" / "Strg+Umschalt+Z". */
export function prettyShortcut(s, mac = isMac) {
  if (!s) return "";
  return s
    .replace(/\+\+$/, "+PLUS")
    .split("+")
    .map((p) => {
      const k = p.trim();
      return k === "PLUS" ? "+" : (mac && MAC_KEYS[k]) || KEYS[k]?.() || k;
    })
    .join(mac ? "" : "+");
}

/**
 * Shoelace `<sl-option value>` must not contain spaces (it replaces them with underscores and logs an error).
 * `optVal` makes any string safe (reversibly) and `optDecode` restores it. Use both for dynamic values such as file
 * names, font names and extension enums.
 */
export const optVal = (v) => String(v ?? "").replace(/%/g, "%25").replace(/ /g, "%20");
export const optDecode = (v) => String(v ?? "").replace(/%20/g, " ").replace(/%25/g, "%");
