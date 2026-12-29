// The live link between a Proto design and a Code studio project (docs/proto-studio.md ▸ Code studio link,
// docs/concepts/proto-studio.md §10.2 and §10.3, task T14). The sync engine is pure (engine/proto/link.js and
// regions.js); this module runs it between two open documents: the design (doc.office, kind "proto") and the website
// project of another document (doc.web, core/web.js). Loaded on first use (a linked design or project is open, or the
// Link dialog), so nothing here is start-up code.
//
//   linkFor(app, doc) → controller        one per design document, kept while the design is open
//     link / project() / status            the link of the model (linkOf), the project document, the last status
//     connect({ project, tokensFile, dir, format, live, css, ids, prefer }) → Promise   links (one undo step) and syncs
//     unlink() / setLive(on) / setLinked(ids, on)        one undo step each
//     syncNow({ interactive }) → Promise   tokens both ways, then the generated files; asks about conflicts when
//                                          `interactive`, otherwise lists them in the status
//     resolve() → Promise                  the conflict dialog (tokens per variable, regions with a diff)
//     openInCode(id) / refreshFromCode(id) → Promise
//     on("status", fn) → off
//   linksTo(app, codeDoc) → [{ doc, ctl }]   the designs linked to a project (ensures their controllers)
//   openInProto(app, codeDoc, { path, offset, id? }) → Promise<boolean>
//   linkDialog(app, protoDoc) → Promise      the Link dialog
//
// Writes into the project go through WebProject#setText / create with origin "proto": the Code studio's editor applies
// them as one undo step of that file and the preview updates; the link ignores its own writes. Design changes are
// operations (one undo step); the state of the last tokens sync (`code.sync`) is stored without an undo step, so Undo
// of an edit syncs the undone value again instead of fighting the link.
import { Emitter, h, debounce } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { apply as applyOp } from "../engine/proto/ops.js";
import * as L from "../engine/proto/link.js";
import { resolveRegion, lineDiff } from "../engine/proto/regions.js";
import { realApp } from "../core/real-app.js";
import { byAgent } from "../core/history.js";
import { agentMayChange, markByAgent } from "../core/security.js";
import { pathOf, programFile, secretFile } from "../engine/mcp/files.js";
import { opStep, redone, undone } from "./controller.js";

const KIND = "proto";
const isProto = (doc) => doc?.office?.kind === KIND;
const controllers = new WeakMap();

/** The open document whose website project a link names (file path first, then the document name). */
export function findProject(app, project) {
  if (!project) return null;
  const docs = app.docs.filter((d) => d.web);
  if (project.id) return docs.find((d) => d.id === project.id) || null; // made by an external agent: never another one with that name
  if (project.path) {
    const hit = docs.find((d) => d.path && String(d.path) === project.path);
    if (hit) return hit;
  }
  return docs.find((d) => d.name === project.name) || null;
}

/** The project identity stored in a link; `by`: the external agent that made it. */
export const projectRef = (doc, by = "") => ({ name: doc.name, ...(doc.path ? { path: String(doc.path) } : {}), ...(by ? { id: doc.id, by } : {}) });

/** True when the design `doc` is linked to the project document `codeDoc` (read from the model, no engine needed). */
export function isLinkedTo(app, doc, codeDoc) {
  const p = doc?.office?.model?.code?.project;
  return isProto(doc) && !!p && findProject(app, p) === codeDoc;
}

/** The designs linked to a project document, with their controllers. */
export function linksTo(app, codeDoc) {
  return app.docs.filter((d) => isLinkedTo(app, d, codeDoc)).map((doc) => ({ doc, ctl: linkFor(app, doc) }));
}

/** The controller of a design (created on first use). */
export function linkFor(app, doc) {
  let c = controllers.get(doc);
  if (!c) {
    c = new LinkController(realApp(app), doc);
    controllers.set(doc, c);
  }
  return c;
}

