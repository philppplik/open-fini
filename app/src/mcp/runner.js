// What an external agent reaches beyond the proto_* tools: the assistant's tools of every studio, run for one document
// (docs/mcp-server.md, ADR 0045). It builds `host.suite` and `host.around` for engine/mcp/providers/suite.js, for the app
// (src/mcp/host.js) and for one file without a window (cli/lib/mcp-file.mjs). No DOM.
//
//   createRunner({ app, documents(s), onOpen(s, doc), saveVersion(doc, agent), kind }) → { suite, around, activity }
//
// How a grant for one document stays a grant for one document:
//   * A tool never gets the app itself but a view of it (`viewOf`), in which the document of the call is the active one,
//     `docs` lists only what the agent may see, and settings cannot be changed. When the person switches tabs during a
//     call, the view keeps its document.
//   * Tools that run other tools (scripts, plans) find only tools that read or change this document.
//   * Changes run under the write lock of the assistant (vibe/locks.js), tagged with the agent, and end up as one undo
//     step; files of website projects go through a journal (vibe/file-journal.js).
import { createOpenFiniTools, TOOL_GROUPS } from "../vibe/tools/index.js";
import { protoTools } from "../vibe/tools/proto.js";
import { registry } from "../vibe/tools/capabilities.js";
import { searchTools, tsSignature } from "../vibe/script-lib.js";
import { byAgent } from "../core/history.js";
import { takeOpenEdits } from "../core/open-edit.js";
import { personDone } from "../core/person.js";
import { markByAgent } from "../core/security.js";
import { REAL_APP } from "../core/real-app.js";
import { WriteLock } from "../vibe/locks.js";
import { FileJournal } from "../vibe/file-journal.js";
import { undoRun, undoRunCheck } from "../vibe/run-undo.js";
import { historyMark, mergeSince } from "../extensions/history.js";
import { toolClass } from "../engine/mcp/policy.js";
import { ToolError } from "../engine/mcp/protocol.js";
import { UnclearPath, filesOf, programFile, secretFile } from "../engine/mcp/files.js";
import { CATALOG } from "../engine/mcp/providers/proto.js";
import { BUILTIN_SKILL_LIST, PACK_SKILL_LIST, hydrateSkill, renderSkill, slugify } from "../ai/skills.js";

/** Kept entries of the activity for each agent: changes apart from the rest, so that no flood of reads hides a change. */
const MAX_CHANGES = 300;
const MAX_OTHERS = 100;
const LOCK_WAIT_MS = 15000;

/** Tool group → studio, for the search. Everything else is "all". */
const STUDIO_OF = {
  "Layers and vector": "vector", Pixel: "pixel", "Image editing": "pixel", "Pages and master pages": "layout", "Tables and charts": "layout",
  "Code and websites": "code", "Frameworks, libraries and documents": "code", LaTeX: "code", "Git and publishing": "code",
  "Office documents": "document", Presentation: "slides", Spreadsheets: "sheet", Whiteboard: "board", Scene: "scene", "Scene understanding": "scene",
  "Scene automation": "scene", "Scene motion": "scene", Proto: "proto", World: "world", Sound: "sound",
};
/** Tools that open a new document from the one of the call; the others of that class need none. */
const FROM_DOCUMENT = /_to_/;
/** Tools without a document. */
const NO_DOCUMENT = new Set(["list_templates", "search_packages", "office_formats", "scene_catalog", "list_effects", "list_supported_formats", "type_scale", "make_palette", "encode_text", "decode_text", "get_app_logs", "get_diagnostics", "world_materials"]);

/** Changing tools that take data from another document: they see everything the agent may read. */
const READS_OTHERS = new Set(["office_sheet_to_document", "office_document_to_slides", "office_board_to_document", "office_tables_to_sheet", "slides_insert_chart", "slides_refresh_charts", "board_add_chart", "office_mail_merge"]);
/** Tools whose result the other people of an open room see at once. */
const SHARED = new Set(["resolve_comment", "proto_reply_comment"]);
/** Tools that search or load from online sources when the person turned one on. */
const ONLINE = new Set(["search_assets", "place_asset"]);
/** The one tool that connects two documents and changes both. */
const CHANGES_OTHERS = new Set(["proto_code_link"]);

