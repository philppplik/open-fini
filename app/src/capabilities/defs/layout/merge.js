// Data merge: the list a document is merged with. The Data panel uses the same list (engine/layout/merge-source.js).
import { CapabilityError } from "../../errors.js";
import * as M from "../../../engine/layout/merge-source.js";

const N_ = (s) => s;
const CSV = "First name;City\nAda;Bonn\nBen;";
const setup = (doc) => void M.setSource(doc, { name: "old.csv", text: CSV });

/** What a person sees in the panel: columns, fields in use, and what does not fit. */
function report(doc) {
  const m = M.sourceOf(doc);
  const c = M.checkMerge(doc);
  return {
    list: m ? { name: m.name, records: m.rows.length, columns: m.headers } : null,
    fields: c.used,
    unknownFields: c.unknown.map((x) => ({ field: x.field, ...(x.meant && { didYouMean: x.meant }) })),
    emptyValues: c.empty.slice(0, 50).map((x) => ({ record: x.record + 1, fields: x.fields })),
  };
}

export default [
  {
    id: "layout.merge.list",
    label: N_("Check Data Merge"),
    summary: "Shows the list saved in the document for data merge: its columns, the <<Field>> placeholders in use, placeholders without a column and records with empty values.",
    keywords: ["mail merge", "variable data", "csv", "placeholders"],
    input: { type: "object", properties: { record: { type: "integer", minimum: 1, description: "Also return the values of this record, 1 = first" } }, additionalProperties: false },
    output: { type: "object", properties: { list: { type: ["object", "null"] }, fields: { type: "array", items: { type: "string" } }, unknownFields: { type: "array", items: { type: "object" } }, emptyValues: { type: "array", items: { type: "object" } } } },
    access: "read",
    surfaces: { tool: "layout_merge_list" },
    exampleSetup: setup,
    examples: [{ says: "Does the list fit the placeholders", input: {} }, { says: "What is in the second record", input: { record: 2 } }],
    run(ctx, a) {
      const m = M.sourceOf(ctx.doc);
      if (a.record && !(a.record <= (m?.rows.length || 0))) throw new CapabilityError("not_found", m ? `The list has ${m.rows.length} records.` : "The document has no list yet.", { path: "record" });
      const r = report(ctx.doc);
      return { summary: m ? `“${m.name}” has ${m.rows.length} records.` : "The document has no list for data merge.", ...r, ...(a.record && { values: M.recordAt(m, a.record - 1) }) };
    },
  },
  {
    id: "layout.merge.update",
    label: N_("Load Data Merge List"),
    summary: "Saves a list (CSV text) in the document for data merge, or removes it. The Data panel then offers its columns as fields, and data_merge without records uses it.",
    keywords: ["mail merge", "variable data", "csv", "list"],
    input: {
      type: "object",
      properties: { csv: { type: "string", maxLength: 2000000, description: "CSV text; the first row holds the column names. An empty text removes the list" }, name: { type: "string", maxLength: 200, description: "Name shown for the list, e.g. guests.csv" } },
      required: ["csv"],
      additionalProperties: false,
    },
    output: { type: "object", properties: { list: { type: ["object", "null"] }, fields: { type: "array", items: { type: "string" } } } },
    access: "write",
    undo: "step",
    surfaces: { tool: "layout_merge_update" },
    exampleSetup: setup,
    examples: [{ says: "Use this guest list for the badges", input: { csv: CSV, name: "guests.csv" } }, { says: "Remove the list", input: { csv: "" } }],
    run(ctx, a) {
      if (!a.csv.trim()) M.clearSource(ctx.doc);
      else {
        try {
          M.setSource(ctx.doc, { name: a.name || "List", text: a.csv });
        } catch (err) {
          throw new CapabilityError("invalid_input", err.message, { path: "csv" });
        }
      }
      const r = report(ctx.doc);
      return { summary: r.list ? `Saved the list “${r.list.name}” with ${r.list.records} records.` : "Removed the list.", ...r };
    },
  },
];
