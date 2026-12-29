// What a run gives to the model. Change one thing at a time: a comparison of two conditions that differ twice says nothing.
//   skill         none | present (the studio guide of today) | improved (scripts/field/skills/<studio>.md)
//   tools         search (find_tools, as today) | studio (all tools of the studios in the task, as separate tools) | all
//   descriptions  long (as today) | short (the first sentence, no text at the inputs)
//   examples      on (as today, where a tool has them) | off
//   lang          en | de, the language of the request
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CONDITIONS = { skill: ["none", "present", "improved"], tools: ["search", "studio", "all"], descriptions: ["long", "short"], examples: ["on", "off"], lang: ["en", "de"] };
export const DEFAULTS = { skill: "none", tools: "search", descriptions: "long", examples: "on", lang: "en" };
const STUDIOS = ["vector", "pixel", "layout", "code", "document", "sheet", "slides", "board", "scene", "proto", "world"];
const SEARCH_ONLY = ["find_tools", "describe_tools", "run_tool", "run_read_tool", "list_studio_tools"];

/** "skill=present,tools=all" → { skill, tools }; refuses names that do not exist. "base" is the default. */
export function parseCondition(text = "") {
  const out = {};
  for (const part of text.split(",").map((s) => s.trim()).filter((s) => s && s !== "base")) {
    const [key, value] = part.split("=");
    if (!CONDITIONS[key]) throw new Error(`Unknown condition “${key}”. Known: ${Object.keys(CONDITIONS).join(", ")}`);
    if (!CONDITIONS[key].includes(value)) throw new Error(`${key} can be ${CONDITIONS[key].join(", ")}, not “${value}”.`);
    out[key] = value;
  }
  return out;
}

export const conditionName = (c) => Object.keys(DEFAULTS).filter((k) => c[k] !== DEFAULTS[k]).map((k) => `${k}=${c[k]}`).join(",") || "base";

const firstSentence = (t = "") => t.split(/(?<=[.!?])\s/)[0];
function bare(schema) {
  if (Array.isArray(schema)) return schema.map(bare);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(Object.entries(schema).filter(([k, v]) => !(k === "description" && typeof v === "string")).map(([k, v]) => [k, bare(v)]));
}

/** The tools of a condition: { tools, call(name, args) }. `rpc` talks to the MCP server. */
export async function shapeTools(cond, { rpc, listed, studios }) {
  const short = cond.descriptions === "short";
  let tools = listed;
  if (cond.tools !== "search") {
    for (const studio of cond.tools === "all" ? STUDIOS : studios) {
      const { result, error } = await rpc("tools/call", { name: "list_studio_tools", arguments: { studio } });
      if (error || result.isError) throw new Error(`The tools of ${studio} could not be listed: ${error?.message || result.content[0].text}`);
    }
    tools = [];
    let cursor;
    do {
      const { result } = await rpc("tools/list", cursor ? { cursor } : {});
      tools.push(...result.tools);
      cursor = result.nextCursor;
    } while (cursor);
    tools = tools.filter((t) => !SEARCH_ONLY.includes(t.name));
  }
  tools = tools.filter((t) => t.name !== "read_skill"); // the guide is a condition of its own
  if (cond.tools !== "search" && cond.examples === "on") {
    const examples = new Map();
    for (let i = 0; i < tools.length; i += 8) {
      const { result } = await rpc("tools/call", { name: "describe_tools", arguments: { names: tools.slice(i, i + 8).map((t) => t.name) } });
      for (const t of (!result?.isError && result?.structuredContent?.tools) || []) if (t.examples?.length) examples.set(t.name, t.examples[0]);
    }
    tools = tools.map((t) => (examples.has(t.name) ? { ...t, description: `${t.description} Example (“${examples.get(t.name).says}”): ${JSON.stringify(examples.get(t.name).input)}` } : t));
  }
  if (short) tools = tools.map((t) => ({ ...t, description: firstSentence(t.description), inputSchema: bare(t.inputSchema) }));
  const names = new Set(tools.map((t) => t.name));
  const off = new Set(["read_skill", ...(cond.tools === "search" ? [] : SEARCH_ONLY)]);
  return {
    tools,
    async call(name, args) {
      // The real server also runs a tool that is not in its list, for example one that find_tools has just named. Only what
      // the condition takes away on purpose is refused.
      if (off.has(name) && !names.has(name)) return { result: { isError: true, structuredContent: { code: "unknown_tool" }, content: [{ type: "text", text: `There is no tool “${name}”.` }] } };
      const r = await rpc("tools/call", { name, arguments: args });
      if (name !== "describe_tools" || !r.result?.structuredContent?.tools || (!short && cond.examples === "on")) return r;
      const value = { tools: r.result.structuredContent.tools.map(({ examples, ...t }) => ({ ...t, ...(short && { description: firstSentence(t.description), input: bare(t.input) }), ...(examples && cond.examples === "on" && { examples }) })) };
      return { ...r, result: { ...r.result, content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value } };
    },
  };
}

/** The guide of a condition for the studios of a task, or "". */
export async function skillText(cond, studios, rpc) {
  if (cond.skill === "none") return "";
  const parts = [];
  for (const studio of studios) {
    if (cond.skill === "improved") {
      const file = fileURLToPath(new URL(`./skills/${studio}.md`, import.meta.url));
      if (!existsSync(file)) throw new Error(`There is no improved skill for ${studio} yet: write scripts/field/skills/${studio}.md first.`);
      parts.push(readFileSync(file, "utf8"));
      continue;
    }
    const office = ["document", "sheet", "slides", "board"].includes(studio);
    const { result } = await rpc("tools/call", { name: "read_skill", arguments: { name: `studio-guide-${studio}` } });
    const other = result?.isError && office ? (await rpc("tools/call", { name: "read_skill", arguments: { name: "studio-guide-office" } })).result : result;
    if (!other || other.isError) throw new Error(`There is no studio guide for ${studio}.`);
    parts.push(other.content[0].text);
  }
  return [...new Set(parts)].join("\n\n");
}