/** What tools keep on the app while they work: an agent gets its own, so the person's clipboard and text style stay. */
const OWN_STATE = new Set(["clip", "textStyle", "tableSel", "sliceSel"]);

const inVersion = new WeakMap(); // document → the person's last step that is in a version, also after the server starts again

/** The selection and page of a document: getters of the app, plain fields of the stand-in without a window. */
const OF_DOCUMENT = new Set(["selection", "activePage", "active"]);

/** What shows the structure of a document of each kind, and what draws it. */
const OUTLINE = { document: "office_list_sections", sheet: "sheet_describe", slides: "slides_describe", board: "board_describe", scene: "scene_describe", proto: "proto_describe", world: "world_describe", website: "list_files", design: "list_layers" };
const PICTURE = {
  proto: ["proto_screenshot", (a) => ({ ...(a.id ? { id: a.id } : {}) })],
  world: ["world_screenshot", () => ({})],
  scene: ["scene_render_frame", () => ({})],
  design: ["screenshot", (a) => ({ ...(a.maxSize ? { maxSize: a.maxSize } : {}) })],
  office: ["office_screenshot", (a) => ({ ...(a.page ? { page: a.page } : {}), ...(a.maxSize ? { maxSize: a.maxSize } : {}) })],
};

export const kindOf = (doc) => (doc.office ? doc.office.kind || "document" : doc.web ? "website" : "design");
export const studioOf = (doc) => (doc.office ? doc.office.kind || "document" : doc.web ? "code" : ["vector", "pixel", "layout"].includes(doc.studio) ? doc.studio : "vector");
const agentName = (s) => s.client.name || "client";
/** Whose change it is: the connection its token belongs to, not a name. */
const agentId = (s) => s.agent?.id || agentName(s);
const chatOf = (s) => `mcp:${agentId(s)}`;

const readable = (name) => name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/**
 * The app as one call sees it: `doc` is the document of the call whatever tab is in front, `docs` is what the agent may
 * see. Everything else is the real app; methods run with the view, so `page` and `selection` follow the document.
 */
function viewOf(app, { doc, visible, opened, agent, page = null }) {
  const bound = { doc };
  const kept = new Map(); // OWN_STATE
  const ui = (key) => (app[key] && app[key].doc === bound.doc ? app[key] : null);
  const refuse = (what) => () => {
    throw new Error(`An external agent cannot ${what}.`);
  };
  const own = {
    openDoc(d, o) {
      opened.push(d);
      if (d.web) markByAgent(d.web);
      const r = app.openDoc(d, o);
      bound.doc = d;
      return r;
    },
    newDoc: refuse("open a document this way"),
    activateDoc(d) {
      if (d !== bound.doc && !opened.includes(d) && !visible().includes(d)) throw new Error("There is no such document.");
      bound.doc = d;
    },
    closeDoc: refuse("close documents"),
    // the visible studio belongs to the person: it changes only for the document that is in front
    setStudio: (id) => (app.doc === bound.doc ? app.setStudio(id) : undefined),
    setPref: refuse("change settings"),
    resetPrefs: refuse("change settings"),
    registerCommand: refuse("add commands"),
    run: refuse("run menu commands"),
    docStudio: (d = bound.doc) => app.docStudio?.(d) || d?.studio || null,
    restoreTabStudio: () => {},
  };
  return new Proxy(app, {
    get(target, key, self) {
      if (key === REAL_APP) return target;
      if (kept.has(key)) return kept.get(key);
      if (key === "doc") return bound.doc;
      if (key === "page" && page && bound.doc === doc) return page;
      if (key === "docs") return [...new Set([...visible(), ...opened])].filter((d) => target.docs.includes(d));
      if (key === "officeUI" || key === "codeUI" || key === "protoUI" || key === "worldUI" || key === "sceneUI" || key === "soundUI") return ui(key);
      if (key === "agent") return agent;
      if (key === "vibeHub") return undefined; // chats, memory and keys of the assistant
      if (key === "prefs") return { ...target.prefs, aiReadSecrets: false }; // that setting is for OpenFini's assistant
      if (key === "hideSecrets") return true; // also in projects inside a document (vibe/disk-files.js ▸ hiddenFile)
      if (Object.hasOwn(own, key)) return own[key];
      const v = Reflect.get(target, key, self);
      // the emitter keeps its listeners in a private field, which only the app object has
      return key === "emit" || key === "on" || key === "once" ? v.bind(target) : v;
    },
    set(target, key, value) {
      if (key === "doc") bound.doc = value;
      else if (OWN_STATE.has(key)) kept.set(key, value);
      else if (OF_DOCUMENT.has(key)) target[key] = value;
      else throw new Error(key === "prefs" ? "An external agent cannot change settings." : `An external agent cannot set app.${String(key)}.`);
      return true;
    },
  });
}

