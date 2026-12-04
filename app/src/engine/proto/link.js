// The Code studio link of a Proto design (docs/concepts/proto-studio.md §10.2 and §10.3, task T14): the sync engine
// for the shared DTCG tokens file and the generated files with guarded regions. Pure: no DOM, imports in plain Node;
// the app (proto/code-link.js), the CLI (`ofini proto link`) and the assistant run the same plans.
//
// The link lives in the model's `code` field (operation `code.update`):
//   { project: { name, path? }, tokensFile: "tokens/tokens.json" ("" = no tokens sync; null = the default), dir: "proto", format: "html", live: true,
//     css: true, links: { <layer id>: {} }, sync: { tokens: { <token path>: "<design hash>:<file hash>" } } }
// `sync` is the state of the last tokens sync and is written without an undo step (see proto/code-link.js).
//
// Tokens: a three-way merge per token. Each side (the design's DTCG export and the file) is compared with its own hash
// of the last sync, so the two sides never have to print a token the same way: a side changed a token when its hash
// differs from the stored one. Changed on one side → that side wins; changed on both → a conflict, resolved by
// `decide(path)` ("design" | "file"), else left as it is on both sides and reported. Without a stored state (a new link)
// every token counts as changed on both sides, so tokens present on one side only are copied and differing ones are
// conflicts. Deletions are changes too.
//
// Public API
//   LINK_DEFAULTS, linkOf(model) → link | null, linkOp(set, unset?) → operation, linkedIds(model, page?) → ids
//   tokenEntries(json) → Map<path, { hash, token }>      setToken(doc, path, token|null) (mutates doc)
//   planTokens({ model, fileText, decide?, prefer? }) → tokens plan (see the function)
//   syncState(model, fileJson) → the `sync.tokens` value for a model and a file that agree
//   companionPath(tokensFile) → "tokens/tokens.css"
//   planFiles(model, { read, ids?, format?, dir?, exportCode }) → Promise<{ files, warnings }>  (generated files merged
//       into the project's current files: see regions.js ▸ mergeFile)
//   fileStatus(results) → "created" | "updated" | "unchanged" | "edited" | "conflict" | "detached" | "stale"
//   locateNode(files, id) → { path, from, to } | null    nodeIdAt(text, offset) → layer id | null
//   refreshOps(model, id, { html, css, importHtml, probe?, width? }) → { ops, report }   code → design for a linked
//       HTML screen through the HTML importer (task T8)
import { exportTokens, tokensCss } from "./tokens.js";
import { hashText, mergeFile, commentStyle, parseRegions } from "./regions.js";
import { cssVarName } from "./variables.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const EXT = "org.openfini";
/** JSON with sorted object keys (token hashes do not depend on key order). */
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v) ?? "null");

export const LINK_DEFAULTS = Object.freeze({ tokensFile: "tokens/tokens.json", dir: "proto", format: "html", live: true, css: true });

/** The link of a design with its defaults filled in, or null when it is not linked to a Code project. */
export function linkOf(model) {
  const c = isObj(model?.code) ? model.code : {};
  if (!isObj(c.project) || typeof c.project.name !== "string") return null;
  return {
    project: { ...c.project },
    tokensFile: typeof c.tokensFile === "string" ? c.tokensFile : LINK_DEFAULTS.tokensFile, // "" turns the tokens sync off
    dir: typeof c.dir === "string" ? c.dir : LINK_DEFAULTS.dir,
    format: typeof c.format === "string" ? c.format : LINK_DEFAULTS.format,
    live: typeof c.live === "boolean" ? c.live : LINK_DEFAULTS.live,
    css: typeof c.css === "boolean" ? c.css : LINK_DEFAULTS.css,
    ids: Object.keys(isObj(c.links) ? c.links : {}).filter((id) => model.nodes?.[id]),
    sync: isObj(c.sync) ? c.sync : {},
  };
}

/** The `code.update` operation. */
export const linkOp = (set = {}, unset = []) => ({ op: "code.update", set, unset });

/** The linked layers that still exist (in the order of the model). */
export const linkedIds = (model) => linkOf(model)?.ids || [];

// ------------------------------------------------------------------------------------------------- tokens

