// Vibe tools of the Proto Studio, group "Proto" (docs/proto-studio.md ▸ Assistant, concept §7, task T11): read the
// design, build and change layers with auto layout, components, variables, styles and tokens, look at frames, lint
// and fix. Static definitions; the logic loads on the first call (proto/ai-ops.js and engine/proto/lint.js, pure and
// unit-tested; proto/ai-runtime.js for the undo step, images and attachments). Every write tool is ONE undoable step
// ("Vibe: …") through engine/proto/ops.js, validated by the engine, and recorded in the AI log like every tool call.
// Names match the MCP tools of the concept (§8) where they overlap. proto_write_html (T8) runs the HTML importer
// (engine/proto/import/html.js; in the app the HTML renders in a sandboxed frame first, proto/html-probe.js);
// proto_interaction (T9) edits prototype interactions and flows; proto_to_code (T7) exports code (engine/proto/codegen/);
// proto_code_link (T14) links the design to a Code studio project (proto/code-link.js).
// The design-level tools of the 1.3.x follow-up (design system, app from a brief, restyle, responsive variants,
// component extraction, accessibility, copy, critique, screenshot skeletons, templates) keep their logic in
// proto/ai-design.js (pure, unit-tested) and proto/templates/.
import { tool, S } from "./helpers.js";

const ops = () => import("../../proto/ai-ops.js");
const rt = () => import("../../proto/ai-runtime.js");
const lintMod = () => import("../../engine/proto/lint.js");
const design = () => import("../../proto/ai-design.js");
const templates = () => import("../../proto/templates/index.js");

// the starter templates of proto/templates/index.js (static here: the definitions load nothing)
const TEMPLATE_IDS = ["marketing", "mobile", "dashboard", "design-system", "portfolio"];
const COMPONENTS = ["Button", "Input", "Card", "Badge", "Avatar", "Checkbox", "Switch", "Tab", "Nav item", "List item", "Stat"];
const SYSTEM_PROPS = {
  brand: S.str("Brand color #hex (default #4f46e5); the palette (light and dark) is derived from it"),
  neutral: S.str("Neutral grays: slate, zinc, stone, gray, neutral or a #hex tint (default slate)"),
  font: S.str("Font family of body and label text (default Inter)"), headingFont: S.str("Font family of headings (default: font)"),
  radius: S.num("Base corner radius in px (radius/md; sm, lg, xl and full follow; default 8)", { minimum: 0, maximum: 64 }),
  components: { type: "array", items: { type: "string", enum: COMPONENTS }, description: "Only these base components (default all)" },
};

/** Opens a stored Proto model as a new design (like proto/host.js ▸ newProto). */
async function openDesign(app, model, title) {
  const [{ Doc }, { OfficeProject }, { KIND }] = await Promise.all([import("../../core/doc.js"), import("../../core/office.js"), import("../../engine/proto/schema.js")]);
  const doc = new Doc({ name: title, studio: "proto", width: 1440, height: 1024, pages: 1 });
  doc.office = new OfficeProject(model, KIND);
  doc.history.clear();
  doc.saved = false;
  app.setStudio("proto");
  app.openDoc(doc);
  return doc;
}

/** RGBA pixels of a picture, at most `max` px on the long side (app window only), or null. */
async function readPixels(bytes, mime, max = 480) {
  if (typeof createImageBitmap === "undefined" || (typeof OffscreenCanvas === "undefined" && typeof document === "undefined")) return null;
  try {
    const bmp = await createImageBitmap(new Blob([bytes], { type: mime || "image/png" }));
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const cv = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
    const g = cv.getContext("2d");
    g.drawImage(bmp, 0, 0, w, h);
    return { data: g.getImageData(0, 0, w, h).data, w, h };
  } catch {
    return null;
  }
}

const OBJ = (d, extra = {}) => ({ type: "object", description: d, ...extra });
const ARR = (d, items = {}) => ({ type: "array", description: d, items });
const ID = (d = "Layer id from proto_describe") => S.str(d);
const IDS = (d = "Layer ids from proto_describe") => ({ type: "array", items: { type: "string" }, minItems: 1, description: d });

/** A text measurer with the app's fonts in the window; the solver's own metrics in Node. */
async function measurer() {
  if (typeof document === "undefined" && typeof OffscreenCanvas === "undefined") return undefined;
  try {
    return (await import("../../core/fonts.js")).measurer;
  } catch {
    return undefined;
  }
}

/** Runs `fn(model, target, ai)` → { ops, result, label? } on the active design and commits the ops as one step. */
async function editWith(app, label, fn, ctx = {}) {
  const [R, A] = await Promise.all([rt(), ops()]);
  const target = R.protoTarget(app, ctx);
  const out = await fn(target.model(), target, A);
  if (!out.ops?.length) return { ok: true, changed: false, ...(out.result || {}) };
  const res = target.run(out.ops, out.label || label);
  return { ok: true, changed: !!res, ...(res?.ids && !out.result?.ids ? { ids: res.ids.slice(0, 200) } : {}), ...(out.result || {}), ...(res?.report ? { report: res.report } : {}) };
}

