// OpenFini tools for the Code studio: website files, HTML elements, styles, problems.
import { tool, S } from "./helpers.js";
import { Doc } from "../../core/doc.js";
import { ensureWeb, createdProjects } from "../../core/web.js";
import { replyAsks, settleComment } from "./comments.js";
import { hiddenFile } from "../disk-files.js";
import * as E from "../../engine/web/index.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function webTools(app) {
  /** The Code studio workspace of the active document (built), or a helpful error. */
  async function workspace({ show = true } = {}) {
    const doc = app.doc;
    if (!doc?.web) throw new Error("The active document has no website project. Use create_website first.");
    const home = app.studio;
    // the website editor lives in the Code studio; from Vibe Studio it is built there and the user is sent back
    const needsSwitch = home !== "code" && (show || home === "vibe");
    if (needsSwitch && !(app.codeUI?.built && app.codeUI.doc === doc)) app.setStudio("code");
    for (let i = 0; i < 100; i++) {
      const ws = app.codeUI;
      if (ws?.built && ws.doc === doc) {
        if (home === "vibe" && app.studio !== "vibe") app.setStudio("vibe");
        return ws;
      }
      await sleep(50);
    }
    if (home === "vibe") app.setStudio("vibe");
    throw new Error("The Code studio did not finish loading.");
  }
  const el = (ws, id) => {
    const parsed = ws.model.html(ws.page);
    const e = parsed?.elements[id];
    if (!e) throw new Error(`There is no element with id ${id} on ${ws.page}. Call get_page_outline for current ids (ids change after structural edits).`);
    return e;
  };
  const brief = (parsed, e) => {
    const cls = E.classList(e);
    const text = (e.children.find((c) => c.type === "text" && c.text.trim())?.text || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${e.tag}${E.getAttr(e, "id") ? `#${E.getAttr(e, "id")}` : ""}${cls.length ? `.${cls.join(".")}` : ""}${text ? ` “${text}”` : ""}`;
  };

  return [
    tool("create_website", "Creates a new website project (HTML, CSS, JavaScript) from a template or from your own files, and opens the Code studio. For an app with a database use create_app; to only design how it looks, Proto. Templates: blank, landing, portfolio, blog, docs, link-in-bio, plus framework, Markdown and PWA starters, static sites, apps, games and library starters (list_templates with kind code; the part of the id after code-).", {
      name: S.str("Project name"), template: S.str("Template id", { enum: [...E.TEMPLATES.map((t) => t.id), ...E.STARTERS.map((t) => t.id)] }),
      files: { type: "object", description: "Optional { path: text } files that replace/extend the template (e.g. {'index.html': '…', 'css/style.css': '…'})", additionalProperties: { type: "string" } },
    }, [], async (a) => {
      const t = E.TEMPLATES.find((x) => x.id === (a.template || "blank")) || (await E.loadStarter(a.template)) || E.TEMPLATES[0];
      const files = { ...t.files, ...(a.files || {}) };
      const doc = new Doc({ name: a.name || t.name, width: 1280, height: 800, studio: "code" });
      createdProjects.add(ensureWeb(doc, files));
      doc.history.clear();
      doc.saved = false;
      app.openDoc(doc);
      if (app.studio !== "vibe") app.setStudio("code");
      const ws = await workspace();
      return { template: t.id, files: [...ws.web.files.keys()], entry: ws.web.entry };
    }),

    tool("list_files", "Lists the files of the website project (or of the opened folder).", { folder: S.str("Only files below this folder") }, [], async (a) => {
      const ws = await workspace({ show: false });
      const { web } = ws;
      const under = a.folder ? `${E.normalizePath(a.folder)}/` : "";
      const paths = web.paths.filter((p) => p.startsWith(under));
      const files = paths.slice(0, 1000).map((p) => ({ path: p, bytes: web.disk ? web.get(p).size : (web.bytes(p)?.length ?? 0), text: web.isText(p) || (!!web.disk && E.isTextPath(p)) }));
      return { entry: web.entry, files, ...(paths.length > files.length ? { note: `Only the first ${files.length} of ${paths.length} files. Give a folder, or use file_search.` } : {}), ...(web.disk ? { onDisk: true, leftOut: web.info.skipped } : {}) };
    }, { readOnly: true }),

    tool("read_file", "Reads a text file of the project (optionally a line range). Line numbers are 1-based.", {
      path: S.str("File path, e.g. css/style.css"), startLine: S.num("First line", { minimum: 1 }), endLine: S.num("Last line", { minimum: 1 }),
    }, ["path"], async (a) => {
      const ws = await workspace({ show: false });
      if (hiddenFile(app, ws.web, a.path)) throw new Error(`“${a.path}” usually holds keys or passwords, so it is not sent to the AI provider. The user can allow it in Settings ▸ Code studio. Continue without it.`);
      const text = ws.web.text(a.path);
      if (text == null) throw new Error(`“${a.path}” does not exist or is not a text file. Call list_files.`);
      const lines = text.split("\n");
      const s = (a.startLine || 1) - 1;
      const e = a.endLine || lines.length;
      return `${a.path} (${lines.length} lines)\n${lines.slice(s, e).map((l, i) => `${s + i + 1}\t${l}`).join("\n")}`;
    }, { readOnly: true }),

    tool("write_file", "Creates or fully replaces a text file (HTML, CSS, JS, JSON, SVG, Markdown). The preview updates live. For small changes prefer edit_file.", {
      path: S.str("File path, folders allowed (css/theme.css)"), content: S.str("The complete new file content"),
    }, ["path", "content"], async (a) => {
      const ws = await workspace();
      const path = E.normalizePath(a.path);
      if (!E.isTextPath(path)) throw new Error("Only text files can be written. Use SVG for images.");
      if (!ws.web.has(path)) ws.web.create(path, a.content);
      else {
        const old = ws.web.text(path);
        const { trimmedChange } = await import("../../ui/code/util.js");
        ws.editors.applyChanges(path, [trimmedChange(old, a.content)], { userEvent: "input.ai" });
      }
      if (/\.html?$/i.test(path) && !ws.page) ws.showPage(path);
      return { ok: true, path, lines: a.content.split("\n").length };
    }),

    tool("edit_file", "Replaces exact text in a file. oldText must match exactly once (unless replaceAll).", {
      path: S.str("File path"), oldText: S.str("Exact text to find"), newText: S.str("Replacement"), replaceAll: S.bool("Replace every occurrence"),
      resolves: S.str("Id of the comment this edit settles: it is answered and resolved too"),
    }, ["path", "oldText", "newText"], async (a) => {
      const ws = await workspace();
      const text = ws.web.text(a.path);
      if (text == null) throw new Error(`“${a.path}” does not exist. Call list_files.`);
      const count = text.split(a.oldText).length - 1;
      if (!count) throw new Error("oldText was not found. Read the file again and copy the exact text including whitespace.");
      if (count > 1 && !a.replaceAll) throw new Error(`oldText matches ${count} places; make it longer to be unique or set replaceAll.`);
      const changes = [];
      let from = 0;
      for (let i = text.indexOf(a.oldText); i >= 0 && (a.replaceAll || !changes.length); i = text.indexOf(a.oldText, from)) {
        changes.push({ from: i, to: i + a.oldText.length, insert: a.newText });
        from = i + a.oldText.length;
      }
      ws.editors.applyChanges(a.path, changes, { userEvent: "input.ai" });
      const now = ws.web.text(a.path);
      const at = changes[0].from;
      // what the editor really holds: a file that cannot be changed must not count as done, nor settle a comment
      if (now === text || !now.startsWith(a.newText, at)) throw new Error(a.oldText === a.newText ? "Nothing was changed: newText is the same as oldText." : `“${a.path}” was not changed: the editor did not take the edit.`);
      const line = now.slice(0, at).split("\n").length;
      // what stands there now, so that nobody has to read the file again to be sure
      const out = { ok: true, replaced: changes.length, line, now: now.split("\n").slice(line - 1, line + a.newText.split("\n").length - 1).join("\n").slice(0, 600) };
      if (/\.html?$/i.test(a.path)) {
        const count = (src) => E.parseHtml(src).errors.length;
        if (count(now) > count(text)) out.warning = "The page has more errors than before. Call check_problems.";
      }
      if (a.resolves) {
        await settleComment(app, a.resolves, `Changed: ${a.newText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160)}`);
        out.resolved = a.resolves;
      }
      return out;
    }, { needsApproval: (a) => a.resolves && replyAsks(app, a.newText) }),

    tool("apply_patch", "Applies a unified diff (one file, @@ -a,b +c,d @@ hunks with exact context lines) to a project file. Use it for several related edits at once; read the file first so the context matches.", {
      path: S.str("File path"), patch: S.str("Unified diff of this one file"),
    }, ["path", "patch"], async (a) => {
      const ws = await workspace();
      const text = ws.web.text(a.path);
      if (text == null) throw new Error(`“${a.path}” does not exist. Call list_files.`);
      const { applyPatch } = await import("../utility-lib.js");
      const next = applyPatch(text, a.patch);
      ws.editors.applyChanges(a.path, [{ from: 0, to: text.length, insert: next }], { userEvent: "input.ai" });
      return { ok: true, lines: next.split("\n").length };
    }),

    tool("file_search", "Searches the text files of the open project (the folder you opened or the website project) for a word, phrase or regular expression; optional glob such as **/*.css. Returns path, line and the matching line.", {
      query: S.str("Text or regular expression"), regex: S.bool("Treat query as a regular expression"), caseSensitive: S.bool("Match case"), glob: S.str("Only paths matching this glob"), max: S.num("Maximum matches (default 50)", { minimum: 1, maximum: 300 }),
    }, ["query"], async (a) => {
      const ws = await workspace({ show: false });
      const { searchFiles } = await import("../utility-lib.js");
      const files = ws.web.disk ? [...(await ws.web.peekAll())].filter(([p]) => !hiddenFile(app, ws.web, p)).map(([path, text]) => ({ path, text })) : ws.web.paths.filter((p) => ws.web.isText(p) && !hiddenFile(app, ws.web, p)).map((p) => ({ path: p, text: ws.web.text(p) }));
      const matches = searchFiles(files, a.query, { regex: a.regex, caseSensitive: a.caseSensitive, glob: a.glob, max: a.max || 50 });
      return { matches, files: files.length, note: matches.length ? undefined : "No matches." };
    }, { readOnly: true }),

    tool("format_file", "Formats a project file with the built-in formatter (HTML, CSS, JavaScript, JSON, Markdown): consistent indentation and wrapping, no change to what the page renders. Optionally only the lines startLine..endLine.", {
      path: S.str("File path"), startLine: S.num("First line to format (1-based)", { minimum: 1 }), endLine: S.num("Last line to format", { minimum: 1 }),
    }, ["path"], async (a) => {
      const ws = await workspace();
      const text = ws.web.text(a.path);
      if (text == null) throw new Error(`“${a.path}” does not exist. Call list_files.`);
      const lang = E.languageOf(a.path);
      if (!E.canFormat(lang)) throw new Error(`There is no formatter for ${lang} files (HTML, CSS, JavaScript, JSON and Markdown are supported).`);
      const opts = ws.editors.formatOptions(a.path);
      let change = null;
      if (a.startLine) {
        const lines = text.split("\n");
        const from = lines.slice(0, a.startLine - 1).join("\n").length + (a.startLine > 1 ? 1 : 0);
        const to = lines.slice(0, Math.min(lines.length, a.endLine || a.startLine)).join("\n").length;
        const r = E.formatRange(lang, text, from, Math.max(from, to), opts);
        if (!r.ok) throw new Error(r.error);
        change = { from: r.from, to: r.to, insert: r.insert };
      } else {
        const r = E.formatText(lang, text, opts);
        if (!r.ok) throw new Error(r.error);
        if (r.text !== text) change = (await import("../../ui/code/util.js")).trimmedChange(text, r.text);
      }
      if (change && text.slice(change.from, change.to) !== change.insert) ws.editors.applyChanges(a.path, [change], { userEvent: "input.ai" });
      else change = null;
      return { ok: true, changed: !!change };
    }),

    tool("delete_file", "Deletes a project file or folder.", { path: S.str("Path") }, ["path"], async (a) => {
      const ws = await workspace();
      return { deleted: ws.web.remove(a.path) };
    }, { needsApproval: (a) => `Delete “${a.path}” from the website project?` }),

    tool("rename_file", "Renames or moves a file or folder and updates links to it.", { from: S.str("Current path"), to: S.str("New path") }, ["from", "to"], async (a) => {
      const ws = await workspace();
      const pairs = ws.web.rename(a.from, a.to);
      await ws.web.loadMatching?.((p) => /\.(html?|css)$/i.test(p));
      ws.afterRename(pairs);
      return { moved: pairs.length };
    }),

    tool("get_page_outline", "Returns the element tree of the page shown in the Code studio (tag, id, classes, text, element ids). Element ids are valid until the next structural edit.", {
      page: S.str("HTML file (default: the page in the preview)"), maxDepth: S.num("Depth limit (default 6)"),
    }, [], async (a) => {
      const ws = await workspace({ show: false });
      if (a.page) ws.showPage(a.page);
      const parsed = ws.model.html(ws.page);
      const lines = [`${ws.page}`];
      const walk = (nodes, depth) => {
        for (const e of nodes) {
          if (e.type !== "element" || e.tag === "script" || e.tag === "style") continue;
          if (depth > (a.maxDepth ?? 6) || (e.tag === "svg")) {
            if (e.tag === "svg") lines.push(`${"  ".repeat(depth)}[${e.id}] svg`);
            continue;
          }
          lines.push(`${"  ".repeat(depth)}[${e.id}] ${brief(parsed, e)}`);
          walk(e.children, depth + 1);
        }
      };
      walk(parsed.children.filter((c) => c.type === "element").flatMap((c) => (c.tag === "html" ? c.children : [c])).filter((c) => c.tag !== "head"), 0);
      return lines.slice(0, 400).join("\n");
    }, { readOnly: true }),

    tool("select_element", "Selects an element in the designer (so the user sees it).", { id: S.num("Element id from get_page_outline") }, ["id"], async (a) => {
      const ws = await workspace();
      el(ws, a.id);
      ws.selectElement(a.id, { scroll: true });
      return { ok: true };
    }),

    tool("inspect_element", "Returns computed styles and the rendered size of an element in the live preview at the current breakpoint — use it to check spacing and layout.", {
      id: S.num("Element id"), props: { type: "array", items: { type: "string" }, description: "CSS properties (default: layout basics)" },
    }, ["id"], async (a) => {
      const ws = await workspace();
      el(ws, a.id);
      const r = await ws.preview.computed(a.id, a.props?.length ? a.props : ["display", "position", "width", "height", "margin", "padding", "font-size", "font-weight", "color", "background-color", "flex-direction", "justify-content", "align-items", "gap"]);
      if (!r) throw new Error("The preview is not ready or the element is not rendered.");
      return { tag: r.tag, rect: r.rect, values: r.values, breakpoint: ws.preview.bp.label };
    }, { readOnly: true }),

    tool("list_elements", "Lists the insertable ready-made elements and sections (hero, feature grid, pricing, FAQ, form fields, …).", {}, [], () => E.ELEMENT_CATEGORIES.map((c) => ({ category: c.label, items: c.items.map((i) => `${i.id} — ${i.label}`) })), { readOnly: true }),

    tool("insert_element", "Inserts a ready-made element/section (see list_elements) into the page, with its CSS.", {
      elementId: S.str("Catalog id, e.g. hero, feature-grid, faq"), parentId: S.num("Parent element id (default: after the selection / end of body)"), index: S.num("Position among the parent's element children"),
    }, ["elementId"], async (a) => {
      const ws = await workspace();
      let def = null;
      for (const c of E.ELEMENT_CATEGORIES) def ||= c.items.find((i) => i.id === a.elementId);
      if (!def) throw new Error(`Unknown element “${a.elementId}”. Call list_elements.`);
      if (a.parentId != null) el(ws, a.parentId);
      const ok = ws.insertElement(def, a.parentId ?? undefined, a.index);
      return { ok, selected: ws.selection?.id ?? null };
    }),

    tool("insert_html", "Inserts custom HTML markup as a child of an element (or at the top level of the body). Include classes; add the CSS with edit_file/write_file.", {
      html: S.str("HTML fragment"), parentId: S.num("Parent element id; omit for the body"), index: S.num("Position among element children (default: end)"),
    }, ["html"], async (a) => {
      const ws = await workspace();
      if (a.parentId != null) el(ws, a.parentId);
      const ok = ws.editElement((p) => E.insertHtml(p, a.parentId ?? null, a.index ?? Number.MAX_SAFE_INTEGER, a.html), { select: "new" });
      if (!ok) throw new Error("The markup could not be inserted (it may be invalid HTML).");
      return { selected: ws.selection?.id ?? null };
    }),

    tool("set_element_style", "Styles an element through its class at a breakpoint (writes the CSS rule and @media block for you). A class is created when the element has none.", {
      id: S.num("Element id"), props: { type: "object", description: "CSS declarations as { 'font-size': '48px', 'background-color': '#111' }; null removes one", additionalProperties: { type: ["string", "null"] } },
      breakpoint: S.str("Breakpoint", { enum: ["desktop-2xl", "desktop-xl", "desktop", "tablet", "mobile-landscape", "mobile-portrait"] }), className: S.str("Class to style (default: the element's last class)"),
    }, ["id", "props"], async (a) => {
      const ws = await workspace();
      el(ws, a.id);
      ws.selectElement(a.id);
      if (a.breakpoint) ws.preview.setBreakpoint(a.breakpoint);
      if (a.className) ws.setStyleSelector(`.${a.className.replace(/^\./, "")}`);
      const ok = ws.setStyle(a.props);
      const t = ws.styleTarget();
      return { ok, selector: t?.selector || "(inline)", breakpoint: ws.preview.bp.label };
    }),

    tool("set_element_attributes", "Sets or removes attributes (href, src, alt, id, class, aria-*, …) of an element. Value null removes the attribute.", {
      id: S.num("Element id"), attributes: { type: "object", additionalProperties: { type: ["string", "null"] }, description: "Attribute name to value; null removes it" }, text: S.str("Replace the element's text content"),
    }, ["id"], async (a) => {
      const ws = await workspace();
      el(ws, a.id);
      ws.selectElement(a.id);
      for (const [k, v] of Object.entries(a.attributes || {})) ws.setAttribute(k, v);
      if (a.text != null) ws.applyTextEdit(a.id, a.text, false);
      return { ok: true };
    }),

    tool("set_page_meta", "Sets the page title, meta description and language of the current page.", { title: S.str("Title"), description: S.str("Meta description"), lang: S.str("Language code, e.g. en-US") }, [], async (a) => {
      const ws = await workspace();
      ws.setPageMeta(a);
      return ws.pageMeta();
    }),

    tool("show_page", "Shows another HTML page of the project in the designer and, with breakpoint, switches the preview width.", { path: S.str("HTML file"), breakpoint: S.str("Breakpoint id") }, [], async (a) => {
      const ws = await workspace();
      if (a.path) ws.showPage(a.path);
      if (a.breakpoint) ws.preview.setBreakpoint(a.breakpoint);
      return { page: ws.page, breakpoint: ws.preview.bp.id };
    }),

    tool("check_problems", "Runs the HTML/CSS/JS/JSON checks and the preview's missing-file checks; also returns recent console output of the page. Fix what it reports.", {}, [], async () => {
      const ws = await workspace({ show: false });
      ws.computeProblems();
      return { problems: ws._problems.slice(0, 40).map((p) => `${p.severity} ${p.path}: ${p.message}`), console: ws.consoleLines.slice(-15).map((l) => `${l.level}: ${l.text}`), ...(ws.checked && { note: ws.checked }) };
    }, { readOnly: true }),
  ];
}
