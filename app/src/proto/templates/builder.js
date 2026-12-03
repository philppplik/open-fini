// Design builder of the Proto Studio: builds designs step by step from compact specs and records every operation, so
// the result is either a whole model (starter templates, `ofini new proto --template`) or a list of operations that
// replays as ONE batch on the design it was computed for (the assistant's generators: one undo step). Pure: no DOM.
//
// Every operation the builder records carries explicit ids (nodes, pages, collections, variables, styles, sets, flows),
// so a replay never depends on the random source; names of variables, styles and components resolve against the
// model as it is after the previous operations (proto/ai-ops.js ▸ createOps).
//
//   createBuilder(model?, { random?, title? }) → b
//     b.model / b.ops                     the current model and the recorded operations
//     b.op(op) → result                   applies and records one engine operation (engine/proto/ops.js)
//     b.page(name, { bg? }) → pageId      a new page (b.firstPage renames the existing first page instead)
//     b.collection(name, modes, { extends? }) → { id, modes: { Name: modeId } }
//     b.vars(coll, [{ name, type, value | values: { ModeName: v }, alias?, scopes?, unit? }]) → { name: id }
//     b.style(name, kind, value) → styleId
//     b.create(specs, { parent?, page?, index? }) → { ids, refs }
//     b.variants(name, [{ variant: { axis: value }, spec }], { page, x, y, props, binds }) → { id, variants: [{ id, refs }] }
//     b.connect(from, to, tr?) / b.interaction(id, interaction) / b.flow(start, name)
//     b.mode(id, coll, mode)              the mode of a collection for a frame (or a page id)
import { apply } from "../../engine/proto/ops.js";
import { emptyDocument } from "../../engine/proto/schema.js";
import { newId, seededRandom } from "../../engine/proto/ids.js";
import { slug } from "../../engine/proto/variables.js";
import { createOps, names } from "../ai-ops.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** A new empty model for a template (deterministic: fixed date unless given). */
export function templateModel({ title = "Untitled design", created = null, random = seededRandom(1), pageName = "Page 1" } = {}) {
  return emptyDocument({ title, created: created || new Date().toISOString(), pageName, random });
}

