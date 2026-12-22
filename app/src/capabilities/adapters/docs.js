// The reference of the registry in docs/capabilities.md (scripts/capabilities.mjs writes it).
import { cliExample } from "./cli.js";

const type = (s) => (s.enum ? s.enum.map((v) => `\`${v}\``).join(", ") : s.anyOf ? s.anyOf.map(type).join(" or ") : s.type === "array" ? `list of ${type(s.items || {})}` : s.type || "any");
/** Text of a Markdown table cell. Backslashes first: a "\|" in the text would otherwise end the cell. */
export const cell = (s) => String(s).replace(/[\\|]/g, "\\$&").replace(/\r?\n/g, " ");
const ACCESS_TEXT = { read: "reads only", write: "changes the document", destructive: "cannot be undone, always asks", external: "leaves this computer, always asks", exec: "starts a program, always asks" };

/** Markdown lines for a list of capabilities. */
export function referenceLines(caps) {
  const L = [];
  for (const c of caps) {
    const s = c.surfaces;
    L.push(`### ${c.label} (\`${c.id}\`)`, "", c.summary, "");
    const where = [s.command && `command \`${s.command.id}\``, s.tool && `tool \`${s.tool}\`${s.toolSummary || caps.some((x) => x !== c && x.surfaces.tool === s.tool) ? ` with action \`${c.verb}\`` : ""}`, ...(s.aliases || []).map((a) => `tool \`${a.name}\` (older name)`)].filter(Boolean);
    L.push(`* Access: ${c.access}, ${ACCESS_TEXT[c.access]}. ${c.undo === "step" ? "One undo step." : c.access === "read" ? "" : `No undo: ${c.undoReason || c.undo}.`}${c.dryRun ? " Has a dry run." : ""}`.trimEnd());
    if (where.length) L.push(`* Where: ${where.join(", ")}`);
    L.push(`* ${c.headless ? "Works without a window" : `Needs the window: ${c.headlessReason}`}`);
    const props = Object.entries(c.input.properties || {});
    if (props.length) {
      const req = new Set(c.input.required || []);
      L.push("", "| Input | Type | Description |", "| --- | --- | --- |");
      for (const [k, p] of props) L.push(`| \`${k}\`${req.has(k) ? " (required)" : ""} | ${cell(type(p))} | ${cell(p.description || "")}${p.default !== undefined ? ` Default: \`${JSON.stringify(p.default)}\`` : ""} |`);
    }
    L.push("", "Examples:", "");
    for (const e of c.examples) L.push(`* ${e.says}: \`${s.cli ? cliExample(c, e) : JSON.stringify(e.input)}\``);
    L.push("");
  }
  return L;
}
