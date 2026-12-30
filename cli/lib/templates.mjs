// `ofini templates`: the template catalog of the app in the terminal (docs/templates.md, docs/cli.md ▸ Templates). The list
// is the app's own (app/src/catalog/), so a template added to a studio is here too. `ofini new <id> <file>` uses it.
import { allTemplates, filterTemplates, findTemplate, purposesOf } from "../../app/src/catalog/index.js";
import { KIND_LABELS } from "../../app/src/catalog/format.js";
import { searchItems } from "../../app/src/catalog/search.js";
import { CliError, EXIT, NEW_KINDS } from "./project.mjs";
import { plural } from "./io.mjs";
import { table } from "./term.mjs";

/** The kind of the catalog → the kind of `ofini new`. */
const NEW_KIND = { drawing: "vector", photo: "pixel", page: "layout" };
const newKind = (e) => NEW_KIND[e.kind] || e.kind;

/** A catalog id as the first word of `ofini new`, or null. */
export async function catalogTemplate(id) {
  if (NEW_KINDS.includes(id)) return null;
  const e = (await allTemplates()).find((x) => x.id === id);
  return e ? { kind: newKind(e), template: e.template, entry: e } : null;
}

async function cmdTemplates(flags, args, ctx) {
  const { c } = ctx.out;
  const all = await allTemplates();
  if (args.length === 1 && findTemplate(all, args[0])) {
    const e = findTemplate(all, args[0]);
    if (ctx.out.json) ctx.out.data(e);
    else ctx.out.result(`${c.bold(e.name)}  ${c.dim(KIND_LABELS[e.kind])}\n${e.about}\n${c.dim(`ofini new ${e.id} <file>`)}`);
    return 0;
  }
  const purposes = purposesOf(all);
  if (flags.purpose && !purposes.some((p) => p.id === flags.purpose)) throw new CliError(`Unknown purpose “${flags.purpose}”. Purposes: ${purposes.map((p) => p.id).join(", ")}.`, EXIT.USAGE);
  if (flags.kind && !NEW_KINDS.includes(flags.kind)) throw new CliError(`Unknown kind “${flags.kind}”. Kinds: ${NEW_KINDS.join(", ")}.`, EXIT.USAGE);
  let list = filterTemplates(all, { purpose: flags.purpose || null }).filter((e) => !flags.kind || newKind(e) === flags.kind);
  const words = [flags.for, ...args].filter((x) => typeof x === "string").join(" ");
  if (words) list = searchItems(words, list.map((e) => ({ ...e, about: [e.about, ...Object.values(e.names || {}), ...Object.values(e.abouts || {})].join(" ") }))).map((e) => all.find((x) => x.id === e.id));
  if (ctx.out.json) ctx.out.data({ count: list.length, purposes, templates: list });
  else if (!list.length) ctx.out.result(`No template for “${words}”. ${c.dim("ofini templates lists all of them.")}`);
  else {
    ctx.out.result(table(["ID", "NAME", "KIND", "WHAT"], list.map((e) => [e.id, e.name, c.dim(KIND_LABELS[e.kind]), c.dim(e.about.length > 70 ? `${e.about.slice(0, 69)}…` : e.about)]), { c }));
    ctx.out.print(c.dim(`${plural(list.length, "template")}. Use one: ofini new ${list[0].id} my-file.ofini. Purposes: ${purposes.map((p) => p.id).join(", ")}`));
  }
  return list.length ? 0 : EXIT.PROBLEMS;
}

export const TEMPLATES_COMMAND = {
  summary: "Find a template among all studios",
  usage: "ofini templates [words | id] [--for <words>] [--purpose <purpose>] [--kind <kind>]",
  flags: { for: { type: "string", desc: "What it is for, in your own words, English or German" }, purpose: { type: "string", desc: "letters, money, talks, promote … (listed below the table)" }, kind: { type: "string", desc: `One kind: ${NEW_KINDS.join(", ")}` } },
  run: cmdTemplates,
  examples: ["ofini templates", "ofini templates --for invoice", "ofini templates --purpose talks --json", "ofini new document-invoice bill.ofini"],
};