/** Every token of a DTCG document: Map dotted path → { hash, token } (the hash includes an inherited `$type`). */
export function tokenEntries(json) {
  const out = new Map();
  const visit = (g, path, type) => {
    if (!isObj(g)) return;
    const t = typeof g.$type === "string" ? g.$type : type;
    for (const [k, v] of Object.entries(g)) {
      if (k.startsWith("$") && k !== "$root") continue;
      if (!isObj(v)) continue;
      const p = [...path, k];
      if (Object.prototype.hasOwnProperty.call(v, "$value") || Object.prototype.hasOwnProperty.call(v, "$ref")) {
        const token = t && v.$type === undefined ? { $type: t, ...v } : v;
        out.set(p.join("."), { hash: hashText(stable(token)), token: v });
      } else visit(v, p, t);
    }
  };
  visit(json, [], undefined);
  return out;
}

function getToken(doc, path) {
  let g = doc;
  for (const s of path.split(".")) {
    if (!isObj(g)) return null;
    g = g[s];
  }
  return isObj(g) ? g : null;
}

/** Sets (or with null removes) the token at a dotted path of a DTCG document; empty groups are removed. */
export function setToken(doc, path, token) {
  const segs = path.split(".");
  const chain = [doc];
  let g = doc;
  for (const s of segs.slice(0, -1)) {
    if (!isObj(g[s])) {
      if (token === null) return;
      g[s] = {};
    }
    g = g[s];
    chain.push(g);
  }
  const last = segs[segs.length - 1];
  if (token === null) {
    delete g[last];
    for (let i = chain.length - 1; i > 0; i--) {
      if (Object.keys(chain[i]).some((k) => !k.startsWith("$") || k === "$root")) break;
      delete chain[i - 1][segs[i - 1]];
    }
  } else g[last] = structuredClone(token);
}

const pair = (v) => {
  const [d = "-", f = "-"] = typeof v === "string" ? v.split(":") : [];
  return { d: d === "-" ? null : d, f: f === "-" ? null : f };
};

/** The `sync.tokens` state for a design and a file that agree (after a sync). */
export function syncState(model, fileJson) {
  const D = tokenEntries(exportTokens(model));
  const F = tokenEntries(fileJson || {});
  const out = {};
  for (const p of new Set([...D.keys(), ...F.keys()])) out[p] = `${D.get(p)?.hash || "-"}:${F.get(p)?.hash || "-"}`;
  return out;
}

/**
 * Plans one tokens sync.
 * @param {{ model: object, fileText: string|null, decide?: (path: string) => "design"|"file"|undefined, prefer?: "design"|"file" }} o
 * @returns {{ error?: string, conflicts: { path: string, design: object|null, file: object|null }[], pull: string[],
 *   push: string[], importDoc: object|null, deletes: { kind: "var"|"style", id: string, path: string }[],
 *   fileText: string|null, fileJson: object }}
 *   importDoc: the DTCG document to import into the design (null when the design keeps its tokens); deletes: variables
 *   and styles the file removed; fileText: the new text of the tokens file (null when it stays as it is).
 */
