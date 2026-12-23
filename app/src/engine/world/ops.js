// The operation layer of the World model (docs/concepts/world-studio.md §3, ADR 0035 decision 2). Pure.
//
// This is the only way a World model changes. The editor tools, the Vibe tools, the MCP server, `ofini world apply`
// and live collaboration all call it, so every capability has one implementation and one set of tests.
//
// An operation is a plain JSON object `{ op: "<name>", …args }`. `apply(model, op)` returns
//   { model, inverse, ids, map? }
// where `model` is the new immutable model (structural sharing: untouched nodes, entries and maps keep their
// identity; a no-op returns the input model itself), `inverse` is an operation that restores the previous model exactly
// (undo, collaboration rebase, agent run logs), `ids` are the ids the operation created or primarily affected, and
// `map` (node.duplicate) maps source ids to copies. Operations are atomic: when one fails it throws an OpError and
// nothing changes. Every node and entry an operation touched is validated (validate.js); a structural change is also
// checked for parent cycles, nesting depth and instances that contain themselves, and a removal for references that
// would no longer resolve ("in-use").
//
// Positions: `index` (negative counts from the end), `before` or `after` a sibling id; the default is the end.
//
// Nodes
//   node.create     { type, scene?, parent?, index?|before?|after?, id?, fields?, children?: [{ type, id?, fields?, children? }] }
//   node.insert     { nodes: [node] }                          exact nodes (paste)
//   node.update     { id, set?: { field|"field.sub": value }, unset?: [path] }   allow-list: UPDATABLE_FIELDS; lists
//                                                              are replaced as a whole; `anim` only as a whole
//   node.move       { ids, parent: id|null, scene?, index?|before?|after? }   reorder and reparent (fractional keys);
//                                                              a move to another scene takes the subtree along
//   node.delete     { ids }                                    with subtrees; refused while an instance shows one
//   node.duplicate  { ids, linked?, offset?: [dx, dy, dz] }    copies (or linked duplicates: instances, Alt+D) right
//                                                              after each source
//   anim.set        { id, path, track: { kf } | null }         one animation channel of a node, a material
//                                                              or an environment
// Scenes
//   scene.create    { id?, fields?, index?|before?|after? }    scene.update { id, set?, unset? } (name, env, camera, render)
//   scene.move      { id, index?|before?|after? }              scene.delete { id }  (with its nodes; never the last scene)
// Shared entries: <kind> is mesh, material, shader, texture, env, render or media
//   <kind>.create   { id?, fields? }                           defaults (schema.js ▸ entryDefaults) plus `fields`; a mesh
//                                                              needs hash, size, counts, chunks (mesh-body.js ▸ meshEntry)
//                                                              and may carry `body`; media may carry `bytes`
//   <kind>.update   { id, set?, unset? }                       allow-list: the kind's fields (ENTRY_KINDS)
//   <kind>.delete   { ids }                                    refused while something refers to one of them
// Document
//   meta.update     { set?, unset? }                           title, created, app
//   timeline.update { set?, unset? }                           fps, start, end, loop, markers
//   batch           { ops: [op] }                              one atomic step
//   restore         { nodes?, scenes?, meshes?, materials?, shaders?, textures?, envs?, renders?, media?: { id: value | null },
//                     meta?, timeline? }                       exact state (null removes); the inverse of most operations
//
// Options: apply(model, op, { random }) — the random source for new ids (tests pass ids.js ▸ seededRandom).
import { keysBetween, isKey } from "../../collab/fractional.js";
import { newId, isId, ID_PREFIX } from "./ids.js";
import { indexOf, adoptIndex, parentKey, sceneKey, sceneList } from "./tree.js";
import { nodeProblems, entryProblems, structureProblems, hardReferences, topProblems } from "./validate.js";
import * as S from "./schema.js";

export class OpError extends Error {
  /** @param {string} code @param {string} message @param {object[]} [problems] */
  constructor(code, message, problems = null) {
    super(message);
    this.name = "OpError";
    this.code = code;
    if (problems) this.problems = problems;
  }
}

const isPlain = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v);
const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const KIND_OF_MAP = Object.fromEntries(Object.entries(S.ENTRY_KINDS).map(([k, v]) => [v.map, k]));
/** Binary fields of entries: shared, never copied (models are immutable values). */
const BINARY = { mesh: "body", media: "bytes" };

/** A deep copy of plain JSON data; typed arrays are shared. */
function clone(v) {
  if (v === undefined || v === null || typeof v !== "object" || ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v.map(clone);
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) throw new OpError("value", "Values must be plain JSON data.");
  const out = {};
  for (const k of Object.keys(v)) out[k] = clone(v[k]);
  return out;
}

