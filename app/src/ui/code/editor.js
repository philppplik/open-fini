// The code editor of the Code studio: CodeMirror 6 with one EditorState per project file (so every file keeps
// its own undo history), a tab strip, project-aware completions and a diagnostics linter.
// Visual tools edit files through `applyChanges`, which goes through the same history as typing.
import * as CM from "../../../vendor/codemirror/codemirror.js";
import { languageSupport, waitsForModes, whenModesLoaded } from "./languages.js";
import { Emitter, h, empty, formatBytes } from "../../core/util.js";
import { contentRestored } from "../../core/security.js";
import { languageOf, parseHtml, parseCss, resolveRef, dirname, formatText, formatRange, canFormat, minifyText, canMinify, FORMAT_PRESETS } from "../../engine/web/index.js";
import { expandHtml, expandCss, abbreviationBefore } from "../../engine/web/emmet.js";
import { tailwindClasses, BOOTSTRAP_CLASSES, TAILWIND_VARIANTS, splitVariant, attributeOptions, htmxValues } from "../../engine/web/index.js";
import { LATEX_COMMANDS, LATEX_ENVIRONMENTS, latexCompletionContext, latexLabels, bibKeys } from "../../engine/web/index.js";
import { fileIcon, fuzzyScore, trimmedChange, rebaseChanges } from "./util.js";
import { markContext } from "../context-menu/index.js";
import { registerCodeContext, openEditorMenu } from "./context.js";
import { t, N_ } from "../../i18n/index.js";

/** The words of CodeMirror's own bars and screen reader messages ("$" is a number). */
const EDITOR_PHRASES = [
  N_("Find"), N_("Replace"), N_("next"), N_("previous"), N_("all"), N_("match case"), N_("regexp"), N_("by word"), N_("replace"), N_("replace all"), N_("close"),
  N_("Go to line"), N_("go"), N_("current match"), N_("on line"), N_("replaced $ matches"), N_("replaced match on line $"), N_("Selection deleted"), N_("Completions"),
  N_("Control character"), N_("Diagnostics"), N_("No diagnostics"), N_("folded code"), N_("unfold"), N_("to"),
];

const SNIPPETS_HTML = [
  { label: "html5", detail: N_("HTML document"), template: `<!doctype html>\n<html lang="en-US">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>\${Title}</title>\n    <link rel="stylesheet" href="css/style.css" />\n  </head>\n  <body>\n    \${}\n    <script src="js/main.js"></script>\n  </body>\n</html>\n` },
  { label: "link:css", detail: N_("stylesheet link"), template: `<link rel="stylesheet" href="\${css/style.css}" />` },
  { label: "script:src", detail: N_("script tag"), template: `<script src="\${js/main.js}"></script>` },
  { label: "img", detail: "image", template: `<img src="\${}" alt="\${}" />` },
  { label: "a:link", detail: "link", template: `<a href="\${#}">\${Link}</a>` },
  { label: "section", detail: "section", template: `<section class="\${section}">\n  <div class="container">\n    \${}\n  </div>\n</section>` },
  { label: "ul>li", detail: "list", template: `<ul>\n  <li>\${}</li>\n  <li></li>\n  <li></li>\n</ul>` },
  { label: "form", detail: "form", template: `<form action="\${}" method="post">\n  <label>\n    \${Name}\n    <input type="text" name="\${name}" required />\n  </label>\n  <button type="submit">\${Send}</button>\n</form>` },
  { label: "meta:vp", detail: N_("viewport meta"), template: `<meta name="viewport" content="width=device-width, initial-scale=1" />` },
];
const SNIPPETS_CSS = [
  { label: "flex-center", detail: N_("center with flexbox"), template: `display: flex;\nalign-items: center;\njustify-content: center;` },
  { label: "grid-cols", detail: N_("responsive grid"), template: `display: grid;\ngrid-template-columns: repeat(auto-fit, minmax(\${240px}, 1fr));\ngap: \${24px};` },
  { label: "media-tablet", detail: N_("@media (max-width: 991px)"), template: `@media (max-width: 991px) {\n  \${}\n}` },
  { label: "media-mobile", detail: N_("@media (max-width: 767px)"), template: `@media (max-width: 767px) {\n  \${}\n}` },
  { label: "media-small", detail: N_("@media (max-width: 478px)"), template: `@media (max-width: 478px) {\n  \${}\n}` },
  { label: "reset", detail: N_("box-sizing reset"), template: `*, *::before, *::after {\n  box-sizing: border-box;\n}` },
];

/** Edits the person at the keyboard makes (or a room member), not a tool: `by` of the project's "text" event. */
const HUMAN_EDIT = /^(input(\.(type|paste|drop|complete|emmet)(\..*)?)?|delete(\..*)?|move(\..*)?|undo|redo)$/;
const editedBy = (trs) => {
  const events = trs.map((x) => x.annotation(CM.Transaction.userEvent) || "");
  return events.includes("input.collab") ? "collab" : events.some((e) => HUMAN_EDIT.test(e)) ? "user" : undefined;
};