export function planTokens({ model, fileText, decide = () => undefined, prefer = null }) {
  let fileJson = {};
  if (fileText != null && fileText.trim()) {
    try {
      fileJson = JSON.parse(fileText);
    } catch (e) {
      return { error: `The tokens file is not valid JSON: ${e.message}`, conflicts: [], pull: [], push: [], importDoc: null, deletes: [], fileText: null, fileJson: null };
    }
    if (!isObj(fileJson)) return { error: "The tokens file is not a JSON object.", conflicts: [], pull: [], push: [], importDoc: null, deletes: [], fileText: null, fileJson: null };
  }
  const designDoc = exportTokens(model);
  const D = tokenEntries(designDoc);
  const F = tokenEntries(fileJson);
  const base = isObj(model.code?.sync?.tokens) ? model.code.sync.tokens : {};
  const pull = [];
  const push = [];
  const conflicts = [];
  const keep = [];
  for (const p of [...new Set([...D.keys(), ...F.keys(), ...Object.keys(base)])].sort()) {
    const b = Object.prototype.hasOwnProperty.call(base, p) ? pair(base[p]) : null;
    const d = D.get(p)?.hash ?? null;
    const f = F.get(p)?.hash ?? null;
    const dChanged = b ? d !== b.d : d !== null;
    const fChanged = b ? f !== b.f : f !== null;
    if (!dChanged && !fChanged) continue;
    if (dChanged && !fChanged) push.push(p);
    else if (fChanged && !dChanged) pull.push(p);
    else if (d === f) continue; // the same token on both sides (also: both deleted)
    else {
      const choice = decide(p) || prefer;
      if (choice === "design") push.push(p);
      else if (choice === "file") pull.push(p);
      else {
        conflicts.push({ path: p, design: D.get(p)?.token ?? null, file: F.get(p)?.token ?? null });
        keep.push(p);
      }
    }
  }
  // the document the design imports: the file, with the design's own version of everything the design keeps
  let importDoc = null;
  const deletes = [];
  if (pull.length) {
    importDoc = structuredClone(fileJson);
    for (const p of [...push, ...keep]) setToken(importDoc, p, D.get(p)?.token ?? null);
    if (isObj(designDoc.$extensions?.[EXT]?.collections) && !isObj(importDoc.$extensions?.[EXT]?.collections)) {
      importDoc.$extensions = { ...(importDoc.$extensions || {}), [EXT]: { ...(importDoc.$extensions?.[EXT] || {}), collections: designDoc.$extensions[EXT].collections } };
    }
    // tokens of a plain file (no OpenFini extensions) update the design's variable at the same path
    for (const p of pull) {
      const x = D.get(p)?.token.$extensions?.[EXT];
      const tok = F.has(p) ? getToken(importDoc, p) : null;
      if (!tok || !isObj(x) || isObj(tok.$extensions?.[EXT])) continue;
      const keep = Object.fromEntries(["id", "collection", "name", "type", "unit", "style"].filter((k) => x[k] !== undefined && (k !== "style" || !Object.prototype.hasOwnProperty.call(tok, "$value") || !isObj(x.style))).map((k) => [k, x[k]]));
      tok.$extensions = { ...(tok.$extensions || {}), [EXT]: keep };
    }
    for (const p of pull) {
      if (F.has(p) || !D.has(p)) continue;
      const x = D.get(p).token.$extensions?.[EXT];
      if (!isObj(x) || typeof x.id !== "string") continue;
      deletes.push({ kind: isObj(x.style) ? "style" : "var", id: x.id, path: p });
    }
  }
  // the new file: the file, with the design's version of what the design wins
  let nextText = null;
  if (push.length || fileText == null) {
    const next = structuredClone(fileJson);
    for (const p of push) setToken(next, p, D.get(p)?.token ?? null);
    const cols = designDoc.$extensions?.[EXT]?.collections;
    if (isObj(cols)) {
      const { $extensions: x = {}, ...rest } = next;
      const ext = { ...x, [EXT]: { ...(isObj(x[EXT]) ? x[EXT] : {}), collections: cols } };
      for (const k of Object.keys(next)) delete next[k];
      Object.assign(next, { $extensions: ext }, rest);
    }
    nextText = `${JSON.stringify(next, null, 2)}\n`;
    if (nextText === fileText) nextText = null;
  }
  return { conflicts, pull, push, importDoc, deletes, fileText: nextText, fileJson };
}

/** The design operations of a tokens plan (one batch): import the merged document, delete what the file removed. */
export function tokenOps(plan) {
  if (!plan.importDoc) return [];
  const ops = [{ op: "tokens.import", tokens: plan.importDoc }];
  for (const d of plan.deletes) ops.push(d.kind === "style" ? { op: "style.delete", ids: [d.id], detach: true } : { op: "var.delete", ids: [d.id], detach: true });
  return ops;
}

/**
 * The `sync.tokens` state after applying a plan: both sides agree except for the unresolved conflicts, which keep
 * their previous state (so they stay conflicts until decided).
 */
export function nextSyncState(before, after, fileJson, plan) {
  const out = syncState(after, fileJson);
  const base = isObj(before.code?.sync?.tokens) ? before.code.sync.tokens : {};
  for (const c of plan.conflicts) {
    if (Object.prototype.hasOwnProperty.call(base, c.path)) out[c.path] = base[c.path];
    else delete out[c.path];
  }
  return out;
}

/** The generated CSS custom properties file next to the tokens file. */
export const companionPath = (tokensFile) => String(tokensFile || LINK_DEFAULTS.tokensFile).replace(/\.json$/i, "") + ".css";

/** The guarded tokens.css region for a model. */
export const companionRegion = (model) => ({ id: "tokens", body: tokensCss(model) });