const firstError = (problems) => problems.find((p) => p.severity === "error");
function fail(problems) {
  const e = firstError(problems);
  if (e) throw new OpError("invalid", `${e.path}: ${e.message}`, problems.filter((p) => p.severity === "error"));
}

// ------------------------------------------------------------------------------------------------- draft

/** A copy-on-write working state for one operation (or one batch). */
class Draft {
  constructor(model, { random = Math.random } = {}) {
    this.base = model;
    this.m = { ...model };
    this.random = random;
    this.ix = null;
    this.owned = new Set();
    this.changed = false;
    this.touched = new Set();
    this.touchedEntries = new Map();
    this.touchedTop = new Set();
    this.removed = new Set();
    this.structural = false;
    this.instances = false;
    this.created = 0;
    this.reserved = new Set();
    /** journals of the operations that record their inverse as one `restore` (innermost last) */
    this.journals = [];
  }

  /** Remembers the state of an entry (or of `meta` / `timeline` with id "") before its first change. */
  log(map, id, old) {
    for (const j of this.journals) {
      if (!j.has(map)) j.set(map, new Map());
      const mm = j.get(map);
      if (!mm.has(id)) mm.set(id, old === undefined ? null : old);
    }
  }

  /** Runs `fn` (which returns the ids it created or affected) and returns { inverse: restore, ids }. */
  record(fn) {
    const j = new Map();
    this.journals.push(j);
    let ids;
    try {
      ids = fn();
    } finally {
      this.journals.splice(this.journals.indexOf(j), 1);
    }
    const inverse = { op: "restore" };
    for (const [map, mm] of j) inverse[map] = map === "meta" || map === "timeline" ? mm.get("") : Object.fromEntries(mm);
    return { inverse, ids: ids || [] };
  }

  index() {
    if (!this.ix) this.ix = indexOf(this.base).fork();
    return this.ix;
  }

  kids(key) {
    return this.index().get(key);
  }

  forWrite(map) {
    if (!this.owned.has(map)) {
      if (map === "nodes") this.index();
      this.m[map] = { ...(isPlain(this.m[map]) ? this.m[map] : {}) };
      this.owned.add(map);
    }
    this.changed = true;
    return this.m[map];
  }

  /** True when `id` is used by any map of the document (ids are unique per document). */
  taken(id) {
    return this.reserved.has(id) || S.ALL_MAPS.some((k) => own(this.m[k], id));
  }

  newIdFor(kind) {
    const id = newId(ID_PREFIX[kind], (x) => this.taken(x), this.random);
    this.reserved.add(id);
    return id;
  }

  /** Reserves an id given by the caller. */
  claim(id) {
    if (!isId(id)) throw new OpError("id", `“${id}” is not a valid id.`);
    if (this.taken(id)) throw new OpError("exists", `The id “${id}” is already used.`);
    this.reserved.add(id);
    return id;
  }

  node(id) {
    return typeof id === "string" && own(this.m.nodes, id) ? this.m.nodes[id] : undefined;
  }

  need(id) {
    const n = this.node(id);
    if (!n) throw new OpError("not-found", `The node “${id}” does not exist.`);
    return n;
  }

  /** Adds or replaces a node, keeping the children index in step. */
  put(node) {
    const nodes = this.forWrite("nodes");
    const old = nodes[node.id];
    this.log("nodes", node.id, old);
    const ix = this.index();
    if (!old) {
      nodes[node.id] = node;
      ix.add(nodes, node.id);
      this.created++;
      this.structural = true;
    } else if (parentKey(old) !== parentKey(node) || old.ord !== node.ord) {
      ix.remove(parentKey(old), old.id);
      nodes[node.id] = node;
      ix.add(nodes, node.id);
      this.structural = true;
    } else nodes[node.id] = node;
    if (node.type === "instance" || old?.type === "instance") this.instances = true;
    this.touched.add(node.id);
    this.removed.delete(node.id);
  }

  drop(id) {
    const nodes = this.forWrite("nodes");
    const old = nodes[id];
    if (!old) return;
    this.log("nodes", id, old);
    this.index().remove(parentKey(old), id);
    delete nodes[id];
    this.touched.delete(id);
    this.removed.add(id);
    this.structural = true;
  }

  entry(kind, id) {
    const map = this.m[S.ENTRY_KINDS[kind].map];
    return typeof id === "string" && own(map, id) ? map[id] : undefined;
  }

  needEntry(kind, id) {
    const e = this.entry(kind, id);
    if (!e) throw new OpError("not-found", `The ${kind} “${id}” does not exist.`);
    return e;
  }

  putEntry(kind, value) {
    const mapName = S.ENTRY_KINDS[kind].map;
    const map = this.forWrite(mapName);
    this.log(mapName, value.id, map[value.id]);
    map[value.id] = value;
    if (!this.touchedEntries.has(kind)) this.touchedEntries.set(kind, new Set());
    this.touchedEntries.get(kind).add(value.id);
    this.removed.delete(value.id);
  }

