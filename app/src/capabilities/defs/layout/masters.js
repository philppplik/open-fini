// Master pages.
const N_ = (s) => s;

export default [
  {
    id: "layout.master.create",
    label: N_("Add Master Page"),
    summary: "Creates an empty master page in the size of the first page. What is on it appears on every page that uses it.",
    keywords: ["parent page", "template page", "header", "footer"],
    input: { type: "object", properties: { name: { type: "string", minLength: 1, maxLength: 80, description: "Name, e.g. Chapter (default: the next free “Master A”)" } }, additionalProperties: false },
    output: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } },
    access: "write",
    undo: "step",
    undoLabel: "Add Master",
    surfaces: {
      tool: "layout_master",
      toolTitle: "Master pages",
      command: { id: "doc.addMaster", when: "doc", toast: (r) => ({ message: N_("Added “{name}”. Assign it to pages in the Pages panel."), params: { name: r.name } }) },
    },
    examples: [{ says: "Create a master page called Chapter", input: { name: "Chapter" } }],
    run(ctx, a) {
      const m = ctx.doc.addMaster(a.name || `Master ${String.fromCharCode(65 + ctx.doc.masters.length)}`);
      return { summary: `Created the master page “${m.name}”.`, id: m.id, name: m.name };
    },
  },
];