export function createRunner({ app, documents, onOpen = () => {}, saveVersion = null, kind = "app", now = () => Date.now() }) {
  const lock = new WriteLock();
  const journal = new FileJournal(app);
  const contexts = new WeakMap(); // session → what the tools remember between calls (checkpoints, snapshots)
  const activity = []; // { id, at, agent, tool, title, doc, docTitle, scope, ok, ms, error, run }, oldest first
  let seq = 0;

  const byId = (id) => {
    const d = app.docs.find((x) => x.id === id);
    if (!d) throw new Error("The document was closed.");
    return d;
  };
  /**
   * The documents one call can find. A tool that changes something finds only its own document, so a grant for one never
   * becomes a change of another; a document the person has not decided about ("ask") is in nobody's list.
   */
  function visibleDocs(s, doc, name) {
    const reads = catalog().get(name)?.cls === "read" || READS_OTHERS.has(name);
    const fits = (d) => d.id === doc?.id || (reads && d.access !== "ask") || (CHANGES_OTHERS.has(name) && d.access === "write" && d.writable);
    return documents(s).filter(fits).map((d) => app.docs.find((x) => x.id === d.id)).filter(Boolean);
  }

  // ------------------------------------------------------------------------------------------ the tools

  const groupOf = new Map(Object.entries(TOOL_GROUPS).flatMap(([g, names]) => names.map((n) => [n, g])));
  const covered = new Set(CATALOG.map((e) => e.from).filter(Boolean)); // offered as proto_* tools of the server
  let list = null;
  /** Access class and examples of the tools that come from the capability registry. */
  function fromRegistry() {
    const out = new Map();
    for (const [name, caps] of registry.tools()) out.set(name, { access: caps[0].access, examples: caps.flatMap((c) => c.examples.slice(0, caps.length > 1 ? 1 : 3).map((e) => ({ says: e.says, input: caps.length > 1 ? { action: c.verb, ...e.input } : e.input }))) });
    return out;
  }
  function catalog() {
    if (list) return list;
    list = new Map();
    const defs = new Map();
    const caps = fromRegistry();
    for (const t of createOpenFiniTools(app, { lookup: (n) => defs.get(n), toolNames: () => [...defs.keys()] })) {
      defs.set(t.name, t); // for the repair of calls inside a plan
      const group = groupOf.get(t.name) || "";
      const cls = toolClass(t.name, group, !!t.readOnly, caps.get(t.name)?.access);
      const needsDoc = !NO_DOCUMENT.has(t.name) && (cls !== "create" || FROM_DOCUMENT.test(t.name));
      list.set(t.name, { name: t.name, title: readable(t.name), description: t.description, schema: t.inputSchema, ...(t.accept ? { accept: t.accept } : {}), ...(t.prepare ? { prepare: t.prepare } : {}), cls, group, studio: STUDIO_OF[group] || (group === "Office suite" ? "document" : "all"), keywords: t.keywords || [], needsDoc, hidden: covered.has(t.name), ...(caps.has(t.name) ? { examples: caps.get(t.name).examples } : {}) });
    }
    return list;
  }

  const forSearch = (x) => ({ ...x, inputSchema: x.schema });
  function search(query, { studio, limit = 12 } = {}, extra = []) {
    const names = new Set(extra.map((x) => x.name));
    const all = [...extra, ...[...catalog().values()].filter((x) => !x.hidden && !names.has(x.name))].filter((x) => x.cls !== "never" && (!studio || x.studio === studio || (query && x.studio === "all")));
    const groups = {};
    for (const x of all) (groups[`${x.group || ""} ${x.studio}`] ||= []).push(x.name);
    return searchTools(all.map(forSearch), query, { groups, limit }).map((h) => all.find((x) => x.name === h.tool.name));
  }

  function contextOf(s) {
    if (!contexts.has(s)) contexts.set(s, { snapshots: new Map(), checkpoints: new Map(), results: new Map() });
    return contexts.get(s);
  }

  /** Refuses files with keys and passwords, whichever tool names them and whatever for. */
  function guardFiles(doc, input) {
    let hit;
    try {
      hit = doc?.web && filesOf(doc.web, input).find(secretFile);
    } catch (err) {
      if (err instanceof UnclearPath) throw new ToolError(`${err.message} Nothing was done.`, { code: "invalid_input" });
      throw err;
    }
    if (hit) throw new ToolError(`“${hit}” usually holds keys or passwords. Agents cannot read, change, move or delete it. Continue without it.`, { code: "not_allowed" });
  }
  /** Sources of icons and pictures that the person turned on (assets/sources.js) can be websites. */
  function usesOnlineSource(input) {
    const on = Object.entries(app.prefs?.assetSources || {}).filter(([, v]) => v?.on === true).map(([id]) => id);
    return input?.id === undefined ? on.length > 0 : on.some((id) => String(input.id).startsWith(`${id}:`));
  }
  /** The class of this one call when it is stricter than the class of the tool, else null. Refuses what is never allowed. */
  function classFor(id, name, input) {
    if (id) guardFiles(byId(id), input); // before the person is asked
    if (SHARED.has(name)) return app.collab?.session?.state === "open" ? "ask:send" : null;
    if (ONLINE.has(name) && usesOnlineSource(input)) return "ask:network";
    const web = id && byId(id).web;
    return web?.disk && name !== "run_plan" && catalog().get(name)?.cls !== "read" && filesOf(web, input).some(programFile) ? "ask:programs" : null;
  }

  /**
   * The tools for one call. What they find through `lookup` is limited to this document, and each step of a script or
   * plan asks `still` first, so that Pause and a permission taken back stop it.
   */
  function toolsFor(s, doc, opened, name, page, still = () => {}) {
    const reads = catalog().get(name)?.cls === "read";
    const view = viewOf(app, { doc, visible: () => visibleDocs(s, doc, name), opened, page, agent: { chat: chatOf(s), name: agentName(s) } });
    let byName = null;
    const inner = (name) => {
      const x = catalog().get(name);
      if (!x || !(x.cls === "read" || (x.cls === "write" && !reads))) return undefined;
      const t = byName.get(name);
      return t && { ...t, run: async (input, c) => {
        still();
        guardFiles(doc, input);
        if (classFor(doc?.id, name, input)) throw new Error(`“${name}” asks the person here, so it cannot run inside a script or plan. Call it directly.`);
        return t.run(input, c);
      } };
    };
    const ctx = {
      ...contextOf(s), images: null, knowledge: null, memory: null, skills: [], attachments: () => [], files: journal, chatId: chatOf(s),
      labelPrefix: `MCP · ${agentName(s)}`, lookup: inner, toolNames: () => [...byName.keys()].filter((n) => inner(n)), allowed: (name) => !!inner(name), policy: () => false,
    };
    byName = new Map(createOpenFiniTools(view, ctx).map((t) => [t.name, t]));
    return byName;
  }

  /** What the tool itself asks a person before it runs, with the real destination. */
  async function question(s, id, name, input) {
    const t = toolsFor(s, id ? byId(id) : null, [], name, null).get(name);
    const text = await Promise.resolve(t?.needsApproval?.(input)).catch(() => "");
    return typeof text === "string" ? text : "";
  }

  /** Websites that `fn` changes are marked before their preview is drawn again: it loses the internet (ui/code/preview-frame.js). */
  async function marking(webs, fn) {
    const before = webs.map((w) => [w, w.rev, w.settings.agentChanged, w.internetOk]);
    for (const w of webs) markByAgent(w);
    try {
      return await fn();
    } finally {
      for (const [w, rev, changed, ok] of before) {
        if (w.rev !== rev) continue;
        if (!changed) delete w.settings.agentChanged;
        w.internetOk = ok;
        if (app.codeUI?.web === w) app.codeUI.preview?.recheck?.();
      }
    }
  }

  async function run(s, id, name, input, { page = null, still } = {}) {
    const opened = [];
    const doc = id ? byId(id) : null;
    guardFiles(doc, input);
    if (doc?.web && kind === "app" && STUDIO_OF[groupOf.get(name)] === "code" && app.doc !== doc) throw new Error("A website project has to be in front before its tools work. Call show_document first.");
    const t = toolsFor(s, doc, opened, name, page, still).get(name);
    if (!t) throw new Error(`${name} is not available here.`);
    const reads = catalog().get(name).cls === "read";
    const webs = reads ? [] : [doc, ...(CHANGES_OTHERS.has(name) ? visibleDocs(s, doc, name) : [])].map((d) => d?.web).filter(Boolean);
    if (reads) takeOpenEdits(doc);
    const call = () => marking([...new Set(webs)], () => t.run(input, { id: `mcp${++seq}`, name }));
    const disk = await diskOf(doc);
    if (disk && reads) await disk.loadNamed(doc.web, input);
    const out = await (disk && !reads ? disk.withDisk([doc], input, call) : call());
    for (const d of opened) onOpen(s, d);
    return { out, opened: opened.map((d) => ({ id: d.id, title: d.name || "", studio: studioOf(d) })) };
  }

  /** Projects that are folders on disk: files load when they are needed, changes are written when the call ends. */
  const diskOf = async (doc) => (doc?.web?.disk ? import("../vibe/disk-files.js") : null);

  // ------------------------------------------------------------------------------------------ changes

  /**
   * The undo history has a size limit. Before the steps of an agent can push out steps of the person, the document is
   * kept as an automatic version, once for each state the person made.
   */
  async function keepPersonSteps(s, doc) {
    const h = doc.history;
    const last = h.entries.slice(0, h.index).filter((e) => !byAgent(e)).pop();
    const seen = inVersion.get(doc);
    const open = !!last && !(seen?.entry === last && seen.time === last.time);
    h.grace = open;
    if (!open || !saveVersion || h.bytes <= h.limitBytes / 2) return;
    const { time } = last;
    try {
      await saveVersion(doc, { chat: chatOf(s), name: agentName(s) });
    } catch (err) {
      throw new ToolError(`Nothing was changed: the undo history is nearly full, and OpenFini could not save a version first. ${err.message}`, { code: "no_space" });
    }
    inVersion.set(doc, { entry: last, time });
    h.grace = false;
  }

  /** Runs a change under the write lock; what it did becomes one undo step of the agent. */
  async function around(s, id, call, fn) {
    // the bridge gives a call 30 seconds; a change must not happen after the agent was told that it failed
    let release;
    const patience = new AbortController(); // not AbortSignal.timeout: the installed ofini program does not have it
    const timer = setTimeout(() => patience.abort(), LOCK_WAIT_MS);
    try {
      release = await (app.vibeHub?.lock || lock).acquire(chatOf(s), { signal: patience.signal, label: `${agentName(s)} · ${call.name}` });
    } catch {
      throw new ToolError("OpenFini's assistant or another agent is changing something right now. Nothing was changed; try again in a moment.", { code: "busy", retry: true });
    } finally {
      clearTimeout(timer);
    }
    const doc = byId(id);
    try {
      if (doc.web?.disk) await (await diskOf(doc)).loadNamed(doc.web, call.input); // the undo needs the contents of before
      await keepPersonSteps(s, doc);
    } catch (err) {
      release();
      throw err;
    }
    await personDone(); // the click that allowed this call is over
    takeOpenEdits(doc); // a step of the person, before the agent's
    const tag = { chat: chatOf(s), run: `mcp-run-${++seq}`, name: agentName(s) };
    const mark = historyMark(doc.history);
    doc.history.tag = tag;
    doc.history.holding = true;
    doc.history.personSteps = 0;
    const end = journal.begin(tag);
    try {
      return await fn();
    } finally {
      doc.history.tag = null;
      end();
      const prefix = `MCP · ${agentName(s)}: `;
      const first = doc.history.entries.slice(0, doc.history.index).find((e) => e.tag?.run === tag.run);
      if (first) {
        const label = first.label || "";
        mergeSince(doc.history, mark, label.startsWith(prefix) ? label : `${prefix}${call.title || readable(call.name)}`);
        call.run = tag.run;
      } else if (journal.count(tag.run)) call.run = tag.run;
      doc.history.settle();
      release();
    }
  }

  const steps = (doc, run) => {
    let n = 0;
    for (let i = 0; i < doc.history.index; i++) if (doc.history.entries[i].tag?.run === run) n++;
    return n;
  };

  /** Takes one change back, document and files. @returns {{ undone: number, code?: "gone" | "later" | "closed", reason?: string }} */
  async function undoOne(doc, run) {
    if (doc.web?.disk) await doc.web.sync(); // a change made outside counts as somebody else's
    const inDoc = steps(doc, run);
    const files = journal.count(run);
    if (!inDoc && !files) return { undone: 0, code: "gone", reason: "This change was undone already, or it is too old." };
    if (inDoc) {
      const check = undoRunCheck(doc.history, run);
      if (!check.ok) return { undone: 0, code: "later", reason: check.blockedBy === "user" ? "The person changed the document after this change. Only they can go back further." : "Somebody else changed the document after this change." };
    }
    if (files) {
      const plan = journal.plan(run);
      if (plan.conflicts?.length) return { undone: 0, code: "later", reason: "The files were changed since. They stay as they are." };
      const back = () => journal.undo(run, plan);
      const disk = await diskOf(doc);
      await (disk ? disk.withDisk([doc], null, back) : back());
    }
    if (inDoc) undoRun(doc, run);
    return { undone: 1 };
  }

  async function undo(id, s, count, still = () => {}) {
    const doc = byId(id);
    let undone = 0;
    let reason;
    for (const e of activity.filter((x) => x.agent === agentId(s) && x.doc === id && x.run && !x.undone).reverse()) {
      if (undone >= count) break;
      still();
      const r = await undoOne(doc, e.run);
      if (!r.undone) {
        reason = r.reason;
        break;
      }
      e.undone = true;
      undone++;
    }
    if (!undone && !reason) reason = "There is no change of yours left to undo in this document.";
    return { undone, ...(reason ? { reason } : {}) };
  }

  // ------------------------------------------------------------------------------------------ state

  const versionOf = (doc) => doc.rev + (doc.web?.rev || 0) + (doc.office?.rev || 0);
  const who = (tag, s) => (!tag ? "the person" : tag.chat === chatOf(s) ? "you" : String(tag.chat).startsWith("mcp:") ? `the agent ${tag.name || String(tag.chat).slice(4)}` : "OpenFini's assistant");
  function changes(id, s) {
    const h = byId(id).history;
    return h.entries.slice(Math.max(0, h.index - 20), h.index).reverse().map((e) => ({ by: who(e.tag, s), what: String(e.label || "Edit").slice(0, 100), ...(e.time ? { at: new Date(e.time).toISOString() } : {}) }));
  }

  function state(id) {
    const doc = byId(id);
    const st = app.states?.get(doc);
    const ws = [app.protoUI, app.worldUI, app.sceneUI, app.soundUI, app.codeUI].find((w) => w?.doc === doc);
    const nodes = doc.office?.model?.nodes || {};
    const picked = kindOf(doc) === "design" ? (st?.selection || []).map((n) => ({ id: n.id, type: n.type, name: n.name || "" })) : (Array.isArray(ws?.selection) ? ws.selection : []).filter((x) => typeof x === "string").map((x) => ({ id: x, ...(nodes[x] ? { type: nodes[x].type, name: nodes[x].name } : {}) }));
    return { ...(st?.page ? { page: { number: Math.max(1, doc.pages.indexOf(st.page) + 1), id: st.page.id } } : {}), selection: picked.slice(0, 50), saved: !!doc.saved };
  }

  const pictureOf = (doc) => PICTURE[kindOf(doc)] || PICTURE.office;

  // ------------------------------------------------------------------------------------------ skills

  const skillList = () => [...BUILTIN_SKILL_LIST, ...PACK_SKILL_LIST];
  async function skill(name, args) {
    const all = skillList();
    const hit = all.find((x) => x.name === name || x.id === slugify(name));
    if (!hit) throw new Error(`There is no skill “${String(name).slice(0, 60)}”. read_skill without a name lists them.`);
    const r = renderSkill(await hydrateSkill(hit), { args, all });
    if (r.missing.length) throw new Error(`The skill “${hit.name}” needs args: ${r.missing.join(", ")}.`);
    return r.text;
  }

  // ------------------------------------------------------------------------------------------ activity

  function record(s, call) {
    activity.push({ id: ++seq, at: now(), agent: agentId(s), tool: call.name, title: call.title || readable(call.name), scope: call.scope, ok: call.ok, ms: call.ms, doc: call.doc || null, docTitle: app.docs.find((d) => d.id === call.doc)?.name || "", ...(call.error ? { error: call.error } : {}), ...(call.run ? { run: call.run } : {}) });
    const alike = activity.filter((e) => e.agent === agentId(s) && !e.run === !call.run);
    if (alike.length > (call.run ? MAX_CHANGES : MAX_OTHERS)) activity.splice(activity.indexOf(alike[0]), 1);
  }

  return {
    around,
    /** Did the person work in the document during the call that just ran? */
    personActed: (id) => app.docs.find((d) => d.id === id)?.history.personSteps > 0,
    record,
    /** The assistant's Proto tools, whose texts and schemas the proto_* tools of the server reuse. */
    protoDefinitions: () => protoTools(app),
    /** The calls of every agent, newest first, for the person. */
    activity: () => activity.slice().reverse(),
    /** The person takes back one entry of the activity. */
    async undoEntry(entryId) {
      const e = activity.find((x) => x.id === entryId);
      if (!e?.run) return { undone: 0, code: "gone", reason: "There is nothing to undo." };
      const doc = app.docs.find((d) => d.id === e.doc);
      if (!doc) return { undone: 0, code: "closed", reason: "The document is closed." };
      const r = await undoOne(doc, e.run);
      if (r.undone) e.undone = true;
      return r;
    },
    suite: {
      catalog,
      search,
      signature: (x) => tsSignature(forSearch(x)).replace(": Promise<any>", ""),
      run,
      question,
      classFor,
      version: (id) => versionOf(byId(id)),
      changes,
      state,
      outline: async (id, s) => kindOf(byId(id)) === "sound" && !catalog().has("sound_describe") ? (await import("../engine/sound/outline.js")).songOutline(byId(id).office.model) : (await run(s, id, OUTLINE[kindOf(byId(id))] || "office_describe", {})).out,
      async picture(id, s, a) {
        const doc = byId(id);
        // no tool draws a website: its preview is a sandboxed frame that the app cannot read back
        if (doc.web) throw new ToolError("OpenFini cannot take pictures of websites yet. Look with get_page_outline, inspect_element and measure_element, or open the files in a browser of your own.", { code: "unsupported" });
        if (kindOf(doc) === "sound") throw new ToolError("A song has no picture. Read it with get_state.", { code: "unsupported" });
        const [name, args] = pictureOf(doc);
        const page = kindOf(doc) === "design" && a.page ? doc.pages[a.page - 1] : null; // the tool draws the page in front
        if (kindOf(doc) === "design" && a.page && !page) throw new ToolError(`There is no page ${a.page}. The document has ${doc.pages.length}.`, { code: "not_found" });
        return (await run(s, id, name, args(a), { page })).out;
      },
      undo,
      log: (s, limit) => activity.filter((e) => e.agent === agentId(s)).slice(-limit).reverse().map(({ at, tool, doc, docTitle, ok, error, undone }) => ({ at: new Date(at).toISOString(), tool, ...(docTitle && documents(s).some((d) => d.id === doc && d.access !== "ask") ? { document: docTitle } : {}), ok, ...(error ? { error } : {}), ...(undone ? { undone: true } : {}) })),
      skills: () => skillList().map(({ name, description }) => ({ name, description })),
      skill,
    },
  };
}