  dropEntry(kind, id) {
    const mapName = S.ENTRY_KINDS[kind].map;
    const map = this.forWrite(mapName);
    if (!own(map, id)) return;
    this.log(mapName, id, map[id]);
    delete map[id];
    this.touchedEntries.get(kind)?.delete(id);
    this.removed.add(id);
  }

  /** Replaces `meta` or `timeline` (null removes it). */
  setTop(key, value) {
    this.log(key, "", this.m[key]);
    if (value === null || value === undefined) delete this.m[key];
    else this.m[key] = value;
    this.touchedTop.add(key);
    this.changed = true;
  }

  descendants(id) {
    const ix = this.index();
    const out = [];
    const stack = [...ix.get(id)].reverse();
    while (stack.length) {
      const c = stack.pop();
      out.push(c);
      const k = ix.get(c);
      for (let i = k.length - 1; i >= 0; i--) stack.push(k[i]);
    }
    return out;
  }

  /** True when `id` is `anc` or inside it. */
  inside(id, anc) {
    const seen = new Set();
    let cur = id;
    while (cur != null && !seen.has(cur)) {
      if (cur === anc) return true;
      seen.add(cur);
      cur = this.node(cur)?.parent;
    }
    return false;
  }

  roots(ids) {
    const set = new Set(ids);
    return [...set].filter((id) => {
      let p = this.node(id)?.parent;
      const seen = new Set();
      while (p != null && !seen.has(p)) {
        if (set.has(p)) return false;
        seen.add(p);
        p = this.node(p)?.parent;
      }
      return true;
    });
  }

  finish() {
    if (!this.changed) return this.base;
    const m = this.m;
    const L = S.LIMITS;
    if (this.created && Object.keys(m.nodes).length > L.nodes) throw new OpError("limit", `A World document can have at most ${L.nodes} nodes.`);
    if (this.owned.has("scenes")) {
      const n = Object.keys(m.scenes).length;
      if (!n) throw new OpError("last-scene", "A World document needs at least one scene.");
      if (n > L.scenes) throw new OpError("limit", `A World document can have at most ${L.scenes} scenes.`);
    }
    if (this.owned.has("textures") && Object.keys(m.textures).length > L.textures) throw new OpError("limit", `A World document can have at most ${L.textures} textures.`);
    for (const [kind, ids] of this.touchedEntries) {
      const map = m[S.ENTRY_KINDS[kind].map];
      if (kind !== "scene" && Object.keys(map).length > L.entries) throw new OpError("limit", `A World document can have at most ${L.entries} ${S.ENTRY_KINDS[kind].map}.`);
      for (const id of ids) if (map[id]) fail(entryProblems(m, kind, map[id]));
    }
    for (const id of this.touched) {
      const n = m.nodes[id];
      if (!n) continue;
      fail(nodeProblems(m, n));
      for (const c of this.kids(id)) if (m.nodes[c].scene !== n.scene) throw new OpError("scene-mismatch", `The node “${c}” must be in the scene of its parent.`);
    }
    // a scene's camera must stay a camera in that scene when the node moves
    if (this.touched.size) for (const s of Object.values(m.scenes)) if (this.touched.has(s?.camera)) fail(entryProblems(m, "scene", s));
    for (const key of this.touchedTop) fail(topProblems(m, key));
    if (this.removed.size) {
      for (const r of hardReferences(m)) {
        if (!this.removed.has(r.id) || own(m[r.map], r.id)) continue;
        const [map, owner] = r.path.split(".");
        if (!own(m[map], owner)) continue;
        throw new OpError("in-use", `“${r.id}” is still used by ${r.path}.`);
      }
    }
    if (this.structural || this.instances) {
      for (const id of this.touched) {
        if (!m.nodes[id]) continue;
        let d = 0;
        const seen = new Set([id]);
        let p = m.nodes[id].parent;
        while (p != null) {
          if (seen.has(p)) throw new OpError("cycle", "A node cannot be inside itself.");
          seen.add(p);
          d++;
          p = m.nodes[p]?.parent;
        }
        let height = 0;
        const stack = [[id, 0]];
        while (stack.length) {
          const [x, h] = stack.pop();
          if (h > height) height = h;
          for (const c of this.kids(x)) stack.push([c, h + 1]);
        }
        if (d + height >= L.depth) throw new OpError("depth", `Nodes can be nested at most ${L.depth} levels deep.`);
      }
      if (this.instances || Object.values(m.nodes).some((n) => n.type === "instance")) {
        if (this.owned.has("nodes")) adoptIndex(m.nodes, this.ix);
        const errs = structureProblems(m);
        if (errs.length) throw new OpError(errs[0].code, errs[0].message, errs);
      }
    }
    if (this.owned.has("nodes")) adoptIndex(m.nodes, this.ix);
    return m;
  }
}

