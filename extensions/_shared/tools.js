// One definition of a tool, used three times: by the extension's panel (toolPanel), by the assistant (serveTools; the packer
// writes the schema into the manifest) and by `ofini extension run`. An extension's src/lib.js exports
//
//   TOOLS = { make: { description, controls, run(values, api), preview?(values, api) } }
//
// `controls` are the fields of openfini.kit (docs/extensions.md) plus `about` (a description for the assistant when the label is
// not enough) and `auto(values)` (the default that fits the values before it, when nothing was given).
// `run` returns { svg, name, width, height, unit } for a drawing (`fresh: true` puts it on its own page), { text, name } for text or
// { files: [{ name, data, mime }] }, and optionally `data` for the assistant and `notes: [{ kind: "ok"|"warning"|"error", text }]`
// that people should read. `preview` is a quicker `run` for the panel. `app: true` marks a tool that needs an open document or a
// browser; the command line cannot run it.
import { tr } from "./text.js";

/** Values for a tool from what somebody passed: defaults, numbers within their range, known options. Throws a readable error. */
export function fillValues(controls, args = {}) {
  const out = {};
  for (const c of controls) {
    if (!c.name) continue;
    const given = args?.[c.name];
    const fallback = c.auto?.(out) ?? c.default ?? (c.type === "switch" ? false : c.options ? c.options[0].value : "");
    if (given === undefined || given === null || given === "") out[c.name] = given === "" && !c.options && c.type !== "number" && c.type !== "range" ? "" : fallback;
    else if (c.type === "number" || c.type === "range") {
      const n = Number(given);
      if (!Number.isFinite(n)) throw new Error(`${c.name} must be a number.`);
      out[c.name] = Math.min(c.max ?? Infinity, Math.max(c.min ?? -Infinity, n));
    } else if (c.type === "switch") out[c.name] = given === true || given === "true";
    else if (c.options) {
      const o = c.options.find((x) => x.value === String(given));
      if (!o) throw new Error(`${c.name} must be one of ${c.options.map((x) => x.value).join(", ")}.`);
      out[c.name] = o.value;
    } else if (c.type === "color") {
      const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(given).trim());
      if (!m) throw new Error(`${c.name} must be a color like #336699.`);
      out[c.name] = `#${(m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1]).toLowerCase()}`;
    } else out[c.name] = String(given);
  }
  return out;
}