/** The tokens.css file merged into the project's current one (null when the link has no tokens file or no CSS). */
export function planCompanion(model, read) {
  const link = linkOf(model);
  if (!link || !link.tokensFile || !link.css) return null;
  const path = companionPath(link.tokensFile);
  const cur = read(path);
  const m = mergeFile({ path, current: typeof cur === "string" ? cur : null, regions: [companionRegion(model)] });
  return { path, text: m.text, write: m.text !== cur, status: fileStatus(m.results), results: m.results, problems: m.problems };
}

// ------------------------------------------------------------------------------------------------- files

const SEVERITY = ["unchanged", "created", "updated", "edited", "stale", "detached", "conflict"];

/** The most important status of a file's region results. */
export function fileStatus(results) {
  let best = "unchanged";
  for (const r of results || []) if (SEVERITY.indexOf(r.status) > SEVERITY.indexOf(best)) best = r.status;
  return best;
}

const joinPath = (dir, p) => (dir ? `${dir.replace(/\/+$/, "")}/${p}` : p);
const PROTO_ID_RE = /data-proto-id="([A-Za-z][A-Za-z0-9_-]{0,63})"/;

/** The guarded regions of a generated text file and the skeleton of a new file around them. */
function regionsOf(f) {
  const text = f.text;
  if (/\.html?$/i.test(f.path)) {
    const open = /<body\b[^>]*>/i.exec(text);
    const close = text.lastIndexOf("</body>");
    if (open && close > open.index) {
      const from = open.index + open[0].length;
      const inner = text.slice(from, close).replace(/^\n/, "");
      const id = PROTO_ID_RE.exec(inner)?.[1] || f.path;
      const indent = /\n([ \t]*)<\/body>/.exec(text.slice(from - 1, close + 7))?.[1] ?? "";
      return { regions: [{ id, body: inner.replace(/\n?[ \t]*$/, "\n") }], skeleton: (region) => `${text.slice(0, from)}\n${region}\n${indent}${text.slice(close)}` };
    }
  }
  const id = PROTO_ID_RE.exec(text)?.[1] || f.path;
  return { regions: [{ id, body: text }], skeleton: null };
}

/**
 * Exports the linked layers and merges every generated file into the project's current files.
 * @param {object} model
 * @param {{ read: (path: string) => string|Uint8Array|null, ids?: string[], format?: string, dir?: string, exportCode: Function }} o
 * @returns {Promise<{ files: { path: string, status: string, text?: string, bytes?: Uint8Array, mime?: string, write: boolean, results: object[], problems: object[] }[], warnings: object[] }>}
 */
export async function planFiles(model, { read, ids = null, format = null, dir = null, exportCode }) {
  const link = linkOf(model) || {};
  const list = ids || link.ids || [];
  if (!list.length) return { files: [], warnings: [] };
  const res = await exportCode(model, { format: format || link.format || "html", ids: list, dataIds: true });
  const base = dir ?? link.dir ?? LINK_DEFAULTS.dir;
  const files = [];
  for (const f of res.files) {
    const path = joinPath(base, f.path);
    const cur = read(path);
    if (typeof f.text === "string" && commentStyle(path)) {
      const { regions, skeleton } = regionsOf(f);
      const m = mergeFile({ path, current: typeof cur === "string" ? cur : null, regions, skeleton });
      files.push({ path, text: m.text, write: m.text !== cur, status: fileStatus(m.results), results: m.results, problems: m.problems });
    } else if (typeof f.text === "string") {
      // no comments (JSON): written when missing, otherwise the developer's file is kept
      const status = cur == null ? "created" : cur === f.text ? "unchanged" : "detached";
      files.push({ path, text: f.text, write: cur == null, status, results: [{ id: f.path, status }], problems: [] });
    } else {
      // generated images: written when missing or different (they are not code)
      const same = cur instanceof Uint8Array && cur.length === f.bytes.length && cur.every((b, i) => b === f.bytes[i]);
      const status = cur == null ? "created" : same ? "unchanged" : "updated";
      files.push({ path, bytes: f.bytes, mime: f.mime, write: status !== "unchanged", status, results: [{ id: f.path, status }], problems: [] });
    }
  }
  return { files, warnings: res.warnings };
}

/** Where a layer's code is: the element with its `data-proto-id`, else the region with its id. */
export function locateNode(files, id) {
  const attr = `data-proto-id="${id}"`;
  for (const f of files) {
    if (typeof f.text !== "string") continue;
    const i = f.text.indexOf(attr);
    if (i >= 0) {
      const from = f.text.lastIndexOf("<", i);
      return { path: f.path, from: from >= 0 ? from : i, to: i + attr.length };
    }
  }
  for (const f of files) {
    if (typeof f.text !== "string") continue;
    const r = parseRegions(f.text, f.path).regions.find((x) => x.id === id);
    if (r) return { path: f.path, from: r.bodyStart, to: r.bodyStart };
  }
  return null;
}