// ------------------------------------------------------------------------------------------------- helpers

/** The insertion index in a sibling list for { index | before | after }. */
function positionIn(sibs, pos) {
  if (pos.before != null) {
    const i = sibs.indexOf(pos.before);
    if (i < 0) throw new OpError("position", `“${pos.before}” is not at the target position.`);
    return i;
  }
  if (pos.after != null) {
    const i = sibs.indexOf(pos.after);
    if (i < 0) throw new OpError("position", `“${pos.after}” is not at the target position.`);
    return i + 1;
  }
  if (pos.index != null) {
    if (!Number.isInteger(pos.index)) throw new OpError("position", "The index must be a whole number.");
    return pos.index < 0 ? Math.max(0, sibs.length + 1 + pos.index) : Math.min(pos.index, sibs.length);
  }
  return sibs.length;
}

/**
 * `n` new order keys at a position in an ordered list of ids (`ordOf(id)` gives their keys). When neighbors share a
 * key or keys are invalid (concurrent inserts elsewhere), the list is re-keyed through `rekey(id, key)`.
 */
function placeKeys(sibs, ordOf, pos, n, rekey) {
  const i = positionIn(sibs, pos);
  const a = i > 0 ? ordOf(sibs[i - 1]) : null;
  const b = i < sibs.length ? ordOf(sibs[i]) : null;
  if ((a === null || isKey(a)) && (b === null || isKey(b)) && (a === null || b === null || a < b)) return keysBetween(a, b, n);
  const keys = keysBetween(null, null, sibs.length + n);
  sibs.forEach((id, k) => {
    const want = k < i ? keys[k] : keys[k + n];
    if (ordOf(id) !== want) rekey(id, want);
  });
  return keys.slice(i, i + n);
}

function nodeKeys(d, key, pos, n, moving = null) {
  const sibs = d.kids(key).filter((id) => !moving?.has(id));
  return placeKeys(sibs, (id) => d.node(id).ord, pos, n, (id, ord) => d.put({ ...d.node(id), ord }));
}

function checkPaths(keys) {
  for (const a of keys)
    for (const b of keys) if (a !== b && b.startsWith(`${a}.`)) throw new OpError("path", `“${a}” and “${b}” overlap.`);
  if (new Set(keys).size !== keys.length) throw new OpError("path", "A field is listed twice.");
}

const getPath = (o, segs) => {
  let v = o;
  for (const s of segs) {
    if (!isPlain(v) || !own(v, s)) return undefined;
    v = v[s];
  }
  return v;
};

function setPath(o, segs, value) {
  const [h, ...rest] = segs;
  if (!rest.length) return { ...o, [h]: value };
  const child = own(o, h) ? o[h] : undefined;
  if (child !== undefined && child !== null && !isPlain(child)) throw new OpError("path", `“${h}” is not an object.`);
  return { ...o, [h]: setPath(child || {}, rest, value) };
}

function unsetPath(o, segs) {
  const [h, ...rest] = segs;
  if (!own(o, h)) return o;
  if (!rest.length) {
    const { [h]: _gone, ...r } = o;
    return r;
  }
  const child = o[h];
  return isPlain(child) ? { ...o, [h]: unsetPath(child, rest) } : o;
}

/**
 * Applies `set` and `unset` (dotted field paths, allow-listed by their first segment) to `target`.
 * Returns { next, inv: { set, unset } } where `inv` restores `target` exactly.
 */
function patch(target, set = {}, unset = [], allowed, what, { whole = [] } = {}) {
  if (!isPlain(set) || !Array.isArray(unset)) throw new OpError("bad-op", "`set` must be an object and `unset` a list.");
  const keys = [...Object.keys(set), ...unset];
  for (const k of keys) {
    if (typeof k !== "string" || !k) throw new OpError("path", "Field paths are non-empty text.");
    const segs = k.split(".");
    if (segs.some((s) => !s || /^\d+$/.test(s))) throw new OpError("path", `“${k}” is not a field path (list items are replaced as a whole).`);
    if (!allowed.includes(segs[0])) throw new OpError("field", `“${segs[0]}” cannot be changed on a ${what}.`);
    if (segs.length > 1 && whole.includes(segs[0])) throw new OpError("path", `“${segs[0]}” is changed as a whole (or with its own operation).`);
  }
  checkPaths(keys);
  let next = target;
  const inv = { set: {}, unset: [] };
  const remember = (segs) => {
    for (let k = 1; k < segs.length; k++) {
      if (getPath(target, segs.slice(0, k)) === undefined) {
        const p = segs.slice(0, k).join(".");
        if (!inv.unset.includes(p)) inv.unset.push(p);
        return;
      }
    }
    const old = getPath(target, segs);
    if (old === undefined) inv.unset.push(segs.join("."));
    else inv.set[segs.join(".")] = old;
  };
  for (const [k, v] of Object.entries(set)) {
    const segs = k.split(".");
    remember(segs);
    next = v === undefined ? unsetPath(next, segs) : setPath(next, segs, clone(v));
  }
  for (const k of unset) {
    const segs = k.split(".");
    if (getPath(target, segs) === undefined) continue;
    remember(segs);
    next = unsetPath(next, segs);
  }
  return { next, inv };
}