/** JSON schema of a tool's controls, for the manifest. */
export function schemaOf(controls) {
  const properties = {};
  const required = [];
  for (const c of controls) {
    if (!c.name) continue;
    const text = [c.about || c.label, c.unit && !(c.about || "").includes(c.unit) ? `in ${c.unit}` : "", c.auto ? "(default: what fits)" : c.default !== undefined && c.default !== "" && String(c.default).length < 40 ? `(default ${c.default})` : ""].filter(Boolean).join(" ");
    const type = c.type === "number" || c.type === "range" ? "number" : c.type === "switch" ? "boolean" : "string";
    properties[c.name] = { type, description: text, ...(c.options && { enum: c.options.map((o) => o.value) }), ...(type === "number" && c.min !== undefined && { minimum: c.min }), ...(type === "number" && c.max !== undefined && { maximum: c.max }) };
    if (c.required) required.push(c.name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

const plainNotes = (notes) => (notes || []).map((n) => ({ kind: n.kind, text: n.text }));

/** Opens a new document with a page of the size of a drawing. */
export function newPage(openfini, r) {
  const px = (n) => Math.max(1, Math.round(r.unit === "mm" ? (n / 25.4) * 96 : n));
  return openfini.document.callTool("new_document", { name: r.title || r.name, width: px(r.width), height: px(r.height), studio: r.unit === "mm" ? "layout" : "vector" });
}

/** Puts the result of a tool where it belongs: a drawing into the document, files through the save dialog. */
export async function deliver(openfini, r) {
  if (r.svg) {
    if (r.fresh) await newPage(openfini, r);
    const placed = await openfini.document.place({ svg: r.svg, name: r.name, width: r.width, height: r.height, unit: r.unit });
    return { ...placed, width: r.width, height: r.height, unit: r.unit || "px", ...(r.data && { data: r.data }), notes: plainNotes(r.notes) };
  }
  if (r.files) {
    const saved = [];
    for (const f of r.files) if ((await openfini.files.save(f)).saved) saved.push(f.name);
    return { saved, ...(r.data && { data: r.data }), notes: plainNotes(r.notes) };
  }
  return { ...(r.text !== undefined && { text: r.text }), ...(r.data !== undefined && { data: r.data }), notes: plainNotes(r.notes) };
}

/** The background script of an extension that only offers its tools to the assistant. */
export async function serveTools(openfini, tools) {
  for (const [name, def] of Object.entries(tools)) await openfini.vibe.registerTool(name, async (args) => deliver(openfini, await def.run(fillValues(def.controls, args), openfini)));
}

/** Controls with their texts in the person's language. */
export const localControls = (controls) => controls.map((c) => ({ ...c, label: c.label && tr(c.label), hint: c.hint && tr(c.hint), placeholder: c.placeholder && tr(c.placeholder), options: c.options?.map((o) => ({ ...o, label: tr(o.label), group: o.group && tr(o.group), title: o.title && tr(o.title) })) }));

/** A drawing in millimeters is a few pixels wide on the screen: the preview shows it as large as the panel allows. */
function enlarged(r) {
  if (r.unit !== "mm") return r.svg;
  const k = Math.min(300 / r.width, 230 / r.height);
  return r.svg.replace(/^<svg([^>]*?) width="[^"]*" height="[^"]*"/, (_, a) => `<svg${a} width="${Math.round(r.width * k)}" height="${Math.round(r.height * k)}"`);
}

const MARK = { ok: "✓", warning: "!", error: "✕" };
export function notesList(kit, notes) {
  if (!notes?.length) return null;
  return kit.h("ul", { class: "k-notes" }, notes.map((n) => kit.h("li", { "data-kind": n.kind }, kit.h("b", { "aria-hidden": "true", text: MARK[n.kind] || "·" }), kit.h("span", { text: n.text }))));
}

/**
 * The panel of a tool: its controls, a live preview with the checks below it, and the buttons that fit the result.
 * `o`: intro, actions (more buttons), insert, copy, save (labels, "" for the usual one), page ("first" | "also": a button that puts the
 * drawing on a page of its own), and any option of openfini.kit.panel.
 */
export function toolPanel(openfini, tool, o = {}) {
  const { kit } = openfini;
  const run = (v) => tool.run(v, openfini);
  const look = (v) => (tool.preview || tool.run)(v, openfini); // `preview`: a quick version when the real one takes long
  const { insert, page, copy, save, actions = [], ...rest } = o;
  /** A check that failed stops the insertion and says why. */
  const checked = (r) => {
    const bad = r.notes?.find((n) => n.kind === "error");
    if (bad) throw new Error(bad.text);
    return r;
  };
  const newDocument = (primary) => ({ label: tr("New document"), title: tr("Opens a page of this size with the drawing on it"), primary, undo: tr("New document"), run: async (v) => void (await deliver(openfini, { ...checked(await run(v)), fresh: true })) });
  const show = (r) => {
    const pic = r.svg ? kit.svg(enlarged(r), r.title || r.name || "") : r.text !== undefined && r.text !== "" ? kit.h("pre", { class: "k-text", tabindex: "0", text: r.text }) : r.view ? r.view(kit) : null;
    return [pic, notesList(kit, r.notes)].filter(Boolean);
  };
  return kit.panel({
    controls: localControls(tool.controls),
    preview: async (v) => {
      const list = show(await look(v));
      return list.length ? kit.h("div", { class: "k-result" }, list) : null;
    },
    actions: [
      page === "first" && newDocument(true),
      insert !== undefined && { label: insert || tr("Insert"), primary: page !== "first", undo: insert || tr("Insert"), run: async (v) => {
        const done = await deliver(openfini, checked(await run(v)));
        return done.larger ? tr("Inserted. It is larger than the page.") : tr("Inserted.");
      } },
      page === "also" && newDocument(false),
      copy !== undefined && { label: copy || tr("Copy"), primary: insert === undefined, run: async (v) => ((await openfini.ui.copyText((await run(v)).text ?? "")) ? tr("Copied.") : tr("Select the text and copy it.")) },
      save !== undefined && { label: save || tr("Save as file…"), primary: insert === undefined && copy === undefined, run: async (v) => ((await deliver(openfini, await run(v))).saved.length ? tr("Saved.") : undefined) },
      ...actions,
    ].filter(Boolean),
    ...rest,
  });
}
