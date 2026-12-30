// Assistant tools for the template catalog (docs/templates.md): the same list as the welcome window and `ofini templates`.
import { tool, S } from "./helpers.js";
import { PURPOSES, KIND_LABELS } from "../../catalog/format.js";

export function catalogTools(app) {
  const load = async () => {
    const [cat, { extensionTemplates }] = await Promise.all([import("../../catalog/index.js"), import("../../catalog/extensions.js")]);
    return { ...cat, list: await cat.listTemplates({ prefs: app.prefs, extra: extensionTemplates(app) }) };
  };
  return [
    tool("list_templates", "Lists the templates of all studios (letters, invoices, slides, boards, websites, videos, app designs …) with id, name, kind and purpose. Use it before you build something common from nothing: a template is faster and looks better. Search with query in English or German.", {
      query: S.str("What is wanted, for example: invoice, summer party, portfolio"),
      purpose: S.str("Only one purpose", { enum: PURPOSES.map((p) => p.id) }),
      kind: S.str("Only one kind of result", { enum: Object.keys(KIND_LABELS).filter((k) => k !== "vibe") }),
    }, [], async (a) => {
      const cat = await load();
      let list = cat.filterTemplates(cat.list, { purpose: a.purpose, kind: a.kind });
      if (a.query) {
        const { searchItems } = await import("../../catalog/search.js");
        const asItem = (e) => ({ entry: e, name: cat.nameOf(e), words: `${e.name} ${Object.values(e.names || {}).join(" ")} ${e.words}`, about: cat.aboutOf(e) });
        list = searchItems(a.query, list.map(asItem)).map((x) => x.entry);
      }
      return { count: list.length, templates: list.map((e) => ({ id: e.id, name: e.name, about: e.about, kind: e.kind, for: e.for, ...(e.libs ? { libraries: e.libs, needsInternet: true } : {}) })), next: list.length ? "start_from with the id" : "nothing fits: create an empty document" };
    }, { readOnly: true }),

    tool("start_from", "Opens a new document from a template of list_templates, in the studio it belongs to. Afterwards replace the example texts with the person's own, with the tools of that studio.", {
      id: S.str("Template id from list_templates, for example document-invoice"),
      format: S.str("Videos only: picture format", { enum: ["1080p", "vertical", "square", "portrait"] }),
    }, ["id"], async (a) => {
      const cat = await load();
      const entry = cat.findTemplate(cat.list, a.id);
      if (!entry) {
        const hidden = cat.findTemplate(await cat.allTemplates(), a.id);
        if (hidden) throw new Error(`“${a.id}” belongs to a Labs preview that is switched off (Settings ▸ Labs). Ask the user to turn it on.`);
        throw new Error(`There is no template “${a.id}”. Call list_templates.`);
      }
      const { startTemplate } = await import("../../catalog/start.js");
      const doc = await startTemplate(app, entry, { format: a.format });
      return { ok: true, name: doc?.name || entry.name, kind: entry.kind, studio: entry.studio };
    }),
  ];
}