function idList(ids, what = "node") {
  if (!Array.isArray(ids) || !ids.length || !ids.every((x) => typeof x === "string")) throw new OpError("bad-op", `\`ids\` must be a non-empty list of ${what} ids.`);
  return [...new Set(ids)];
}

function fieldsCheck(fields, allowed, what) {
  if (fields === undefined) return {};
  if (!isPlain(fields)) throw new OpError("bad-op", "`fields` must be an object.");
  for (const k of Object.keys(fields)) if (!allowed.includes(k)) throw new OpError("field", `“${k}” cannot be set on a new ${what}.`);
  return clone(fields);
}

// ------------------------------------------------------------------------------------------------- node operations

function target(d, op) {
  const parent = op.parent ?? null;
  let scene;
  if (parent !== null) {
    const p = d.need(parent);
    if (op.scene != null && op.scene !== p.scene) throw new OpError("scene-mismatch", "The parent is in another scene.");
    scene = p.scene;
  } else {
    scene = op.scene ?? sceneList(d.m)[0]?.id;
    if (!d.entry("scene", scene)) throw new OpError("not-found", `The scene “${scene}” does not exist.`);
  }
  return { parent, scene, key: parent ?? sceneKey(scene) };
}

function createOp(d, op) {
  return d.record(() => {
    const { parent, scene, key } = target(d, op);
    const [ord] = nodeKeys(d, key, op, 1);
    const ids = [];
    const build = (spec, parentId, ordKey) => {
      if (!isPlain(spec)) throw new OpError("bad-op", "A node spec must be an object.");
      if (!S.NODE_TYPES.includes(spec.type)) throw new OpError("type", `Unknown node type “${spec.type}”.`);
      const id = spec.id != null ? d.claim(spec.id) : d.newIdFor("node");
      const fields = fieldsCheck(spec.fields, S.UPDATABLE_FIELDS, "node");
      const def = S.nodeDefaults(spec.type);
      if (fields.mesh) delete def.prim; // the default box is for a mesh without a shape of its own
      d.put({ ...def, ...fields, id, type: spec.type, scene, parent: parentId, ord: ordKey });
      ids.push(id);
      const kids = spec.children ?? [];
      if (!Array.isArray(kids)) throw new OpError("bad-op", "`children` must be a list.");
      const keys = keysBetween(null, null, kids.length);
      kids.forEach((c, i) => build(c, id, keys[i]));
    };
    build({ type: op.type, id: op.id, fields: op.fields, children: op.children }, parent, ord);
    return ids;
  });
}

function insertOp(d, op) {
  if (!Array.isArray(op.nodes) || !op.nodes.length) throw new OpError("bad-op", "`nodes` must be a non-empty list.");
  return d.record(() => {
    const ids = [];
    for (const raw of op.nodes) {
      if (!isPlain(raw) || !isId(raw.id)) throw new OpError("bad-op", "Each node needs a valid id.");
      if (d.taken(raw.id) || ids.includes(raw.id)) throw new OpError("exists", `The id “${raw.id}” is already used.`);
      if (!S.NODE_TYPES.includes(raw.type)) throw new OpError("type", `Unknown node type “${raw.type}”.`);
      if (!isKey(raw.ord)) throw new OpError("invalid", `The node “${raw.id}” has no valid order key.`);
      ids.push(raw.id);
    }
    for (const raw of op.nodes) d.put(clone(raw));
    return ids;
  });
}

function updateOp(d, op) {
  const n = d.need(op.id);
  const { next, inv } = patch(n, op.set, op.unset, S.UPDATABLE_FIELDS, "node", { whole: ["anim"] });
  if (next !== n) d.put(next);
  return { inverse: { op: "node.update", id: n.id, set: inv.set, unset: inv.unset }, ids: [n.id] };
}

const ANIM_PATH_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}(?:\.[A-Za-z0-9_-]{1,64}){0,7}$/;

