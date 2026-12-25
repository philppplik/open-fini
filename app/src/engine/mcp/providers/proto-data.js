// Read models and the SVG import of the MCP tools that the in-app assistant has no tool for (providers/proto.js):
// proto_get_geometry (solver boxes), proto_get_variables, proto_get_components and proto_write_svg. Pure; loaded on
// the first call.
import { layoutNode } from "../../proto/layout.js";
import { ancestors } from "../../proto/tree.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Boxes of layers relative to their top-level layer, from the pure layout solver (approximate text metrics). */
export function geometryOf(model, ids) {
  const out = []; // [id, box] pairs: ids are untrusted, so no plain-object assignment ("__proto__")
  const byRoot = new Map();
  for (const id of ids.slice(0, 500).map(String)) {
    if (!Object.hasOwn(model.nodes, id)) {
      out.push([id, null]);
      continue;
    }
    const chain = ancestors(model, id);
    const root = chain.length ? chain[chain.length - 1] : id;
    const rootId = typeof root === "string" ? root : root?.id || id;
    if (!byRoot.has(rootId)) {
      try {
        byRoot.set(rootId, layoutNode(model, rootId).boxes);
      } catch {
        byRoot.set(rootId, new Map());
      }
    }
    const b = byRoot.get(rootId).get(id);
    out.push([id, b ? { x: r2(b.x), y: r2(b.y), w: r2(b.w), h: r2(b.h), root: rootId } : null]);
  }
  return Object.fromEntries(out);
}

/** Collections with modes and every variable with its values per mode name. */
export function variablesOf(model, only) {
  const cols = model.vars?.collections || {};
  const items = model.vars?.items || {};
  const pick = only ? Object.values(cols).find((c) => c.id === only || c.name === only || String(c.name).toLowerCase() === String(only).toLowerCase()) : null;
  if (only && !pick) throw new Error(`There is no variable collection “${only}”.`);
  const modeName = (c, id) => (cols[c]?.modes || []).find((m) => m.id === id)?.name || id;
  const nameOf = (id) => items[id]?.name || id;
  const val = (v) => (v && typeof v === "object" && typeof v.$var === "string" ? { $var: nameOf(v.$var), id: v.$var } : v);
  return {
    collections: Object.values(cols).filter((c) => !pick || c.id === pick.id).map((c) => ({ id: c.id, name: c.name, modes: (c.modes || []).map((m) => ({ id: m.id, name: m.name })), ...(c.extends ? { extends: c.extends } : {}), ...(c.default ? { default: c.default } : {}) })),
    variables: Object.values(items).filter((v) => !pick || v.coll === pick.id).slice(0, 5000).map((v) => ({
      id: v.id,
      name: v.name,
      collection: cols[v.coll]?.name || v.coll,
      type: v.type,
      values: Object.fromEntries(Object.entries(v.values || {}).map(([k, x]) => [modeName(v.coll, k), val(x)])),
      ...(v.scopes ? { scopes: v.scopes } : {}),
      ...(v.code ? { code: v.code } : {}),
      ...(v.description ? { description: v.description } : {}),
    })),
  };
}

/** Components and sets: variant axes, properties, code links, instance counts. */
export function componentsOf(model) {
  const nodes = Object.values(model.nodes);
  const uses = new Map();
  for (const n of nodes) if (n.type === "instance" && n.of) uses.set(n.of, (uses.get(n.of) || 0) + 1);
  const out = [];
  for (const n of nodes) {
    if (n.type !== "component" && n.type !== "componentSet") continue;
    const parent = n.parent ? model.nodes[n.parent] : null;
    if (n.type === "component" && parent?.type === "componentSet") continue; // listed under its set
    const entry = { id: n.id, name: n.name, type: n.type, page: n.page, instances: uses.get(n.id) || 0 };
    if (n.props && Object.keys(n.props).length) entry.props = n.props;
    if (n.code) entry.code = n.code;
    if (n.type === "componentSet") {
      const variants = nodes.filter((c) => c.parent === n.id && c.type === "component");
      const axes = {};
      for (const v of variants) for (const [k, x] of Object.entries(v.variant || {})) (axes[k] ||= new Set()).add(x);
      entry.axes = Object.fromEntries(Object.entries(axes).map(([k, set]) => [k, [...set]]));
      entry.variants = variants.map((v) => ({ id: v.id, name: v.name, variant: v.variant || {}, instances: uses.get(v.id) || 0 }));
      entry.instances += entry.variants.reduce((a, v) => a + v.instances, 0);
    }
    out.push(entry);
  }
  return { components: out.slice(0, 2000) };
}

/** Operations that import SVG markup (one undo step), placed like proto_write_html places HTML. */
export async function svgOps(model, a, defaultPage) {
  const I = await import("../../proto/import/index.js");
  if (typeof a.svg !== "string" || !a.svg.trim()) throw new Error("Pass svg (SVG markup).");
  if (a.parent && !model.nodes[a.parent]) throw new Error(`There is no layer “${a.parent}”. Call proto_get_tree for the ids.`);
  const parentNode = a.parent ? model.nodes[a.parent] : null;
  const result = I.importInto(model, { name: "SVG", text: a.svg, from: "svg" });
  const page = a.page || parentNode?.page || defaultPage;
  const flow = !!parentNode && ["flex", "grid"].includes(parentNode.layout?.type);
  let at = null;
  if (!parentNode) {
    if (a.x !== undefined || a.y !== undefined) at = [a.x ?? 0, a.y ?? 0];
    else {
      const tops = Object.values(model.nodes).filter((n) => n.parent == null && n.page === page);
      const right = tops.length ? Math.max(...tops.map((n) => (n.x || 0) + (n.w?.mode === "fixed" ? n.w.value : 0))) + 100 : 0;
      at = [Math.round(right), 0];
    }
  } else if (!flow) at = [a.x ?? 0, a.y ?? 0];
  const ops = I.applyImport(result, { page, parent: a.parent || null, at, flow });
  return { ops, roots: result.roots, created: ops.filter((o) => o.op === "node.create").length, report: result.report?.toJSON?.() ?? null };
}