export function protoTools(app, ctx = {}) {
  // ctx.labelPrefix: the undo label prefix ("Vibe" by default; "MCP · <client>" for the MCP server, engine/mcp/)
  const edit = (a, label, fn) => editWith(a, label, fn, ctx);
  return [
    tool("proto_describe", "Outline of the active Proto design (Proto Studio): pages, one line per layer (id, type, name, size w×h as px/hug/fill/%, @x,y for absolute layers, flex/grid with gap, pad, align, justify, fill, stroke, radius, text with size/weight/color, instance values, style references, modes, $variable bindings), components with variants and properties, variable collections with their modes and values, styles. Call it first and after edits; pass root for a subtree.", {
      page: S.str("Page id (default: the page on screen)"),
      root: S.str("Only this layer and its subtree"),
      depth: S.num("Levels to list (default 6)", { minimum: 1, maximum: 64 }),
      maxLines: S.num("Most layer lines (default 400)", { minimum: 10, maximum: 4000 }),
    }, [], async (a) => {
      const [R, A] = await Promise.all([rt(), ops()]);
      const t = R.protoTarget(app, ctx);
      return { ...A.describe(t.model(), { page: a.page || t.page, root: a.root, depth: a.depth, maxLines: a.maxLines }), selection: t.selection, readOnly: t.info.readOnly || undefined };
    }, { readOnly: true }),

    tool("proto_get_node", "Full JSON of layers: stored (raw fields, bindings as { $var }) or resolved (styles, component properties, overrides and variable values applied, instance contents expanded; `bound` lists the bound fields).", {
      ids: IDS(), resolved: S.bool("Resolved instead of stored JSON"),
    }, ["ids"], async (a) => {
      const [R, A] = await Promise.all([rt(), ops()]);
      return { nodes: A.getNodes(R.protoTarget(app, ctx).model(), a.ids.slice(0, 50), { resolved: !!a.resolved }) };
    }, { readOnly: true }),

    tool("proto_search", "Finds layers by name or text (query), type, instances of a component, layers bound to a variable, or layers with literal (unbound) colors or spacing. Returns one describe line per match.", {
      query: S.str("Text in the layer name or text content"), type: S.str("Layer type", { enum: ["frame", "rect", "ellipse", "line", "vector", "text", "image", "instance", "component", "componentSet", "slot"] }),
      component: S.str("Component name or id: its instances"), variable: S.str("Variable name or id: layers bound to it"),
      unbound: S.str("color or spacing: layers with literal values of that kind", { enum: ["color", "spacing"] }), page: S.str("Page id"),
      limit: S.num("Most matches (default 100)", { minimum: 1, maximum: 1000 }),
    }, [], async (a) => {
      const [R, A] = await Promise.all([rt(), ops()]);
      return A.search(R.protoTarget(app, ctx).model(), a);
    }, { readOnly: true }),

    tool("proto_screenshot", "Renders a frame or layer to a PNG so you can SEE the design (approximate: the pure layout solver painted with the app's fonts). Default: the selection, else the first frame of the page. compare: an image layer id or media id (the reference from proto_from_screenshot) puts the reference next to the render and reports the mean pixel difference.", {
      id: S.str("Layer id (default: the selection or the first frame)"), scale: S.num("Scale (default 1)", { minimum: 0.05, maximum: 4 }),
      maxSize: S.num("Longest side in px (default 1200)", { minimum: 100, maximum: 2400 }), compare: S.str("Image layer id or media id to compare with"),
    }, [], async (a) => {
      const R = await rt();
      const t = R.protoTarget(app, ctx);
      const m = t.model();
      const id = a.id || t.selection[0] || Object.values(m.nodes).find((n) => n.parent == null && n.page === t.page)?.id;
      if (!id || !m.nodes[id]) throw new Error(a.id ? `There is no layer “${a.id}”. Call proto_describe for the ids.` : "The page is empty; create a frame with proto_create first.");
      return R.renderImage(t, id, { scale: a.scale || 1, maxSize: a.maxSize || 1200, compare: a.compare || null });
    }, { readOnly: true, exclusive: true }),

    tool("proto_new", "Creates a new Proto design and opens it in the Proto Studio: an empty page, one desktop (1440 × 1024) or phone (390 × 844) frame, or a starter template (marketing, mobile, dashboard, design-system, portfolio: see proto_template). Needs the Labs switch Settings ▸ Labs ▸ Proto Studio.", {
      starter: S.str("blank (default), desktop, phone or a template id", { enum: ["blank", "desktop", "phone", ...TEMPLATE_IDS] }), title: S.str("Design name"),
    }, [], async (a) => {
      if (!app.prefs?.labsProto) throw new Error("Proto Studio is a Labs preview. Ask the user to turn it on under Settings ▸ Labs ▸ Proto Studio.");
      if (TEMPLATE_IDS.includes(a.starter)) {
        const T = await templates();
        const title = a.title || T.TEMPLATES.find((x) => x.id === a.starter)?.label || "Untitled design";
        const doc = await openDesign(app, await T.buildTemplate(a.starter, { title }), title);
        return { ok: true, name: doc.name, template: a.starter, ...(await ops()).describe(doc.office.model, {}) };
      }
      const { newProto } = await import("../../proto/host.js");
      const doc = newProto(app, { starter: a.starter || "blank", title: a.title || "" });
      const A = await ops();
      return { ok: true, name: doc.name, ...A.describe(doc.office.model, {}) };
    }),

    tool("proto_create", "Creates layers from compact nested JSON specs, as one undo step: a whole screen or component at once, with auto layout (flex rows and columns, grids), sizes (px, hug, fill, %), fills, strokes, radius, shadows, text, instances of components and variable bindings ({ \"$var\": \"color/primary\" }). Top-level frames go to the right of the page's frames unless x, y are given; children of flex and grid frames flow in the layout. Returns the ids (refs maps each spec's ref to its id). Build structure with auto layout, not absolute positions.", {
      nodes: ARR("Layer specs. A layer spec is { type, name?, ref?, …fields, children? }; see the tool description of proto_create and the studio guide for the shorthands.", OBJ("Layer spec", { properties: { type: S.str("frame, text, rect, ellipse, line, vector, image, slot, component or instance (aliases: row, column, stack, box, div)") } })),
      parent: S.str("Container layer id (default: the top level of the page)"), page: S.str("Page id (top level; default: the page on screen)"),
      index: S.num("Position among the parent's children (default: last)", { minimum: 0 }), before: S.str("Insert before this sibling id"), after: S.str("Insert after this sibling id"),
      select: S.bool("Select the created top-level layers (default true)"),
    }, ["nodes"], async (a) => {
      const r = await edit(app, "Create layers", async (m, t, A) => {
        const c = A.createOps(m, a.nodes, { parent: a.parent ?? null, page: a.page || t.page, index: a.index, before: a.before, after: a.after });
        return { ops: c.ops, result: { ids: c.ids.slice(0, 200), created: c.ids.length, refs: c.refs, roots: c.ops.filter((o) => o.parent === (a.parent ?? null)).map((o) => o.id) } };
      });
      if (a.select !== false && r.roots?.length) app.protoUI?.select?.(r.roots);
      return r;
    }),

    tool("proto_write_html", "Creates layers from HTML and CSS as one undo step (HTML → design): flex and grid become auto layout, sizes become fixed, hug or fill, text keeps its styled runs, backgrounds, borders, radii and shadows map to fills, strokes and effects, :root custom properties become variables, inline SVG becomes vector layers and data: images become image layers. Scripts never run and nothing remote is loaded. In the app the HTML is rendered in a sandboxed frame at `width` first (exact boxes); elsewhere a static CSS cascade is used (approximate). Write one self-contained snippet with a <style> block; returns the ids and an import report.", {
      html: S.str("HTML with CSS (a <style> block and/or style attributes); a fragment or a whole document"),
      width: S.num("Viewport width to lay the HTML out at (default: the parent's width, else 1280)", { minimum: 100, maximum: 10000 }),
      parent: S.str("Container layer id (default: the top level of the page)"), page: S.str("Page id (top level; default: the page on screen)"),
      x: S.num("Left position on the page (top level; default: right of the page's frames)"), y: S.num("Top position on the page (top level)"),
      select: S.bool("Select the created layers (default true)"),
    }, ["html"], async (a) => {
      const [R, I] = await Promise.all([rt(), import("../../engine/proto/import/index.js")]);
      const target = R.protoTarget(app, ctx);
      const m = target.model();
      if (a.parent && !m.nodes[a.parent]) throw new Error(`There is no layer “${a.parent}”. Call proto_describe for the ids.`);
      const parentNode = a.parent ? m.nodes[a.parent] : null;
      const width = a.width || (parentNode?.w?.mode === "fixed" ? parentNode.w.value : 1280);
      let probe = null;
      if (typeof document !== "undefined") probe = await (await import("../../proto/html-probe.js")).probeHtml(a.html, { width });
      const result = I.importInto(m, { name: "HTML", text: a.html, from: "html", probe, width });
      const page = a.page || parentNode?.page || target.page;
      const flow = !!parentNode && ["flex", "grid"].includes(parentNode.layout?.type);
      let at = null;
      if (!parentNode) {
        if (a.x !== undefined || a.y !== undefined) at = [a.x ?? 0, a.y ?? 0];
        else {
          const tops = Object.values(m.nodes).filter((n) => n.parent == null && n.page === page);
          const right = tops.length ? Math.max(...tops.map((n) => (n.x || 0) + (n.w?.mode === "fixed" ? n.w.value : 0))) + 100 : 0;
          at = [Math.round(right), 0];
        }
      } else if (!flow) at = [a.x ?? 0, a.y ?? 0];
      const ops = I.applyImport(result, { page, parent: a.parent || null, at, flow });
      const res = target.run(ops, "Write HTML");
      if (a.select !== false && res && result.roots.length) app.protoUI?.select?.(result.roots);
      return { ok: true, changed: !!res, roots: result.roots, created: ops.filter((o) => o.op === "node.create").length, exact: !!probe, report: result.report.toJSON() };
    }),

    tool("proto_update", "Changes fields of layers as one undo step. A page id takes set: { name?, background? } with a color or \"transparent\" (a really transparent canvas, kept in PNG, WebP, SVG and HTML exports). set takes the proto_create shorthands (w, h, layout, gap, pad, align, justify, fill, stroke, radius, shadow, text, size, weight, color, name, tag, opacity, visible…) and dotted paths (\"layout.gap\", \"text.style.size\", \"fills.0.color\"); layout keys merge into the existing layout. unset removes fields; bind maps field paths to variable names (null unbinds and keeps the value).", {
      updates: ARR("One entry per layer", OBJ("{ id, set?, unset?, bind? }", { properties: { id: ID(), set: OBJ("Fields to set"), unset: ARR("Fields to remove", { type: "string" }), bind: OBJ("Field path → variable name or id, or null") }, required: ["id"] })),
    }, ["updates"], (a) => edit(app, "Update layers", async (m, t, A) => ({ ops: A.updateOps(m, a.updates), result: { ids: a.updates.map((u) => u.id) } }))),

    tool("proto_move", "Moves layers into another container or page, reorders them (index, before, after) or wraps siblings in a new auto layout frame (wrap: flex guesses direction, order and gap from their positions; grid; none).", {
      ids: IDS(), parent: S.str("New container id; empty string for the top level"), page: S.str("Page id (top level)"),
      index: S.num("Position among the new siblings", { minimum: 0 }), before: S.str("Place before this sibling id"), after: S.str("Place after this sibling id"),
      wrap: S.str("Wrap the layers in a new frame instead of moving them", { enum: ["flex", "grid", "none"] }), name: S.str("Name of the wrapping frame"),
    }, ["ids"], (a) => edit(app, a.wrap ? "Wrap layers" : "Move layers", async (m, t) => {
      for (const id of a.ids) if (!m.nodes[id]) throw new Error(`There is no layer “${id}”. Call proto_describe for the ids.`);
      if (a.wrap) return { ops: [{ op: "node.wrap", ids: a.ids, layout: a.wrap, ...(a.name ? { fields: { name: a.name } } : {}) }], label: "Wrap layers", result: { ids: a.ids } };
      const parent = a.parent === undefined ? m.nodes[a.ids[0]].parent : a.parent || null;
      const pos = { ...(a.index !== undefined ? { index: a.index } : {}), ...(a.before ? { before: a.before } : {}), ...(a.after ? { after: a.after } : {}) };
      return { ops: [{ op: "node.move", ids: a.ids, parent, ...(parent == null ? { page: a.page || m.nodes[a.ids[0]].page || t.page } : {}), ...pos }], result: { ids: a.ids } };
    })),

    tool("proto_vector", "Vector operations on layers, one undo step per call. actions: boolean (ids of sibling rect, ellipse, vector, shape or boolean layers + bool: union, subtract (the bottom-most layer minus the others), intersect, exclude → a live boolean group; with one boolean group: changes its operation), flatten (ids → one vector with their outlines), outline_stroke (ids: strokes become filled vectors), network (id: the vector network { pts: [{ x, y, r = corner radius, m = mirror|angle|none, cap = arrowhead }], segs: [{ a, b, ta, tb = Bézier handles relative to points a and b }], regions: [{ loops: [[segment indices]] }] }; pass net to replace it; rectangles, ellipses, lines and shapes are converted), shape (id of a shape layer + shape: parameters to change, e.g. { points: 7, ratio: 0.5 }), offset (id + distance in px, negative = inwards), simplify (id + tolerance in px).", {
      action: S.str("What to do", { enum: ["boolean", "flatten", "outline_stroke", "network", "shape", "offset", "simplify"] }),
      ids: IDS("Layer ids (boolean, flatten, outline_stroke)"), id: S.str("Layer id (network, shape, offset, simplify)"),
      bool: S.str("Boolean operation", { enum: ["union", "subtract", "intersect", "exclude"] }),
      net: OBJ("New vector network (network); coordinates in the layer's box"), shape: OBJ("Shape parameters (shape)"),
      distance: S.num("Offset in px"), tolerance: S.num("Largest deviation in px (default 1)", { minimum: 0.01, maximum: 100 }),
    }, ["action"], async (a) => {
      const V = await import("../../proto/tools/vector.js");
      let read = null;
      const out = await edit(app, "Vector", async (m) => {
        const need = (id) => m.nodes[id] || (() => { throw new Error(`There is no layer “${id}”. Call proto_describe for the ids.`); })();
        const ids = a.ids || (a.id ? [a.id] : []);
        if (!ids.length) throw new Error(`action ${a.action} needs ${["boolean", "flatten", "outline_stroke"].includes(a.action) ? "ids" : "id"}.`);
        ids.forEach(need);
        const id = a.id || ids[0];
        const one = (op, label, why, result) => {
          if (!op) throw new Error(why);
          return { ops: [op], label, ...(result ? { result } : {}) };
        };
        switch (a.action) {
          case "boolean":
            return one(V.booleanOp(m, ids, a.bool || "union"), "Boolean group", "A boolean group needs at least two rect, ellipse, vector, shape or boolean layers with the same parent (or one boolean group and another operation).");
          case "flatten":
            return one(V.flattenOp(m, ids), "Flatten", "Nothing to flatten: pass sibling shapes.");
          case "outline_stroke":
            return one(V.outlineStrokeOp(m, ids), "Outline stroke", "None of these layers has a visible stroke with a plain color.");
          case "shape": {
            if (!need(id).shape) throw new Error(`“${id}” is not a shape layer.`);
            const { normShape } = await import("../../engine/vector/shapes.js");
            return one({ op: "node.update", id, set: { shape: normShape({ ...need(id).shape, ...a.shape, kind: need(id).shape.kind }) } }, "Edit shape", "", { ids: [id] });
          }
          case "network": {
            if (!a.net) {
              read = V.editNet(m, id);
              if (!read) throw new Error(`“${id}” has no outline.`);
              return { ops: [], result: { ids: [id], net: read } };
            }
            if (!V.canEdit(need(id))) throw new Error(`“${id}” cannot hold a vector network.`);
            const conv = V.toVectorOp(m, id);
            return { ops: [...(conv ? [conv] : []), V.netUpdate(m, id, a.net)], label: "Edit path", result: { ids: [id] } };
          }
          case "offset":
            return one(await V.pathFnOp(m, [id], "offset", { distance: a.distance ?? 8 }), "Offset path", "Nothing is left of this path at that distance, or the layer has no outline.");
          default:
            return one(await V.pathFnOp(m, [id], "simplify", { tolerance: a.tolerance ?? 1 }), "Simplify path", "The layer has no outline.");
        }
      });
      return out;
    }),

    tool("proto_delete", "Deletes layers with everything inside them (one undo step). A component that instances still use cannot be deleted; detach or delete the instances first.", { ids: IDS() }, ["ids"], (a) =>
      edit(app, "Delete layers", async (m) => {
        for (const id of a.ids) if (!m.nodes[id]) throw new Error(`There is no layer “${id}”. Call proto_describe for the ids.`);
        return { ops: [{ op: "node.delete", ids: a.ids }], result: { deleted: a.ids } };
      })),

    tool("proto_duplicate", "Duplicates layers right after themselves (absolute layers move by offset). count makes several copies; returns the new ids.", {
      ids: IDS(), offset: ARR("[dx, dy] for absolute layers (default [16, 16]; flowing layers just follow)", { type: "number" }), count: S.num("Copies (default 1)", { minimum: 1, maximum: 50 }),
    }, ["ids"], async (a) => {
      const R = await rt();
      const t = R.protoTarget(app, ctx);
      for (const id of a.ids) if (!t.model().nodes[id]) throw new Error(`There is no layer “${id}”. Call proto_describe for the ids.`);
      const n = a.count || 1;
      const copies = Array.from({ length: n }, () => ({ op: "node.duplicate", ids: a.ids, ...(a.offset ? { offset: a.offset } : {}) }));
      const res = t.run(copies, "Duplicate layers");
      return { ok: true, ids: res?.ids || [] };
    }),

    tool("proto_component", "Components, variants and instances, one undo step per call. actions: create (ids → a component; a frame becomes one in place), combine (components → a set; names like \"size=md, state=hover\" become variant properties), addVariant (set, from?, variant), defineProp (id, name, def: { type: text|bool|number|swap|slot|variant, default, options? }), renameProp (id, name, to), deleteProp (id, name), bindProp (id = component, layer, field such as text or visible, prop), instance (of, parent?, page?, index?, variant?, props?, fields?), set (id, variant?, props?), swap (id, of), override (id, path \"n31/n22\" of source ids inside the instance, fields, unset?), reset (id, paths?, resetProps?), detach (ids).", {
      action: S.str("What to do", { enum: ["create", "combine", "addVariant", "defineProp", "renameProp", "deleteProp", "bindProp", "instance", "set", "swap", "override", "reset", "detach"] }),
      ids: IDS("Layer ids (create, combine, detach)"), id: S.str("Component, set or instance id"), name: S.str("Component or property name"),
      to: S.str("New property name (renameProp)"), of: S.str("Component name or id (instance, swap)"), set: S.str("Component set id (addVariant)"),
      from: S.str("Variant to copy (addVariant)"), variant: OBJ("Variant values { axis: option }"), props: OBJ("Property values { name: value }"),
      def: OBJ("Property definition { type, default?, options?, preferred? }"), layer: S.str("Layer id inside the component (bindProp)"),
      field: S.str("Field of that layer: text, visible, of, opacity… (bindProp)"), prop: S.str("Property name, or empty to unbind (bindProp)"),
      path: S.str("Source-id path inside the instance (override), e.g. n31/n22"), fields: OBJ("Fields: of the new instance (instance) or the overridden layer (override; shorthands work)"),
      unset: ARR("Override fields to remove", { type: "string" }), paths: ARR("Override paths to reset (default all)", { type: "string" }), resetProps: S.bool("Also reset property values (reset)"),
      parent: S.str("Container for a new instance"), page: S.str("Page for a new top-level instance"), index: S.num("Position among the siblings", { minimum: 0 }),
    }, ["action"], (a) => edit(app, `Component: ${a.action}`, async (m, t, A) => {
      const N = A.names(m);
      const need = (k) => {
        if (a[k] == null || a[k] === "") throw new Error(`action ${a.action} needs ${k}.`);
        return a[k];
      };
      const shortFields = (type) => (a.fields ? A.fieldsOf(m, { type, ...a.fields }, { type }) : undefined);
      let op;
      switch (a.action) {
        case "create": op = { op: "component.create", ids: need("ids"), ...(a.name ? { name: a.name } : {}) }; break;
        case "combine": op = { op: "component.combine", ids: need("ids"), ...(a.name ? { name: a.name } : {}) }; break;
        case "addVariant": op = { op: "component.addVariant", set: N.component(need("set")), ...(a.from ? { from: N.component(a.from) } : {}), ...(a.variant ? { variant: a.variant } : {}), ...(a.name ? { name: a.name } : {}) }; break;
        case "defineProp": op = { op: "prop.define", id: N.component(need("id")), name: need("name"), def: need("def") }; break;
        case "renameProp": op = { op: "prop.rename", id: N.component(need("id")), name: need("name"), to: need("to") }; break;
        case "deleteProp": op = { op: "prop.delete", id: N.component(need("id")), name: need("name") }; break;
        case "bindProp": op = { op: "prop.bind", id: N.component(need("id")), layer: need("layer"), field: need("field"), prop: a.prop || null }; break;
        case "instance": {
          const parent = a.parent || null;
          const page = parent ? m.nodes[parent]?.page : a.page || t.page;
          const c = A.createOps(m, [{ type: "instance", of: need("of"), ...(a.variant ? { variant: a.variant } : {}), ...(a.props ? { props: a.props } : {}), ...(a.fields || {}) }], { parent, page, index: a.index });
          return { ops: c.ops, result: { ids: c.ids } };
        }
        case "set": op = { op: "instance.set", id: need("id"), ...(a.variant ? { variant: a.variant } : {}), ...(a.props ? { props: a.props } : {}) }; break;
        case "swap": op = { op: "instance.swap", id: need("id"), of: N.component(need("of")) }; break;
        case "override": op = { op: "instance.override", id: need("id"), path: need("path"), set: shortFields(m.nodes[String(a.path).split("/").pop()]?.type || "frame") || {}, ...(a.unset ? { unset: a.unset } : {}) }; break;
        case "reset": op = { op: "instance.reset", id: need("id"), ...(a.paths ? { paths: a.paths } : {}), ...(a.resetProps ? { props: true } : {}) }; break;
        case "detach": op = { op: "instance.detach", ids: need("ids") }; break;
        default: throw new Error(`Unknown action “${a.action}”.`);
      }
      return { ops: [op], result: {} };
    })),

    tool("proto_variables", "Variables (design tokens) and modes, one undo step per call. actions: collection (name, modes: [\"Light\", \"Dark\"], extends?), mode (coll, name, from?), renameMode (coll, mode, name), deleteMode (coll, mode), create (coll, items: [{ name, type: color|number|string|bool, value? | values: { modeName: value }, scopes?, alias? }]), set (items: [{ name, value? | values? | alias? }]), delete (names, detach?), bind (id = layer, path such as fills.0.color or layout.gap, var: name or null), setMode (id = layer or page, coll, mode: name or null). Names may contain slashes for groups (color/bg/surface).", {
      action: S.str("What to do", { enum: ["collection", "deleteCollection", "mode", "renameMode", "deleteMode", "create", "set", "delete", "bind", "setMode"] }),
      name: S.str("Collection or mode name"), coll: S.str("Collection name or id"), mode: S.str("Mode name or id"), from: S.str("Mode to copy values from (mode)"),
      modes: ARR("Mode names of a new collection", { type: "string" }), extends: S.str("Base collection of an extending collection (brands)"),
      items: ARR("Variables to create or change", OBJ("{ name, type?, value?, values?, alias?, scopes?, description? }", { properties: { name: S.str("Variable name") }, required: ["name"] })),
      names: ARR("Variable names or ids (delete)", { type: "string" }), detach: S.bool("Replace bindings by their values instead of refusing (delete)"),
      id: S.str("Layer id (bind, setMode) or page id (setMode)"), path: S.str("Field path (bind)"), var: S.str("Variable name or id; empty to unbind (bind)"), force: S.bool("Bind outside the variable's scopes"),
    }, ["action"], (a) => edit(app, `Variables: ${a.action}`, async (m, t, A) => {
      const { newId } = await import("../../engine/proto/ids.js");
      const N = A.names(m);
      const out = [];
      // variables created earlier in this call can be aliased by name
      const local = new Map();
      const localType = new Map();
      const varId = (name) => local.get(name) ?? N.variable(name);
      const valueOf = (v, type) => (type === "color" && typeof v === "string" ? A.hexColor(v) : v);
      const modeValues = (coll, it, type) => {
        if (it.alias) return Object.fromEntries((m.vars.collections[coll]?.modes || []).map((md) => [md.id, { $var: varId(it.alias) }]));
        if (!it.values) return undefined;
        return Object.fromEntries(Object.entries(it.values).map(([k, v]) => [N.mode(coll, k), isObjLike(v) && v.$var ? { $var: varId(v.$var) } : valueOf(v, type)]));
      };
      switch (a.action) {
        case "collection":
          out.push({ op: "collection.create", name: a.name || "Tokens", ...(a.extends ? { extends: N.collection(a.extends) } : { modes: (a.modes?.length ? a.modes : ["Default"]).map((x) => ({ name: x })) }) });
          break;
        case "deleteCollection": out.push({ op: "collection.delete", id: N.collection(a.coll || a.name), ...(a.detach ? { detach: true } : {}) }); break;
        case "mode": {
          const coll = N.collection(a.coll);
          out.push({ op: "mode.create", coll, name: a.name || "Mode", ...(a.from ? { from: N.mode(coll, a.from) } : {}) });
          break;
        }
        case "renameMode": {
          const coll = N.collection(a.coll);
          out.push({ op: "mode.update", coll, id: N.mode(coll, a.mode), name: a.name });
          break;
        }
        case "deleteMode": {
          const coll = N.collection(a.coll);
          out.push({ op: "mode.delete", coll, id: N.mode(coll, a.mode) });
          break;
        }
        case "create": {
          const coll = N.collection(a.coll);
          for (const it of a.items || []) {
            const aliased = it.alias ? varId(it.alias) : null;
            const type = it.type || (aliased ? localType.get(aliased) || m.vars?.items?.[aliased]?.type : null) || (typeof it.value === "number" ? "number" : typeof it.value === "boolean" ? "bool" : /^#|^rgb/.test(String(it.value ?? Object.values(it.values || {})[0] ?? "")) ? "color" : "string");
            const values = modeValues(coll, it, type);
            const id = newId("v", (x) => !!m.vars?.items?.[x] || [...local.values()].includes(x));
            local.set(it.name, id);
            localType.set(id, type);
            out.push({ op: "var.create", id, coll, name: it.name, type, ...(values ? { values } : {}), ...(it.value !== undefined ? { value: valueOf(it.value, type) } : {}), ...(it.scopes ? { scopes: it.scopes } : {}), ...(it.description ? { description: it.description } : {}) });
          }
          if (!out.length) throw new Error("Pass items to create.");
          break;
        }
        case "set":
          for (const it of a.items || []) {
            const id = N.variable(it.name);
            const item = m.vars.items[id];
            const set = {};
            if (it.value !== undefined) for (const md of m.vars.collections[item.coll]?.modes || []) set[`values.${md.id}`] = valueOf(it.value, item.type);
            for (const [k, v] of Object.entries(modeValues(item.coll, it, item.type) || {})) set[`values.${k}`] = v;
            if (it.newName) set.name = it.newName;
            if (it.scopes) set.scopes = it.scopes;
            if (it.description !== undefined) set.description = it.description;
            out.push({ op: "var.update", id, set });
          }
          break;
        case "delete": out.push({ op: "var.delete", ids: (a.names || []).map((x) => N.variable(x)), ...(a.detach ? { detach: true } : {}) }); break;
        case "bind": {
          if (!m.nodes[a.id]) throw new Error(`There is no layer “${a.id}”.`);
          out.push({ op: "node.bind", id: a.id, path: a.path, var: a.var ? N.variable(a.var) : null, ...(a.force ? { force: true } : {}) });
          break;
        }
        case "setMode": {
          const coll = N.collection(a.coll);
          const mode = a.mode ? N.mode(coll, a.mode) : null;
          if (m.pages[a.id]) out.push({ op: "page.update", id: a.id, ...(mode ? { set: { [`modes.${coll}`]: mode } } : { unset: [`modes.${coll}`] }) });
          else if (m.nodes[a.id]) out.push({ op: "node.update", id: a.id, ...(mode ? { set: { [`modes.${coll}`]: mode } } : { unset: [`modes.${coll}`] }) });
          else throw new Error(`There is no layer or page “${a.id}”.`);
          break;
        }
        default: throw new Error(`Unknown action “${a.action}”.`);
      }
      return { ops: out, result: {} };
    })),

    tool("proto_styles", "Shared styles (text, effect, fill, grid), one undo step per call. actions: create (name, kind, value | from = a layer whose values become the style and use it), update (style, value?, newName?), delete (style, detach?), apply (ids, slot: text|effect|fill|stroke|grid, style: name or empty to remove), detach (ids, slot?: bake the values into the layers).", {
      action: S.str("What to do", { enum: ["create", "update", "delete", "apply", "detach"] }),
      name: S.str("Style name (create)"), kind: S.str("Style kind (create)", { enum: ["text", "effect", "fill", "grid"] }),
      value: { description: "Style value: text { font, size, weight, lineHeight, tracking, color… }, effect [shadows], fill [fills], grid { cols, rows, gap }" },
      from: S.str("Layer id to take the values from (create)"), style: S.str("Style name or id"), newName: S.str("New name (update)"),
      ids: IDS("Layer ids (apply, detach)"), slot: S.str("Style slot", { enum: ["text", "effect", "fill", "stroke", "grid"] }), detach: S.bool("Keep the values on the layers that use it (delete)"),
    }, ["action"], (a) => edit(app, `Styles: ${a.action}`, async (m, t, A) => {
      const N = A.names(m);
      let op;
      const val = (v) => (a.kind === "text" && v && typeof v === "object" && !Array.isArray(v) ? { ...v, ...(typeof v.color === "string" ? { color: A.hexColor(v.color) } : {}) } : v);
      switch (a.action) {
        case "create": op = { op: "style.create", name: a.name || "Style", kind: a.kind, ...(a.from ? { from: a.from } : { value: val(a.value) }) }; break;
        case "update": op = { op: "style.update", id: N.style(a.style), set: { ...(a.value !== undefined ? { value: a.value } : {}), ...(a.newName ? { name: a.newName } : {}) } }; break;
        case "delete": op = { op: "style.delete", ids: [N.style(a.style)], ...(a.detach ? { detach: true } : {}) }; break;
        case "apply": op = { op: "style.apply", ids: a.ids, slot: a.slot, style: a.style ? N.style(a.style) : null }; break;
        case "detach": op = { op: "style.detach", ids: a.ids, ...(a.slot ? { slot: a.slot } : {}) }; break;
        default: throw new Error(`Unknown action “${a.action}”.`);
      }
      if (!op.kind && a.action === "create") throw new Error("create needs kind.");
      return { ops: [op], result: {} };
    })),

    tool("proto_tokens", "Design tokens in and out. export: the design's variables and styles as DTCG JSON (modes in $extensions), CSS custom properties, Tailwind v4 @theme or Swift. import: DTCG JSON (an object or JSON text, for example from local_read_file) into variables and styles as one undo step; returns a report of what was converted or skipped.", {
      action: S.str("export or import", { enum: ["export", "import"] }), format: S.str("Export format (default dtcg)", { enum: ["dtcg", "css", "tailwind", "swift"] }),
      tokens: { description: "DTCG tokens to import: a JSON object or JSON text" }, collection: S.str("Collection to import into (default Tokens)"), mode: S.str("Mode name the imported values belong to"),
    }, ["action"], async (a) => {
      if (a.action === "export") {
        const [R, T] = await Promise.all([rt(), import("../../engine/proto/tokens.js")]);
        const m = R.protoTarget(app, ctx).model();
        const f = a.format || "dtcg";
        const out = f === "css" ? T.tokensCss(m) : f === "tailwind" ? T.tokensTailwind(m) : f === "swift" ? T.tokensSwift(m) : T.exportTokens(m);
        return { format: f, tokens: out };
      }
      let json = a.tokens;
      if (typeof json === "string") {
        try {
          json = JSON.parse(json);
        } catch (e) {
          throw new Error(`tokens is not valid JSON: ${e.message}`);
        }
      }
      if (!json || typeof json !== "object") throw new Error("Pass tokens (DTCG JSON).");
      return edit(app, "Import tokens", async () => ({ ops: [{ op: "tokens.import", tokens: json, ...(a.collection ? { collection: a.collection } : {}), ...(a.mode ? { mode: a.mode } : {}) }], result: {} }));
    }),

    tool("proto_to_code", "Exports layers as code, the way the Code panel and `ofini proto export` do: html (HTML + CSS), react (React with CSS Modules), react-tailwind (React with Tailwind v4), tailwind (HTML with Tailwind classes), swiftui, or prototype-html (one self-contained offline HTML file, prototype.html, that plays the prototype: frames, interactions, overlays, variables and transitions; ids[0] is its start frame, else the page's first flow). Components become reusable components with variant and property props, variables become CSS custom properties or theme tokens, images are listed as assets. Default: the selection, else the page on screen. Returns the files (text) and notes about what the format cannot express; use file to read one file in full.", {
      format: S.str("Code format (default html)", { enum: ["html", "react", "react-tailwind", "tailwind", "swiftui", "prototype-html"] }), ids: IDS("Layers or components to export (default: the selection, else the page)"),
      page: S.str("Page id (instead of ids)"), file: S.str("Only this file (a path from an earlier call)"), js: S.bool("React: JavaScript instead of TypeScript"),
      maxChars: S.num("Most characters of code returned (default 40000)", { minimum: 1000, maximum: 400000 }),
    }, [], async (a) => {
      const [R, C] = await Promise.all([rt(), import("../../engine/proto/codegen/index.js")]);
      const t = R.protoTarget(app, ctx);
      const m = t.model();
      const ids = a.ids?.length ? a.ids : a.page ? null : t.selection.length ? t.selection : null;
      const missing = (ids || []).filter((id) => !m.nodes[id]);
      if (missing.length) throw new Error(`There is no layer ${missing.map((x) => `“${x}”`).join(", ")}. Call proto_describe for the ids.`);
      const res = await C.exportCode(m, { format: a.format || "html", ids, page: ids ? null : a.page || t.page, ts: !a.js });
      const max = a.maxChars || 40000;
      const text = res.files.filter((f) => typeof f.text === "string" && (!a.file || f.path === a.file));
      if (a.file && !text.length) throw new Error(`No file “${a.file}” in this export. Files: ${res.files.map((f) => f.path).join(", ")}`);
      let used = 0;
      const files = [];
      for (const f of text) {
        const room = max - used;
        if (room <= 0) {
          files.push({ path: f.path, omitted: true });
          continue;
        }
        files.push(f.text.length > room ? { path: f.path, text: f.text.slice(0, room), truncated: true } : { path: f.path, text: f.text });
        used += Math.min(room, f.text.length);
      }
      return { format: res.format, entry: res.entry, files, assets: res.files.filter((f) => typeof f.text !== "string").map((f) => f.path), notes: res.warnings.slice(0, 50).map((w) => w.message) };
    }, { readOnly: true }),

    tool("proto_code_link", "The link between the active Proto design and a Code studio project (another open document with a website): a shared DTCG tokens file kept in sync both ways (with tokens.css next to it), and the linked layers written as code between guarded markers (code outside the markers is never changed). action status: the link and the state of every generated file; link: link to the open project named `project` (tokensFile, dir, format, ids of the layers to write as code, live, prefer for tokens that differ on both sides); sync: sync tokens and regenerate now (prefer decides conflicts, else they are reported); unlink; refresh_from_code: rebuild one linked HTML screen from its edited code (HTML + CSS format).", {
      action: S.str("What to do", { enum: ["status", "link", "sync", "unlink", "refresh_from_code"] }),
      project: S.str("link: the name of the open Code studio document"), tokensFile: S.str("link: project path of the DTCG file (default tokens/tokens.json; empty: no tokens sync)"),
      dir: S.str("link: folder for generated code (default proto)"), format: S.str("link: code format (default html)", { enum: ["html", "react", "react-tailwind", "tailwind", "swiftui"] }),
      ids: ARR("link: layers to write as code (default: the selection, else every top-level frame and component)", { type: "string" }), live: S.bool("link: regenerate after every design change (default true)"),
      prefer: S.str("link, sync: which side wins a token changed on both sides", { enum: ["design", "file"] }), id: ID("refresh_from_code: the linked screen"),
    }, ["action"], async (a) => {
      const [R, C] = await Promise.all([rt(), import("../../proto/code-link.js")]);
      const target = R.protoTarget(app);
      const ctl = C.linkFor(app, target.doc);
      const report = () => {
        const l = ctl.link;
        if (!l) return { linked: false };
        const st = ctl.status;
        return { linked: true, project: l.project.name, open: !!ctl.project(), tokensFile: l.tokensFile || null, dir: l.dir, format: l.format, live: l.live, layers: l.ids, tokens: { state: st.tokens.state, conflicts: (st.tokens.conflicts || []).map((c) => c.path), message: st.tokens.message }, files: st.files.map((f) => ({ path: f.path, status: f.status })), message: st.message || undefined };
      };
      if (a.action === "status") return report();
      if (a.action === "link") {
        const pdoc = app.docs.find((d) => d.web && d.name === a.project) || (!a.project && app.docs.filter((d) => d.web).length === 1 ? app.docs.find((d) => d.web) : null);
        if (!pdoc) throw new Error(`No open Code studio project${a.project ? ` named “${a.project}”` : ""}. Open documents with a website: ${app.docs.filter((d) => d.web).map((d) => `“${d.name}”`).join(", ") || "none"}.`);
        const m = target.model();
        const ids = a.ids?.length ? a.ids : target.selection.length ? target.selection : Object.values(m.nodes).filter((n) => n.parent == null && ["frame", "component", "set"].includes(n.type)).map((n) => n.id);
        const missing = ids.filter((id) => !m.nodes[id]);
        if (missing.length) throw new Error(`There is no layer ${missing.map((x) => `“${x}”`).join(", ")}.`);
        await ctl.connect({ project: pdoc, tokensFile: a.tokensFile ?? "tokens/tokens.json", dir: a.dir ?? "proto", format: a.format || "html", live: a.live !== false, css: true, ids, prefer: a.prefer || "design", by: String(app.agent?.chat || "").replace(/^mcp:/, "") });
        return report();
      }
      if (!ctl.link) throw new Error("The design is not linked to a Code project; use action link first.");
      const linked = ctl.project(); // the controller sees every document, the tool only those of its caller
      if (a.action !== "unlink" && !(linked && app.docs.includes(linked))) throw new Error(`The linked project “${ctl.link.project.name}” is not open, or you may not use it.`);
      if (a.action === "unlink") {
        ctl.unlink();
        return report();
      }
      if (a.action === "sync") {
        await ctl.syncNow({ prefer: a.prefer || null });
        return report();
      }
      if (!a.id) throw new Error("refresh_from_code needs the id of a linked screen.");
      const rep = await ctl.refreshFromCode(a.id);
      return { ...report(), import: rep?.toJSON?.() };
    }),

    tool("proto_lint", "Checks the design: text contrast (WCAG), touch targets, colors and spacing that equal a variable but are not bound, spacing off the 4 px grid, local values that equal a style, overrides of layers a component no longer has, frames named like a component (detached copies), empty frames, default layer names, cut-off or clipped text, unused variables and styles. Each issue has an id, a severity, the layer and, where it can be repaired mechanically, a fix (apply with proto_fix).", {
      ids: IDS("Only these layers and their contents"), page: S.str("Only this page (default: every page)"),
      rules: ARR("Only these rules", { type: "string", enum: ["contrast", "touch-target", "unbound-color", "unbound-spacing", "off-grid", "detached-style", "inactive-override", "detached-instance", "empty-frame", "naming", "overflow-text", "unused-token", "license-credit"] }),
      severity: S.str("Lowest severity to list (default info)", { enum: ["error", "warning", "info"] }), limit: S.num("Most issues listed (default 100)", { minimum: 1, maximum: 2000 }),
    }, [], async (a) => {
      const [R, L] = await Promise.all([rt(), lintMod()]);
      const m = R.protoTarget(app, ctx).model();
      const r = L.lint(m, { ids: a.ids, page: a.page, rules: a.rules, measurer: await measurer() });
      const rank = { error: 0, warning: 1, info: 2 };
      const list = r.issues.filter((i) => rank[i.severity] <= rank[a.severity || "info"]).sort((x, y) => rank[x.severity] - rank[y.severity]);
      const lim = a.limit || 100;
      return { counts: r.counts, approximate: true, issues: list.slice(0, lim).map((i) => ({ id: i.id, severity: i.severity, layer: i.node, message: i.message, ...(i.fix ? { fix: `${i.fix.label}${i.fix.safe ? "" : " (only when named)"}` } : {}) })), ...(list.length > lim ? { more: list.length - lim } : {}) };
    }, { readOnly: true }),

    tool("proto_fix", "Applies lint fixes as one undo step: the issues named by id (from proto_lint), or every safe fix of some rules or of the whole design. Fixes that change structure or delete tokens (replace a detached copy with an instance, delete unused variables) run only when their issue id is named. Returns what was fixed and the new counts.", {
      issues: ARR("Issue ids from proto_lint", { type: "string" }), rules: ARR("Fix every safe issue of these rules", { type: "string" }),
      ids: IDS("Only issues of these layers and their contents"), page: S.str("Only this page"),
    }, [], (a) => edit(app, "Fix design issues", async (m) => {
      const L = await lintMod();
      const mm = await measurer();
      const r = L.lint(m, { ids: a.ids, page: a.page, measurer: mm });
      const known = new Set(r.issues.map((i) => i.id));
      const missing = (a.issues || []).filter((x) => !known.has(x));
      if (missing.length) throw new Error(`Unknown or already fixed issue ids: ${missing.slice(0, 10).join(", ")}. Run proto_lint again.`);
      const list = L.fixOps(r.issues, { ids: a.issues?.length ? a.issues : null, rules: a.rules?.length ? a.rules : null });
      const fixed = r.issues.filter((i) => i.fix && (a.issues?.length ? a.issues.includes(i.id) : (!a.rules?.length || a.rules.includes(i.rule)) && i.fix.safe)).map((i) => `${i.id}: ${i.fix.label}`);
      return { ops: list, result: { fixed } };
    })),

    tool("proto_responsive", "Lays a frame out at several widths (default: the design's breakpoints and the frame's own width) and reports layers that overflow the frame horizontally and text that is cut off. Use it after building a screen with fill and hug sizes.", {
      id: ID("Frame id"), widths: ARR("Widths in px", { type: "number" }),
    }, ["id"], async (a) => {
      const [R, A] = await Promise.all([rt(), ops()]);
      return { approximate: true, widths: A.responsive(R.protoTarget(app, ctx).model(), a.id, { widths: a.widths, measurer: await measurer() }) };
    }, { readOnly: true }),

    tool("proto_content", "Fills text layers with realistic content as one undo step: the given text layers and the text inside given frames, with values (in order, for example a sheet range read with sheet_read_range) or generated data of a kind (auto guesses per layer: name, email, price, date, time, city, company, title, sentence, number, percent, phone, url, username).", {
      ids: IDS("Text layers or frames"), kind: S.str("Kind of content (default auto)"), values: ARR("Texts in layer order", { type: "string" }), seed: S.num("Different seed, different picks", { minimum: 0 }),
    }, ["ids"], (a) => edit(app, "Fill content", async (m, t, A) => {
      const c = A.contentOps(m, a.ids, { kind: a.kind || "auto", values: a.values || null, seed: a.seed || 0 });
      return { ops: c.ops, result: { filled: c.filled.slice(0, 100) } };
    })),

    tool("proto_rename", "Gives layers semantic names (from their text and structure) and HTML tags (button, nav, header, h1, p, img…) for better code export; default names only unless force. One undo step; returns the changes.", {
      ids: IDS("Layers (default: every top-level layer of the page)"), deep: S.bool("Include their contents (default true)"), tags: S.bool("Also set tags (default true)"), force: S.bool("Rename layers that already have a name"),
    }, [], (a) => edit(app, "Rename layers", async (m, t, A) => {
      const ids = a.ids?.length ? a.ids : Object.values(m.nodes).filter((n) => n.parent == null && n.page === t.page).map((n) => n.id);
      const r = A.renameOps(m, ids, { deep: a.deep !== false, tags: a.tags !== false, force: !!a.force });
      return { ops: r.ops, result: { changes: r.changes.slice(0, 200) } };
    })),

    tool("proto_from_screenshot", "Starts rebuilding a screenshot or picture attached in this chat as an editable design: places it as a locked, half-transparent reference layer, adds a frame of the same size next to it to build into, and returns its dominant colors and recognized text (local text recognition engine where installed) as hints. In the app it also segments the picture into horizontal bands and blocks (text, boxes and buttons, images) and returns a suggested auto layout skeleton (a proto_create spec: one row per band, rough sizes, colors and placeholder texts) to refine; build: true creates that skeleton inside the frame right away. Then refine with proto_create / proto_update and compare with proto_screenshot compare=<reference id>. One undo step.", {
      attachment: S.str("Name of an attached image (default: the only one)"), index: S.num("Number of the attachment (1 = first)", { minimum: 1 }),
      width: S.num("Design width of the frame in px (for example 390 for a 3x phone screenshot); default: the image width", { minimum: 16, maximum: 10000 }),
      frame: S.bool("Also create the frame to build into (default true)"),
      skeleton: S.bool("Return the suggested auto layout skeleton (default true; needs the app window)"),
      build: S.bool("Create the skeleton inside the frame (default false)"),
    }, [], async (a) => {
      const list = ctx.attachments?.() || [];
      const imgs = list.filter((f) => /^image\/(png|jpeg|gif|webp|avif)/.test(f.type || "") || /\.(png|jpe?g|gif|webp|avif)$/i.test(f.name || ""));
      if (!imgs.length) throw new Error("No image is attached in this chat. Ask the user to attach the screenshot with the paperclip button.");
      const f = a.index ? list[a.index - 1] : a.attachment ? imgs.find((x) => x.name === a.attachment) || imgs.find((x) => x.name.toLowerCase().includes(String(a.attachment).toLowerCase())) : imgs.length === 1 ? imgs[0] : null;
      if (!f) throw new Error(`Several images are attached: ${imgs.map((x) => x.name).join(", ")}. Pass attachment.`);
      const R = await rt();
      const img = await R.readImage(f);
      if (!img.w || !img.h) throw new Error(`“${img.name}” is not a PNG, JPEG or GIF image this tool can read.`);
      const k = a.width ? a.width / img.w : 1;
      const W = Math.round(img.w * k);
      const H = Math.round(img.h * k);
      const hints = await R.imageHints(img.bytes, img.mime);
      let sk = null;
      let skNote = null;
      if (a.skeleton !== false || a.build) {
        const px = await readPixels(img.bytes, img.mime);
        if (px) {
          const D = await design();
          sk = D.skeleton(D.segment(px.data, px.w, px.h), { width: W, ocrLines: typeof hints.text === "string" ? hints.text.split(/\n+/) : null });
        } else skNote = "The skeleton needs the app window (pixels are read there); build the structure from the image yourself.";
      }
      const build = !!a.build && !!sk && a.frame !== false;
      const r = await edit(app, "Reference from screenshot", async (m, t, A) => {
        const { newId } = await import("../../engine/proto/ids.js");
        const mediaId = newId("m", m.media || {});
        const page = t.page;
        const specs = [{ type: "image", name: `Reference: ${img.name}`.slice(0, 120), w: W, h: H, locked: true, opacity: 0.5, alt: "Reference screenshot", fills: [{ type: "image", media: mediaId, fit: "fill" }] }];
        if (build) specs.push({ ...sk.spec, w: W, h: H });
        else if (a.frame !== false) specs.push({ type: "frame", name: "Rebuilt screen", w: W, h: H, layout: { type: "flex", dir: "column" }, fill: hints.palette?.[0]?.color || "#ffffff" });
        const c = A.createOps(m, specs, { page });
        return { ops: [{ op: "media.put", id: mediaId, media: { mime: img.mime, name: img.name, w: img.w, h: img.h, bytes: img.bytes } }, ...c.ops], result: { reference: c.ids[0], frame: a.frame !== false ? c.ops.find((o) => o.parent == null && o.id !== c.ids[0])?.id ?? null : null, media: mediaId, size: `${W} × ${H}`, ...(build ? { built: c.ids.length - 1 } : {}) } };
      });
      const skel = sk && !build && a.skeleton !== false ? { skeleton: sk.spec, skeletonNote: `Suggested structure from the picture (${sk.texts} text blocks${sk.fromOcr ? ", texts from text recognition" : ", placeholder texts"}): pass its children to proto_create with parent = the frame id, then correct names, texts, sizes and components.` } : {};
      return { ...r, ...hints, ...skel, ...(build ? { skeletonNote: `The skeleton is built in the frame (${sk.texts} text blocks${sk.fromOcr ? " with recognized text" : " with placeholder texts"}); refine it with proto_update and proto_copy.` } : {}), ...(skNote ? { skeletonNote: skNote } : {}), next: "Look at the attached image, build or refine the screen inside the frame (auto layout, real text, these colors), then proto_screenshot with compare set to the reference id, and correct. Delete the reference layer when done." };
    }),

    tool("proto_design_system", "Creates a design system first, as one undo step: color variables with Light and Dark modes derived from a brand color (color/bg, surface, border, text, text-muted, brand, on-brand, success, warning, danger…), spacing (space/1 … space/24) and radius tokens, text styles (Display, Heading/H1–H4, Body, Label, Caption, Overline), effect styles (Elevation/1–3) and base components with variants and text properties on a Components page: Button (variant primary|secondary|ghost|danger × size md|sm × state), Input, Badge, Checkbox, Switch, Tab, Nav item, Avatar, Card, List item, Stat. Variables, styles and pages that exist by name are reused (their values stay; change them with proto_restyle) and components that exist are kept. Build screens with instances ({ type: \"instance\", of: \"Button\", variant: { variant: \"primary\" }, props: { label: \"Save\" } }) and bindings ({ \"$var\": \"color/brand\" }).", {
      ...SYSTEM_PROPS, page: S.str("Page for the components (default Components)"),
    }, [], (a) => edit(app, "Design system", async (m) => {
      const D = await design();
      return D.designSystemOps(m, a);
    })),

    tool("proto_app", "Generates a whole multi-screen app or site from a brief as ONE undo step: the design system first when the design has no color variables yet (options in system, see proto_design_system), then the screens left to right on a \"Screens\" page (device desktop 1440 × 1024, tablet 834 × 1194, phone 390 × 844, or width and height; spec = the screen frame's fields and its children as proto_create layer specs, with instances of the system's components and $var bindings), then click connections between screens (from = screen name, ref = the ref or name of a layer in it, to = screen name, transition such as \"smart\", \"push\" or { type, dir, dur }) and a flow starting at the first screen. Returns each screen's id and refs. Check with proto_screenshot, then proto_lint, proto_a11y and proto_critique.", {
      screens: ARR("Screens in order", OBJ("{ name, device?, width?, height?, mode?, spec: { layout?, pad?, gap?, fill?, …, children: [layer specs] } }", { properties: { name: S.str("Screen name (unique)"), device: S.str("Device size", { enum: ["desktop", "tablet", "phone"] }), width: S.num("Width in px"), height: { description: "Height in px or \"hug\"" }, mode: S.str("Color mode of the screen, e.g. Dark"), spec: OBJ("The screen frame's fields (layout, pad, gap, fill…) and children (layer specs, see proto_create)") }, required: ["name"] })),
      links: ARR("Click connections", OBJ("{ from: screen, ref: layer ref or name, to: screen, transition?, trigger? }", { properties: { from: S.str("Screen name (or \"Screen/ref\")"), ref: S.str("Ref or name of the layer to click"), to: S.str("Target screen name"), transition: { description: "smart, dissolve, push, slide, moveIn… or { type, dir, dur, ease }" }, trigger: S.str("click (default), hover, press…") }, required: ["from", "to"] })),
      flow: S.str("Flow name (default \"Main flow\" when there are links)"), flowStart: S.str("Screen the flow starts at (default the first)"),
      system: OBJ("Design system options when one is created", { properties: SYSTEM_PROPS }), page: S.str("Page id for the screens (default: a page named Screens, created when missing)"),
    }, ["screens"], async (a) => {
      const r = await edit(app, "Generate app", async (m) => (await design()).appOps(m, a));
      if (r.screens?.length) app.protoUI?.select?.(r.screens.map((s) => s.id));
      return r;
    }),

    tool("proto_restyle", "Rebrands or restyles the design through its tokens as one undo step: brand (a new brand color: color/brand, brand-hover, brand-subtle, brand-text, on-brand and focus are recomputed in light and dark), neutral (recomputes the grays: bg, surface, border, text), font and headingFont (every text style and text layers without a style), radius (radius/sm … xl). brandName instead creates (or updates) a brand collection that extends the color collection and overrides those values, and apply puts it on frames ([\"all\"] = every screen). modes sets the color mode (Light, Dark) of frames or pages. Layers bound to the variables follow; literal colors do not (proto_lint unbound-color, proto_fix).", {
      brand: S.str("New brand color #hex"), neutral: S.str("Neutral grays: slate, zinc, stone, gray, neutral or #hex"), font: S.str("Body font family"), headingFont: S.str("Heading font family"),
      radius: S.num("Base radius in px (radius/md)", { minimum: 0, maximum: 64 }), brandName: S.str("Name of a brand collection to create or update instead of changing the base values"),
      apply: ARR("Frame or page ids that use the brand collection, or [\"all\"]", { type: "string" }), mode: S.str("Mode of the brand on those frames (default Light)"),
      modes: ARR("Color mode per frame or page", OBJ("{ id, mode, collection? }", { properties: { id: S.str("Frame or page id"), mode: S.str("Mode name, e.g. Dark"), collection: S.str("Collection (default the color collection)") }, required: ["id", "mode"] })),
      collection: S.str("Color collection name (default Color)"), texts: S.bool("Also change fonts of text layers without a text style (default true)"),
    }, [], (a) => edit(app, "Restyle", async (m) => (await design()).restyleOps(m, { ...a, apply: a.apply?.includes("all") ? "all" : a.apply }))),

    tool("proto_responsive_variant", "Creates tablet and phone variants of a desktop screen as one undo step: copies with the same name to the right (code export merges same-named screens into one responsive page with media queries), adapted by rules: fixed widths wider than the target become fill, grids lose columns, rows that overflow wrap (similar items) or become columns, large text steps down (to a smaller text style when it uses one), padding and gaps shrink (bound spacing steps down its scale). Returns per variant what changed and what still overflows; fix that with proto_update.", {
      id: ID("Top-level frame id (the desktop screen)"), targets: ARR("Devices (default [\"tablet\", \"phone\"])", { type: "string", enum: ["tablet", "phone"] }), widths: ARR("Widths in px instead of devices", { type: "number" }),
    }, ["id"], async (a) => {
      const mm = await measurer();
      const r = await edit(app, "Responsive variants", async (m) => (await design()).responsiveVariantOps(m, a.id, { targets: a.widths?.length ? a.widths : a.targets?.length ? a.targets : undefined, measurer: mm }));
      return { approximate: true, ...r };
    }),

    tool("proto_extract_components", "Finds repeated structures (frames with the same layers, layout and child structure, two or more times, e.g. cards in a grid or rows of a list) in frames or a page and turns them into components: the first becomes the component in place (its texts become text properties), the others are replaced by instances at the same position with their texts as property values and other differences (fills, images, icons) as overrides. One undo step. dryRun lists the candidates only.", {
      ids: IDS("Frames to look in (default: the page on screen)"), page: S.str("Page id"), dryRun: S.bool("Only list the candidates"),
      candidates: ARR("Candidate numbers to extract (default all)", { type: "number" }), name: S.str("Component name (one candidate)"),
    }, [], async (a) => {
      const D = await design();
      if (a.dryRun) {
        const R = await rt();
        const t = R.protoTarget(app);
        return { candidates: D.findRepeats(t.model(), { ids: a.ids, page: a.ids?.length ? null : a.page || t.page }) };
      }
      return edit(app, "Extract components", async (m, t) => D.extractOps(m, { ids: a.ids, page: a.ids?.length ? null : a.page || t.page, candidates: a.candidates, name: a.name }));
    }),

    tool("proto_a11y", "Accessibility audit of frames or a page, with fixes: text contrast (fix: the passing color variable nearest to the current color, else the same hue darker or lighter), touch targets (minimum 44 px, or 24 px for WCAG 2.2 AA), images without alternative text, icon-only buttons without an accessible name (a11y label from the layer or icon name), heading tags from text styles and the heading outline (one h1, no skipped levels), text under 12 px. Audit only by default; fix: true applies the fixes (all, or the named issues) as one undo step and reports what remains.", {
      ids: IDS("Layers to check (default: the page on screen)"), page: S.str("Page id"), rules: ARR("Only these rules", { type: "string", enum: ["contrast", "touch-target", "alt-text", "icon-button-name", "heading", "small-text"] }),
      minTarget: S.num("Minimum touch target in px: 44 (default) or 24", { enum: [24, 44] }), fix: S.bool("Apply the fixes"), issues: ARR("Fix only these issue ids", { type: "string" }),
    }, [], async (a) => {
      const [R, D] = await Promise.all([rt(), design()]);
      const mm = await measurer();
      const t = R.protoTarget(app);
      const opts = { ids: a.ids, page: a.ids?.length ? null : a.page || t.page, rules: a.rules, minTarget: a.minTarget || 44, measurer: mm };
      const audit = D.a11yAudit(t.model(), opts);
      const list = (r) => r.issues.slice(0, 150).map((i) => ({ id: i.id, severity: i.severity, layer: i.layer, message: i.message, ...(i.fix ? { fix: i.fix.label } : {}) }));
      if (!a.fix) return { approximate: true, counts: audit.counts, issues: list(audit) };
      const known = new Set(audit.issues.map((i) => i.id));
      const missing = (a.issues || []).filter((x) => !known.has(x));
      if (missing.length) throw new Error(`Unknown or already fixed issue ids: ${missing.slice(0, 10).join(", ")}. Run proto_a11y again.`);
      const r = await edit(app, "Fix accessibility", async () => {
        const f = D.a11yFixOps(audit.issues, { ids: a.issues?.length ? a.issues : null });
        return { ops: f.ops, result: { fixed: f.fixed } };
      });
      const after = D.a11yAudit(t.model(), opts);
      return { ...r, counts: after.counts, remaining: list(after) };
    }),

    tool("proto_copy", "Copywriting in the design. action list: every text layer of frames or a page and every text property of instances, with id, path (layer names), role (heading, button, label, input, body, caption), current text and a placeholder flag (lorem ipsum, Text, Button, Title, default values). action set: changes many texts at once as one undo step: texts maps an id from the list (a text layer id, \"<instance id>#<property>\", \"<instance id>/<source id>\" for a text inside an instance, or a name path such as \"Login/Title\") to the new text; the style of the first text run stays.", {
      action: S.str("list or set", { enum: ["list", "set"] }), ids: IDS("Frames or layers (default: the page on screen)"), page: S.str("Page id"),
      texts: OBJ("set: { id or name path: new text }"), placeholdersOnly: S.bool("list: only placeholders"), limit: S.num("list: most entries (default 400)", { minimum: 1, maximum: 2000 }),
    }, ["action"], async (a) => {
      const D = await design();
      if (a.action === "list") {
        const R = await rt();
        const t = R.protoTarget(app);
        const list = D.copyList(t.model(), { ids: a.ids, page: a.ids?.length ? null : a.page || t.page, limit: a.limit || 400 });
        return { texts: a.placeholdersOnly ? list.filter((x) => x.placeholder) : list, placeholders: list.filter((x) => x.placeholder).length };
      }
      return edit(app, "Write copy", async (m) => D.copyOps(m, a.texts));
    }),

    tool("proto_critique", "A design critique package for frames: pictures of them (in the app) and heuristic facts: font sizes, weights and families, distinct colors, literal versus bound colors and spacing, spacing off the scale, near-miss alignments (edges 1–3 px apart), contrast and touch target problems, repeated structures that are not components, hierarchy (largest text vs body size) and density, plus a rubric. Write the critique from the pictures, the facts and the rubric: strengths, the most important problems with layer ids, and the fix for each.", {
      ids: IDS("Top-level frames (default: the selection, else the frames of the page on screen)"), page: S.str("Page id"), screenshots: S.bool("Include pictures (default true)"),
      maxSize: S.num("Longest side of each picture in px (default 1000)", { minimum: 100, maximum: 2400 }),
    }, [], async (a) => {
      const [R, D] = await Promise.all([rt(), design()]);
      const t = R.protoTarget(app);
      const m = t.model();
      const sel = t.selection.filter((x) => m.nodes[x]?.parent == null);
      const ids = a.ids?.length ? a.ids : sel.length ? sel : null;
      const report = { approximate: true, ...D.critiqueReport(m, { ids, page: ids ? null : a.page || t.page, measurer: await measurer() }) };
      if (!report.frames.length) throw new Error("No frames to critique; pass ids of top-level frames.");
      if (a.screenshots === false) return report;
      const pics = [];
      for (const f of report.frames.slice(0, 4)) {
        try {
          pics.push(...(await R.renderImage(t, f.id, { scale: 1, maxSize: a.maxSize || 1000 })));
        } catch (e) {
          return { ...report, screenshotNote: `${e.message} Critique from the facts, or call proto_screenshot in the app.` };
        }
      }
      return [{ type: "text", text: JSON.stringify(report) }, ...pics];
    }, { readOnly: true, exclusive: true }),

    tool("proto_template", "Starter templates. action list: the templates (id, label, description): marketing (landing page), mobile (app screens), dashboard, design-system (tokens and components only) and portfolio, each a complete design with variables (light and dark), styles, components and screens. action create: a new design from a template, opened in the Proto Studio (like proto_new). Needs the Labs switch Settings ▸ Labs ▸ Proto Studio.", {
      action: S.str("list or create", { enum: ["list", "create"] }), template: S.str("Template id (create)", { enum: TEMPLATE_IDS }), title: S.str("Design name"), seed: S.num("Different seed, different sample content", { minimum: 0 }),
    }, ["action"], async (a) => {
      const T = await templates();
      if (a.action === "list") return { templates: T.TEMPLATES.map((x) => ({ id: x.id, label: x.label, description: x.description })) };
      if (!app.prefs?.labsProto) throw new Error("Proto Studio is a Labs preview. Ask the user to turn it on under Settings ▸ Labs ▸ Proto Studio.");
      const meta = T.TEMPLATES.find((x) => x.id === a.template);
      if (!meta) throw new Error(`Unknown template “${a.template}”; templates: ${T.TEMPLATES.map((x) => x.id).join(", ")}.`);
      const title = a.title || meta.label;
      const doc = await openDesign(app, await T.buildTemplate(a.template, { title, ...(a.seed != null ? { seed: a.seed } : {}) }), title);
      return { ok: true, name: doc.name, template: a.template, ...(await ops()).describe(doc.office.model, {}) };
    }),

    tool("proto_interaction", "Prototype interactions and flows (one undo step per call). actions: list (interactions of a layer, or of every layer on the page, with the page's flows and the screens each flow reaches), add (id, interaction), set (id, index, interaction), delete (id, index), connect (from = layer, to = top-level frame or empty to remove: a click that navigates; trigger and transition optional), addFlow (start = top-level frame, name), updateFlow (flow, name?, start?), deleteFlow (flow). An interaction is { on: { type: click|doubleClick|press|hover|mouseEnter|mouseLeave|drag|key (key, mods)|afterDelay (ms)|variableChange (var) }, do: [actions] }; actions: { act: navigate|openOverlay|swapOverlay, to: frame, tr? } (openOverlay also pos center|top|bottom|…, dim \"#00000066\" or null, closeOutside), { act: back|closeOverlay }, { act: scrollTo, to: layer }, { act: variant, set: { axis: option }, target?: instance }, { act: set, var, value: expr }, { act: if, cond: expr, then: [], else: [] }, { act: openUrl, url }. Transitions tr: { type: instant|dissolve|moveIn|moveOut|push|slide|smart, dir: left|right|up|down, dur: ms, ease: ease-out|linear|… or { spring: [mass, stiffness, damping] } }. Expressions: literals, { var }, { var, op: \"==\", value }, { op: not|and|or|+|-|==|<…, args: [] }. Frames, layers and variables may be given by name. The user plays it with Prototype ▸ Preview (Ctrl+Alt+Enter).", {
      action: S.str("What to do", { enum: ["list", "add", "set", "delete", "connect", "addFlow", "updateFlow", "deleteFlow"] }),
      id: S.str("Layer id or name (list, add, set, delete)"), index: S.num("Interaction number from list (set, delete)", { minimum: 0 }),
      interaction: OBJ("The interaction { on, do } (add, set)"), from: S.str("Layer id or name (connect)"), to: S.str("Top-level frame id or name (connect); empty removes"),
      trigger: S.str("Trigger of connect (default click)"), transition: OBJ("Transition of connect, e.g. { type: \"smart\", dur: 300, ease: \"ease-out\" }"),
      start: S.str("Start frame (addFlow, updateFlow)"), name: S.str("Flow name"), flow: S.str("Flow id or name (updateFlow, deleteFlow)"), page: S.str("Page id (default: the page on screen)"),
    }, ["action"], async (a) => {
      const [R, I] = await Promise.all([rt(), import("../../engine/proto/interactions.js")]);
      const tg = R.protoTarget(app, ctx);
      const m0 = tg.model();
      const page = a.page || tg.page;
      const layer = (m, k, { top = false } = {}) => {
        if (k == null || k === "") throw new Error("Name a layer (id or name).");
        const nodes = Object.values(m.nodes);
        const hit = m.nodes[k] || nodes.find((n) => n.name === k && n.page === page && (!top || n.parent == null)) || nodes.find((n) => n.name === k && (!top || n.parent == null)) || nodes.find((n) => String(n.name).toLowerCase() === String(k).toLowerCase() && (!top || n.parent == null));
        if (!hit) throw new Error(`There is no ${top ? "top-level frame" : "layer"} “${k}”. Call proto_describe for the ids.`);
        return hit.id;
      };
      const flowOf = (m, k) => {
        const fl = m.pages[page]?.flows || [];
        const f = fl.find((x) => x.id === k) || fl.find((x) => x.name === k) || fl.find((x) => String(x.name).toLowerCase() === String(k).toLowerCase());
        if (!f) throw new Error(`There is no flow “${k}” on this page (flows: ${fl.map((x) => x.name).join(", ") || "none"}).`);
        return f.id;
      };
      const nameOf = (m) => (id) => m.nodes[id]?.name || m.vars?.items?.[id]?.name || id;
      if (a.action === "list") {
        const ids = a.id ? [layer(m0, a.id)] : Object.values(m0.nodes).filter((n) => n.page === page && Array.isArray(n.proto) && n.proto.length).map((n) => n.id);
        const flows = (m0.pages[page]?.flows || []).map((f) => {
          const g = I.flowGraph(m0, f);
          return { id: f.id, name: f.name, start: f.start, screens: g.screens.map((s) => `${s} ${nameOf(m0)(s)}`), ...(g.missing.length ? { missing: g.missing } : {}) };
        });
        return { flows, layers: ids.slice(0, 200).map((id) => ({ id, name: m0.nodes[id]?.name, interactions: (m0.nodes[id]?.proto || []).map((it, i) => ({ index: i, text: I.describe(it, nameOf(m0)), interaction: it })) })) };
      }
      return edit(app, `Prototype: ${a.action}`, async (m, _t, A) => {
        const N = A.names(m);
        // names → ids inside an interaction (targets, variables, expressions)
        const fixExpr = (e, d = 0) => {
          if (d > 32 || !isObjLike(e)) return e;
          const out = { ...e };
          if (typeof out.var === "string") out.var = N.variable(out.var);
          if (Array.isArray(out.args)) out.args = out.args.map((x) => fixExpr(x, d + 1));
          if (isObjLike(out.value)) out.value = fixExpr(out.value, d + 1);
          return out;
        };
        const fixActs = (list, d = 0) => (Array.isArray(list) ? list.map((x) => {
          if (!isObjLike(x)) return x;
          const b = { ...x };
          if (typeof b.to === "string") b.to = layer(m, b.to, { top: b.act !== "scrollTo" });
          if (typeof b.target === "string") b.target = layer(m, b.target);
          if (b.act === "set" && typeof b.var === "string") b.var = N.variable(b.var);
          if (b.act === "set") b.value = fixExpr(b.value);
          if (b.act === "if") {
            b.cond = fixExpr(b.cond);
            if (d < 8) {
              b.then = fixActs(b.then || [], d + 1);
              b.else = fixActs(b.else || [], d + 1);
            }
          }
          return b;
        }) : list);
        const fixIt = (it) => {
          if (!isObjLike(it)) throw new Error("Pass interaction as { on: { type }, do: [actions] }.");
          const on = isObjLike(it.on) ? { ...it.on } : it.on;
          if (on?.type === "variableChange" && typeof on.var === "string") on.var = N.variable(on.var);
          return { on, do: fixActs(it.do) };
        };
        switch (a.action) {
          case "add":
            return { ops: [{ op: "interaction.add", id: layer(m, a.id), interaction: fixIt(a.interaction) }], result: {} };
          case "set":
            return { ops: [{ op: "interaction.set", id: layer(m, a.id), index: a.index ?? 0, interaction: fixIt(a.interaction) }], result: {} };
          case "delete":
            return { ops: [{ op: "interaction.delete", id: layer(m, a.id), index: a.index ?? 0 }], result: {} };
          case "connect":
            return { ops: [{ op: "interaction.connect", from: layer(m, a.from || a.id), to: a.to ? layer(m, a.to, { top: true }) : null, ...(a.trigger ? { trigger: a.trigger } : {}), ...(a.transition ? { tr: a.transition } : {}) }], result: {} };
          case "addFlow":
            return { ops: [{ op: "flow.create", start: layer(m, a.start, { top: true }), name: a.name || "Flow" }], result: {} };
          case "updateFlow":
            return { ops: [{ op: "flow.update", page, id: flowOf(m, a.flow), set: { ...(a.name ? { name: a.name } : {}), ...(a.start ? { start: layer(m, a.start, { top: true }) } : {}) } }], result: {} };
          case "deleteFlow":
            return { ops: [{ op: "flow.delete", page, id: flowOf(m, a.flow) }], result: {} };
          default:
            throw new Error(`Unknown action “${a.action}”.`);
        }
      });
    }),
  ];
}

const isObjLike = (v) => !!v && typeof v === "object" && !Array.isArray(v);