export function createBuilder(model = null, { random = seededRandom(7), title } = {}) {
  let m = model || templateModel({ title, random });
  const ops = [];
  const run = (op) => {
    const r = apply(m, op, { random });
    m = r.model;
    ops.push(op);
    return r;
  };
  const fresh = (prefix, map) => newId(prefix, (x) => !!map && Object.prototype.hasOwnProperty.call(map, x), random);
  const freshNode = () => fresh("n", m.nodes);

  const b = {
    get model() {
      return m;
    },
    ops,
    random,
    op: run,
    get firstPage() {
      return Object.values(m.pages).sort((a, c) => (a.ord < c.ord ? -1 : a.ord > c.ord ? 1 : 0))[0]?.id;
    },
    renamePage(id, name, { bg } = {}) {
      run({ op: "page.update", id, set: { name, ...(bg ? { bg } : {}) } });
      return id;
    },
    page(name, { bg } = {}) {
      const id = fresh("p", m.pages);
      run({ op: "page.create", id, name, ...(bg ? { bg } : {}) });
      return id;
    },
    /** A variable collection with modes (names); `extends` makes a brand of a base collection. */
    collection(name, modes = ["Default"], o = {}) {
      const id = fresh("c", m.vars?.collections);
      if (o.extends) run({ op: "collection.create", id, name, extends: o.extends });
      else run({ op: "collection.create", id, name, modes: modes.map((n) => ({ id: slug(n).replace(/-+/g, "-") || undefined, name: n })) });
      const c = m.vars.collections[id];
      return { id, modes: Object.fromEntries(c.modes.map((x) => [x.name, x.id])) };
    },
    /** Variables of a collection; `values` per mode name, `alias` a variable name (every mode). */
    vars(coll, list) {
      const c = m.vars.collections[coll];
      const byName = Object.fromEntries((c?.modes || []).map((x) => [x.name, x.id]));
      const out = {};
      for (const v of list) {
        const id = fresh("v", m.vars?.items);
        const op = { op: "var.create", id, coll, name: v.name, type: v.type || "color" };
        const N = names(m);
        const val = (x) => (isObj(x) && x.$var ? { $var: N.variable(x.$var) } : x);
        if (v.alias) op.value = { $var: N.variable(v.alias) };
        else if (isObj(v.values)) op.values = Object.fromEntries(Object.entries(v.values).map(([k, x]) => [byName[k] || k, val(x)]));
        else if (v.value !== undefined) op.value = val(v.value);
        for (const k of ["scopes", "unit", "code", "description"]) if (v[k] !== undefined) op[k] = v[k];
        run(op);
        out[v.name] = id;
      }
      return out;
    },
    style(name, kind, value) {
      const id = fresh("s", m.styles);
      const N = names(m);
      const bind = (x) => (Array.isArray(x) ? x.map(bind) : isObj(x) ? (x.$var ? { $var: N.variable(x.$var) } : Object.fromEntries(Object.entries(x).map(([k, y]) => [k, bind(y)]))) : x);
      run({ op: "style.create", id, name, kind, value: bind(value) });
      return id;
    },
    /** Layers from specs (proto/ai-ops.js ▸ SPEC_HELP); `refs` maps each spec's ref to its id. */
    create(specs, { parent = null, page = null, index } = {}) {
      const c = createOps(m, specs, { parent, page: page || b.firstPage, index, random });
      // one batch: the same result as applying the operations one by one, without re-validating the model per layer
      m = apply(m, { op: "batch", ops: c.ops }, { random }).model;
      ops.push(...c.ops);
      return { ids: c.ids, refs: c.refs, root: c.ids[0] };
    },
    /**
     * A component set from variant specs: each `{ variant: { size: "md" }, spec }` becomes a component named
     * "size=md", combined into a set named `name`. `props` defines more properties on the set ({ name: def }) and
     * `binds` connects them: [{ prop, ref, field }] (the ref of a layer in each variant spec).
     */
    variants(name, list, { page = null, x = 0, y = 0, props = {}, binds = [] } = {}) {
      const comps = [];
      for (const { variant, spec } of list) {
        const nm = Object.entries(variant).map(([k, v]) => `${k}=${v}`).join(", ");
        const r = b.create([{ ...spec, type: "component", name: nm, x: 0, y: 0 }], { page });
        comps.push({ id: r.root, refs: r.refs, variant });
      }
      const id = freshNode();
      run({ op: "component.combine", ids: comps.map((c) => c.id), name, id });
      run({ op: "node.update", id, set: { x, y, layout: { type: "flex", dir: "row", wrap: true, gap: 24, rowGap: 24, pad: [24, 24, 24, 24], align: "start" }, w: { mode: "hug" }, h: { mode: "hug" }, fills: [{ type: "solid", color: "#ffffff" }], strokes: [{ color: "#9747ff", w: 1, align: "inside", dash: [4, 3] }], radius: 8 } });
      for (const [pname, def] of Object.entries(props)) run({ op: "prop.define", id, name: pname, def });
      for (const bd of binds) for (const c of comps) if (c.refs[bd.ref]) run({ op: "prop.bind", id: c.id, layer: c.refs[bd.ref], field: bd.field || "text", prop: bd.prop });
      return { id, variants: comps };
    },
    /** A single component (no variants) with optional text properties bound by ref. */
    component(spec, { page = null, props = {}, binds = [] } = {}) {
      const r = b.create([{ ...spec, type: "component" }], { page });
      for (const [pname, def] of Object.entries(props)) run({ op: "prop.define", id: r.root, name: pname, def });
      for (const bd of binds) if (r.refs[bd.ref]) run({ op: "prop.bind", id: r.root, layer: r.refs[bd.ref], field: bd.field || "text", prop: bd.prop });
      return { id: r.root, refs: r.refs };
    },
    /** A click on `from` navigates to the top-level frame `to`. */
    connect(from, to, tr = { type: "dissolve", dur: 250, ease: "ease-out" }, trigger = "click") {
      run({ op: "interaction.connect", from, to, tr, trigger });
    },
    interaction(id, interaction) {
      run({ op: "interaction.add", id, interaction });
    },
    flow(start, name, page = null) {
      const taken = Object.fromEntries(Object.values(m.pages).flatMap((p) => (p.flows || []).map((f) => [f.id, 1])));
      const id = fresh("f", taken);
      run({ op: "flow.create", id, start, name, ...(page ? { page } : {}) });
      return id;
    },
    /** The mode of collection `coll` for a layer (or, with a page id, the page). */
    mode(id, coll, mode) {
      if (m.pages[id]) run({ op: "page.update", id, set: { modes: { ...(m.pages[id].modes || {}), [coll]: mode } } });
      else run({ op: "node.update", id, set: { [`modes`]: { ...(m.nodes[id].modes || {}), [coll]: mode } } });
    },
    meta(set) {
      run({ op: "meta.update", set });
    },
  };
  return b;
}
