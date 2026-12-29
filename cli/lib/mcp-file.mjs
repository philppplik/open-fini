// The document host of `ofini mcp --file` for every kind of project (docs/mcp-server.md ▸ Without the app): one file, no
// window. The tools are the app's (src/mcp/runner.js); a Proto design also has the proto_* tools of createFileHost.
//
//   * Nothing but the named file is read or written. A change is written back at once, through a new temporary file.
//   * The file on disk may change while an agent works (somebody saves it in the app). Every call looks; a changed file is
//     read again and has a new version, so the agent's next change is refused until it looked at the new state.
//   * There is nobody to ask, so whatever needs a person (docs/mcp-server.md ▸ Permissions) is refused.
import { readFileSync, writeFileSync, statSync, realpathSync, renameSync, rmSync, openSync, closeSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createRunner, kindOf, studioOf } from "../../app/src/mcp/runner.js";
import { parseCss, parseHtml } from "../../app/src/engine/web/index.js";
import { preflight } from "../../app/src/engine/publish/preflight.js";
import { CliError, EXIT, officeModel, openInput, writeOfini } from "./project.mjs";

/** Writes `bytes` over `path` through a temporary file next to it (created exclusively, never through a link). */
export function writeAtomic(path, bytes) {
  const tmp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  let fd = null;
  try {
    fd = openSync(tmp, "wx", 0o600);
    writeFileSync(fd, bytes);
    closeSync(fd);
    fd = null;
    renameSync(tmp, path);
  } catch (e) {
    if (fd != null) closeSync(fd);
    rmSync(tmp, { force: true });
    throw new Error(`Could not write ${basename(path)}: ${e.code || e.message}`);
  }
}

export const documentId = (path) => basename(path).replace(/\.[a-z0-9]+$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "document";

/** The part of the Code studio that the file tools need: text goes straight into the project. */
function codeStandIn(doc) {
  const { web } = doc;
  return {
    built: true, doc, web, page: web.entry, documentKind: null,
    showPage(p) { this.page = p; },
    openFile() {},
    afterRename() {},
    consoleLines: [],
    checked: "Checked without the app: HTML, CSS and JSON syntax, links and files. JavaScript and the console need the OpenFini window.",
    /** What can be found without an editor and a browser. */
    computeProblems() {
      const out = [];
      for (const path of web.paths) {
        if (!web.isText(path)) continue;
        const text = web.text(path);
        const parse = /\.html?$/i.test(path) ? parseHtml : /\.css$/i.test(path) ? parseCss : null;
        for (const e of parse?.(text).errors || []) out.push({ severity: e.severity || "error", path, message: e.message });
        if (/\.json$/i.test(path)) {
          try {
            JSON.parse(text);
          } catch (e) {
            out.push({ severity: "error", path, message: e.message });
          }
        }
      }
      const source = { list: () => [...web.paths], readText: (p) => (web.isText(p) ? web.text(p) : null), readBytes: () => null };
      const rank = { error: 0, warning: 1, info: 2 };
      this._problems = [...out, ...preflight(source, { entry: web.entry })].sort((a, b) => rank[a.severity] - rank[b.severity]);
    },
    editors: {
      applyChanges(path, changes) {
        let text = web.text(path);
        for (const c of [...changes].sort((a, b) => b.from - a.from)) text = text.slice(0, c.from) + (c.insert || "") + text.slice(c.to ?? c.from);
        web.setText(path, text, "api");
      },
    },
  };
}

/** What the tools use of the app when there is no window: one document, no interface. */
function standIn() {
  return {
    doc: null, docs: [], states: new Map(), studio: "vector", selection: [], prefs: { labsProto: true, labsWorld: true, labsScene: true, labsExplain: true }, commands: new Map(),
    codeUI: null, protoUI: null, worldUI: null, sceneUI: null, soundUI: null, officeUI: null,
    get page() { return this.active && this.doc?.pages.includes(this.active) ? this.active : this.doc?.pages[0] || null; },
    get context() { return this.page?.root || null; },
    openDoc() { throw new Error("A new document needs the OpenFini window. Create a file with “ofini new” and serve it with --file."); },
    setActivePage(p) { this.active = p; },
    select(nodes) { this.selection = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean); },
    setStudio() {}, toast() {}, status() {}, requestRender() {}, requestOverlay() {}, emit() {}, on: () => () => {},
  };
}

/**
 * @param {{ path: string, write?: boolean, cwd?: string, protoHost: (o: object) => Promise<object> }} o
 *   `protoHost`: createFileHost of mcp.mjs, which knows Proto files (also bare model JSON) and their comments
 */