/** The layer id of the innermost element with a `data-proto-id` whose start tag begins before `offset`. */
export function nodeIdAt(text, offset) {
  const re = /data-proto-id="([A-Za-z][A-Za-z0-9_-]{0,63})"/g;
  let hit = null;
  for (let m; (m = re.exec(text)) && m.index <= offset; ) hit = m[1];
  return hit;
}

// ------------------------------------------------------------------------------------------------- code → design

const deepMap = (v, fn) => (Array.isArray(v) ? v.map((x) => deepMap(x, fn)) : isObj(v) ? fn(v) ?? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepMap(x, fn)])) : v);

/**
 * Operations that replace a linked layer by the import of its generated HTML (edited in the Code studio). The layer
 * keeps its id, place and position; elements with a `data-proto-id` keep their ids. Colors the importer binds to the
 * page's custom properties are bound to the design's variable of that CSS name. Components are not reconstructed:
 * instances inside the layer come back as plain layers (the report says so).
 * @param {object} model
 * @param {string} id
 * @param {{ html: string, css?: string, importHtml: Function, probe?: object|null, width?: number, apply: Function }} o
 */
export function refreshOps(model, id, { html, css = "", importHtml, probe = null, width = null, apply }) {
  const node = model.nodes[id];
  if (!node) throw new Error(`There is no layer “${id}”.`);
  const sibs = Object.values(model.nodes)
    .filter((n) => n.page === node.page && (n.parent ?? null) === (node.parent ?? null))
    .sort((a, b) => (a.ord < b.ord ? -1 : a.ord > b.ord ? 1 : a.id < b.id ? -1 : 1));
  const index = sibs.findIndex((n) => n.id === id);
  // import against the design without the layer, so its ids are free again
  const without = apply(model, { op: "node.delete", ids: [id] }).model;
  const w = width ?? (node.w?.mode === "fixed" ? node.w.value : 1280);
  const doc = `<!doctype html><html><head><style>${css}</style></head><body style="margin:0">${html}</body></html>`;
  const res = importHtml(doc, { model: without, width: w, probe, name: node.name || "HTML" });
  // find the imported tree with the layer's id
  let tree = null;
  const find = (o) => {
    if (!o || tree) return;
    if (o.id === id) tree = o;
    else for (const c of o.children || []) find(c);
  };
  for (const o of res.ops) if (o.op === "node.create") find(o);
  if (!tree) throw new Error("The generated HTML no longer contains this layer (its data-proto-id is gone).");
  // the importer's CSS variables: bind to the design's variable of the same CSS name, else write the value
  const imported = new Map();
  for (const o of res.ops) if (o.op === "var.create") imported.set(o.id, o);
  const items = model.vars?.items || {};
  const byCss = new Map(Object.entries(items).map(([vid, it]) => [cssVarName(it, vid).slice(2), vid]));
  const remap = (v) => {
    if (typeof v.$var !== "string" || !imported.has(v.$var)) return undefined;
    const o = imported.get(v.$var);
    const css = String(o.name).replace(/\//g, "-");
    return byCss.has(css) ? { $var: byCss.get(css) } : o.value;
  };
  const fields = deepMap(tree.fields || {}, remap);
  const keep = node.parent == null ? { x: node.x, y: node.y } : {};
  if (node.pos !== undefined) keep.pos = node.pos;
  const create = { op: "node.create", type: tree.type, id, ...(node.parent != null ? { parent: node.parent } : { page: node.page }), index, fields: { ...fields, ...keep, name: node.name }, ...(tree.children?.length ? { children: deepMap(tree.children, remap) } : {}) };
  const media = res.ops.filter((o) => o.op === "media.put");
  if (Object.values(model.nodes).some((n) => n.type === "instance" && insideOf(model, n.id, id))) res.report?.note?.("Instances inside the layer came back as plain layers.");
  return { ops: [{ op: "node.delete", ids: [id] }, ...media, create], report: res.report };
}

function insideOf(model, nid, root) {
  for (let n = model.nodes[nid]; n; n = n.parent != null ? model.nodes[n.parent] : null) if (n.id === root) return true;
  return false;
}

export { tokensCss };