function animSetOp(d, op) {
  if (typeof op.path !== "string" || !ANIM_PATH_RE.test(op.path)) throw new OpError("path", "Expected a property path such as “xf.r.1”.");
  if (op.track !== null && !isPlain(op.track)) throw new OpError("bad-op", "`track` must be { kf: [...] } or null.");
  return d.record(() => {
    const node = d.node(op.id);
    const kind = node ? null : d.entry("material", op.id) ? "material" : "env";
    const target = node || d.entry(kind, op.id);
    if (!target) throw new OpError("not-found", `No node, material or environment “${op.id}”.`);
    const anim = { ...(isPlain(target.anim) ? target.anim : {}) };
    if (op.track === null) delete anim[op.path];
    else anim[op.path] = clone(op.track);
    const next = { ...target, anim };
    if (node) d.put(next);
    else d.putEntry(kind, next);
    return [op.id];
  });
}

function moveOp(d, op) {
  return d.record(() => {
    const ids = d.roots(idList(op.ids));
    for (const id of ids) d.need(id);
    const parent = op.parent ?? null;
    const { scene, key } = target(d, { ...op, scene: op.scene ?? (parent === null ? d.node(ids[0]).scene : undefined) });
    if (parent !== null) for (const id of ids) if (d.inside(parent, id)) throw new OpError("cycle", "A node cannot be moved into itself.");
    const ords = nodeKeys(d, key, op, ids.length, new Set(ids));
    ids.forEach((id, i) => {
      const n = d.node(id);
      d.put({ ...n, scene, parent, ord: ords[i] });
      if (n.scene !== scene) for (const c of d.descendants(id)) d.put({ ...d.node(c), scene });
    });
    return ids;
  });
}

function deleteOp(d, op) {
  return d.record(() => {
    const ids = d.roots(idList(op.ids));
    const removed = [];
    for (const id of ids) {
      d.need(id);
      removed.push(id, ...d.descendants(id));
    }
    for (const id of removed.reverse()) d.drop(id);
    return ids;
  });
}

/** Rewrites the node references of a copied node that point into the copied set. */
function remap(n, map) {
  const m = (id) => (typeof id === "string" && map.has(id) ? map.get(id) : id);
  if (typeof n.of === "string") n.of = m(n.of);
  if (Array.isArray(n.mods))
    n.mods = n.mods.map((x) => {
      if (!isPlain(x)) return x;
      const y = { ...x };
      for (const k of ["pivot", "curve", "instance"]) if (typeof y[k] === "string") y[k] = m(y[k]);
      if (isPlain(y.offset) && typeof y.offset.node === "string") y.offset = { ...y.offset, node: m(y.offset.node) };
      return y;
    });
  if (isPlain(n.cam?.dof) && typeof n.cam.dof.target === "string") n.cam = { ...n.cam, dof: { ...n.cam.dof, target: m(n.cam.dof.target) } };
  if (isPlain(n.emit)) for (const k of ["from", "sprite"]) if (typeof n.emit[k] === "string") n.emit = { ...n.emit, [k]: m(n.emit[k]) };
  if (isPlain(n.track)) for (const k of ["target", "path"]) if (typeof n.track[k] === "string") n.track = { ...n.track, [k]: m(n.track[k]) };
  return n;
}

function duplicateOp(d, op) {
  const off = op.offset ?? [0, 0, 0];
  if (!Array.isArray(off) || off.length !== 3 || !off.every(Number.isFinite)) throw new OpError("bad-op", "`offset` is [dx, dy, dz].");
  const shift = (xf) => {
    const x = isPlain(xf) ? clone(xf) : S.identityXf();
    if (off.some(Boolean)) x.p = (Array.isArray(x.p) ? x.p : [0, 0, 0]).map((v, i) => v + off[i]);
    return x;
  };
  const map = new Map();
  const r = d.record(() => {
    const ids = d.roots(idList(op.ids));
    const out = [];
    // every copy gets its id first, so references between the copied subtrees point at the copies
    const groups = new Map();
    for (const id of ids) {
      d.need(id);
      if (op.linked) continue;
      const all = [id, ...d.descendants(id)];
      for (const x of all) map.set(x, d.newIdFor("node"));
      groups.set(id, all);
    }
    for (const id of ids) {
      const src = d.need(id);
      const [ord] = nodeKeys(d, parentKey(src), { after: src.id }, 1);
      if (op.linked) {
        const nid = d.newIdFor("node");
        map.set(id, nid);
        const inst = { id: nid, type: "instance", name: src.name ?? "Instance", scene: src.scene, parent: src.parent, ord, xf: shift(src.xf), of: src.type === "instance" ? src.of : src.id };
        if (src.type === "instance" && Array.isArray(src.mats)) inst.mats = clone(src.mats);
        d.put(inst);
        out.push(nid);
        continue;
      }
      for (const x of groups.get(id)) {
        const n = remap(clone(d.node(x)), map);
        n.id = map.get(x);
        if (x === id) {
          n.ord = ord;
          if (off.some(Boolean) || n.xf !== undefined) n.xf = shift(n.xf);
        } else n.parent = map.get(n.parent);
        d.put(n);
      }
      out.push(map.get(id));
    }
    return out;
  });
  return { ...r, map: Object.fromEntries(map) };
}

