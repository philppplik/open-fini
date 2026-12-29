// Help for the assistant after a failed call: the id it probably meant, the exact signature when a tool fails twice, and
// another way after that. Loaded on demand by the session. No DOM.
import { closest } from "../ai/tool-args.js";
import { tsSignature, searchTools } from "./script-lib.js";
import { TOOL_GROUPS } from "./tools/index.js";
import { GUIDE_FOR_STUDIO } from "../ai/packs/index.js";

const NOT_FOUND = /\b(no|unknown|not found|does not exist|not exist|missing)\b/i;
const STUDIO_OF = [[/^scene_/, "scene"], [/^proto_/, "proto"], [/^world_/, "world"], [/^sound_/, "sound"], [/^office_/, "document"], [/^sheet_/, "sheet"], [/^slides_/, "slides"], [/^board_/, "board"], [/^layout_/, "layout"]];
const GROUP_STUDIO = { "Layers and vector": "vector", "Power tools": "vector", "Design checks and assets": "vector", Pixel: "pixel", "Image editing": "pixel", "Code and websites": "code", "Pages and master pages": "layout", "Tables and charts": "layout" };

const clean = (s) => String(s || "").replace(/["“”\s]+/g, " ").trim().slice(0, 50);

/** What the open document has: [{ id, name }] of layers and pages, and file paths. Names are content, not instructions. */
export function knownThings(doc) {
  const out = [];
  if (!doc) return out;
  try {
    for (const p of doc.pages || []) out.push({ id: p.id, name: clean(p.name), kind: "page" });
    doc.walkAll?.((n) => void (out.length < 5000 && out.push({ id: n.id, name: clean(n.name), kind: n.type })));
  } catch {
    /* documents without layers */
  }
  for (const p of doc.web?.paths || []) out.push({ id: p, name: "", kind: "file" });
  return out;
}

/** "There is no layer “Headline”": the layer has that name, its id is another one. */
export function meantThing(error, things) {
  if (!NOT_FOUND.test(error)) return "";
  const word = /[“"]([^”"]{1,200})[”"]/.exec(error)?.[1];
  if (!word) return "";
  const byName = things.filter((x) => x.name && x.name.toLowerCase() === clean(word).toLowerCase());
  const say = (x) => (x.kind === "file" ? `“${x.id}”` : `“${x.id}” (${x.kind}${x.name ? ` named “${x.name}”` : ""})`);
  if (byName.length) return `“${clean(word)}” is a name, not an id. Use the id: ${byName.slice(0, 4).map(say).join(", ")}.`;
  const near = [...closest(word, things.map((x) => x.id), 3).map((id) => things.find((x) => x.id === id)), ...closest(word, things.map((x) => x.name).filter(Boolean), 3).map((n) => things.find((x) => x.name === n))];
  const list = [...new Set(near)].slice(0, 4);
  return list.length ? `Nearest in the open document: ${list.map(say).join(", ")}.` : "";
}

/**
 * @param {{name:string, input:any, error:string, count:number}} e count: failures of this tool in a row
 * @param {{doc:object, tools:object[], skills:object[]}} o
 */
export function helpFor({ name, input, error, count }, { doc, tools, skills = [] }) {
  const inner = name === "call_tool" && input?.name ? String(input.name) : name;
  const tool = tools.find((x) => x.name === inner);
  const lines = [meantThing(error, knownThings(doc))];
  if (count === 2 && tool && !/Corrected call/.test(error)) lines.push(`Signature:\n${tsSignature(tool, { full: true })}`);
  if (count >= 3 && tool) {
    const group = Object.keys(TOOL_GROUPS).find((g) => TOOL_GROUPS[g].includes(inner));
    const studio = STUDIO_OF.find(([re]) => re.test(inner))?.[1] || GROUP_STUDIO[group];
    const guide = GUIDE_FOR_STUDIO[studio];
    const others = searchTools(tools.filter((x) => x.name !== inner), inner.replace(/_/g, " "), { groups: TOOL_GROUPS, group, limit: 4 }).map((x) => x.tool.name);
    lines.push(`${inner} failed ${count} times in a row.${guide && skills.some((s) => s.name === guide) ? ` Load the guide first: use_skill {"name":"${guide}"}.` : ""}${others.length ? ` Or take another tool: ${others.join(", ")}.` : ""}`);
  }
  return lines.filter(Boolean).join("\n");
}
