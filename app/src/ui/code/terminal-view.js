// One real terminal: xterm.js (vendored, MIT, loaded with the first terminal) on a shell in the desktop app's process
// host. Only this closure holds the key that lets the page type into the shell; no tool, extension or preview gets it.
import { h, frameScheduler } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { startProgram, call } from "../../platform/programs.js";
import { findFileLinks, needsPasteQuestion } from "./terminal-model.js";

const ACK_BYTES = 64 * 1024; // report processed output in portions of this size
let loading = null;

/** Loads xterm.js and its stylesheet once. */
function loadXterm() {
  return (loading ||= new Promise((resolve, reject) => {
    const css = h("link", { rel: "stylesheet", href: new URL("../../../vendor/xterm/xterm.css", import.meta.url).href });
    css.addEventListener("load", resolve, { once: true });
    css.addEventListener("error", () => reject(new Error("xterm.css is missing")), { once: true });
    document.head.append(css);
  }).then(() => import("../../../vendor/xterm/xterm.js")).catch((err) => {
    loading = null;
    throw err;
  }));
}

/** Terminal colors from the app's theme; the 16 program colors are xterm's own. */
function theme(el) {
  const css = getComputedStyle(el);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const background = v("--of-bg-input", "#1a1b1e");
  return { background, foreground: v("--of-text", "#e6e6ea"), cursor: v("--of-accent", "#8b7cf6"), cursorAccent: background, selectionBackground: "#8b7cf655" };
}

/**
 * @param {{ workspace: string, shell: { id: string, label: string }, onPort: (p) => void, onEnd: (end) => void,
 *   openFile: (link) => boolean, hasFile: (path) => boolean, openLink: (url) => void, confirmPaste: (text) => Promise<boolean> }} o
 */
export async function createTerminalView(o) {
  const { Terminal, FitAddon, SearchAddon, WebLinksAddon } = await loadXterm();
  const screen = h("div.of-xterm__screen");
  const find = h("input.of-xterm__find", { type: "search", hidden: true, spellcheck: false, placeholder: t("Find in terminal"), "aria-label": t("Find in terminal") });
  const el = h("div.of-xterm", find, screen);
  const term = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--of-mono").trim() || "monospace", fontSize: 12, scrollback: 10_000, allowProposedApi: true, screenReaderMode: false, minimumContrastRatio: 4.5 });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.loadAddon(new WebLinksAddon((_, url) => o.openLink(url)));
  let run = null;
  let over = false;

  term.registerLinkProvider({
    provideLinks(y, done) {
      const text = term.buffer.active.getLine(y - 1)?.translateToString(true) || "";
      const links = findFileLinks(text).filter((l) => o.hasFile(l.path));
      done(links.map((l) => ({ text: text.substr(l.index, l.length), range: { start: { x: l.index + 1, y }, end: { x: l.index + l.length, y } }, activate: () => o.openFile(l) })));
    },
  });

  // typing is sent in order, one message at a time
  let queue = Promise.resolve();
  const send = (data) => {
    if (!run || over) return;
    queue = queue.then(() => call("proc_write", { id: run.id, key: run.key, data })).catch(() => {});
  };
  const paste = async (text) => {
    if (text && (!needsPasteQuestion(text, term.modes.bracketedPasteMode) || (await o.confirmPaste(text)))) term.paste(text);
    term.focus();
  };
  const copy = () => navigator.clipboard.writeText(term.getSelection()).then(() => term.clearSelection()).catch(() => {});

  function openFind() {
    find.hidden = false;
    find.focus();
    find.select();
  }
  function closeFind() {
    find.hidden = true;
    search.clearDecorations();
    term.focus();
  }
  find.addEventListener("input", () => search.findNext(find.value, { incremental: true }));
  find.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeFind();
    else if (e.key === "Enter") e.shiftKey ? search.findPrevious(find.value) : search.findNext(find.value);
  });

  const mac = /mac/i.test(navigator.platform);
  term.attachCustomKeyEventHandler((e) => {
    const k = e.key.toLowerCase();
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.altKey;
    if (!mod) return true;
    if (k === "v" && (mac || e.shiftKey || navigator.platform.startsWith("Win"))) return false; // the web view pastes (below)
    if (k === "c" && (e.shiftKey || mac || term.hasSelection())) {
      if (e.type === "keydown" && term.hasSelection()) {
        e.preventDefault();
        copy();
      }
      return false;
    }
    if (k === "f" && (mac || e.shiftKey)) {
      if (e.type === "keydown") {
        e.preventDefault();
        openFind();
      }
      return false;
    }
    return true;
  });
  // shortcuts of the studio stay out of the terminal; its own keys were handled above
  el.addEventListener("keydown", (e) => e.stopPropagation());
  screen.addEventListener("paste", (e) => {
    e.preventDefault();
    e.stopPropagation();
    paste(e.clipboardData?.getData("text/plain") || "");
  }, true);

  const refit = frameScheduler(() => {
    if (!el.isConnected || !screen.clientWidth || !screen.clientHeight) return; // hidden tab
    fit.fit();
  });
  const observer = new ResizeObserver(refit);
  observer.observe(screen);
  const recolor = new MutationObserver(() => (term.options.theme = theme(el)));
  recolor.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });

  let unacked = 0;
  const processed = (n) => {
    unacked += n;
    if (unacked < ACK_BYTES || !run) return;
    call("proc_ack", { id: run.id, bytes: unacked }).catch(() => {});
    unacked = 0;
  };

  return {
    el,
    /** Opens the shell; the element must be in the page so the size is known. */
    async start() {
      term.open(screen);
      term.options.theme = theme(el);
      fit.fit();
      term.onData(send);
      term.onBinary(send);
      term.onResize(({ cols, rows }) => run && !over && call("proc_resize", { id: run.id, key: run.key, cols, rows }).catch(() => {}));
      run = await startProgram("proc_terminal", { workspace: o.workspace, shell: o.shell.id, cols: term.cols, rows: term.rows }, {
        onBytes: (b) => term.write(b, () => processed(b.length)),
        onPort: o.onPort,
      });
      run.done.then((end) => {
        over = true;
        o.onEnd(end);
      });
    },
    focus: () => (refit(), term.focus()),
    clear: () => term.clear(),
    find: openFind,
    dispose() {
      over = true;
      run?.stop();
      observer.disconnect();
      recolor.disconnect();
      term.dispose();
      el.remove();
    },
    get busy() {
      return !!run && !over;
    },
  };
}