// ------------------------------------------------------------------------------------------------- scenes

const sceneIds = (d) => sceneList(d.m).map((s) => s.id);
const sceneKeys = (d, pos, n, moving = null) =>
  placeKeys(
    sceneIds(d).filter((id) => id !== moving),
    (id) => d.entry("scene", id).ord,
    pos,
    n,
    (id, ord) => d.putEntry("scene", { ...d.entry("scene", id), ord }),
  );
const SCENE_UPDATABLE = ["name", "env", "camera", "render"];

function sceneCreateOp(d, op) {
  return d.record(() => {
    const id = op.id != null ? d.claim(op.id) : d.newIdFor("scene");
    const fields = fieldsCheck(op.fields, SCENE_UPDATABLE, "scene");
    const [ord] = sceneKeys(d, op, 1);
    d.putEntry("scene", { ...S.entryDefaults("scene"), ...fields, id, ord });
    return [id];
  });
}

function sceneUpdateOp(d, op) {
  const s = d.needEntry("scene", op.id);
  const { next, inv } = patch(s, op.set, op.unset, SCENE_UPDATABLE, "scene");
  if (next !== s) d.putEntry("scene", next);
  return { inverse: { op: "scene.update", id: s.id, set: inv.set, unset: inv.unset }, ids: [s.id] };
}

function sceneMoveOp(d, op) {
  return d.record(() => {
    const s = d.needEntry("scene", op.id);
    const [ord] = sceneKeys(d, op, 1, s.id);
    if (ord !== s.ord) d.putEntry("scene", { ...d.entry("scene", s.id), ord });
    return [s.id];
  });
}

function sceneDeleteOp(d, op) {
  return d.record(() => {
    d.needEntry("scene", op.id);
    const all = [];
    for (const r of d.kids(sceneKey(op.id))) all.push(r, ...d.descendants(r));
    for (const id of all.reverse()) d.drop(id);
    d.dropEntry("scene", op.id);
    return [op.id];
  });
}

// ------------------------------------------------------------------------------------------------- shared entries

function entryOps(kind) {
  const { fields } = S.ENTRY_KINDS[kind];
  const allowed = [...fields.filter((f) => f !== "id"), ...(BINARY[kind] ? [BINARY[kind]] : [])];
  return {
    [`${kind}.create`]: (d, op) =>
      d.record(() => {
        const id = op.id != null ? d.claim(op.id) : d.newIdFor(kind);
        d.putEntry(kind, { ...S.entryDefaults(kind), ...fieldsCheck(op.fields, allowed, kind), id });
        return [id];
      }),
    [`${kind}.update`]: (d, op) => {
      const e = d.needEntry(kind, op.id);
      const { next, inv } = patch(e, op.set, op.unset, allowed, kind, { whole: ["anim", ...(BINARY[kind] ? [BINARY[kind]] : [])] });
      if (next !== e) d.putEntry(kind, next);
      return { inverse: { op: `${kind}.update`, id: e.id, set: inv.set, unset: inv.unset }, ids: [e.id] };
    },
    [`${kind}.delete`]: (d, op) =>
      d.record(() => {
        const ids = idList(op.ids, kind);
        for (const id of ids) d.needEntry(kind, id);
        for (const id of ids) d.dropEntry(kind, id);
        return ids;
      }),
  };
}

// ------------------------------------------------------------------------------------------------- document

function topUpdate(key, allowed) {
  return (d, op) => {
    const cur = isPlain(d.m[key]) ? d.m[key] : {};
    const { next, inv } = patch(cur, op.set, op.unset, allowed, key === "meta" ? "document" : "timeline");
    if (next !== cur) {
      d.m[key] = next;
      d.touchedTop.add(key);
      d.changed = true;
    }
    return { inverse: { op: `${key}.update`, set: inv.set, unset: inv.unset }, ids: [] };
  };
}

function batchOp(d, op) {
  if (!Array.isArray(op.ops)) throw new OpError("bad-op", "`ops` must be a list.");
  const inverses = [];
  const ids = [];
  for (const o of op.ops) {
    const r = runOp(d, o);
    inverses.push(r.inverse);
    ids.push(...r.ids);
  }
  return { inverse: { op: "batch", ops: inverses.reverse() }, ids };
}