export class CodeEditors extends Emitter {
  /**
   * @param {object} o
   * @param {import("../../core/app.js").App} o.app
   * @param {import("../../core/web.js").WebProject} o.web
   * @param {ReturnType<import("./model.js").createModel>} o.model
   * @param {Array} [o.keys] extra CodeMirror key bindings (global app shortcuts)
   */
  constructor({ app, web, model, keys = [] }) {
    super();
    this.app = app;
    this.web = web;
    this.model = model;
    this.keys = keys;
    /** @type {Map<string, import("@codemirror/state").EditorState>} */
    this.states = new Map();
    this.open = []; // tab order
    this.active = null;
    this.view = null;
    this.checked = new Map(); // path -> { text, list }: the problems of a file, as long as it has this text
    this.steps = new Map(); // path -> ChangeDesc of the edit that is about to reach the project (takeChanges)
    this.placing = 0; // > 0 while the app moves the caret (openFile, select): "cursor" events then say `placed`
    this.wrap = new CM.Compartment();
    this.contrib = new CM.Compartment(); // app.editorContributions (VS Code extensions, see vscode/editor-bridge.js)
    this.suggest = new CM.Compartment(); // autocompletion switch and timing (assist.js)
    this.assistC = new CM.Compartment(); // suggestions, hover popovers and color swatches (assist.js, loaded below)
    this.langC = new CM.Compartment(); // syntax highlighting (languages.js; rarer languages load their mode on demand)
    this.assist = null;
    this.tabsEl = h("div.of-etabs", { role: "tablist", "aria-label": t("Open files") });
    this.placeholder = h("div.of-editor__empty", h("sl-icon", { name: "code-slash" }), h("p", t("Open a file from the Explorer")), h("p.of-hint", t("Quick open  Ctrl+P · Commands  Ctrl+Shift+P")));
    this.host = h("div.of-editor__host");
    this.media = h("div.of-editor__media.hidden");
    this.fmtbar = h("div.of-fmtbar.hidden"); // formatting buttons for Markdown and LaTeX (see doctools.js)
    this.el = h("div.of-editor", this.tabsEl, this.fmtbar, this.host, this.media, this.placeholder);

    // editor preferences (Settings ▸ Code studio) are global; the project keeps the effective values
    web.settings.tabSize = app.prefs.codeTabSize || web.settings.tabSize || 2;
    web.settings.wordWrap = !!app.prefs.codeWordWrap;
    this.offPrefs = app.on("prefs", (key) => {
      web.settings.tabSize = app.prefs.codeTabSize || 2;
      if (!!app.prefs.codeWordWrap !== !!web.settings.wordWrap) this.setWordWrap(!!app.prefs.codeWordWrap);
      if (!this.assist) return;
      if (key === "*" || /^codeSyntax/.test(key)) this.assist.applySyntaxTheme(this.el, app.prefs);
      if (key === "*" || this.assist.ASSIST_PREFS.has(key)) this.refreshAssist();
    });
    import("./assist.js").then((m) => {
      this.assist = m;
      m.applySyntaxTheme(this.el, app.prefs);
      this.refreshAssist();
    }, (err) => console.error("[editor] assist failed to load", err));
    web.on("text", ({ path, origin }) => {
      if (origin !== "editor" && origin !== "visual") this.#syncFromProject(path, origin);
    });
    web.on("tree", (ev) => {
      for (const p of this.checked.keys()) if (!web.has(p)) this.checked.delete(p);
      if (ev.kind === "remove") for (const p of ev.paths) this.close(p, true);
      else if (ev.kind === "rename") for (const [from, to] of ev.pairs) this.#renamed(from, to);
    });
    let marks = "";
    web.on("state", () => {
      const now = [...web.dirtySet].join("\n"); // unsaved files of a folder on disk have a dot on their tab
      if (now !== marks) (marks = now), this.#renderTabs();
    });
    registerCodeContext(this);
    this.offContrib = app.on("editor-contrib", () => this.refreshContributions());
    this.#renderTabs();
  }

  // ------------------------------------------------------------ state creation