class LinkController extends Emitter {
  constructor(app, doc) {
    super();
    this.app = app;
    this.doc = doc;
    this.prj = doc.office;
    this.status = { tokens: { state: "off", conflicts: [] }, files: [], busy: false, at: 0, message: "" };
    this.web = null;
    this.offWeb = null;
    this.syncing = 0;
    this.decisions = new Map(); // token path → "design" | "file" for the next tokens sync
    this.tokensSoon = debounce(() => this.syncTokens().catch((e) => this.#fail(e)), 300);
    this.filesSoon = debounce(() => this.exportFiles().catch((e) => this.#fail(e)), 1000);
    this.statusSoon = debounce(() => this.exportFiles({ write: false }).catch((e) => this.#fail(e)), 500);
    this.agentWork = doc.history.entries.some(byAgent) ? 1 : 0; // counts what agents did in the design …
    this.agentWritten = 0; // … and how much of it the project had at the last complete export
    this.offPrj = this.prj.on("change", (info) => this.#onDesign(info));
    const onDocs = () => {
      if (!this.app.docs.includes(this.doc)) return this.destroy();
      this.#attach();
    };
    this.offDocs = app.on("docs", onDocs);
    this.#attach();
  }

  get link() {
    return L.linkOf(this.prj.model);
  }
  project() {
    const l = this.link;
    return l ? findProject(this.app, l.project) : null;
  }

  destroy() {
    this.offPrj?.();
    this.offDocs?.();
    this.offWeb?.();
    this.offWeb = null;
    controllers.delete(this.doc);
  }

  // ------------------------------------------------------------------------------------------- wiring

  /** Follows the project document (it may open, close or change); a newly found project syncs once. */
  #attach({ sync = true } = {}) {
    const pdoc = this.project();
    const web = pdoc?.web || null;
    if (web === this.web) return;
    this.offWeb?.();
    this.offWeb = null;
    this.web = web;
    if (web) {
      const offText = web.on("text", ({ path, origin }) => this.#onCode(path, origin));
      const offTree = web.on("tree", () => this.statusSoon());
      this.offWeb = () => {
        offText();
        offTree();
      };
      if (sync) this.syncNow().catch((e) => this.#fail(e));
    } else this.#set({ tokens: { state: this.link ? "offline" : "off", conflicts: [] }, files: [] });
  }

  #onDesign(info) {
    // work of an external agent, or an undo step that may bring it back, is not in the project yet
    const h = this.doc.history;
    if ((info?.origin !== "link" && byAgent({ tag: h.tag })) || (["undo", "redo"].includes(info?.origin) && h.entries.some(byAgent))) this.agentWork++;
    if (info?.origin === "link" || !this.link || !this.web) return;
    this.tokensSoon();
    if (this.link.live) this.filesSoon();
    else this.statusSoon();
  }

  #onCode(path, origin) {
    const l = this.link;
    if (!l || origin === "proto") return;
    if (l.tokensFile && path === l.tokensFile) this.tokensSoon();
    else if (!l.dir || path.startsWith(`${l.dir}/`)) this.statusSoon();
  }

  #set(patch) {
    Object.assign(this.status, patch);
    this.emit("status", this.status);
    this.app.emit("protolink", this);
  }
  #fail(e) {
    console.error("[proto link]", e);
    this.#set({ busy: false, message: e?.message || String(e) });
  }

  // ------------------------------------------------------------------------------------------- design writes

  /** Operations as one undo step of the design (through the open workspace when it shows this design). */
  #commit(ops, label) {
    const list = ops.filter(Boolean);
    if (!list.length) return null;
    const op = list.length === 1 ? list[0] : { op: "batch", ops: list };
    const ws = this.app.protoUI && this.app.protoUI.doc === this.doc ? this.app.protoUI : null;
    if (ws) return ws.run(op, label);
    const step = opStep(this.prj.model, op);
    if (!step) return null;
    const prj = this.prj;
    this.doc.tx(label, () =>
      this.doc._do({
        redo: () => prj.set(redone(prj, step), { origin: "redo", label }),
        undo: () => prj.set(undone(prj, step), { origin: "undo", label }),
        meta: true,
        bytes: 256,
      }),
    );
    return step.result;
  }

  /** Link state that is not an edit (the hashes of the last sync): no undo step. */
  #silent(set) {
    const next = applyOp(this.prj.model, L.linkOp(set)).model;
    if (next === this.prj.model) return;
    this.prj.set(next, { origin: "link" });
    this.doc.saved = false;
    this.doc.modifiedAt = Date.now();
  }

  // ------------------------------------------------------------------------------------------- project writes

  /** The link never touches files with keys, nor files in a folder on disk that other programs run. */
  #refuse(path, web = this.web) {
    pathOf(path);
    if (secretFile(path)) throw new Error(t("“{path}” usually holds keys or passwords. Choose another file or folder for the link.", { path }));
    if (web?.disk && programFile(path)) throw new Error(t("Other programs on your computer run or follow “{path}”. Choose another file or folder for the link.", { path }));
  }
  /** The link of an agent ends with its permission for the design or the website, in both directions. */
  #permitted() {
    const { by, id } = this.prj.model.code?.project || {};
    if (by && !(agentMayChange(by, this.doc.id) && agentMayChange(by, id))) throw new Error(t("An AI agent made this link, and it may no longer change the design or the website. Link them again to keep it."));
  }
  #read(path) {
    this.#permitted();
    this.#refuse(path);
    const f = this.web?.get(path);
    if (!f) return null;
    return typeof f.text === "string" ? f.text : f.bytes;
  }
  #write(path, content) {
    const web = this.web;
    if (!web) return;
    this.#permitted();
    this.#refuse(path);
    if (this.agentWork > this.agentWritten) markByAgent(web); // the design carries it into the project (mcp/runner.js)
    if (web.has(path)) {
      if (typeof content === "string" && web.isText(path)) web.setText(path, content, "proto");
      else web.put(path, typeof content === "string" ? new TextEncoder().encode(content) : content);
    } else web.create(path, content);
  }

  // ------------------------------------------------------------------------------------------- link management

  /** Links the design (one undo step) and runs the first sync; `prefer` decides tokens that differ on both sides. */
  async connect({ project, tokensFile, dir, format, live, css, ids, prefer = null, by = "" }) {
    if (tokensFile) for (const p of [tokensFile, L.companionPath(tokensFile)]) this.#refuse(p, project.web);
    if (dir) this.#refuse(`${dir}/index.html`, project.web);
    const set = { project: projectRef(project, by), tokensFile: tokensFile ?? "", dir: dir ?? L.LINK_DEFAULTS.dir, format: format || "html", live: !!live, css: css !== false, links: Object.fromEntries((ids || []).map((id) => [id, {}])), sync: {} };
    this.#commit([L.linkOp(set)], t("Link to Code project"));
    this.#attach({ sync: false });
    await this.syncNow({ interactive: !prefer, prefer });
  }

  unlink() {
    this.#commit([L.linkOp({}, ["project", "links", "sync", "dir", "format", "live", "css"])], t("Unlink Code project"));
    this.#attach();
    this.#set({ tokens: { state: "off", conflicts: [] }, files: [], message: "" });
  }

  setLive(on) {
    this.#commit([L.linkOp({ live: !!on })], on ? t("Turn on live link") : t("Turn off live link"));
    if (on) this.filesSoon();
  }

  /** Adds or removes layers from the linked layers (one undo step). */
  setLinked(ids, on) {
    const links = { ...(this.prj.model.code?.links || {}) };
    for (const id of ids) on ? (links[id] = {}) : delete links[id];
    this.#commit([L.linkOp({ links })], on ? t("Link layers to code") : t("Unlink layers from code"));
    if (this.link?.live) this.filesSoon();
    else this.statusSoon();
  }

  // ------------------------------------------------------------------------------------------- sync

  async syncNow({ interactive = false, prefer = null } = {}) {
    if (!this.link) return;
    if (!this.web) {
      this.#attach();
      if (!this.web) {
        this.#set({ message: t("The Code project “{name}” is not open.", { name: this.link.project.name }) });
        return;
      }
    }
    await this.syncTokens({ prefer });
    await this.exportFiles({ write: true });
    if (interactive && this.#hasConflicts()) await this.resolve();
  }

  #hasConflicts() {
    return this.status.tokens.conflicts.length > 0 || this.status.files.some((f) => f.status === "conflict");
  }

  /** One tokens sync (engine/proto/link.js ▸ planTokens), then tokens.css. */
  async syncTokens({ prefer = null } = {}) {
    const link = this.link;
    if (!link || !this.web) return;
    if (!link.tokensFile) {
      this.#set({ tokens: { state: "off", conflicts: [] } });
      return;
    }
    this.syncing++;
    try {
      this.#permitted();
      this.#refuse(link.tokensFile);
      const before = this.prj.model;
      const fileText = this.web.text(link.tokensFile);
      const decided = new Map(this.decisions);
      this.decisions.clear();
      const plan = L.planTokens({ model: before, fileText, decide: (p) => decided.get(p), prefer });
      if (plan.error) {
        this.#set({ tokens: { state: "error", conflicts: [], message: plan.error } });
        return;
      }
      const ops = L.tokenOps(plan);
      if (ops.length) this.#commit(ops, t("Update variables from {file}", { file: link.tokensFile }));
      if (plan.fileText != null) this.#write(link.tokensFile, plan.fileText);
      const text = plan.fileText ?? fileText;
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        /* checked by planTokens */
      }
      const after = this.prj.model;
      this.#silent({ "sync.tokens": L.nextSyncState(before, after, json, plan) });
      const css = L.planCompanion(this.prj.model, (p) => this.#read(p));
      if (css?.write && css.status !== "conflict" && css.status !== "detached") this.#write(css.path, css.text);
      this.#set({ tokens: { state: plan.conflicts.length ? "conflict" : "synced", conflicts: plan.conflicts, pulled: plan.pull.length, pushed: plan.push.length, css: css ? { path: css.path, status: css.status, results: css.results } : null }, at: Date.now(), message: "" });
    } finally {
      this.syncing--;
    }
  }

  /** Exports the linked layers into the project (`write: false` only computes the status of every file). */
  async exportFiles({ write = true } = {}) {
    const link = this.link;
    if (!link || !this.web) return;
    const { agentWork } = this;
    if (!link.ids.length) {
      if (write) this.agentWritten = agentWork;
      this.#set({ files: [] });
      return;
    }
    this.syncing++;
    try {
      const { exportCode } = await import("../engine/proto/codegen/index.js");
      const plan = await L.planFiles(this.prj.model, { read: (p) => this.#read(p), exportCode });
      if (write) {
        for (const f of plan.files) if (f.write) this.#write(f.path, f.text ?? f.bytes);
        this.agentWritten = agentWork;
      }
      const files = plan.files.map((f) => ({ path: f.path, status: f.status, results: f.results, problems: f.problems }));
      this.#set({ files, at: Date.now(), warnings: plan.warnings.length });
    } finally {
      this.syncing--;
    }
  }

  // ------------------------------------------------------------------------------------------- conflicts

  /** The conflict dialog: one row per variable and per region, the choice applied at once. */
  async resolve() {
    const { openDialog } = await import("../ui/dialogs.js");
    const tokens = this.status.tokens.conflicts || [];
    const regions = [];
    for (const f of this.status.files) for (const r of f.results || []) if (r.status === "conflict") regions.push({ path: f.path, ...r });
    if (!tokens.length && !regions.length) {
      this.app.toast?.(t("No conflicts."), "success", 2000);
      return;
    }
    const choices = new Map();
    const pick = (key, options, value) => {
      choices.set(key, value);
      const s = h("select.of-proto-link__pick", { "aria-label": t("Choice") });
      for (const [v, label] of options) s.append(h("option", { value: v, selected: v === value }, t(label)));
      s.addEventListener("change", () => choices.set(key, s.value));
      return s;
    };
    const val = (tok) => (tok == null ? t("(deleted)") : JSON.stringify(tok.$value));
    const rows = [
      ...tokens.map((c) =>
        h(
          "div.of-proto-link__conflict",
          h("b", c.path.replace(/\.\$root$/, "")),
          h("span.of-proto-link__val", t("Design: {v}", { v: val(c.design) })),
          h("span.of-proto-link__val", t("File: {v}", { v: val(c.file) })),
          pick(`t:${c.path}`, [["design", t("Use the design")], ["file", t("Use the file")]], "design"),
        ),
      ),
      ...regions.map((r) => {
        const all = lineDiff(r.mine, r.design);
        // the changed lines with three lines of context, "…" between hunks
        const near = all.map((d, i) => all.slice(Math.max(0, i - 3), i + 4).some((x) => x.op !== " "));
        const diff = [];
        all.forEach((d, i) => (near[i] ? diff.push(d) : near[i - 1] && diff.push({ op: " ", text: "…" })));
        diff.length = Math.min(diff.length, 400);
        const pre = h("pre.of-proto-link__diff", ...diff.map((d) => h(`span.of-proto-link__d${d.op === "+" ? "add" : d.op === "-" ? "del" : "eq"}`, `${d.op} ${d.text}\n`)));
        return h(
          "div.of-proto-link__conflict",
          h("b", `${r.path} · ${r.id}`),
          pick(`r:${r.path}:${r.id}`, [["keep", t("Keep my edits")], ["design", t("Overwrite with the design")]], "keep"),
          h("details", h("summary", t("Show diff")), pre),
        );
      }),
    ];
    await new Promise((resolve) => {
      openDialog({
        title: N_("Resolve link conflicts"),
        width: 680,
        body: h("div.of-proto-link__conflicts", h("p.of-dialog__text", t("These were changed in the design and in the Code project since the last sync.")), ...rows),
        onClose: resolve,
        buttons: [
          { label: "Later", onClick: (close) => close() },
          {
            label: "Apply",
            variant: "primary",
            onClick: async (close) => {
              close();
              for (const c of tokens) this.decisions.set(c.path, choices.get(`t:${c.path}`));
              for (const r of regions) {
                const cur = this.#read(r.path);
                if (typeof cur === "string") this.#write(r.path, resolveRegion(cur, r.path, r.id, choices.get(`r:${r.path}:${r.id}`), r.design));
              }
              if (tokens.length) await this.syncTokens();
              await this.exportFiles({ write: false });
            },
          },
        ],
      });
    });
  }

  // ------------------------------------------------------------------------------------------- jumps

  /** Shows the code of a layer in the Code studio. */
  async openInCode(id) {
    const pdoc = this.project();
    if (!pdoc) throw new Error(t("The linked Code project is not open."));
    const files = pdoc.web.paths.filter((p) => pdoc.web.isText(p)).map((p) => ({ path: p, text: pdoc.web.text(p) }));
    // the layer itself, else its nearest linked ancestor
    let at = null;
    const m = this.prj.model;
    for (let n = m.nodes[id]; n && !at; n = n.parent != null ? m.nodes[n.parent] : null) at = L.locateNode(files, n.id);
    if (!at) throw new Error(t("This layer has no code in the project yet. Link it and export first."));
    this.app.activateDoc(pdoc);
    if (this.app.studio !== "code") this.app.setStudio("code");
    const { workspaceFor } = await import("../ui/code/workspace.js");
    const ws = workspaceFor(this.app, pdoc);
    await new Promise((r) => setTimeout(r, 30));
    ws.activateFile(at.path, { from: at.from, to: at.to, focus: true });
  }

  /** Code → design: replaces a linked HTML screen by the import of its (edited) generated HTML. One undo step. */
  async refreshFromCode(id) {
    const link = this.link;
    const pdoc = this.project();
    if (!link || !pdoc) throw new Error(t("The linked Code project is not open."));
    this.#permitted();
    this.#refuse(`${link.dir}/index.html`);
    if (link.format !== "html") throw new Error(t("Refreshing from code works for the HTML + CSS format."));
    const files = pdoc.web.paths.filter((p) => p.startsWith(`${link.dir}/`) && /\.html?$/i.test(p)).map((p) => ({ path: p, text: pdoc.web.text(p) }));
    const at = L.locateNode(files, id);
    if (!at) throw new Error(t("This layer has no code in the project yet. Link it and export first."));
    const { parseRegions } = await import("../engine/proto/regions.js");
    const text = pdoc.web.text(at.path);
    const region = parseRegions(text, at.path).regions.find((r) => r.id === id);
    const html = region ? region.body : text;
    const css = pdoc.web.paths.filter((p) => p.startsWith(`${link.dir}/`) && p.endsWith(".css")).map((p) => pdoc.web.text(p)).join("\n");
    const [{ importHtml }, { probeHtml }] = await Promise.all([import("../engine/proto/import/html.js"), import("./html-probe.js")]);
    const node = this.prj.model.nodes[id];
    const width = node?.w?.mode === "fixed" ? node.w.value : 1280;
    const doc = `<!doctype html><html><head><style>${css}</style></head><body style="margin:0">${html}</body></html>`;
    const probe = await probeHtml(doc, { width }).catch(() => null);
    const { ops, report } = L.refreshOps(this.prj.model, id, { html, css, importHtml, probe, width, apply: applyOp });
    this.syncing++;
    try {
      this.#commit(ops, t("Update “{name}” from code", { name: node?.name || id }));
    } finally {
      this.syncing--;
    }
    // the design now holds the code's version: its regenerated text replaces the hand-edited region
    await this.exportFiles({ write: true });
    for (const f of this.status.files)
      for (const r of f.results || [])
        if (r.status === "conflict" && r.id === id) {
          const cur = this.#read(f.path);
          if (typeof cur === "string") this.#write(f.path, resolveRegion(cur, f.path, id, "design", r.design));
        }
    await this.exportFiles({ write: false });
    return report;
  }
}

/** Shows the layer of a generated element (or region) in the Proto Studio. */
export async function openInProto(app, codeDoc, { id }) {
  const hit = linksTo(app, codeDoc).find(({ doc }) => doc.office.model.nodes?.[id]);
  if (!hit) return false;
  app.activateDoc(hit.doc);
  if (app.studio !== "proto") app.setStudio("proto");
  await new Promise((r) => setTimeout(r, 30));
  app.protoUI?.goTo?.(id);
  return true;
}

// ------------------------------------------------------------------------------------------------- Link dialog

/** The Link dialog: project, tokens file, folder, format, live link, layers. */
export async function linkDialog(app, doc) {
  const { openDialog } = await import("../ui/dialogs.js");
  const ctl = linkFor(app, doc);
  const cur = ctl.link;
  const projects = app.docs.filter((d) => d.web && d !== doc);
  const ws = app.protoUI && app.protoUI.doc === doc ? app.protoUI : null;
  const model = doc.office.model;
  const sel = ws ? ws.selection.filter((id) => model.nodes[id]) : [];
  const roots = Object.values(model.nodes).filter((n) => n.parent == null && ["frame", "component", "set"].includes(n.type)).map((n) => n.id);
  const field = (label, el, hint) => h("label.of-proto-link__field", h("span", label), el, hint ? h("small", hint) : null);
  const projectSel = h("select", { "aria-label": t("Code project") });
  for (const d of projects) projectSel.append(h("option", { value: app.docs.indexOf(d), selected: cur && findProject(app, cur.project) === d }, d.name));
  if (!projects.length) projectSel.append(h("option", { value: "new" }, t("A new website project")));
  const tokens = h("input", { type: "text", value: cur ? cur.tokensFile : L.LINK_DEFAULTS.tokensFile, spellcheck: false, placeholder: t("Empty: no tokens file") });
  const dir = h("input", { type: "text", value: cur ? cur.dir : L.LINK_DEFAULTS.dir, spellcheck: false });
  const format = h("select");
  for (const [v, label] of [["html", "HTML + CSS"], ["react", "React (CSS Modules)"], ["react-tailwind", "React (Tailwind)"], ["tailwind", "HTML + Tailwind"], ["swiftui", "SwiftUI"]]) format.append(h("option", { value: v, selected: v === (cur?.format || "html") }, label));
  const live = h("input", { type: "checkbox", checked: cur ? cur.live : true });
  const css = h("input", { type: "checkbox", checked: cur ? cur.css : true });
  const scope = h("select");
  const scopes = [["selection", t("The selected layers ({n})", { n: sel.length }), sel], ["roots", t("Every top-level frame and component ({n})", { n: roots.length }), roots], ["none", t("Tokens only"), []]];
  if (cur) scopes.unshift(["keep", t("The linked layers ({n})", { n: cur.ids.length }), cur.ids]);
  for (const [v, label, list] of scopes) scope.append(h("option", { value: v, disabled: v === "selection" && !list.length, selected: v === (cur ? "keep" : sel.length ? "selection" : "roots") }, label));
  const prefer = h("select");
  for (const [v, label] of [["ask", t("Ask me")], ["design", t("The design wins")], ["file", t("The file wins")]]) prefer.append(h("option", { value: v }, label));
  const err = h("p.of-proto-link__error", { role: "alert" });
  const body = h(
    "div.of-proto-link__form",
    h("p.of-dialog__text", t("The design and a Code studio project share a DTCG tokens file, and the linked layers are written as code between guarded markers. Code outside the markers is never changed.")),
    field(t("Code project"), projectSel),
    field(t("Tokens file"), tokens, t("Variables and styles in the W3C DTCG format; a tokens.css with CSS variables is written next to it.")),
    h("label.of-proto-link__check", css, t("Write tokens.css next to the tokens file")),
    field(t("Folder for generated code"), dir),
    field(t("Format"), format),
    field(t("Layers"), scope),
    field(t("When a token differs on both sides"), prefer),
    h("label.of-proto-link__check", live, t("Live link: regenerate the code after every design change")),
    err,
  );
  return new Promise((resolve) => {
    openDialog({
      title: cur ? N_("Code project link") : N_("Link to Code project"),
      width: 560,
      body,
      onClose: () => resolve(false),
      buttons: [
        { label: "Cancel", onClick: (close) => close() },
        {
          label: cur ? "Save" : "Link",
          variant: "primary",
          onClick: async (close) => {
            let pdoc = projectSel.value === "new" ? null : app.docs[Number(projectSel.value)];
            if (!pdoc) pdoc = await newProject(app, doc);
            const choice = scopes.find((s) => s[0] === scope.value);
            const p = tokens.value.trim().replace(/\\/g, "/").replace(/^\/+/, "");
            const d = dir.value.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
            if (/(^|\/)\.\.(\/|$)/.test(p + "/" + d) || (p && !/\.json$/i.test(p))) {
              err.textContent = t("Use paths inside the project; the tokens file is a .json file.");
              return;
            }
            close();
            try {
              await ctl.connect({ project: pdoc, tokensFile: p, dir: d, format: format.value, live: live.checked, css: css.checked, ids: choice ? choice[2] : [], prefer: prefer.value === "ask" ? null : prefer.value });
              app.toast?.(t("Linked to “{name}”.", { name: pdoc.name }), "success", 2500);
              resolve(true);
            } catch (e) {
              app.toast?.(e?.message || String(e), "warning", 6000);
              resolve(false);
            }
          },
        },
      ],
    });
  });
}

/** A new, empty website document to link to (when no project is open). */
async function newProject(app, design) {
  const [{ Doc }, { ensureWeb, createdProjects }] = await Promise.all([import("../core/doc.js"), import("../core/web.js")]);
  const name = t("{name} website", { name: design.name });
  const doc = new Doc({ name, studio: "code", width: 1280, height: 800, pages: 1 });
  ensureWeb(doc, { "index.html": `<!doctype html>\n<html lang="en-US">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>${name.replace(/[<&]/g, "")}</title>\n    <link rel="stylesheet" href="tokens/tokens.css" />\n  </head>\n  <body>\n  </body>\n</html>\n` });
  createdProjects.add(doc.web);
  doc.history.clear();
  doc.saved = false;
  app.openDoc(doc, { activate: false });
  return doc;
}