/** Exact state of entries: { map: { id: object | null } } plus `meta` and `timeline`; the inverse of most operations. */
function restoreOp(d, op) {
  return d.record(() => {
    const ids = [];
    const entries = (k) => {
      const v = op[k];
      if (v === undefined) return [];
      if (!isPlain(v)) throw new OpError("bad-op", `\`${k}\` must be an object of id → value.`);
      for (const [id, x] of Object.entries(v)) if (x !== null && (!isPlain(x) || x.id !== id)) throw new OpError("bad-op", `${k}.${id} must be an object with that id, or null.`);
      return Object.entries(v);
    };
    // scenes first (nodes refer to them), then nodes, then the other entries
    const scenes = entries("scenes");
    for (const [id, s] of scenes) if (s !== null) d.putEntry("scene", clone(s));
    const nodes = entries("nodes");
    for (const [id, n] of nodes) if (n === null) d.drop(id);
    for (const [id, n] of nodes)
      if (n !== null) {
        if (!S.NODE_TYPES.includes(n.type) || !isKey(n.ord)) throw new OpError("invalid", `The node “${id}” is not a valid node.`);
        d.put(n);
        ids.push(id);
      }
    for (const [id, n] of nodes) if (n === null && d.kids(id).length) throw new OpError("orphans", `Removing “${id}” would leave its children without a parent.`);
    for (const [id, s] of scenes)
      if (s === null) {
        if (d.kids(sceneKey(id)).length) throw new OpError("orphans", `The scene “${id}” still has nodes.`);
        d.dropEntry("scene", id);
      }
    for (const map of S.ENTRY_MAPS) {
      if (map === "scenes") continue;
      for (const [id, e] of entries(map)) e === null ? d.dropEntry(KIND_OF_MAP[map], id) : d.putEntry(KIND_OF_MAP[map], e);
    }
    for (const key of ["meta", "timeline"])
      if (op[key] !== undefined) {
        if (op[key] !== null && !isPlain(op[key])) throw new OpError("bad-op", `\`${key}\` must be an object or null.`);
        d.setTop(key, op[key]);
      }
    return ids;
  });
}

const HANDLERS = {
  restore: restoreOp,
  "node.create": createOp,
  "node.insert": insertOp,
  "node.update": updateOp,
  "node.move": moveOp,
  "node.delete": deleteOp,
  "node.duplicate": duplicateOp,
  "anim.set": animSetOp,
  "scene.create": sceneCreateOp,
  "scene.update": sceneUpdateOp,
  "scene.move": sceneMoveOp,
  "scene.delete": sceneDeleteOp,
  "meta.update": topUpdate("meta", ["title", "created", "app"]),
  "timeline.update": topUpdate("timeline", S.TIMELINE_FIELDS),
  batch: batchOp,
};
for (const kind of Object.keys(S.ENTRY_KINDS)) if (kind !== "scene") Object.assign(HANDLERS, entryOps(kind));

/** Names of every operation. */
export const OPS = Object.freeze(Object.keys(HANDLERS));

function runOp(d, op) {
  if (!isPlain(op) || typeof op.op !== "string" || !own(HANDLERS, op.op)) throw new OpError("bad-op", `Unknown operation “${isPlain(op) ? op.op : op}”.`);
  return HANDLERS[op.op](d, op);
}

/**
 * Applies one operation (see the header). Throws OpError; the input model is never changed.
 * @param {object} model
 * @param {object} op
 * @param {{ random?: () => number }} [opts]
 * @returns {{ model: object, inverse: object, ids: string[], map?: Record<string, string> }}
 */
export function apply(model, op, opts = {}) {
  if (!isPlain(model) || !isPlain(model.nodes) || !isPlain(model.scenes)) throw new OpError("bad-model", "Not a World model.");
  const d = new Draft(model, opts);
  const r = runOp(d, op);
  const next = d.finish();
  const out = { model: next, inverse: r.inverse, ids: r.ids };
  if (r.map) out.map = r.map;
  return out;
}

/** Applies several operations as one atomic step; the inverse is one batch. */
export function applyAll(model, ops, opts = {}) {
  return apply(model, { op: "batch", ops }, opts);
}

// Convenience wrappers: each returns the same result as apply().
export const createNode = (model, args, opts) => apply(model, { ...args, op: "node.create" }, opts);
export const updateNode = (model, id, set = {}, unset = [], opts) => apply(model, { op: "node.update", id, set, unset }, opts);
export const moveNodes = (model, ids, to, opts) => apply(model, { ...to, op: "node.move", ids }, opts);
export const deleteNodes = (model, ids, opts) => apply(model, { op: "node.delete", ids }, opts);
export const duplicateNodes = (model, ids, { linked = false, offset } = {}, opts) => apply(model, { op: "node.duplicate", ids, linked, ...(offset ? { offset } : {}) }, opts);