export async function createDocumentHost({ path, write = false, cwd = process.cwd(), protoHost }) {
  let real;
  try {
    real = realpathSync(resolve(cwd, path));
    if (!statSync(real).isFile()) throw new Error("not a file");
  } catch {
    throw new CliError(`${path}: no such file.`, EXIT.IO);
  }
  const name = basename(real);
  const id = documentId(real);
  const app = standIn();
  let cur = null; // { doc, proto?, save(), writable }
  let stamp = "";
  let offset = 0; // versions go on counting when the file was read again
  const stampOf = () => {
    const s = statSync(real);
    return `${s.mtimeMs}:${s.size}`;
  };

  async function load() {
    const at = stampOf();
    if (extname(real).toLowerCase() === ".json") cur = await fromProto();
    else {
      const read = await openInput(new Uint8Array(readFileSync(real)), name);
      if (read.doc.office?.kind === "proto") cur = await fromProto();
      else {
        if (write && read.imported) throw new CliError(`${name} is a ${read.imported} file; agents can only read it here. Convert it to .ofini first (ofini convert) to let them change it.`, EXIT.UNSUPPORTED);
        if (write && read.newer) throw new CliError(`${name} was written by a newer OpenFini; update ofini before you change it.`, EXIT.UNSUPPORTED);
        await officeModel(read.doc);
        if (read.doc.office?.kind === "world") (await import("../../app/src/engine/world/project.js")).ensureWorld(read.doc.office);
        const readOnly = !!read.doc.office?.worldInfo?.readOnly;
        if (write && readOnly) throw new CliError(`${name} has problems and cannot be changed safely. Run “ofini world lint ${name}”.`, EXIT.PROBLEMS);
        read.doc.history.clear();
        cur = { doc: read.doc, writable: write, save: () => writeAtomic(real, writeOfini(read.doc, read.entries)) };
      }
    }
    cur.doc.id = id;
    app.docs = [cur.doc];
    app.doc = cur.doc;
    app.active = null;
    app.studio = studioOf(cur.doc);
    app.codeUI = cur.doc.web ? codeStandIn(cur.doc) : null;
    stamp = at;
  }
  async function fromProto() {
    const proto = await protoHost({ path: real, write });
    return { doc: proto.doc, proto, writable: proto.documents()[0].writable, save: () => proto.committed() };
  }
  await load();

  const documents = () => [{ id, title: (cur.proto ? cur.proto.documents()[0].title : cur.doc.name) || name, kind: kindOf(cur.doc), studio: studioOf(cur.doc), pages: cur.proto ? cur.proto.documents()[0].pages : cur.doc.office ? [] : cur.doc.pages.map((p) => ({ id: p.id, name: p.name })), writable: cur.writable, access: write ? "write" : "read", active: true, file: name }];
  const runner = createRunner({ app, documents, kind: "file" });
  const version = (doc) => offset + runner.suite.version(doc);
  let saved = version(id);

  const protoOnly = (fn) => (...a) => {
    if (!cur.proto) throw new Error("This file is not a Proto design.");
    return fn(...a);
  };

  return {
    kind: "file",
    path: real,
    get doc() { return cur.doc; },
    documents,
    definitions: () => runner.protoDefinitions(),
    toolset: protoOnly((d, s) => cur.proto.toolset(d, s)),
    target: protoOnly((d, s) => cur.proto.target(d, s)),
    comments: async (d, s) => (cur.proto ? cur.proto.comments(d, s) : null),
    screenshot: protoOnly((d, a) => cur.proto.screenshot(d, a)),
    access: async () => (write ? "write" : "read"),
    revision: () => version(id),
    around: runner.around,
    record: runner.record,
    /** Reads the file again when it changed on disk. The server calls this before every tool. */
    async refresh() {
      let at;
      try {
        at = stampOf();
      } catch {
        throw new Error(`${name} is gone. Nothing was changed.`);
      }
      if (at === stamp) return;
      const last = version(id);
      await load();
      offset = last + 1 - runner.suite.version(id);
      saved = version(id);
    },
    committed() {
      if (!write) return;
      const comments = !!cur.proto; // proto comments are no undo step; its own check knows whether there is something to save
      if (version(id) === saved && !comments) return;
      if (stampOf() !== stamp) throw new Error(`${name} was changed by somebody else in this moment. It was not overwritten; call get_state and repeat your change.`);
      cur.save();
      cur.doc.saved = true; // get_state says so: the file on disk is up to date
      saved = version(id);
      stamp = stampOf();
    },
    suite: { ...runner.suite, version, profile: () => ({ id: write ? "work" : "look", until: 0 }), sets: () => (cur.proto ? ["proto"] : []) },
  };
}