  #extensions(path) {
    const web = this.web;
    const self = this;
    const completions = [{ autocomplete: this.#completions(path) }];
    const keymapExtra = [
      { key: "Tab", run: (v) => self.#emmet(v) },
      ...this.keys,
      { key: "Shift-Alt-f", run: () => (self.format(), true), preventDefault: true },
      { key: "Mod-Alt-ArrowDown", run: CM.copyLineDown },
      { key: "Mod-Alt-ArrowUp", run: CM.copyLineUp },
      { key: "Mod-Shift-k", run: CM.deleteLine },
      { key: "Mod-Shift-z", run: CM.redo, preventDefault: true }, // the menu names it; CodeMirror has only Ctrl+Y on Windows
      { key: "Mod-g", run: CM.gotoLine, preventDefault: true },
      { key: "Mod-h", run: CM.openSearchPanel, preventDefault: true },
      { key: "F3", run: CM.findNext, preventDefault: true },
      { key: "Shift-F3", run: CM.findPrevious, preventDefault: true },
    ];
    return [
      CM.lineNumbers(),
      CM.highlightActiveLineGutter(),
      CM.highlightSpecialChars(),
      CM.history(),
      CM.foldGutter({ openText: "▾", closedText: "▸" }),
      CM.drawSelection(),
      CM.dropCursor(),
      CM.EditorState.allowMultipleSelections.of(true),
      CM.EditorState.phrases.of(Object.fromEntries(EDITOR_PHRASES.map((x) => [x, t(x)]))), // the search and “go to line” bars
      CM.indentOnInput(),
      CM.syntaxHighlighting(CM.classHighlighter),
      CM.bracketMatching(),
      CM.closeBrackets(),
      this.suggest.of(this.assist ? this.assist.suggestConfig(this.app.prefs) : CM.autocompletion({ activateOnTyping: true, closeOnBlur: true, icons: true })),
      this.assistC.of(this.assist ? this.assist.assistExtensions(this, path) : []),
      CM.rectangularSelection(),
      CM.crosshairCursor(),
      CM.highlightActiveLine(),
      CM.highlightSelectionMatches(),
      CM.search({ top: true }),
      CM.lintGutter(),
      ...(this.extraExtensions?.(path) || []),
      this.contrib.of(this.#contributions(path)),
      CM.keymap.of([...keymapExtra, ...CM.closeBracketsKeymap, ...CM.defaultKeymap, ...CM.searchKeymap, ...CM.historyKeymap, ...CM.foldKeymap, ...CM.completionKeymap, ...CM.lintKeymap, CM.indentWithTab]),
      CM.indentUnit.of(" ".repeat(web.settings.tabSize || 2)),
      CM.EditorState.tabSize.of(web.settings.tabSize || 2),
      this.wrap.of(web.settings.wordWrap ? CM.EditorView.lineWrapping : []),
      this.langC.of(this.#language(path)),
      CM.EditorState.languageData.of(() => completions), // one source per file: CodeMirror tracks sources by identity
      CM.linter(() => self.diagnosticsFor(path).map((d) => toCmDiagnostic(d, self.states.get(path) || self.view?.state)), { delay: 500 }),
      CM.EditorView.updateListener.of((u) => {
        if (u.docChanged && self.app.prefs.codeFormatOnPaste && u.transactions.some((t) => t.isUserEvent("input.paste"))) {
          // format-on-paste: the lines of the inserted block, once the paste transaction has finished
          let lo = Infinity;
          let hi = 0;
          u.changes.iterChanges((fa, fb, ta, tb) => {
            lo = Math.min(lo, ta);
            hi = Math.max(hi, tb);
          });
          const p = self.active;
          if (hi > lo && p && canFormat(languageOf(p)) && hi - lo > 1) setTimeout(() => self.#formatPasted(p, lo, hi), 0);
        }
        if (u.docChanged) {
          const origin = u.transactions.some((t) => t.annotation(CM.Transaction.userEvent) === "input.visual") ? "visual" : "editor";
          const cur = self.active;
          if (cur) {
            self.states.set(cur, u.state);
            self.#noteChanges(cur, u.changes);
            if (u.transactions.some((t) => t.isUserEvent("undo") || t.isUserEvent("redo"))) contentRestored(web);
            web.setText(cur, u.state.doc.toString(), origin, editedBy(u.transactions));
            self.emit("doc", { path: cur, origin });
          }
        } else if (u.selectionSet && self.active) self.states.set(self.active, u.state);
        if (u.selectionSet || u.docChanged) self.#emitCursor(u.docChanged);
        if (u.focusChanged) self.emit("focus", u.view.hasFocus);
      }),
      CM.EditorView.domEventHandlers({
        contextmenu(e, view) {
          // Shift + right-click keeps the browser's own menu
          if (e.shiftKey) return false;
          e.preventDefault();
          openEditorMenu(self, e, view); // providers: ./context.js (Cut/Copy/Paste, Transform, AI, extensions)
          return true;
        },
        // files dragged from the Explorer: smart embedding (embed-ui.js, set by the workspace)
        dragover: (e, view) => self.onDragOver?.(e, view) || false,
        drop: (e, view) => self.onDrop?.(e, view) || false,
      }),
      CM.EditorView.contentAttributes.of({ "aria-label": t("Editor for {path}", { path }), spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
    ];
  }

  /** Highlighting for a path; when its stream mode is still loading, every waiting state is reconfigured afterwards. */
  #language(path) {
    if (waitsForModes(path)) {
      whenModesLoaded().then((ok) => {
        if (!ok) return;
        for (const [p, st] of this.states) {
          const effects = this.langC.reconfigure(languageSupport(p));
          if (p === this.active && this.view) {
            this.view.dispatch({ effects });
            this.states.set(p, this.view.state);
          } else this.states.set(p, st.update({ effects }).state);
        }
      });
    }
    return languageSupport(path);
  }

  #noteChanges(path, changes) {
    const was = this.steps.get(path);
    this.steps.set(path, was && was.newLength === changes.length ? was.composeDesc(changes.desc) : changes.desc);
  }
  /**
   * The exact edit behind the "text" event of the project that is being handled, or null when the editor did not make it
   * (asked once per event, by ElementTrail).
   */
  takeChanges(path) {
    const step = this.steps.get(path) || null;
    this.steps.delete(path);
    return step;
  }

  /** "cursor": the caret, plus `edited` (moved by an edit) and `placed` (moved by the app, not by the person). */
  #emitCursor(edited = false) {
    const c = this.cursorInfo();
    this.emit("cursor", c && { ...c, edited, placed: this.placing > 0 });
  }

  stateFor(path) {
    let st = this.states.get(path);
    if (!st) {
      const text = this.web.text(path);
      if (text == null) return null;
      st = CM.EditorState.create({ doc: text, extensions: this.#extensions(path) });
      this.states.set(path, st);
    }
    return st;
  }

  /** Tab expands an Emmet abbreviation before the caret (HTML text and CSS declarations); otherwise Tab indents. */
  #emmet(view) {
    const path = this.active;
    let lang = path ? languageOf(path) : null;
    if (lang !== "html" && lang !== "css") return false;
    const sel = view.state.selection.main;
    if (!sel.empty) return false;
    const pos = sel.head;
    const line = view.state.doc.lineAt(pos);
    const before = line.text.slice(0, pos - line.from);
    if (lang === "html") {
      const upto = view.state.sliceDoc(0, pos);
      if (before.lastIndexOf("<") > before.lastIndexOf(">")) return false; // inside a tag
      const style = upto.lastIndexOf("<style");
      const script = upto.lastIndexOf("<script");
      if (script > upto.lastIndexOf("</script")) return false;
      if (style > upto.lastIndexOf("</style")) lang = "css";
    }
    const found = abbreviationBefore(before, before.length, lang);
    if (!found) return false;
    const unit = " ".repeat(this.web.settings.tabSize || 2);
    const out = lang === "html" ? expandHtml(found.abbr, { indent: unit }) : expandCss(found.abbr);
    if (!out) return false;
    const base = /^\s*/.exec(line.text)[0];
    const lines = out.text.split("\n");
    const text = lines.map((l, i) => (i ? base + l : l)).join("\n");
    const k = out.text.slice(0, out.cursor).split("\n").length - 1;
    const from = line.from + found.from;
    view.dispatch({ changes: { from, to: pos, insert: text }, selection: { anchor: from + out.cursor + k * base.length }, userEvent: "input.emmet", scrollIntoView: true });
    return true;
  }

  /** Editor extensions other modules add for a file (`app.editorContributions`: functions (path, editors) => Extension[]). */
  #contributions(path) {
    const out = [];
    for (const fn of this.app.editorContributions || []) {
      try {
        out.push(...(fn(path, this) || []));
      } catch (err) {
        console.error("[editor] contribution failed", err);
      }
    }
    return out;
  }

  /** Rebuilds the suggestion and hover extensions of every open file state after a preference change (keeps undo history). */
  refreshAssist() {
    if (!this.assist) return;
    this.assist.hideCodePopover();
    for (const [p, st] of this.states) {
      const effects = [this.suggest.reconfigure(this.assist.suggestConfig(this.app.prefs)), this.assistC.reconfigure(this.assist.assistExtensions(this, p))];
      if (p === this.active && this.view) {
        this.view.dispatch({ effects });
        this.states.set(p, this.view.state);
      } else this.states.set(p, st.update({ effects }).state);
    }
  }

  /** Re-reads `app.editorContributions` for every open file state (keeps undo history). */
  refreshContributions() {
    for (const [p, st] of this.states) {
      const effects = this.contrib.reconfigure(this.#contributions(p));
      if (p === this.active && this.view) {
        this.view.dispatch({ effects });
        this.states.set(p, this.view.state); // effect-only transactions are not stored by the update listener
      } else this.states.set(p, st.update({ effects }).state);
    }
  }

  // ------------------------------------------------------------ completions

  #completions(path) {
    const self = this;
    const lang = languageOf(path);
    return (context) => {
      const pos = context.pos;
      const before = context.state.sliceDoc(Math.max(0, pos - 400), pos);
      // snippets contributed by extensions (docs/extensions.md)
      const extSnips = (l) => (self.app.extensions?.snippets(l) || []).map((s) => CM.snippetCompletion(s.body, { label: s.label, detail: s.detail || s.ext, boost: -1 }));
      const fileOptions = (prefix) => {
        const dir = dirname(path);
        const out = [];
        for (const p of self.web.paths) {
          if (p === path) continue;
          const rel = relativeTo(dir, p);
          out.push({ label: rel, type: "file", detail: p === self.web.entry ? "entry" : undefined });
        }
        return out.filter((o) => !prefix || o.label.toLowerCase().includes(prefix.toLowerCase()));
      };
      if (lang === "latex" && !/\.bib$/i.test(path)) {
        // LaTeX: \commands, \begin{environments}, \ref{labels} and \cite{keys} from every project file (latex-tools.js)
        const c = latexCompletionContext(before);
        if (!c) return null;
        const from = pos - c.prefix.length;
        const texts = (re) => self.web.paths.filter((p) => re.test(p)).map((p) => self.web.text(p) || "");
        let options;
        if (c.kind === "ref") options = latexLabels(...texts(/\.(tex|latex)$/i)).map((l) => ({ label: l, type: "constant", detail: "label" }));
        else if (c.kind === "cite") options = bibKeys(texts(/\.bib$/i), texts(/\.(tex|latex)$/i)).map((k) => ({ label: k.key, type: "constant", detail: k.title.slice(0, 60) }));
        else if (c.kind === "env") options = LATEX_ENVIRONMENTS.map((e) => ({ label: e, type: "type" }));
        else if (c.kind === "file") options = fileOptions(c.prefix).map((o) => ({ ...o, label: /\.(tex|bib)$/.test(o.label) && !/includegraphics/.test(before) ? o.label.replace(/\.(tex|bib)$/, "") : o.label }));
        else {
          options = LATEX_COMMANDS.map(([name, body, detail]) => CM.snippetCompletion(body, { label: name, detail, type: "function" }));
          options.push(CM.snippetCompletion("begin{${env}}\n\t${}\n\\end{${env}}", { label: "begin", detail: "Environment", type: "keyword" }));
          options.push(...extSnips("latex"));
        }
        return { from, options, validFor: /^[\w:.\-/*]*$/ };
      }
      if (lang === "html") {
        let m = /\sclass\s*=\s*"([^"]*)$/i.exec(before) || /\sclass\s*=\s*'([^']*)$/i.exec(before);
        if (m) {
          const token = /[^\s]*$/.exec(m[1])[0];
          const used = new Set(m[1].split(/\s+/));
          const own = self.model.classNames().filter((c) => !used.has(c) || c === token).map((c) => ({ label: c, type: "class" }));
          const fw = self.model.frameworks();
          if (fw.has("tailwind") || fw.has("bootstrap")) {
            // framework classes: Tailwind variants (md:hover:) stay in front of the completed name
            const { prefix, rest } = splitVariant(token);
            const names = [...(fw.has("tailwind") ? tailwindClasses() : []), ...(fw.has("bootstrap") ? BOOTSTRAP_CLASSES : [])];
            const options = [...own];
            if (fw.has("tailwind") && !rest.includes(":")) for (const v of TAILWIND_VARIANTS) options.push({ label: v, type: "keyword", boost: -3 });
            let n = 0;
            for (const c of names) {
              if (used.has(prefix + c)) continue;
              if (rest && !c.startsWith(rest) && !c.includes(rest)) continue;
              options.push({ label: c, type: "class", detail: fw.has("tailwind") ? "Tailwind" : "Bootstrap", boost: c.startsWith(rest) ? -1 : -2 });
              if (++n > 400) break;
            }
            return { from: pos - rest.length, options, validFor: /^[\w./[\]-]*$/ };
          }
          return { from: pos - token.length, options: own, validFor: /^[\w-]*$/ };
        }
        // Alpine.js / htmx attributes inside a start tag
        const fwAttrs = /<[A-Za-z][\w-]*(?:\s+[^<>]*?)?\s(@[\w.:-]*|:[\w-]*|x-[\w.:-]*|hx-[\w.:-]*)$/.exec(before);
        if (fwAttrs) {
          const options = attributeOptions(self.model.frameworks());
          if (options.length) return { from: pos - fwAttrs[1].length, options, validFor: /^[@:\w.-]*$/ };
        }
        const hxValue = /\s(hx-[\w-]+)\s*=\s*["']([^"']*)$/.exec(before);
        if (hxValue && htmxValues(hxValue[1]).length) return { from: pos - hxValue[2].length, options: htmxValues(hxValue[1]).map((v) => ({ label: v, type: "text" })), validFor: /^[\w .:-]*$/ };
        m = /\s(?:href|src|poster|action|data|srcset)\s*=\s*["']([^"']*)$/i.exec(before);
        if (m) return { from: pos - m[1].length, options: fileOptions(""), validFor: /^[\w./#-]*$/ };
        const word = context.matchBefore(/[\w:>-]+/);
        if (word && word.text.length >= 2 && /(^|\n)\s*[\w:>-]*$/.test(before.slice(-80)) && !/<[^>]*$/.test(before)) {
          const options = SNIPPETS_HTML.map((s) => CM.snippetCompletion(s.template, { label: s.label, detail: s.detail, boost: -1 })).concat(extSnips("html"));
          return { from: word.from, options, validFor: /^[\w:>-]*$/ };
        }
      } else if (lang === "css") {
        let m = /var\(\s*(--[\w-]*)$/.exec(before);
        if (m) return { from: pos - m[1].length, options: self.model.customProperties().map((v) => ({ label: v.name, type: "variable", detail: v.value })), validFor: /^--[\w-]*$/ };
        m = /url\(\s*["']?([^"')]*)$/.exec(before);
        if (m) return { from: pos - m[1].length, options: fileOptions(""), validFor: /^[\w./-]*$/ };
        const word = context.matchBefore(/[\w-]+/);
        if (word && word.text.length >= 3 && /(^|[;{}\n])\s*[\w-]*$/.test(before.slice(-60))) {
          return { from: word.from, options: SNIPPETS_CSS.map((s) => CM.snippetCompletion(s.template, { label: s.label, detail: s.detail, boost: -1 })).concat(extSnips("css")), validFor: /^[\w-]*$/ };
        }
      }
      return null;
    };
  }

  // ------------------------------------------------------------ diagnostics

  /** Problems of one file: parser diagnostics for HTML/CSS plus syntax errors from the language parser. Kept until the text changes. */
  diagnosticsFor(path) {
    const text = this.web.text(path);
    if (text == null) return [];
    const hit = this.checked.get(path);
    if (hit?.text === text) return hit.list;
    const { list, done } = this.#check(path, text);
    if (done) this.checked.set(path, { text, list });
    return list;
  }
  #check(path, text) {
    const lang = languageOf(path);
    let done = true;
    const out = [];
    if (lang === "html") for (const d of this.model.html(path).errors) out.push(d);
    else if (lang === "css") for (const d of this.model.css(path).errors) out.push(d);
    if (lang === "javascript" || lang === "json" || lang === "css" || lang === "html") {
      // a file without a tab gets a state for this check only: a full editor state per file of the project fills the memory
      const st = this.states.get(path) || CM.EditorState.create({ doc: text, extensions: languageSupport(path) });
      if (st) {
        try {
          // an incomplete parse (time budget) ends in a zero-length error node: only trust finished parses
          const tree = CM.ensureSyntaxTree(st, st.doc.length, 50);
          done = !!tree;
          let n = 0;
          (tree || CM.syntaxTree(st)).iterate({
            enter: (node) => {
              if (!tree) return false;
              if (n < 40 && node.type.isError) {
                n++;
                const from = Math.min(node.from, text.length);
                if (!out.some((d) => d.start <= from && d.end >= from && d.severity === "error")) out.push({ severity: "error", code: "syntax", message: t("Syntax error"), start: from, end: Math.max(from + 1, node.to) });
              }
            },
          });
        } catch {
          /* a failed parse must never break typing */
        }
      }
    }
    return { list: out, done };
  }

  /** The files that can have problems. */
  checkable() {
    return this.web.paths.filter((p) => ["html", "css", "javascript", "json"].includes(languageOf(p)) && this.web.isText(p));
  }
  /** Problems of every code file in the project: [{path, severity, message, start, end}] */
  allProblems() {
    return this.checkable().flatMap((p) => this.diagnosticsFor(p).map((d) => ({ ...d, path: p })));
  }
  /** Checks the changed files in pieces of a few milliseconds, so typing goes on meanwhile. False: `alive()` said stop. */
  async checkInPieces(alive) {
    let since = performance.now();
    for (const p of this.checkable()) {
      if (this.checked.get(p)?.text === this.web.text(p)) continue;
      if (performance.now() - since > 8) {
        await new Promise((r) => setTimeout(r, 0));
        if (!alive()) return false;
        since = performance.now();
      }
      if (this.web.isText(p)) this.diagnosticsFor(p);
    }
    return true;
  }

  // ------------------------------------------------------------ tabs and activation

  openFile(path, { focus = false, from = null, to = null, line = null } = {}) {
    if (!this.web.has(path)) return false;
    if (!this.open.includes(path)) this.open.push(path);
    this.placing++;
    try {
      return this.#open(path, { focus, from, to, line });
    } finally {
      this.placing--;
    }
  }
  #open(path, { focus, from, to, line }) {
    this.#activate(path);
    if (!this.web.isText(path)) {
      this.#persist();
      return true; // images, audio, video and fonts open in a viewer tab
    }
    if (line != null) {
      const doc = this.view.state.doc;
      const ln = doc.line(Math.min(Math.max(1, line), doc.lines));
      from = ln.from;
      to = ln.to;
    }
    if (from != null) this.select(from, to ?? from, { scroll: true });
    if (focus) this.focus();
    this.#persist();
    return true;
  }

  #activate(path) {
    if (this.web.disk && !this.web.isLoaded(path)) this.web.load([path]).then(() => this.active === path && this.web.isLoaded(path) && this.#activate(path));
    if (!this.web.isText(path)) {
      this.active = path;
      this.#showMedia(path);
      this.#renderTabs();
      this.emit("active", path);
      this.emit("cursor", null);
      return;
    }
    this.#hideMedia();
    const st = this.stateFor(path);
    if (!st) return;
    // already open and in front: setting its state again would lose the scroll position and measure everything anew
    if (this.view && this.active === path && this.view.state.doc === st.doc && st.doc.toString() === this.web.text(path)) return;
    // keep the project text and the editor in step (e.g. the file changed while closed)
    if (st.doc.toString() !== this.web.text(path)) this.states.delete(path);
    const state = this.stateFor(path);
    this.active = path;
    if (!this.view) {
      this.view = new CM.EditorView({ state, parent: this.host });
    } else this.view.setState(state);
    this.placeholder.classList.add("hidden");
    this.host.classList.remove("hidden");
    this.#renderTabs();
    this.emit("active", path);
    this.#emitCursor();
  }

  close(path, forget = false) {
    const i = this.open.indexOf(path);
    if (i < 0) {
      if (forget) this.states.delete(path);
      return;
    }
    this.open.splice(i, 1);
    this.states.delete(path);
    if (this.active === path) {
      const next = this.open[Math.min(i, this.open.length - 1)];
      if (next) this.#activate(next);
      else {
        this.active = null;
        this.#hideMedia();
        this.view?.setState(CM.EditorState.create({ doc: "" }));
        this.host.classList.add("hidden");
        this.placeholder.classList.remove("hidden");
        this.#renderTabs();
        this.emit("active", null);
      }
    } else this.#renderTabs();
    this.#persist();
  }

  closeOthers(path) {
    for (const p of [...this.open]) if (p !== path) this.close(p);
  }
  closeAll() {
    for (const p of [...this.open]) this.close(p);
  }

  #renamed(from, to) {
    const st = this.states.get(from);
    this.states.delete(from);
    const i = this.open.indexOf(from);
    if (i >= 0) this.open[i] = to;
    // the language may change with the extension; everything else (undo history, cursor) stays
    if (st) this.states.set(to, st.update({ effects: CM.StateEffect.reconfigure.of(this.#extensions(to)) }).state);
    if (this.active === from) {
      this.active = null; // its state is a new one: #activate has to show it
      this.#activate(to);
    } else this.#renderTabs();
    this.#persist();
  }

  #syncFromProject(path, origin) {
    const text = this.web.text(path);
    if (text == null) return;
    const st = this.states.get(path);
    if (!st || st.doc.toString() === text) return;
    const ch = trimmedChange(st.doc.toString(), text);
    // edits of other room members ("Edit together") are not part of this user's undo history
    const spec = { changes: ch, userEvent: "input.external", ...(origin === "collab" ? { annotations: CM.Transaction.addToHistory.of(false) } : {}) };
    if (path === this.active && this.view) this.view.dispatch(spec);
    else this.states.set(path, st.update(spec).state);
  }

  /**
   * Applies edits of other room members (ui/collab/live.js): `changes` are sequential ({from,to,insert}, each relative
   * to the text after the previous one). Selections and cursors are mapped through them; nothing enters the undo
   * history. Returns false when this file has no editor state (the caller then writes the project text directly).
   */
  applyRemote(path, changes) {
    const st = this.states.get(path);
    if (!st) return false;
    const annotations = CM.Transaction.addToHistory.of(false);
    if (path === this.active && this.view) {
      for (const c of changes) this.view.dispatch({ changes: { from: c.from, to: c.to, insert: c.insert }, annotations, userEvent: "input.collab" });
      return true;
    }
    let next = st;
    for (const c of changes) {
      const tr = next.update({ changes: { from: c.from, to: c.to, insert: c.insert }, annotations, userEvent: "input.collab" });
      this.#noteChanges(path, tr.changes);
      next = tr.state;
    }
    this.states.set(path, next);
    this.web.setText(path, next.doc.toString(), "visual", "collab");
    this.emit("doc", { path, origin: "visual" });
    return true;
  }

  #persist() {
    this.web.settings.openFiles = [...this.open];
    this.web.settings.activeFile = this.active;
  }

  /** Reopens the tabs saved in the project settings. */
  restore() {
    for (const p of this.web.settings.openFiles || []) if (this.web.has(p) && !this.open.includes(p)) this.open.push(p);
    const act = this.web.settings.activeFile;
    const target = act && this.open.includes(act) ? act : this.open[0];
    if (target) this.#activate(target);
    else this.#renderTabs();
  }

  #renderTabs() {
    const front = () => this.tabsEl.querySelector(".active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    // the same tabs as before: only the one in front or the dot of unsaved ones changed
    const tabs = [...this.tabsEl.children];
    if (tabs.length === this.open.length && tabs.every((x, i) => x.title === this.open[i])) {
      for (const x of tabs) {
        const on = x.title === this.active;
        x.classList.toggle("active", on);
        x.classList.toggle("dirty", !!this.web.dirtySet?.has(x.title));
        x.setAttribute("aria-selected", String(on));
      }
      return front();
    }
    empty(this.tabsEl);
    const names = this.open.map((p) => p.split("/").pop());
    for (const [i, path] of this.open.entries()) {
      const dup = names.filter((n) => n === names[i]).length > 1;
      const tab = h(
        "div.of-etab",
        { role: "tab", class: `${path === this.active ? "active" : ""} ${this.web.dirtySet?.has(path) ? "dirty" : ""}`, "aria-selected": String(path === this.active), title: path, draggable: "true" },
        fileIcon(path),
        h("span.of-etab__name", names[i], dup ? h("small", ` ${path.split("/").slice(-2, -1)[0] || ""}`) : null),
        h("button.of-etab__close", { type: "button", "aria-label": t("Close {path}", { path }), onclick: (e) => {
          e.stopPropagation();
          this.close(path);
        } }, h("sl-icon", { name: "x-lg" })),
      );
      markContext(tab, "editor-tab", { path, editors: this });
      tab.addEventListener("click", () => this.openFile(path, { focus: true }));
      tab.addEventListener("auxclick", (e) => e.button === 1 && this.close(path));
      tab.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/x-of-tab", path);
        e.dataTransfer.effectAllowed = "move";
      });
      tab.addEventListener("dragover", (e) => {
        if (e.dataTransfer.types.includes("text/x-of-tab")) e.preventDefault();
      });
      tab.addEventListener("drop", (e) => {
        const from = e.dataTransfer.getData("text/x-of-tab");
        if (!from || from === path) return;
        e.preventDefault();
        this.open.splice(this.open.indexOf(from), 1);
        this.open.splice(this.open.indexOf(path), 0, from);
        this.#persist();
        this.#renderTabs();
      });
      this.tabsEl.append(tab);
    }
    this.tabsEl.classList.toggle("hidden", !this.open.length);
    front();
  }

  // ------------------------------------------------------------ editing API

  /** Applies [{from,to,insert}] (offsets in the current text of `path`) as one undoable edit. */
  applyChanges(path, changes, { userEvent = "input.visual", selection = null } = {}) {
    if (!changes?.length) return false;
    const st = this.stateFor(path);
    if (!st) return false;
    // offsets are relative to the project text; the editor keeps "\n" line breaks only (CRLF files) or may lag behind
    const doc = (path === this.active && this.view ? this.view.state : st).doc.toString();
    const base = this.web.text(path);
    const rebased = base != null && base !== doc;
    if (rebased) changes = rebaseChanges(doc, base, changes);
    if (!changes.length) return true;
    this.onApply?.(path);
    const spec = { changes: changes.map((c) => ({ from: c.from, to: c.to, insert: c.insert })), userEvent };
    if (selection && !rebased) spec.selection = selection;
    if (path === this.active && this.view) this.view.dispatch(spec);
    else {
      const tr = st.update(spec);
      this.states.set(path, tr.state);
      this.#noteChanges(path, tr.changes);
      this.web.setText(path, tr.state.doc.toString(), "visual");
      this.emit("doc", { path, origin: "visual" });
    }
    return true;
  }

  /** Runs a CodeMirror state command (undo/redo) against a file's state, mounted or not. */
  #target(path) {
    if (path === this.active && this.view) return this.view;
    const self = this;
    return {
      get state() {
        return self.stateFor(path);
      },
      dispatch(tr) {
        self.states.set(path, tr.state);
        self.#noteChanges(path, tr.changes);
        contentRestored(self.web); // undo and redo only
        self.web.setText(path, tr.state.doc.toString(), "visual", "user");
        self.emit("doc", { path, origin: "visual" });
      },
    };
  }
  undo(path = this.active) {
    return path ? CM.undo(this.#target(path)) : false;
  }
  redo(path = this.active) {
    return path ? CM.redo(this.#target(path)) : false;
  }
  canUndo(path = this.active) {
    const st = path && this.stateFor(path);
    return !!st && CM.undoDepth(st) > 0;
  }
  canRedo(path = this.active) {
    const st = path && this.stateFor(path);
    return !!st && CM.redoDepth(st) > 0;
  }

  select(from, to = from, { scroll = true } = {}) {
    if (!this.view) return;
    const len = this.view.state.doc.length;
    from = Math.min(from, len);
    to = Math.min(to, len);
    this.placing++;
    try {
      this.view.dispatch({ selection: { anchor: from, head: to }, effects: scroll ? CM.EditorView.scrollIntoView(from, { y: "center" }) : [] });
    } finally {
      this.placing--;
    }
  }

  focus() {
    this.view?.focus();
  }
  hasFocus() {
    return !!this.view?.hasFocus;
  }

  cursorInfo() {
    if (!this.view || !this.active || !this.web.isText(this.active)) return null;
    const sel = this.view.state.selection.main;
    const line = this.view.state.doc.lineAt(sel.head);
    return { path: this.active, from: sel.from, to: sel.to, head: sel.head, line: line.number, col: sel.head - line.from + 1, selected: sel.to - sel.from, ranges: this.view.state.selection.ranges.length };
  }

  /** Run a CodeMirror command on the mounted view (find, goto line, comment …). */
  command(cmd) {
    if (!this.view) return false;
    this.view.focus();
    return cmd(this.view);
  }
  find() {
    return this.command(CM.openSearchPanel);
  }
  gotoLine() {
    return this.command(CM.gotoLine);
  }
  toggleComment() {
    return this.command(CM.toggleComment);
  }
  foldAll() {
    return this.command(CM.foldAll);
  }
  unfoldAll() {
    return this.command(CM.unfoldAll);
  }
  selectedText() {
    if (!this.view) return "";
    const s = this.view.state.selection.main;
    return this.view.state.sliceDoc(s.from, s.to);
  }

  setWordWrap(on) {
    this.web.settings.wordWrap = !!on;
    if (!!this.app.prefs.codeWordWrap !== !!on) this.app.setPref("codeWordWrap", !!on);
    for (const [p, st] of this.states) {
      const next = st.update({ effects: this.wrap.reconfigure(on ? CM.EditorView.lineWrapping : []) }).state;
      this.states.set(p, next);
      if (p === this.active && this.view) this.view.setState(next);
    }
  }

  /**
   * Options of the built-in formatter: the editor preferences (Settings > Code studio), then the preset and your own
   * values from Code > Formatting Options (`codeFormat`). `path` lets TypeScript and JSX keep the re-indentation.
   */
  formatOptions(path) {
    const p = this.app.prefs;
    const custom = p.codeFormat && typeof p.codeFormat === "object" ? p.codeFormat : {};
    const preset = FORMAT_PRESETS[custom.preset] || {};
    const { preset: _preset, ...own } = custom;
    return { indentSize: this.web.settings.tabSize || 2, useTabs: !!p.codeUseTabs, lineWidth: p.codeLineWidth || 100, quote: p.codeQuoteStyle || "keep", ...preset, ...own, ...(path ? { path } : {}) };
  }

  #formatPasted(path, from, to) {
    if (path !== this.active || !this.view) return;
    const text = this.web.text(path);
    if (to > text.length) return;
    const r = formatRange(languageOf(path), text, from, to, this.formatOptions(path));
    if (r.ok && r.insert !== text.slice(r.from, r.to)) this.applyChanges(path, [{ from: r.from, to: r.to, insert: r.insert }], { userEvent: "input.format" });
  }

  /** Formats the lines covered by the selection (the built-in formatter; extensions only format whole documents). */
  formatSelection(path = this.active) {
    if (!path || !this.view) return false;
    const lang = languageOf(path);
    const sel = this.view.state.selection.main;
    if (sel.empty) return this.format(path);
    if (!canFormat(lang)) return false;
    const text = this.web.text(path);
    const r = formatRange(lang, text, sel.from, sel.to, this.formatOptions(path));
    if (!r.ok) {
      this.app.toast(t("Cannot format the selection: {error}", { error: r.error }), "warning");
      return false;
    }
    if (r.insert !== text.slice(r.from, r.to)) this.applyChanges(path, [{ from: r.from, to: r.to, insert: r.insert }], { userEvent: "input.format" });
    return true;
  }

  /** Formats the active file: the built-in formatter (HTML, CSS, JavaScript, JSON, Markdown) unless an extension takes over. */
  format(path = this.active) {
    if (!path || !this.view) return false;
    // formatters contributed at run time (VS Code extensions) win over the built-in ones
    const fmt = (this.app.codeFormatters || []).find((f) => f.match(path));
    if (fmt) {
      Promise.resolve(fmt.format(path)).then((ok) => ok || this.app.toast(t("{name} could not format {path}.", { name: fmt.name, path }), "warning"), (err) => this.app.toast(t("Cannot format {path}: {message}", { path, message: err.message }), "warning"));
      return true;
    }
    const text = this.web.text(path);
    const lang = languageOf(path);
    if (canFormat(lang)) {
      const r = formatText(lang, text, this.formatOptions(path));
      if (!r.ok) {
        this.app.toast(t("Cannot format {path}: {error}", { path, error: r.error }), "warning");
        return false;
      }
      if (r.text !== text) this.applyChanges(path, [trimmedChange(text, r.text)], { userEvent: "input.format" });
      return true;
    }
    const v = this.view;
    const sel = v.state.selection;
    v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } });
    CM.indentSelection(v);
    v.dispatch({ selection: sel });
    return true;
  }

  /**
   * Minifies a file (HTML, CSS, JavaScript, JSON): in place as one undoable edit, or with `copy` into "name.min.ext"
   * next to it (replaced when it exists). Returns the path written, or null.
   */
  minify(path = this.active, { copy = false } = {}) {
    if (!path || !this.web.isText(path)) return null;
    const lang = languageOf(path);
    if (!canMinify(lang)) {
      this.app.toast(t("No minifier for this file type."), "warning");
      return null;
    }
    const text = this.web.text(path);
    const r = minifyText(lang, text, this.formatOptions(path));
    if (!r.ok) {
      const known = { "TypeScript and JSX files are not minified.": t("TypeScript and JSX files are not minified."), "This script could not be minified safely.": t("This script could not be minified safely.") };
      this.app.toast(t("Cannot minify {path}: {error}", { path, error: known[r.error] || r.error }), "warning", 6000);
      return null;
    }
    if (!copy) {
      if (r.text !== text) this.applyChanges(path, [trimmedChange(text, r.text)], { userEvent: "input.format" });
      return path;
    }
    const target = path.replace(/(\.min)?(\.[^./]+)$/, ".min$2");
    if (target === path) return null;
    if (this.web.has(target)) this.web.setText(target, r.text, "api");
    else this.web.create(target, r.text);
    this.app.toast(t("Minified into {path} ({before} → {after}).", { path: target, before: formatBytes(new TextEncoder().encode(text).length), after: formatBytes(new TextEncoder().encode(r.text).length) }), "success", 3000);
    return target;
  }

  /** Quick-open style search over file paths. */
  searchFiles(query) {
    return this.web.paths
      .map((p) => ({ path: p, score: fuzzyScore(query, p) }))
      .filter((r) => r.score >= 0)
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  }

  #hideMedia() {
    if (this.mediaUrl) URL.revokeObjectURL(this.mediaUrl);
    this.mediaUrl = null;
    this.media.classList.add("hidden");
    empty(this.media);
  }

  /** Viewer tab for non-text files: images, audio, video, fonts. */
  #showMedia(path) {
    this.#hideMedia();
    const f = this.web.get(path);
    this.host.classList.add("hidden");
    this.placeholder.classList.add("hidden");
    this.media.classList.remove("hidden");
    const mime = f.mime || "";
    if (!f.bytes) return void this.media.append(h("p.of-hint", this.web.get(path).failed ? t("This file is too large to show here or cannot be read.") : t("Loading…")));
    const size = f.bytes.length;
    const meta = h("div.of-media__meta", h("strong", path.split("/").pop()), h("span", mime), h("span", formatBytes(size)));
    this.mediaUrl = URL.createObjectURL(new Blob([f.bytes], { type: mime }));
    let body;
    if (mime.startsWith("image/")) {
      const img = h("img", { src: this.mediaUrl, alt: path, draggable: "false" });
      img.addEventListener("load", () => meta.append(h("span", `${img.naturalWidth} × ${img.naturalHeight} px`)));
      img.addEventListener("click", () => img.classList.toggle("actual"));
      body = h("div.of-media__canvas", img);
    } else if (mime.startsWith("video/")) body = h("div.of-media__canvas", h("video", { src: this.mediaUrl, controls: true }));
    else if (mime.startsWith("audio/")) body = h("div.of-media__canvas", h("audio", { src: this.mediaUrl, controls: true }));
    else if (/font|woff|ttf|otf/.test(mime) || /\.(woff2?|ttf|otf)$/i.test(path)) {
      const family = `of-preview-${Math.abs([...path].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7))}`;
      body = h("div.of-media__font", { style: { fontFamily: `"${family}", sans-serif` } }, h("p", { style: { fontSize: "44px" } }, t("The quick brown fox")), h("p", { style: { fontSize: "28px" } }, t("jumps over the lazy dog 0123456789")), h("p", { style: { fontSize: "16px" } }, t("ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz")));
      new FontFace(family, f.bytes.slice().buffer).load().then((ff) => document.fonts.add(ff)).catch(() => body.append(h("p.of-hint", t("This font could not be previewed."))));
    } else body = h("div.of-media__canvas", h("p.of-hint", t("No preview for this file type.")));
    this.media.append(meta, body);
  }

  destroy() {
    this.offPrefs?.();
    this.assist?.hideCodePopover();
    this.offContrib?.();
    this.#hideMedia();
    this.view?.destroy();
    this.view = null;
  }
}

function toCmDiagnostic(d, state) {
  const len = state ? state.doc.length : Infinity;
  const from = Math.min(d.start, len);
  const to = Math.min(Math.max(d.end, from + 1), len);
  return { from, to: Math.max(from, to), severity: d.severity === "info" ? "info" : d.severity, message: d.message, source: d.code };
}

function relativeTo(dir, path) {
  if (!dir) return path;
  const a = dir.split("/");
  const b = path.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return `${"../".repeat(a.length - i)}${b.slice(i).join("/")}`;
}

export { CM, parseHtml, parseCss, resolveRef };
