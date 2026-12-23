// The `figma` global for Figma plugins running on a Proto design (docs/figma-plugins.md, ADR 0034 amendment B).
// Pure and self-contained: `figmaRuntime` refers to nothing outside its own body, because the app serializes it with
// toString() into the plugin's sandboxed worker (proto/plugins/host.js), and the tests call it directly in Node.
//
//   const rt = figmaRuntime(env)    env: { post(msg), setTimeout, console? }
//   rt.receive(msg)                 messages from the host (bridge.js): init, ack, snapshot, reply, ui, close
//   rt.figma                        the API object; rt.run(mainFn) calls the plugin's main function once `init` came
//
// Written from Figma's public Plugin API documentation (developers.figma.com/docs/plugins) and the MIT-licensed
// @figma/plugin-typings as an interface reference; no Figma code is used. The API is synchronous like Figma's: the
// runtime keeps a mirror of the design (a snapshot from the host), applies every write to the mirror at once and
// records it as a Proto engine operation (engine/proto/ops.js). Operations are sent to the host in one batch per
// task (setTimeout 0, or figma.commitUndo()), which applies the batch as ONE undo step and answers with a fresh
// snapshot. Ids of new layers are made here, so the host replays exactly what the plugin saw.
export function figmaRuntime(env) {
  "use strict";
  const post = (m) => env.post({ ofp: 1, ...m });
  const later = env.setTimeout || setTimeout;
  const log = env.console || console;
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const MIXED = Symbol("figma.mixed");

  // ------------------------------------------------------------------------------------------ mirror
  let M = { pages: {}, nodes: {}, vars: { collections: {}, items: {} }, styles: {}, meta: {} };
  let kids = new Map(); // parent key ("p:<page>" or node id) → [ids]
  let page = null;
  let selection = [];
  let boxes = {};
  let viewport = { x: 0, y: 0, zoom: 1, w: 1000, h: 800 };
  let ready = false;
  let mainFn = null;
  let info = { command: "", pluginId: "", parameters: undefined };
  const wrappers = new Map();
  const loadedFonts = new Set();
  let pending = [];
  let after = [];
  let inflight = 0;
  let seq = 0;
  let flushTimer = null;
  let closed = false;
  const replies = new Map();
  let reqId = 0;

  const keyOf = (n) => (n.parent ? n.parent : `p:${n.page}`);
  function index() {
    kids = new Map();
    for (const n of Object.values(M.nodes)) {
      const k = keyOf(n);
      if (!kids.has(k)) kids.set(k, []);
      kids.get(k).push(n.id);
    }
    for (const list of kids.values()) list.sort((a, b) => {
      const x = M.nodes[a].ord || "";
      const y = M.nodes[b].ord || "";
      return x < y ? -1 : x > y ? 1 : a < b ? -1 : 1;
    });
  }
  function load(snap) {
    M = { pages: snap.model.pages || {}, nodes: snap.model.nodes || {}, vars: snap.model.vars || { collections: {}, items: {} }, styles: snap.model.styles || {}, meta: snap.model.meta || {} };
    page = snap.page && M.pages[snap.page] ? snap.page : Object.keys(M.pages)[0] || null;
    selection = (snap.selection || []).filter((id) => M.nodes[id]);
    boxes = snap.boxes || {};
    if (snap.viewport) viewport = snap.viewport;
    index();
    for (const id of [...wrappers.keys()]) if (!M.nodes[id] && !M.pages[id] && !M.vars.items?.[id] && !M.vars.collections?.[id] && !M.styles?.[id]) wrappers.delete(id);
  }
  const listOf = (k) => kids.get(k) || [];
  const taken = (id) => !!(M.nodes[id] || M.pages[id] || M.vars.items?.[id] || M.vars.collections?.[id] || M.styles?.[id]);
  function newId(prefix) {
    for (;;) {
      let s = prefix;
      for (let i = 0; i < 8; i++) s += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)];
      if (!taken(s)) return s;
    }
  }

  // ------------------------------------------------------------------------------------------ writes
  function schedule() {
    if (flushTimer == null) flushTimer = later(flush, 0);
  }
  function write(op) {
    if (closed) throw new Error("The plugin is closed.");
    const last = pending[pending.length - 1];
    if (op.op === "node.update" && last && last.op === "node.update" && last.id === op.id && !op.unset && !last.unset) Object.assign(last.set, op.set);
    else if (op.op === "node.update" && !op.unset) {
      const create = pending.find((o) => o.op === "node.create" && o.id === op.id);
      if (create) Object.assign(create.fields, op.set);
      else pending.push(op);
    } else pending.push(op);
    schedule();
  }
  function flush() {
    flushTimer = null;
    if (!pending.length && !after.length) return;
    const ops = pending;
    const cmds = after;
    pending = [];
    after = [];
    inflight++;
    post({ t: "ops", seq: ++seq, ops, after: cmds });
  }
  /** A command that must run after the pending operations (selection, page, viewport). */
  function then(cmd) {
    after.push(cmd);
    schedule();
  }
  function setField(id, field, value) {
    const n = M.nodes[id];
    if (!n) throw new Error(`The node ${id} does not exist.`);
    M.nodes[id] = { ...n, [field]: value };
    write({ op: "node.update", id, set: { [field]: clone(value) } });
  }
  function request(kind, args = {}) {
    const id = ++reqId;
    return new Promise((resolve, reject) => {
      replies.set(id, { resolve, reject });
      post({ t: "req", id, kind, ...args });
    });
  }

  // ------------------------------------------------------------------------------------------ value mapping
  const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  const toHex = (c) => `#${hex2(+c.r || 0)}${hex2(+c.g || 0)}${hex2(+c.b || 0)}`;
  function parseHex(s) {
    const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(s || ""));
    if (!m) return { r: 0, g: 0, b: 0, a: 1 };
    const n = parseInt(m[1], 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  }
  const rgbOf = (c) => ({ r: c.r, g: c.g, b: c.b });
  function varValue(ref) {
    const v = M.vars.items?.[ref?.$var];
    if (!v) return null;
    const coll = M.vars.collections?.[v.coll];
    const val = v.values?.[coll?.default] ?? Object.values(v.values || {})[0];
    return isObj(val) && val.$var ? varValue(val) : val;
  }
  const colorOf = (c) => (isObj(c) && c.$var ? parseHex(varValue(c)) : parseHex(c));
  function paintOf(f) {
    if (!isObj(f)) return null;
    const base = { visible: f.visible !== false, opacity: f.opacity ?? 1, blendMode: "NORMAL" };
    if (f.type === "solid") {
      const c = colorOf(f.color);
      const p = { type: "SOLID", ...base, color: rgbOf(c), opacity: (f.opacity ?? 1) * c.a };
      if (isObj(f.color) && f.color.$var) p.boundVariables = { color: { type: "VARIABLE_ALIAS", id: f.color.$var } };
      return p;
    }
    if (f.type === "linear" || f.type === "radial" || f.type === "conic") {
      const a = (((f.angle ?? 180) - 90) * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      return {
        type: f.type === "linear" ? "GRADIENT_LINEAR" : f.type === "radial" ? "GRADIENT_RADIAL" : "GRADIENT_ANGULAR",
        ...base,
        gradientTransform: [[cos, sin, 0.5 - 0.5 * cos - 0.5 * sin], [-sin, cos, 0.5 + 0.5 * sin - 0.5 * cos]],
        gradientStops: (f.stops || []).map((s) => {
          const c = colorOf(s.color);
          return { position: s.at, color: c };
        }),
      };
    }
    if (f.type === "image") return { type: "IMAGE", ...base, imageHash: f.media, scaleMode: { cover: "FILL", contain: "FIT", fill: "CROP", tile: "TILE" }[f.fit] || "FILL" };
    return null;
  }
  function fillOf(p) {
    if (!isObj(p)) throw new Error("A paint must be an object.");
    const extra = {};
    if (p.visible === false) extra.visible = false;
    if (p.type === "SOLID") {
      const c = p.color || { r: 0, g: 0, b: 0 };
      const alias = p.boundVariables?.color?.id;
      if (alias && M.vars.items?.[alias]) return { type: "solid", color: { $var: alias }, ...extra };
      const op = p.opacity ?? 1;
      return { type: "solid", color: toHex(c), ...(op < 1 ? { opacity: Math.round(op * 1000) / 1000 } : {}), ...extra };
    }
    if (/^GRADIENT_/.test(p.type)) {
      const t = p.gradientTransform || [[1, 0, 0], [0, 1, 0]];
      const angle = Math.round(((Math.atan2(t[0][1], t[0][0]) * 180) / Math.PI + 90 + 360) % 360);
      const stops = (p.gradientStops || []).map((s) => ({ at: Math.max(0, Math.min(1, +s.position || 0)), color: toHex(s.color || {}) + ((s.color?.a ?? 1) < 1 ? hex2(s.color.a) : "") }));
      const type = p.type === "GRADIENT_LINEAR" ? "linear" : p.type === "GRADIENT_ANGULAR" ? "conic" : "radial";
      return { type, ...(type === "radial" ? {} : { angle }), stops, ...(p.opacity != null && p.opacity < 1 ? { opacity: p.opacity } : {}), ...extra };
    }
    if (p.type === "IMAGE") {
      if (!p.imageHash) throw new Error("An image paint needs an imageHash (figma.createImage).");
      return { type: "image", media: String(p.imageHash), fit: { FILL: "cover", FIT: "contain", CROP: "fill", TILE: "tile" }[p.scaleMode] || "cover", ...extra };
    }
    throw new Error(`Paints of type ${p.type} are not supported.`);
  }
  function effectOf(e) {
    if (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW") {
      const c = e.color || { r: 0, g: 0, b: 0, a: 0.25 };
      return { type: "shadow", x: e.offset?.x || 0, y: e.offset?.y || 0, blur: e.radius || 0, spread: e.spread || 0, color: toHex(c) + ((c.a ?? 1) < 1 ? hex2(c.a) : ""), ...(e.type === "INNER_SHADOW" ? { inset: true } : {}), ...(e.visible === false ? { visible: false } : {}) };
    }
    if (e.type === "LAYER_BLUR" || e.type === "BACKGROUND_BLUR") return { type: e.type === "LAYER_BLUR" ? "blur" : "backgroundBlur", radius: e.radius || 0 };
    throw new Error(`Effects of type ${e.type} are not supported.`);
  }
  function effectFig(e) {
    if (e.type === "shadow") return { type: e.inset ? "INNER_SHADOW" : "DROP_SHADOW", color: parseHex(isObj(e.color) ? varValue(e.color) : e.color), offset: { x: e.x || 0, y: e.y || 0 }, radius: e.blur || 0, spread: e.spread || 0, visible: e.visible !== false, blendMode: "NORMAL" };
    return { type: e.type === "blur" ? "LAYER_BLUR" : "BACKGROUND_BLUR", radius: e.radius || 0, visible: true };
  }
  const WEIGHTS = [[100, "Thin"], [200, "Extra Light"], [300, "Light"], [400, "Regular"], [500, "Medium"], [600, "Semi Bold"], [700, "Bold"], [800, "Extra Bold"], [900, "Black"]];
  const styleName = (w, italic) => {
    const name = (WEIGHTS.find(([v]) => v >= (w || 400)) || WEIGHTS[3])[1];
    return italic ? (name === "Regular" ? "Italic" : `${name} Italic`) : name;
  };
  const weightOf = (style) => {
    const s = String(style || "").toLowerCase().replace(/[\s-]/g, "");
    for (const [v, n] of [...WEIGHTS].reverse()) if (s.includes(n.toLowerCase().replace(/\s/g, ""))) return v;
    return 400;
  };
  const fontKey = (f) => `${f.family}|${f.style}`;
  const TYPE = { frame: "FRAME", rect: "RECTANGLE", ellipse: "ELLIPSE", line: "LINE", vector: "VECTOR", text: "TEXT", image: "RECTANGLE", instance: "INSTANCE", component: "COMPONENT", componentSet: "COMPONENT_SET", slot: "FRAME" };
  const PADS = { paddingTop: 0, paddingRight: 1, paddingBottom: 2, paddingLeft: 3 };
  const JUST = { MIN: "start", CENTER: "center", MAX: "end", SPACE_BETWEEN: "space-between" };
  const ALIGN = { MIN: "start", CENTER: "center", MAX: "end", BASELINE: "baseline" };
  const inv = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
  const CXF = { left: "MIN", right: "MAX", leftRight: "STRETCH", center: "CENTER", scale: "SCALE" };
  const CYF = { top: "MIN", bottom: "MAX", topBottom: "STRETCH", center: "CENTER", scale: "SCALE" };

  // ------------------------------------------------------------------------------------------ nodes
  const node = (id) => M.nodes[id];
  function wrap(id) {
    if (id == null) return null;
    if (wrappers.has(id)) return wrappers.get(id);
    let w = null;
    if (M.pages[id]) w = new PageNode(id);
    else if (M.nodes[id]) w = new SceneNode(id);
    if (w) wrappers.set(id, w);
    return w;
  }
  function need(id) {
    const n = M.nodes[id];
    if (!n) throw new Error(`The node ${id} does not exist (it was removed).`);
    return n;
  }
  const textStyle = (n) => n.text?.style || {};
  function requireFont(n, font = null) {
    const s = textStyle(n);
    const f = font || { family: s.font || "Inter", style: styleName(s.weight, s.italic) };
    if (!loadedFonts.has(fontKey(f))) throw new Error(`Cannot write to node with unloaded font "${f.family} ${f.style}". Please call figma.loadFontAsync({ family: "${f.family}", style: "${f.style}" }) and await the returned promise first.`);
  }
  function setText(id, patch) {
    const n = need(id);
    const text = { ...n.text, style: { ...textStyle(n), ...(patch.style || {}) } };
    if (patch.runs) text.runs = patch.runs;
    if (patch.autoSize) text.autoSize = patch.autoSize;
    setField(id, "text", text);
  }
  function sizeVal(n, axis) {
    const s = n[axis] || { mode: "fixed", value: 100 };
    if (s.mode === "fixed") return typeof s.value === "number" ? s.value : varValue(s.value) || 0;
    return boxes[n.id]?.[axis] ?? 0;
  }
  function layoutOf(n) {
    return isObj(n.layout) ? n.layout : { type: "none" };
  }
  function setLayout(id, patch) {
    const n = need(id);
    setField(id, "layout", { ...layoutOf(n), ...patch });
  }
  function mainAxis(id) {
    const p = M.nodes[id]?.parent ? M.nodes[M.nodes[id].parent] : null;
    const L = p ? layoutOf(p) : null;
    return L && L.type === "flex" ? (L.dir === "column" ? "h" : "w") : null;
  }
  function insert(id, parentKey, index) {
    for (const list of kids.values()) {
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1);
    }
    if (!kids.has(parentKey)) kids.set(parentKey, []);
    const list = kids.get(parentKey);
    list.splice(index == null || index > list.length ? list.length : Math.max(0, index), 0, id);
  }
  function descendants(id, out = []) {
    for (const k of listOf(id)) {
      out.push(k);
      descendants(k, out);
    }
    return out;
  }
  function moveInto(child, parentId, pageId, index) {
    const c = need(child.id);
    if (parentId && (parentId === c.id || descendants(c.id).includes(parentId))) throw new Error("A node cannot be moved into itself.");
    const p = parentId ? need(parentId) : null;
    const pg = p ? p.page : pageId;
    const L = p ? layoutOf(p) : null;
    const moved = [c.id, ...descendants(c.id)];
    for (const id of moved) M.nodes[id] = { ...M.nodes[id], page: pg };
    M.nodes[c.id] = { ...M.nodes[c.id], parent: parentId || null, ...(L && L.type !== "none" ? { pos: M.nodes[c.id].pos === "abs" ? "abs" : "flow" } : {}) };
    const key = parentId || `p:${pg}`;
    insert(c.id, key, index);
    const at = listOf(key).indexOf(c.id);
    write({ op: "node.move", ids: [c.id], parent: parentId || null, ...(parentId ? {} : { page: pg }), index: at });
  }
  function find(rootKey, pred, one) {
    const out = [];
    const walk = (k) => {
      for (const id of listOf(k)) {
        const w = wrap(id);
        if (pred(w)) {
          out.push(w);
          if (one) return true;
        }
        if (walk(id) && one) return true;
      }
      return false;
    };
    walk(rootKey);
    return one ? out[0] || null : out;
  }

  class BaseNode {
    constructor(id) {
      Object.defineProperty(this, "id", { value: id, enumerable: true });
    }
    get removed() {
      return !M.nodes[this.id] && !M.pages[this.id];
    }
    toString() {
      return `[Node ${this.id}]`;
    }
    getPluginData(key) {
      return M.nodes[this.id]?.code?.plugin?.[info.pluginId]?.[key] ?? "";
    }
    setPluginData(key, value) {
      const n = need(this.id);
      const code = clone(n.code || {});
      code.plugin = code.plugin || {};
      code.plugin[info.pluginId] = { ...(code.plugin[info.pluginId] || {}), [String(key)]: String(value) };
      setField(this.id, "code", code);
    }
    getPluginDataKeys() {
      return Object.keys(M.nodes[this.id]?.code?.plugin?.[info.pluginId] || {});
    }
    getSharedPluginData() {
      return "";
    }
    setSharedPluginData() {
      throw new Error("setSharedPluginData is not supported in OpenFini.");
    }
    findAll(cb = () => true) {
      return find(this.childKey, cb, false);
    }
    findOne(cb) {
      return find(this.childKey, cb, true);
    }
    findChildren(cb = () => true) {
      return this.children.filter(cb);
    }
    findChild(cb) {
      return this.children.find(cb) || null;
    }
    findAllWithCriteria(c = {}) {
      const types = c.types ? new Set(c.types) : null;
      return this.findAll((n) => !types || types.has(n.type));
    }
    get children() {
      return Object.freeze(listOf(this.childKey).map(wrap));
    }
    appendChild(child) {
      this.insertChild(listOf(this.childKey).filter((id) => id !== child.id).length, child);
    }
    insertChild(index, child) {
      if (!(child instanceof SceneNode)) throw new Error("insertChild needs a layer.");
      if (this instanceof PageNode) moveInto(child, null, this.id, index);
      else moveInto(child, this.id, null, index);
    }
  }

  class PageNode extends BaseNode {
    get type() {
      return "PAGE";
    }
    get childKey() {
      return `p:${this.id}`;
    }
    get name() {
      return M.pages[this.id]?.name || "";
    }
    set name(v) {
      M.pages[this.id] = { ...M.pages[this.id], name: String(v) };
      write({ op: "page.update", id: this.id, set: { name: String(v) } });
    }
    get parent() {
      return figma.root;
    }
    get selection() {
      return this.id === page ? Object.freeze(selection.map(wrap).filter(Boolean)) : Object.freeze([]);
    }
    set selection(list) {
      if (this.id !== page) return;
      selection = (list || []).map((n) => n.id).filter((id) => M.nodes[id]);
      then({ kind: "select", ids: selection.slice() });
    }
    get backgrounds() {
      const c = parseHex(M.pages[this.id]?.bg || "#f4f4f5");
      return Object.freeze([{ type: "SOLID", color: rgbOf(c), opacity: c.a, visible: true, blendMode: "NORMAL" }]);
    }
    set backgrounds(list) {
      const p = list?.[0];
      if (p?.type !== "SOLID") throw new Error("A page background must be one solid paint.");
      const alpha = p.visible === false ? 0 : (p.opacity ?? 1);
      const bg = toHex(p.color) + (alpha < 1 ? hex2(alpha) : "");
      M.pages[this.id] = { ...M.pages[this.id], bg };
      write({ op: "page.update", id: this.id, set: { bg } });
    }
    async loadAsync() {}
    remove() {
      if (Object.keys(M.pages).length < 2) throw new Error("The last page cannot be removed.");
      for (const id of descendants(this.childKey)) delete M.nodes[id];
      delete M.pages[this.id];
      index();
      write({ op: "page.delete", id: this.id });
    }
  }

  const sceneProps = {
    name: [(n) => n.name || "", (id, v) => setField(id, "name", String(v).slice(0, 256))],
    visible: [(n) => n.visible !== false, (id, v) => setField(id, "visible", !!v)],
    locked: [(n) => !!n.locked, (id, v) => setField(id, "locked", !!v)],
    opacity: [(n) => (typeof n.opacity === "number" ? n.opacity : n.opacity ? varValue(n.opacity) : 1), (id, v) => setField(id, "opacity", Math.max(0, Math.min(1, +v)))],
    blendMode: [(n) => (n.blend ? n.blend.toUpperCase().replace(/-/g, "_") : "PASS_THROUGH"), (id, v) => setField(id, "blend", v === "PASS_THROUGH" ? "normal" : String(v).toLowerCase().replace(/_/g, "-"))],
    x: [(n) => (n.pos === "flow" ? boxes[n.id]?.x ?? n.x ?? 0 : n.x || 0), (id, v) => setField(id, "x", +v || 0)],
    y: [(n) => (n.pos === "flow" ? boxes[n.id]?.y ?? n.y ?? 0 : n.y || 0), (id, v) => setField(id, "y", +v || 0)],
    rotation: [(n) => -(n.rot || 0), (id, v) => setField(id, "rot", -(+v || 0))],
    width: [(n) => sizeVal(n, "w")],
    height: [(n) => sizeVal(n, "h")],
    fills: [(n) => Object.freeze((n.fills || []).map(paintOf).filter(Boolean)), (id, v) => setField(id, "fills", [...v].map(fillOf))],
    strokes: [
      (n) => Object.freeze((n.strokes || []).map((s) => ({ type: "SOLID", color: rgbOf(colorOf(s.color)), opacity: colorOf(s.color).a, visible: true, blendMode: "NORMAL" }))),
      (id, v) => {
        const n = need(id);
        const w = n.strokes?.[0]?.w ?? n._strokeWeight ?? 1;
        const align = n.strokes?.[0]?.align ?? "inside";
        setField(id, "strokes", [...v].filter((p) => p.type === "SOLID").map((p) => ({ color: toHex(p.color) + ((p.opacity ?? 1) < 1 ? hex2(p.opacity) : ""), w, align })));
      },
    ],
    strokeWeight: [(n) => n.strokes?.[0]?.w ?? 1, (id, v) => setField(id, "strokes", (need(id).strokes || []).map((s) => ({ ...s, w: Math.max(0, +v) })))],
    strokeAlign: [(n) => ({ inside: "INSIDE", center: "CENTER", outside: "OUTSIDE" })[n.strokes?.[0]?.align || "inside"], (id, v) => setField(id, "strokes", (need(id).strokes || []).map((s) => ({ ...s, align: String(v).toLowerCase() })))],
    dashPattern: [(n) => Object.freeze(n.strokes?.[0]?.dash || []), (id, v) => setField(id, "strokes", (need(id).strokes || []).map((s) => ({ ...s, dash: v.length ? [...v] : null })))],
    effects: [(n) => Object.freeze((n.effects || []).map(effectFig)), (id, v) => setField(id, "effects", [...v].map(effectOf))],
    cornerRadius: [(n) => (Array.isArray(n.radius) ? (n.radius.every((r) => r === n.radius[0]) ? n.radius[0] : MIXED) : typeof n.radius === "number" ? n.radius : n.radius ? varValue(n.radius) : 0), (id, v) => setField(id, "radius", Math.max(0, +v || 0))],
    clipsContent: [(n) => !!n.clip, (id, v) => setField(id, "clip", !!v)],
    constraints: [(n) => ({ horizontal: CXF[n.cx || "left"], vertical: CYF[n.cy || "top"] }), (id, v) => (setField(id, "cx", inv(CXF)[v.horizontal] || "left"), setField(id, "cy", inv(CYF)[v.vertical] || "top"))],
    layoutMode: [(n) => (layoutOf(n).type === "flex" ? (layoutOf(n).dir === "column" ? "VERTICAL" : "HORIZONTAL") : layoutOf(n).type === "grid" ? "GRID" : "NONE"), (id, v) => (v === "NONE" ? setField(id, "layout", { type: "none" }) : setLayout(id, { type: "flex", dir: v === "VERTICAL" ? "column" : "row", gap: layoutOf(need(id)).gap ?? 0, pad: layoutOf(need(id)).pad ?? [0, 0, 0, 0] }))],
    itemSpacing: [(n) => num(layoutOf(n).gap), (id, v) => setLayout(id, { gap: +v || 0 })],
    counterAxisSpacing: [(n) => num(layoutOf(n).rowGap ?? 0), (id, v) => setLayout(id, { rowGap: +v || 0 })],
    layoutWrap: [(n) => (layoutOf(n).wrap ? "WRAP" : "NO_WRAP"), (id, v) => setLayout(id, { wrap: v === "WRAP" })],
    primaryAxisAlignItems: [(n) => inv(JUST)[layoutOf(n).justify] || "MIN", (id, v) => setLayout(id, { justify: JUST[v] || "start" })],
    counterAxisAlignItems: [(n) => inv(ALIGN)[layoutOf(n).align] || "MIN", (id, v) => setLayout(id, { align: ALIGN[v] || "start" })],
    primaryAxisSizingMode: [(n) => ((layoutOf(n).dir === "column" ? n.h : n.w)?.mode === "hug" ? "AUTO" : "FIXED"), (id, v) => sizing(id, layoutOf(need(id)).dir === "column" ? "h" : "w", v === "AUTO" ? "HUG" : "FIXED")],
    counterAxisSizingMode: [(n) => ((layoutOf(n).dir === "column" ? n.w : n.h)?.mode === "hug" ? "AUTO" : "FIXED"), (id, v) => sizing(id, layoutOf(need(id)).dir === "column" ? "w" : "h", v === "AUTO" ? "HUG" : "FIXED")],
    layoutSizingHorizontal: [(n) => ({ hug: "HUG", fill: "FILL" })[n.w?.mode] || "FIXED", (id, v) => sizing(id, "w", v)],
    layoutSizingVertical: [(n) => ({ hug: "HUG", fill: "FILL" })[n.h?.mode] || "FIXED", (id, v) => sizing(id, "h", v)],
    layoutPositioning: [(n) => (n.pos === "abs" && mainAxis(n.id) ? "ABSOLUTE" : "AUTO"), (id, v) => setField(id, "pos", v === "ABSOLUTE" ? "abs" : "flow")],
    layoutGrow: [(n) => (mainAxis(n.id) && n[mainAxis(n.id)]?.mode === "fill" ? 1 : 0), (id, v) => mainAxis(id) && sizing(id, mainAxis(id), +v ? "FILL" : "FIXED")],
    layoutAlign: [(n) => (mainAxis(n.id) && n[mainAxis(n.id) === "w" ? "h" : "w"]?.mode === "fill" ? "STRETCH" : "INHERIT"), (id, v) => mainAxis(id) && sizing(id, mainAxis(id) === "w" ? "h" : "w", v === "STRETCH" ? "FILL" : "FIXED")],
  };
  for (const k of Object.keys(PADS)) sceneProps[k] = [(n) => num((layoutOf(n).pad || [0, 0, 0, 0])[PADS[k]]), (id, v) => {
    const pad = [...(layoutOf(need(id)).pad || [0, 0, 0, 0])];
    pad[PADS[k]] = +v || 0;
    setLayout(id, { pad });
  }];
  for (const [k, i] of Object.entries({ topLeftRadius: 0, topRightRadius: 1, bottomRightRadius: 2, bottomLeftRadius: 3 })) sceneProps[k] = [(n) => (Array.isArray(n.radius) ? n.radius[i] : typeof n.radius === "number" ? n.radius : 0), (id, v) => {
    const r = need(id).radius;
    const list = Array.isArray(r) ? [...r] : [0, 1, 2, 3].map(() => (typeof r === "number" ? r : 0));
    list[i] = Math.max(0, +v || 0);
    setField(id, "radius", list);
  }];
  function num(v) {
    return typeof v === "number" ? v : isObj(v) && v.$var ? +varValue(v) || 0 : 0;
  }
  function sizing(id, axis, mode) {
    const n = need(id);
    const cur = sizeVal(n, axis);
    setField(id, axis, mode === "HUG" ? { mode: "hug" } : mode === "FILL" ? { mode: "fill" } : { mode: "fixed", value: cur || 100 });
  }

  // text
  const textProps = {
    characters: [(n) => (n.text?.runs || []).map((r) => r.t).join(""), (id, v) => (requireFont(need(id)), setText(id, { runs: [{ t: String(v), s: {} }] }))],
    fontSize: [(n) => textStyle(n).size || 16, (id, v) => (requireFont(need(id)), setText(id, { style: { size: Math.max(1, +v) } }))],
    fontName: [(n) => ({ family: textStyle(n).font || "Inter", style: styleName(textStyle(n).weight, textStyle(n).italic) }), (id, v) => {
      requireFont(need(id), v);
      setText(id, { style: { font: String(v.family), weight: weightOf(v.style), italic: /italic|oblique/i.test(v.style) || undefined } });
    }],
    textAlignHorizontal: [(n) => ({ left: "LEFT", center: "CENTER", right: "RIGHT", justify: "JUSTIFIED" })[textStyle(n).align || "left"], (id, v) => setText(id, { style: { align: { LEFT: "left", CENTER: "center", RIGHT: "right", JUSTIFIED: "justify" }[v] || "left" } })],
    textAutoResize: [(n) => ({ width: "WIDTH_AND_HEIGHT", height: "HEIGHT", fixed: "NONE" })[n.text?.autoSize || "width"], (id, v) => {
      const autoSize = { WIDTH_AND_HEIGHT: "width", HEIGHT: "height", NONE: "fixed", TRUNCATE: "fixed" }[v] || "fixed";
      setText(id, { autoSize });
      const n = need(id);
      if (autoSize === "width") (setField(id, "w", { mode: "hug" }), setField(id, "h", { mode: "hug" }));
      else if (autoSize === "height") (setField(id, "w", { mode: "fixed", value: sizeVal(n, "w") || 100 }), setField(id, "h", { mode: "hug" }));
    }],
    letterSpacing: [(n) => ({ value: textStyle(n).tracking || 0, unit: "PIXELS" }), (id, v) => (requireFont(need(id)), setText(id, { style: { tracking: v.unit === "PERCENT" ? ((+v.value || 0) / 100) * (textStyle(need(id)).size || 16) : +v.value || 0 } }))],
    lineHeight: [(n) => {
      const lh = textStyle(n).lineHeight;
      return isObj(lh) && lh.px != null ? { value: lh.px, unit: "PIXELS" } : isObj(lh) && lh.pct != null ? { value: lh.pct, unit: "PERCENT" } : { unit: "AUTO" };
    }, (id, v) => (requireFont(need(id)), setText(id, { style: { lineHeight: v.unit === "PIXELS" ? { px: +v.value } : v.unit === "PERCENT" ? { pct: +v.value } : "auto" } }))],
    textCase: [(n) => ({ upper: "UPPER", lower: "LOWER", title: "TITLE" })[textStyle(n).case] || "ORIGINAL", (id, v) => (requireFont(need(id)), setText(id, { style: { case: { UPPER: "upper", LOWER: "lower", TITLE: "title" }[v] || "none" } }))],
    textDecoration: [(n) => ({ underline: "UNDERLINE", strike: "STRIKETHROUGH" })[textStyle(n).decoration] || "NONE", (id, v) => (requireFont(need(id)), setText(id, { style: { decoration: { UNDERLINE: "underline", STRIKETHROUGH: "strike" }[v] || "none" } }))],
  };
  // a text layer's fills are its text color
  const textFills = [(n) => Object.freeze([{ type: "SOLID", color: rgbOf(colorOf(textStyle(n).color || "#000000")), opacity: 1, visible: true, blendMode: "NORMAL" }]), (id, v) => {
    const p = [...v].find((x) => x.type === "SOLID");
    if (p) setText(id, { style: { color: fillOf(p).color } });
  }];

  class SceneNode extends BaseNode {
    get type() {
      return TYPE[M.nodes[this.id]?.type] || "FRAME";
    }
    get childKey() {
      return this.id;
    }
    get parent() {
      const n = M.nodes[this.id];
      if (!n) return null;
      return n.parent ? wrap(n.parent) : wrap(n.page);
    }
    get absoluteTransform() {
      const b = boxes[this.id];
      let x = b?.ax;
      let y = b?.ay;
      if (x == null) {
        x = 0;
        y = 0;
        for (let n = M.nodes[this.id]; n; n = n.parent ? M.nodes[n.parent] : null) {
          x += n.x || 0;
          y += n.y || 0;
        }
      }
      return [[1, 0, x], [0, 1, y]];
    }
    get absoluteBoundingBox() {
      const [[, , x], [, , y]] = this.absoluteTransform;
      return { x, y, width: this.width, height: this.height };
    }
    get relativeTransform() {
      return [[1, 0, this.x], [0, 1, this.y]];
    }
    set relativeTransform(m) {
      this.x = m[0][2];
      this.y = m[1][2];
    }
    resize(w, h) {
      const n = need(this.id);
      if (!(w >= 0.01 && h >= 0.01)) throw new Error("Width and height must be at least 0.01.");
      setField(this.id, "w", { ...(n.w?.min != null ? { min: n.w.min } : {}), ...(n.w?.max != null ? { max: n.w.max } : {}), mode: "fixed", value: +w });
      setField(this.id, "h", n.type === "line" ? { mode: "fixed", value: 0 } : { ...(n.h?.min != null ? { min: n.h.min } : {}), ...(n.h?.max != null ? { max: n.h.max } : {}), mode: "fixed", value: +h });
      if (n.type === "text" && n.text?.autoSize === "width") setText(this.id, { autoSize: "fixed" });
    }
    resizeWithoutConstraints(w, h) {
      this.resize(w, h);
    }
    rescale(k) {
      this.resize(this.width * k, this.height * k);
    }
    remove() {
      const n = need(this.id);
      const gone = [this.id, ...descendants(this.id)];
      for (const id of gone) delete M.nodes[id];
      const list = kids.get(keyOf(n));
      if (list) list.splice(list.indexOf(this.id), 1);
      selection = selection.filter((id) => M.nodes[id]);
      write({ op: "node.delete", ids: [this.id] });
    }
    clone() {
      const n = need(this.id);
      const copy = (id, parent) => {
        const src = M.nodes[id];
        const nid = newId("n");
        const { id: _i, parent: _p, page: _g, ord: _o, type, ...fields } = src;
        M.nodes[nid] = { ...clone(src), id: nid, parent };
        return { type, id: nid, fields: clone(fields), children: listOf(id).map((k) => copy(k, nid)) };
      };
      const tree = copy(this.id, n.parent);
      const at = listOf(keyOf(n)).indexOf(this.id) + 1;
      insert(tree.id, keyOf(n), at);
      const reindex = (t) => {
        kids.set(t.id, t.children.map((c) => c.id));
        t.children.forEach(reindex);
      };
      reindex(tree);
      write({ op: "node.create", type: tree.type, id: tree.id, ...(n.parent ? { parent: n.parent } : { page: n.page }), index: at, fields: tree.fields, ...(tree.children.length ? { children: tree.children.map(strip) } : {}) });
      return wrap(tree.id);
    }
    // text ranges: whole-layer values only (partial)
    getRangeFontSize() {
      return this.fontSize;
    }
    getRangeFontName() {
      return this.fontName;
    }
    getRangeFills() {
      return this.fills;
    }
    setRangeFontSize(s, e, v) {
      rangeOnly(this, s, e);
      this.fontSize = v;
    }
    setRangeFontName(s, e, v) {
      rangeOnly(this, s, e);
      this.fontName = v;
    }
    setRangeFills(s, e, v) {
      rangeOnly(this, s, e);
      this.fills = v;
    }
    insertCharacters(at, chars) {
      const t = this.characters;
      this.characters = t.slice(0, at) + chars + t.slice(at);
    }
    deleteCharacters(s, e) {
      const t = this.characters;
      this.characters = t.slice(0, s) + t.slice(e);
    }
    get vectorPaths() {
      const n = need(this.id);
      return Object.freeze(n.type === "vector" ? [{ windingRule: n.rule === "evenodd" ? "EVENODD" : "NONZERO", data: n.d || "" }] : []);
    }
    set vectorPaths(list) {
      const n = need(this.id);
      if (n.type !== "vector") throw new Error("vectorPaths needs a vector layer.");
      setField(this.id, "d", [...list].map((p) => String(p.data || "")).join(" ").slice(0, 1048576));
      if (list[0]?.windingRule) setField(this.id, "rule", list[0].windingRule === "EVENODD" ? "evenodd" : "nonzero");
    }
    // styles
    get fillStyleId() {
      return M.nodes[this.id]?.style?.fill || "";
    }
    set fillStyleId(v) {
      applyStyle(this.id, "fill", v);
    }
    async setFillStyleIdAsync(v) {
      applyStyle(this.id, "fill", v);
    }
    get effectStyleId() {
      return M.nodes[this.id]?.style?.effect || "";
    }
    set effectStyleId(v) {
      applyStyle(this.id, "effect", v);
    }
    async setEffectStyleIdAsync(v) {
      applyStyle(this.id, "effect", v);
    }
    get textStyleId() {
      return M.nodes[this.id]?.style?.text || "";
    }
    set textStyleId(v) {
      applyStyle(this.id, "text", v);
    }
    async setTextStyleIdAsync(v) {
      applyStyle(this.id, "text", v);
    }
    // variables bound to fields
    get boundVariables() {
      const n = M.nodes[this.id] || {};
      const out = {};
      const L = layoutOf(n);
      for (const [k, v] of [["itemSpacing", L.gap], ["opacity", n.opacity], ["cornerRadius", n.radius], ["width", n.w?.value], ["height", n.h?.value], ...Object.entries(PADS).map(([k, i]) => [k, L.pad?.[i]])]) if (isObj(v) && v.$var) out[k] = { type: "VARIABLE_ALIAS", id: v.$var };
      const fills = (n.fills || []).map((f) => (isObj(f.color) && f.color.$var ? { type: "VARIABLE_ALIAS", id: f.color.$var } : null));
      if (fills.some(Boolean)) out.fills = fills;
      return out;
    }
    setBoundVariable(fieldName, variable) {
      const path = { itemSpacing: "layout.gap", counterAxisSpacing: "layout.rowGap", opacity: "opacity", cornerRadius: "radius", width: "w.value", height: "h.value", paddingTop: "layout.pad.0", paddingRight: "layout.pad.1", paddingBottom: "layout.pad.2", paddingLeft: "layout.pad.3" }[fieldName];
      if (!path) throw new Error(`Binding a variable to “${fieldName}” is not supported in OpenFini.`);
      const id = variable ? variable.id || variable : null;
      if (id && !M.vars.items?.[id]) throw new Error("The variable does not exist.");
      // mirror: the bound value
      const n = need(this.id);
      const next = clone(n);
      const parts = path.split(".");
      let o = next;
      for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]] = isObj(o[parts[i]]) || Array.isArray(o[parts[i]]) ? o[parts[i]] : parts[i] === "pad" ? [0, 0, 0, 0] : {};
      const last = parts[parts.length - 1];
      o[last] = id ? { $var: id } : num(o[last]);
      M.nodes[this.id] = next;
      write({ op: "node.bind", id: this.id, path, var: id, force: true });
    }
    // components and instances
    createInstance() {
      const n = need(this.id);
      if (n.type !== "component") throw new Error("createInstance needs a component.");
      const set = n.parent && M.nodes[n.parent]?.type === "componentSet" ? n.parent : null;
      const id = newId("n");
      const fields = { name: n.name, x: 0, y: 0 };
      M.nodes[id] = { id, type: "instance", page, parent: null, ord: "~", of: set || n.id, ...(set && n.variant ? { variant: clone(n.variant) } : {}), ...fields, w: { mode: "hug" }, h: { mode: "hug" } };
      insert(id, `p:${page}`, null);
      write({ op: "instance.create", of: set || n.id, id, page, ...(set && n.variant ? { variant: clone(n.variant) } : {}), fields });
      return wrap(id);
    }
    get mainComponent() {
      const n = need(this.id);
      if (n.type !== "instance") return null;
      const target = M.nodes[n.of];
      if (target?.type === "componentSet") {
        const want = n.variant || {};
        const list = listOf(target.id).map((id) => M.nodes[id]).filter((c) => c?.type === "component");
        return wrap((list.find((c) => Object.entries(want).every(([k, v]) => c.variant?.[k] === v)) || list[0])?.id);
      }
      return wrap(n.of);
    }
    set mainComponent(c) {
      this.swapComponent(c);
    }
    swapComponent(c) {
      const n = need(this.id);
      const t = need(c.id);
      const set = t.parent && M.nodes[t.parent]?.type === "componentSet" ? t.parent : null;
      M.nodes[this.id] = { ...n, of: set || t.id, ...(set ? { variant: clone(t.variant) } : {}) };
      if (set) write({ op: "instance.swap", id: this.id, of: set }), write({ op: "instance.set", id: this.id, variant: clone(t.variant) });
      else write({ op: "instance.swap", id: this.id, of: t.id });
    }
    get componentProperties() {
      const n = need(this.id);
      const target = M.nodes[n.of];
      const defs = target?.props || (target?.parent && M.nodes[target.parent]?.props) || {};
      const out = {};
      for (const [k, d] of Object.entries(defs)) {
        const v = d.type === "variant" ? n.variant?.[k] ?? d.default : n.props?.[k] ?? d.default;
        out[k] = { type: { variant: "VARIANT", text: "TEXT", bool: "BOOLEAN", swap: "INSTANCE_SWAP", number: "TEXT", slot: "SLOT" }[d.type], value: v };
      }
      return out;
    }
    setProperties(values) {
      const n = need(this.id);
      const target = M.nodes[n.of];
      const defs = target?.props || {};
      const variant = {};
      const props = {};
      for (const [k0, v] of Object.entries(values || {})) {
        const k = k0.split("#")[0];
        if (defs[k]?.type === "variant") variant[k] = String(v);
        else props[k] = v;
      }
      M.nodes[this.id] = { ...n, ...(Object.keys(variant).length ? { variant: { ...(n.variant || {}), ...variant } } : {}), ...(Object.keys(props).length ? { props: { ...(n.props || {}), ...props } } : {}) };
      write({ op: "instance.set", id: this.id, ...(Object.keys(variant).length ? { variant } : {}), ...(Object.keys(props).length ? { props } : {}) });
    }
    detachInstance() {
      need(this.id);
      write({ op: "instance.detach", ids: [this.id] });
      M.nodes[this.id] = { ...M.nodes[this.id], type: "frame" };
      return this;
    }
    get componentPropertyDefinitions() {
      const n = need(this.id);
      const out = {};
      for (const [k, d] of Object.entries(n.props || {})) out[k] = { type: { variant: "VARIANT", text: "TEXT", bool: "BOOLEAN", swap: "INSTANCE_SWAP", number: "TEXT", slot: "SLOT" }[d.type], defaultValue: d.default, ...(d.options ? { variantOptions: [...d.options] } : {}) };
      return out;
    }
    addComponentProperty(name, type, defaultValue) {
      const n = need(this.id);
      const t = { BOOLEAN: "bool", TEXT: "text", INSTANCE_SWAP: "swap", VARIANT: "variant" }[type];
      if (!t || t === "variant") throw new Error(`Component properties of type ${type} cannot be added here.`);
      const def = { type: t, ...(defaultValue !== undefined ? { default: defaultValue } : {}) };
      M.nodes[this.id] = { ...n, props: { ...(n.props || {}), [name]: def } };
      write({ op: "prop.define", id: this.id, name: String(name), def });
      return String(name);
    }
    get variantProperties() {
      const n = need(this.id);
      return n.variant ? { ...n.variant } : null;
    }
  }
  function rangeOnly(w, s, e) {
    if (s !== 0 || e !== w.characters.length) throw new Error("Styling part of a text layer is not supported in OpenFini yet; style the whole text.");
  }
  function strip(t) {
    return { type: t.type, id: t.id, fields: t.fields, ...(t.children.length ? { children: t.children.map(strip) } : {}) };
  }
  function applyStyle(id, slot, styleId) {
    need(id);
    const sid = styleId || null;
    if (sid && !M.styles[sid]) throw new Error(`The style ${sid} does not exist.`);
    M.nodes[id] = { ...M.nodes[id], style: { ...(M.nodes[id].style || {}), [slot]: sid } };
    write({ op: "style.apply", ids: [id], slot, style: sid });
  }
  // properties on the prototype
  const defineProps = (table, guard) => {
    for (const [k, [get, set]] of Object.entries(table))
      Object.defineProperty(SceneNode.prototype, k, {
        configurable: true,
        get() {
          const n = need(this.id);
          if (guard && !guard(n, k)) return undefined;
          return get(n);
        },
        set(v) {
          if (!set) throw new Error(`Cannot assign to read-only property “${k}”.`);
          const n = need(this.id);
          if (guard && !guard(n, k)) throw new Error(`“${k}” does not exist on a ${TYPE[n.type]} node.`);
          set(this.id, v);
        },
      });
  };
  const CONT = new Set(["frame", "component", "componentSet", "instance", "slot"]);
  const LAYOUT_KEYS = new Set(["layoutMode", "itemSpacing", "counterAxisSpacing", "layoutWrap", "primaryAxisAlignItems", "counterAxisAlignItems", "primaryAxisSizingMode", "counterAxisSizingMode", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "clipsContent"]);
  defineProps(sceneProps, (n, k) => (LAYOUT_KEYS.has(k) ? CONT.has(n.type) : true));
  defineProps(textProps, (n) => n.type === "text");
  const fillsDesc = Object.getOwnPropertyDescriptor(SceneNode.prototype, "fills");
  Object.defineProperty(SceneNode.prototype, "fills", {
    configurable: true,
    get() {
      const n = need(this.id);
      return n.type === "text" ? textFills[0](n) : fillsDesc.get.call(this);
    },
    set(v) {
      const n = need(this.id);
      if (n.type === "text") textFills[1](this.id, v);
      else fillsDesc.set.call(this, v);
    },
  });

  // ------------------------------------------------------------------------------------------ creation
  function create(type, fields, name) {
    if (!page) throw new Error("The design has no page.");
    const id = newId("n");
    const f = { name, x: 0, y: 0, ...fields };
    M.nodes[id] = { id, type, page, parent: null, ord: "~", ...clone(f) };
    insert(id, `p:${page}`, null);
    write({ op: "node.create", type, id, page, fields: clone(f) });
    return wrap(id);
  }
  const fixed = (value) => ({ mode: "fixed", value });
  const WHITE = [{ type: "solid", color: "#ffffff" }];
  const GRAY = [{ type: "solid", color: "#d9d9d9" }];

  // ------------------------------------------------------------------------------------------ variables and styles
  const RTYPE = { color: "COLOR", number: "FLOAT", string: "STRING", bool: "BOOLEAN" };
  class Variable {
    constructor(id) {
      Object.defineProperty(this, "id", { value: id, enumerable: true });
    }
    get v() {
      const v = M.vars.items?.[this.id];
      if (!v) throw new Error(`The variable ${this.id} does not exist.`);
      return v;
    }
    get name() {
      return this.v.name;
    }
    set name(n) {
      M.vars.items[this.id] = { ...this.v, name: String(n) };
      write({ op: "var.update", id: this.id, set: { name: String(n) } });
    }
    get resolvedType() {
      return RTYPE[this.v.type];
    }
    get variableCollectionId() {
      return this.v.coll;
    }
    get description() {
      return this.v.description || "";
    }
    get scopes() {
      return Object.freeze(this.v.scopes ? [...this.v.scopes] : ["ALL_SCOPES"]);
    }
    get valuesByMode() {
      const out = {};
      for (const [m, val] of Object.entries(this.v.values || {})) out[m] = figValue(this.v.type, val);
      return out;
    }
    setValueForMode(modeId, value) {
      const v = this.v;
      if (!(modeId in (v.values || {}))) throw new Error(`The collection has no mode ${modeId}.`);
      const val = protoValue(v.type, value);
      M.vars.items[this.id] = { ...v, values: { ...v.values, [modeId]: val } };
      write({ op: "var.update", id: this.id, set: { [`values.${modeId}`]: clone(val) } });
    }
    remove() {
      delete M.vars.items[this.id];
      write({ op: "var.delete", ids: [this.id], detach: true });
    }
  }
  function figValue(type, val) {
    if (isObj(val) && val.$var) return { type: "VARIABLE_ALIAS", id: val.$var };
    if (type === "color") return parseHex(val);
    return val;
  }
  function protoValue(type, value) {
    if (isObj(value) && value.type === "VARIABLE_ALIAS") return { $var: value.id };
    if (type === "color") {
      if (!isObj(value)) throw new Error("A color value is { r, g, b, a? }.");
      return toHex(value) + ((value.a ?? 1) < 1 ? hex2(value.a) : "");
    }
    if (type === "number") return +value || 0;
    if (type === "bool") return !!value;
    return String(value);
  }
  class VariableCollection {
    constructor(id) {
      Object.defineProperty(this, "id", { value: id, enumerable: true });
    }
    get c() {
      const c = M.vars.collections?.[this.id];
      if (!c) throw new Error(`The collection ${this.id} does not exist.`);
      return c;
    }
    get name() {
      return this.c.name;
    }
    set name(n) {
      M.vars.collections[this.id] = { ...this.c, name: String(n) };
      write({ op: "collection.update", id: this.id, set: { name: String(n) } });
    }
    get modes() {
      return Object.freeze((this.c.modes || []).map((m) => ({ modeId: m.id, name: m.name })));
    }
    get defaultModeId() {
      return this.c.default || this.c.modes?.[0]?.id;
    }
    get variableIds() {
      return Object.freeze(Object.entries(M.vars.items || {}).filter(([, v]) => v.coll === this.id).map(([id]) => id));
    }
    addMode(name) {
      const c = this.c;
      const id = newId("mode");
      M.vars.collections[this.id] = { ...c, modes: [...c.modes, { id, name: String(name) }] };
      for (const [vid, v] of Object.entries(M.vars.items || {})) if (v.coll === this.id) M.vars.items[vid] = { ...v, values: { ...v.values, [id]: v.values[this.defaultModeId] } };
      write({ op: "mode.create", coll: this.id, id, name: String(name) });
      return id;
    }
    renameMode(modeId, name) {
      const c = this.c;
      M.vars.collections[this.id] = { ...c, modes: c.modes.map((m) => (m.id === modeId ? { ...m, name: String(name) } : m)) };
      write({ op: "mode.update", coll: this.id, id: modeId, name: String(name) });
    }
    removeMode(modeId) {
      const c = this.c;
      M.vars.collections[this.id] = { ...c, modes: c.modes.filter((m) => m.id !== modeId) };
      write({ op: "mode.delete", coll: this.id, id: modeId });
    }
    remove() {
      delete M.vars.collections[this.id];
      for (const [vid, v] of Object.entries(M.vars.items || {})) if (v.coll === this.id) delete M.vars.items[vid];
      write({ op: "collection.delete", id: this.id, detach: true });
    }
  }
  const KIND = { fill: "PAINT", text: "TEXT", effect: "EFFECT", grid: "GRID" };
  class Style {
    constructor(id) {
      Object.defineProperty(this, "id", { value: id, enumerable: true });
    }
    get s() {
      const s = M.styles?.[this.id];
      if (!s) throw new Error(`The style ${this.id} does not exist.`);
      return s;
    }
    get type() {
      return KIND[this.s.kind];
    }
    get name() {
      return this.s.name;
    }
    set name(n) {
      update(this.id, { name: String(n) });
    }
    get description() {
      return this.s.description || "";
    }
    set description(d) {
      update(this.id, { description: String(d) });
    }
    get paints() {
      return this.s.kind === "fill" ? Object.freeze((this.s.value || []).map(paintOf).filter(Boolean)) : undefined;
    }
    set paints(v) {
      update(this.id, { value: [...v].map(fillOf) });
    }
    get effects() {
      return this.s.kind === "effect" ? Object.freeze((this.s.value || []).map(effectFig)) : undefined;
    }
    set effects(v) {
      update(this.id, { value: [...v].map(effectOf) });
    }
    get fontSize() {
      return this.s.kind === "text" ? this.s.value?.size : undefined;
    }
    set fontSize(v) {
      update(this.id, { value: { ...this.s.value, size: +v } });
    }
    get fontName() {
      return this.s.kind === "text" ? { family: this.s.value?.font || "Inter", style: styleName(this.s.value?.weight, this.s.value?.italic) } : undefined;
    }
    set fontName(f) {
      update(this.id, { value: { ...this.s.value, font: f.family, weight: weightOf(f.style) } });
    }
    remove() {
      delete M.styles[this.id];
      write({ op: "style.delete", ids: [this.id], detach: true });
    }
  }
  function update(id, set) {
    M.styles[id] = { ...M.styles[id], ...clone(set) };
    write({ op: "style.update", id, set: clone(set) });
  }
  function createStyle(kind, value, name) {
    const id = newId("s");
    M.styles[id] = { name, kind, value: clone(value) };
    write({ op: "style.create", id, name, kind, value: clone(value) });
    return new Style(id);
  }
  const stylesOf = (kind) => Object.keys(M.styles || {}).filter((id) => M.styles[id].kind === kind).map((id) => new Style(id));

  // ------------------------------------------------------------------------------------------ events
  const handlers = new Map();
  function on(type, cb, once = false) {
    if (typeof cb !== "function") throw new Error("A handler must be a function.");
    if (!handlers.has(type)) handlers.set(type, []);
    handlers.get(type).push({ cb, once });
  }
  function off(type, cb) {
    const list = handlers.get(type);
    if (list) handlers.set(type, list.filter((h) => h.cb !== cb));
  }
  function emit(type, arg) {
    const list = handlers.get(type) || [];
    handlers.set(type, list.filter((h) => !h.once));
    for (const h of list) {
      try {
        const r = h.cb(arg);
        if (r && typeof r.catch === "function") r.catch((e) => log.error(e));
      } catch (e) {
        log.error(e);
      }
    }
  }

  // ------------------------------------------------------------------------------------------ ui
  const uiHandlers = [];
  let uiOnMessage = null;
  let uiVisible = false;
  const ui = {
    showUI(html, o = {}) {
      uiVisible = o.visible !== false;
      post({ t: "cmd", kind: "ui.show", html: String(html ?? ""), width: +o.width || 300, height: +o.height || 200, visible: uiVisible, title: o.title ? String(o.title) : "", themeColors: !!o.themeColors });
    },
    postMessage(msg) {
      post({ t: "cmd", kind: "ui.post", msg: clone(msg) });
    },
    get onmessage() {
      return uiOnMessage;
    },
    set onmessage(fn) {
      uiOnMessage = typeof fn === "function" ? fn : null;
    },
    on(type, cb) {
      if (type === "message") uiHandlers.push({ cb, once: false });
    },
    once(type, cb) {
      if (type === "message") uiHandlers.push({ cb, once: true });
    },
    off(type, cb) {
      const i = uiHandlers.findIndex((h) => h.cb === cb);
      if (i >= 0) uiHandlers.splice(i, 1);
    },
    resize(w, h) {
      post({ t: "cmd", kind: "ui.resize", width: +w || 300, height: +h || 200 });
    },
    reposition() {},
    show() {
      uiVisible = true;
      post({ t: "cmd", kind: "ui.visible", visible: true });
    },
    hide() {
      uiVisible = false;
      post({ t: "cmd", kind: "ui.visible", visible: false });
    },
    close() {
      uiVisible = false;
      post({ t: "cmd", kind: "ui.close" });
    },
    get visible() {
      return uiVisible;
    },
  };

  // ------------------------------------------------------------------------------------------ the figma object
  const root = {
    id: "0:0",
    type: "DOCUMENT",
    get name() {
      return M.meta?.title || "Untitled";
    },
    get children() {
      return Object.freeze(Object.values(M.pages).sort((a, b) => ((a.ord || "") < (b.ord || "") ? -1 : 1)).map((p) => wrap(p.id)));
    },
    findAll(cb = () => true) {
      return this.children.flatMap((p) => p.findAll(cb));
    },
    findOne(cb) {
      for (const p of this.children) {
        const r = p.findOne(cb);
        if (r) return r;
      }
      return null;
    },
    findAllWithCriteria(c) {
      return this.children.flatMap((p) => p.findAllWithCriteria(c));
    },
    findChildren(cb = () => true) {
      return this.children.filter(cb);
    },
    findChild(cb) {
      return this.children.find(cb) || null;
    },
    appendChild() {
      throw new Error("Use figma.createPage() to add pages.");
    },
    getPluginData: () => "",
    setPluginData() {},
  };
  const unsupported = (name) => () => {
    throw new Error(`figma.${name} is not supported in OpenFini.`);
  };
  const figma = {
    apiVersion: "1.0.0",
    editorType: "figma",
    mode: "default",
    mixed: MIXED,
    skipInvisibleInstanceChildren: false,
    get pluginId() {
      return info.pluginId;
    },
    get command() {
      return info.command;
    },
    get root() {
      return root;
    },
    get currentPage() {
      return wrap(page);
    },
    set currentPage(p) {
      if (!p || !M.pages[p.id]) throw new Error("Not a page.");
      if (p.id === page) return;
      page = p.id;
      selection = [];
      then({ kind: "page", id: page });
      emit("currentpagechange");
    },
    async setCurrentPageAsync(p) {
      figma.currentPage = p;
    },
    async loadAllPagesAsync() {},
    get viewport() {
      return {
        get center() {
          return { x: viewport.x, y: viewport.y };
        },
        set center(c) {
          viewport = { ...viewport, x: +c.x || 0, y: +c.y || 0 };
          then({ kind: "viewport", x: viewport.x, y: viewport.y, zoom: viewport.zoom });
        },
        get zoom() {
          return viewport.zoom;
        },
        set zoom(z) {
          viewport = { ...viewport, zoom: Math.max(0.01, Math.min(256, +z || 1)) };
          then({ kind: "viewport", x: viewport.x, y: viewport.y, zoom: viewport.zoom });
        },
        get bounds() {
          return { x: viewport.x - viewport.w / 2 / viewport.zoom, y: viewport.y - viewport.h / 2 / viewport.zoom, width: viewport.w / viewport.zoom, height: viewport.h / viewport.zoom };
        },
        scrollAndZoomIntoView(nodes) {
          then({ kind: "reveal", ids: [...(nodes || [])].map((n) => n.id) });
        },
      };
    },
    ui,
    showUI: (html, o) => ui.showUI(html, o),
    clientStorage: {
      getAsync: (key) => request("storage.get", { key: String(key) }),
      setAsync: (key, value) => request("storage.set", { key: String(key), value: clone(value) }),
      deleteAsync: (key) => request("storage.delete", { key: String(key) }),
      keysAsync: () => request("storage.keys"),
    },
    getNodeById: (id) => wrap(String(id)),
    getNodeByIdAsync: async (id) => wrap(String(id)),
    getStyleById: (id) => (M.styles?.[id] ? new Style(id) : null),
    getStyleByIdAsync: async (id) => (M.styles?.[id] ? new Style(id) : null),
    createFrame: () => create("frame", { w: fixed(100), h: fixed(100), layout: { type: "none" }, clip: true, fills: WHITE }, "Frame"),
    createRectangle: () => create("rect", { w: fixed(100), h: fixed(100), fills: GRAY }, "Rectangle"),
    createEllipse: () => create("ellipse", { w: fixed(100), h: fixed(100), fills: GRAY }, "Ellipse"),
    createLine: () => create("line", { w: fixed(100), h: fixed(0), strokes: [{ color: "#000000", w: 1, align: "center" }] }, "Line"),
    createVector: () => create("vector", { w: fixed(100), h: fixed(100), d: "", rule: "nonzero", fills: [] }, "Vector"),
    createText: () => create("text", { w: { mode: "hug" }, h: { mode: "hug" }, text: { runs: [{ t: "", s: {} }], style: { font: "Inter", size: 12, weight: 400, lineHeight: "auto", tracking: 0, align: "left", color: "#000000" }, autoSize: "width", maxLines: null } }, "Text"),
    createComponent: () => create("component", { w: fixed(100), h: fixed(100), layout: { type: "none" }, fills: WHITE, clip: true }, "Component"),
    createComponentFromNode(n) {
      const src = need(n.id);
      if (["component", "componentSet", "instance", "slot"].includes(src.type)) throw new Error(`A ${TYPE[src.type]} cannot become a component.`);
      // like the engine's component.create: a frame becomes the component, any other layer is wrapped in one
      if (src.type === "frame") {
        M.nodes[src.id] = { ...src, type: "component" };
        write({ op: "component.create", ids: [src.id], name: src.name });
        return wrap(src.id);
      }
      const id = newId("n");
      M.nodes[id] = { id, type: "component", page: src.page, parent: src.parent, ord: "~", name: src.name, x: src.x || 0, y: src.y || 0, layout: { type: "none" } };
      insert(id, keyOf(src), listOf(keyOf(src)).indexOf(src.id));
      M.nodes[src.id] = { ...src, parent: id, x: 0, y: 0 };
      insert(src.id, id, null);
      write({ op: "component.create", ids: [src.id], id, name: src.name });
      wrappers.delete(src.id);
      return wrap(id);
    },
    combineAsVariants(nodes, parent) {
      const ids = [...nodes].map((n) => n.id);
      if (!ids.length) throw new Error("combineAsVariants needs components.");
      for (const id of ids) if (need(id).type !== "component") throw new Error("combineAsVariants needs components.");
      const id = newId("n");
      const first = M.nodes[ids[0]];
      // variant values from "Prop=value, …" names, as the engine's component.combine does
      const parse = (name) => {
        const out = {};
        for (const part of String(name || "").split(",")) {
          const m = /^\s*([A-Za-z_][A-Za-z0-9_ -]{0,63}?)\s*=\s*(.+?)\s*$/.exec(part);
          if (!m) return null;
          out[m[1]] = m[2];
        }
        return Object.keys(out).length ? out : null;
      };
      let parsed = ids.map((c) => parse(M.nodes[c].name));
      const props = {};
      if (parsed.every(Boolean)) {
        for (const v of parsed) for (const [k, val] of Object.entries(v)) {
          props[k] = props[k] || { type: "variant", options: [], default: val };
          if (!props[k].options.includes(val)) props[k].options.push(val);
        }
        parsed = parsed.map((v) => Object.fromEntries(Object.keys(props).map((k) => [k, v[k] ?? props[k].default])));
      } else {
        parsed = ids.map((c) => ({ variant: String(M.nodes[c].name || "Variant").replace(/[,=]/g, " ").trim() || "Variant" }));
        props.variant = { type: "variant", options: parsed.map((p) => p.variant), default: parsed[0].variant };
      }
      M.nodes[id] = { id, type: "componentSet", page: first.page, parent: parent && !(parent instanceof PageNode) ? parent.id : first.parent, ord: "~", name: "Component Set", props };
      insert(id, keyOf(M.nodes[id]), null);
      ids.forEach((c, i) => {
        M.nodes[c] = { ...M.nodes[c], parent: id, variant: parsed[i], pos: "flow" };
        insert(c, id, null);
      });
      write({ op: "component.combine", ids, id });
      return wrap(id);
    },
    createPage() {
      const id = newId("p");
      M.pages[id] = { id, name: "Page", ord: "~", bg: "#f4f4f5", flows: [] };
      write({ op: "page.create", id, name: "Page" });
      return wrap(id);
    },
    group(nodes, parent, index) {
      const ids = [...nodes].map((n) => n.id);
      if (!ids.length) throw new Error("group needs layers.");
      const id = newId("n");
      const first = need(ids[0]);
      M.nodes[id] = { id, type: "frame", page: first.page, parent: first.parent, ord: "~", name: "Group", layout: { type: "none" }, fills: [], clip: false };
      insert(id, keyOf(first), listOf(keyOf(first)).indexOf(ids[0]));
      for (const c of ids) {
        M.nodes[c] = { ...M.nodes[c], parent: id };
        insert(c, id, null);
      }
      write({ op: "node.wrap", ids, layout: "none", id, fields: { name: "Group", fills: [], clip: false } });
      return wrap(id);
    },
    createImage(bytes) {
      if (!(bytes instanceof Uint8Array)) throw new Error("createImage needs a Uint8Array.");
      const id = newId("m");
      write({ op: "media.put", id, media: { mime: sniff(bytes), name: "Image", bytes } });
      return { hash: id, getBytesAsync: async () => bytes, getSizeAsync: async () => ({ width: 0, height: 0 }) };
    },
    getImageByHash: (hash) => ({ hash, getBytesAsync: () => request("image.bytes", { id: hash }) }),
    loadFontAsync: async (f) => {
      if (!isObj(f) || !f.family) throw new Error("loadFontAsync needs { family, style }.");
      loadedFonts.add(fontKey({ family: String(f.family), style: String(f.style || "Regular") }));
    },
    listAvailableFontsAsync: async () => ["Inter", "Arial", "Georgia", "Helvetica", "Times New Roman", "Courier New", "Verdana", "system-ui"].flatMap((family) => ["Regular", "Bold", "Italic", "Bold Italic"].map((style) => ({ fontName: { family, style } }))),
    get hasMissingFont() {
      return false;
    },
    notify(message, o = {}) {
      post({ t: "cmd", kind: "notify", text: String(message).slice(0, 500), error: !!o.error, timeout: Math.min(60000, +o.timeout || 3000) });
      return { cancel() {} };
    },
    closePlugin(message) {
      if (closed) return;
      if (flushTimer != null) flush();
      flush();
      closed = true;
      emit("close");
      post({ t: "cmd", kind: "close", message: message ? String(message).slice(0, 500) : "" });
    },
    commitUndo() {
      flush();
    },
    triggerUndo: unsupported("triggerUndo"),
    saveVersionHistoryAsync: unsupported("saveVersionHistoryAsync"),
    on: (type, cb) => on(type, cb),
    once: (type, cb) => on(type, cb, true),
    off: (type, cb) => off(type, cb),
    base64Encode(bytes) {
      let s = "";
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return btoa(s);
    },
    base64Decode(s) {
      const b = atob(String(s));
      return Uint8Array.from(b, (c) => c.charCodeAt(0));
    },
    getLocalPaintStyles: () => stylesOf("fill"),
    getLocalTextStyles: () => stylesOf("text"),
    getLocalEffectStyles: () => stylesOf("effect"),
    getLocalGridStyles: () => stylesOf("grid"),
    getLocalPaintStylesAsync: async () => stylesOf("fill"),
    getLocalTextStylesAsync: async () => stylesOf("text"),
    getLocalEffectStylesAsync: async () => stylesOf("effect"),
    getLocalGridStylesAsync: async () => stylesOf("grid"),
    createPaintStyle: () => createStyle("fill", [{ type: "solid", color: "#000000" }], "Paint style"),
    createTextStyle: () => createStyle("text", { font: "Inter", size: 12, weight: 400 }, "Text style"),
    createEffectStyle: () => createStyle("effect", [{ type: "shadow", x: 0, y: 4, blur: 4, spread: 0, color: "#00000040" }], "Effect style"),
    variables: {
      getLocalVariablesAsync: async (type) => Object.keys(M.vars.items || {}).map((id) => new Variable(id)).filter((v) => !type || v.resolvedType === type),
      getLocalVariables: (type) => Object.keys(M.vars.items || {}).map((id) => new Variable(id)).filter((v) => !type || v.resolvedType === type),
      getLocalVariableCollectionsAsync: async () => Object.keys(M.vars.collections || {}).map((id) => new VariableCollection(id)),
      getLocalVariableCollections: () => Object.keys(M.vars.collections || {}).map((id) => new VariableCollection(id)),
      getVariableByIdAsync: async (id) => (M.vars.items?.[id] ? new Variable(id) : null),
      getVariableById: (id) => (M.vars.items?.[id] ? new Variable(id) : null),
      getVariableCollectionByIdAsync: async (id) => (M.vars.collections?.[id] ? new VariableCollection(id) : null),
      getVariableCollectionById: (id) => (M.vars.collections?.[id] ? new VariableCollection(id) : null),
      createVariableCollection(name) {
        const id = newId("c");
        const mode = newId("mode");
        M.vars.collections = { ...M.vars.collections, [id]: { name: String(name), modes: [{ id: mode, name: "Mode 1" }], default: mode } };
        write({ op: "collection.create", id, name: String(name), modes: [{ id: mode, name: "Mode 1" }] });
        return new VariableCollection(id);
      },
      createVariable(name, coll, type) {
        const cid = typeof coll === "string" ? coll : coll?.id;
        const c = M.vars.collections?.[cid];
        if (!c) throw new Error("The variable collection does not exist.");
        const t = { COLOR: "color", FLOAT: "number", STRING: "string", BOOLEAN: "bool" }[type];
        if (!t) throw new Error(`Unknown variable type ${type}.`);
        const id = newId("v");
        const value = { color: "#000000", number: 0, string: "", bool: false }[t];
        const values = Object.fromEntries((c.modes || []).map((m) => [m.id, value]));
        M.vars.items = { ...M.vars.items, [id]: { name: String(name), coll: cid, type: t, values } };
        write({ op: "var.create", id, coll: cid, name: String(name), type: t, values });
        return new Variable(id);
      },
      setBoundVariableForPaint(paint, field, variable) {
        if (field !== "color") throw new Error("Only the color of a paint can be bound.");
        const p = clone(paint);
        if (variable) p.boundVariables = { ...(p.boundVariables || {}), color: { type: "VARIABLE_ALIAS", id: variable.id } };
        else if (p.boundVariables) delete p.boundVariables.color;
        return p;
      },
      createVariableAlias: (v) => ({ type: "VARIABLE_ALIAS", id: v.id }),
    },
    util: {
      rgb(c) {
        if (isObj(c)) return { r: c.r, g: c.g, b: c.b };
        const p = parseHex(String(c).length === 4 ? `#${String(c).slice(1).replace(/./g, "$&$&")}` : c);
        return { r: p.r, g: p.g, b: p.b };
      },
      rgba(c) {
        if (isObj(c)) return { r: c.r, g: c.g, b: c.b, a: c.a ?? 1 };
        return parseHex(c);
      },
      solidPaint(c, extra = {}) {
        const p = isObj(c) ? c : parseHex(c);
        return { type: "SOLID", color: { r: p.r, g: p.g, b: p.b }, opacity: p.a ?? 1, ...extra };
      },
    },
    createSlice: unsupported("createSlice"),
    createBooleanOperation: unsupported("createBooleanOperation"),
    union: unsupported("union"),
    subtract: unsupported("subtract"),
    intersect: unsupported("intersect"),
    exclude: unsupported("exclude"),
    flatten: unsupported("flatten"),
    createNodeFromSvg: unsupported("createNodeFromSvg"),
    importComponentByKeyAsync: unsupported("importComponentByKeyAsync"),
    teamLibrary: { getAvailableLibraryVariableCollectionsAsync: async () => [] },
    get currentUser() {
      return null;
    },
    get activeUsers() {
      return [];
    },
  };
  function sniff(b) {
    if (b[0] === 0x89 && b[1] === 0x50) return "image/png";
    if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
    if (b[0] === 0x47 && b[1] === 0x49) return "image/gif";
    if (b[0] === 0x52 && b[8] === 0x57) return "image/webp";
    return "image/png";
  }

  // ------------------------------------------------------------------------------------------ host messages
  function receive(m) {
    if (!isObj(m) || m.ofp !== 1) return;
    switch (m.t) {
      case "init": {
        load(m.snapshot);
        info = { command: String(m.command || ""), pluginId: String(m.pluginId || ""), parameters: m.parameters };
        ready = true;
        if (mainFn) start();
        break;
      }
      case "ack": {
        inflight = Math.max(0, inflight - 1);
        if (!m.ok) log.error(`OpenFini refused a change of this plugin: ${m.error}`);
        if (m.snapshot && inflight === 0 && !pending.length && !after.length) load(m.snapshot);
        break;
      }
      case "snapshot": {
        if (inflight || pending.length || after.length) break;
        const oldPage = page;
        const oldSel = selection.join(",");
        load(m.snapshot);
        if (page !== oldPage) emit("currentpagechange");
        if (selection.join(",") !== oldSel) emit("selectionchange");
        if (m.changed) emit("documentchange", { documentChanges: [] });
        break;
      }
      case "reply": {
        const r = replies.get(m.id);
        if (!r) break;
        replies.delete(m.id);
        if (m.ok) r.resolve(m.value);
        else r.reject(new Error(m.error || "The request failed."));
        break;
      }
      case "ui": {
        const msg = m.msg;
        const props = { origin: m.origin || "null" };
        try {
          if (uiOnMessage) uiOnMessage(msg, props);
        } catch (e) {
          log.error(e);
        }
        for (const h of uiHandlers.slice()) {
          if (h.once) uiHandlers.splice(uiHandlers.indexOf(h), 1);
          try {
            h.cb(msg, props);
          } catch (e) {
            log.error(e);
          }
        }
        break;
      }
      case "close":
        figma.closePlugin();
        break;
      default:
        break;
    }
  }
  function start() {
    const fn = mainFn;
    mainFn = null;
    try {
      const r = fn(figma);
      if (r && typeof r.catch === "function") r.catch((e) => report(e));
    } catch (e) {
      report(e);
    }
    emit("run", { command: info.command, parameters: info.parameters });
  }
  function report(e) {
    log.error(e);
    post({ t: "cmd", kind: "error", text: String((e && e.message) || e).slice(0, 1000) });
  }
  /** Runs the plugin's main function once the design snapshot is here. */
  function run(fn) {
    mainFn = fn;
    if (ready) start();
    else post({ t: "hello" });
  }
  /** A fetch for the plugin's main code, answered by the host under the manifest's networkAccess. */
  async function proxyFetch(url, init = {}) {
    const body = init.body == null ? null : typeof init.body === "string" ? init.body : init.body instanceof Uint8Array ? init.body : String(init.body);
    const headers = {};
    if (init.headers) for (const [k, v] of Object.entries(init.headers)) headers[String(k)] = String(v);
    const r = await request("fetch", { url: String(url), method: String(init.method || "GET").toUpperCase(), headers, body });
    const bytes = r.body instanceof Uint8Array ? r.body : new TextEncoder().encode(String(r.body ?? ""));
    const text = () => new TextDecoder().decode(bytes);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, statusText: r.statusText || "", url: String(url), headers: { get: (k) => r.headers?.[String(k).toLowerCase()] ?? null }, text: async () => text(), json: async () => JSON.parse(text()), arrayBuffer: async () => bytes.slice().buffer };
  }
  return { figma, receive, run, fetch: proxyFetch, flush };
}
