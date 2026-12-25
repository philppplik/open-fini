// Generates docs/capabilities.md: what a person, the assistant, an external agent and a terminal can do per studio,
// collected from the code so that coverage gaps stay visible (docs/concepts/suite-tools-and-skills.md).
//
//   npm run capabilities              rewrite docs/capabilities.md, app/src/capabilities/commands.gen.js and catalog.gen.js
//   npm run capabilities -- --check   exit 1 when the committed page is out of date (tests/docs/capabilities.test.js)
//   npm run capabilities -- --json    print the raw inventory
//
// Sources: the command modules (app/src/commands, collected with a stub app like scripts/wiki-shortcuts.mjs), the
// assistant's tool set (app/src/vibe/tools), the skills and skill packs (app/src/ai), the MCP catalog
// (app/src/engine/mcp/server.js) and the CLI command table (cli/lib/main.mjs) and the capability registry (app/src/capabilities), whose commands, tools and
// CLI commands share one definition. Commands registered by
// extensions, one command per tool or studio, and the entries of dynamic menus (filters, adjustments) are not counted.
//
// Every item has exactly ONE owner: a studio, or one of the shared rows. The rules below are data; an item no rule
// covers is an error, so a new command prefix or tool group has to be placed here on purpose.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = join(root, "docs", "capabilities.md");
export const COMMANDS_GEN = join(root, "app/src/capabilities/commands.gen.js");
export const CATALOG_GEN = join(root, "app/src/capabilities/catalog.gen.js");
const imp = (p) => import(pathToFileURL(join(root, p)).href);

/** Owners in table order: the studios, then what several of them share. `shares` names the shared rows a studio uses. */
export const OWNERS = [
  { id: "vector", label: "Vector", shares: ["design"] },
  { id: "pixel", label: "Pixel", shares: ["design"] },
  { id: "layout", label: "Layout", shares: ["design"] },
  { id: "code", label: "Code", shares: [] },
  { id: "vibe", label: "Vibe", shares: [] },
  { id: "document", label: "Document", shares: ["office"] },
  { id: "sheet", label: "Spreadsheet", shares: ["office"] },
  { id: "slides", label: "Presentation", shares: ["office"] },
  { id: "board", label: "Whiteboard", shares: ["office"] },
  { id: "scene", label: "Scene", shares: [] },
  { id: "proto", label: "Proto", shares: [] },
  { id: "world", label: "World", shares: [] },
  { id: "sound", label: "Sound", shares: [] },
  { id: "design", label: "Shared: Vector, Pixel, Layout", shared: true },
  { id: "office", label: "Shared: Office apps", shared: true },
  { id: "app", label: "Whole app", shared: true },
];
const OWNER_IDS = new Set(OWNERS.map((o) => o.id));

// ------------------------------------------------------------------ ownership rules

/** Command modules whose commands all belong to one owner. */
const COMMAND_FILES = { "office-board.js": "board", "office-sheet.js": "sheet", "office-slides.js": "slides", "code.js": "code", "text-tools.js": "code", "scene.js": "scene", "proto.js": "proto", "vibe.js": "vibe", "world.js": "world", "sound.js": "sound" };
/** Other commands by id prefix; an exact id in COMMAND_IDS wins. */
const COMMAND_PREFIXES = {
  shape: "vector", bool: "vector",
  pixel: "pixel", select: "pixel", photo: "pixel", doc: "pixel",
  layout: "layout", table: "layout", chart: "layout", text: "layout",
  edit: "design", assets: "design", arrange: "design", align: "design", distribute: "design", layer: "design", color: "design", view: "design",
  office: "document",
  file: "app", help: "app", settings: "app", security: "app", ext: "app", studio: "app", window: "app", collab: "app", comments: "app", voice: "app",
};
const COMMAND_IDS = { "doc.addPage": "layout", "doc.deletePage": "layout", "doc.duplicatePage": "layout", "doc.addMaster": "layout", "view.clipShadows": "pixel", "view.clipHighlights": "pixel", "code.assetSaveBack": "design" };

/** Assistant tools by their group (TOOL_GROUPS); a name in TOOL_IDS wins. */
const TOOL_GROUP_OWNERS = {
  Documents: "app", "Layers and vector": "design", Pixel: "pixel", "Image editing": "pixel", "Code and websites": "code", "App builder": "vibe",
  "Frameworks, libraries and documents": "code", LaTeX: "code", "Git and publishing": "code", "VS Code extensions": "code",
  "Tables and charts": "layout", "Pages and master pages": "layout", "Office documents": "document", "Office suite": "office", Presentation: "slides", Spreadsheets: "sheet",
  Whiteboard: "board", Scene: "scene", "Scene understanding": "scene", "Scene automation": "scene", "Scene motion": "scene", Proto: "proto", World: "world", Sound: "sound",
  "Power tools": "design", "Design checks and assets": "design", Color: "design",
  Assistant: "vibe", Agents: "vibe", "Scripting and checks": "vibe", "Knowledge base": "vibe", "Model routing": "vibe", Attachments: "vibe",
  "Imported documents": "app", "System and files": "app", Extensions: "app", Web: "app", Utilities: "app", Terminal: "app", "Local files": "app", "Computer use": "app",
  "Appearance and help": "app", "File formats": "app", Export: "app", Customization: "app", "Diagnostics and security": "app", "Text and encoding": "app", Comments: "app", Collaboration: "app",
};
const TOOL_IDS = {
  add_path: "vector", boolean_layers: "vector", import_svg: "vector", make_component: "vector",
  add_page: "layout", reorder_pages: "layout", column_grid: "layout", type_scale: "layout", list_merge_fields: "layout", data_merge: "layout", preflight_pdf: "layout",
};

/** Skills by tag, first match wins; "office" only when no app tag is present. */
const SKILL_TAGS = { vector: "vector", pixel: "pixel", layout: "layout", code: "code", latex: "code", web: "code", spreadsheet: "sheet", sheet: "sheet", slides: "slides", whiteboard: "board", board: "board", scene: "scene", proto: "proto", world: "world", sound: "sound", document: "document", agents: "vibe", vibe: "vibe" };

function owned(id, what) {
  if (!OWNER_IDS.has(id)) throw new Error(`capabilities: ${what} has no owner. Add a rule in scripts/capabilities.mjs.`);
  return id;
}

// ------------------------------------------------------------------ collectors

const noop = new Proxy(function () {}, { get: (_t, k) => (k === "then" || k === Symbol.iterator ? undefined : noop), apply: () => noop });

/** Every command a command module registers, including the modules that load with their studio. */
export async function collectCommands() {
  globalThis.window ??= noop; // a few modules check browser features while registering
  const out = new Map();
  for (const file of readdirSync(join(root, "app/src/commands")).filter((f) => f.endsWith(".js") && f !== "index.js").sort()) {
    const mod = await imp(`app/src/commands/${file}`);
    const base = {
      commands: new Map(),
      prefs: {},
      platform: {},
      registerCommand(id, def) {
        const label = typeof def.label === "string" ? def.label : id;
        const owner = COMMAND_IDS[id] || COMMAND_FILES[file] || COMMAND_PREFIXES[id.split(".")[0]];
        out.set(id, { id, label, owner: owned(owner, `command ${id} (${file})`), ...(def.capability && { capability: def.capability }) });
      },
    };
    const app = new Proxy(base, { get: (t, k) => (k in t ? t[k] : noop) });
    for (const [name, fn] of Object.entries(mod)) if (/^register\w*Commands$/.test(name)) fn(app);
  }
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

async function collectTools(catalog) {
  const { createOpenFiniTools, TOOL_GROUPS } = await imp("app/src/vibe/tools/index.js");
  const groupOf = new Map(Object.entries(TOOL_GROUPS).flatMap(([g, names]) => names.map((n) => [n, g])));
  const { toolClass } = await imp("app/src/engine/mcp/policy.js");
  const access = await registryAccess();
  const overMcp = new Set(catalog.map((c) => c.from).filter(Boolean));
  return createOpenFiniTools({ prefs: {}, docs: [], on() {}, emit() {} }, {}).map((t) => {
    const group = groupOf.get(t.name);
    const size = JSON.stringify({ name: t.name, description: t.description, input_schema: t.inputSchema }).length;
    return { id: t.name, group, owner: owned(TOOL_IDS[t.name] || TOOL_GROUP_OWNERS[group], `tool ${t.name} (group ${group})`), readOnly: !!t.readOnly, asks: !!t.needsApproval, mcp: overMcp.has(t.name) ? "proto" : toolClass(t.name, group, !!t.readOnly, access.get(t.name)) === "never" ? null : "suite", size };
  });
}

/** Tool name → access class of its capability (as in app/src/mcp/runner.js). */
async function registryAccess() {
  const { registry } = await imp("app/src/vibe/tools/capabilities.js");
  return new Map([...registry.tools()].map(([name, caps]) => [name, caps[0].access]));
}

async function collectSkills() {
  const { BUILTIN_SKILL_LIST, loadPack, parseSkill, PACK_SKILLS } = await imp("app/src/ai/skills.js").then(async (s) => ({ ...s, ...(await imp("app/src/ai/packs/index.js")), ...(await imp("app/src/ai/index.js")) }));
  const all = [...BUILTIN_SKILL_LIST];
  for (const pack of new Set(PACK_SKILLS.map((p) => p.pack))) all.push(...(await loadPack(pack)).map((src) => parseSkill(src)));
  const seen = new Map();
  for (const s of all) {
    const tags = s.tags || [];
    const tag = tags.find((t) => SKILL_TAGS[t]);
    const owner = tag ? SKILL_TAGS[tag] : tags.includes("office") ? "document" : "app";
    seen.set(s.name, { id: s.name, owner, tools: s.allowedTools || [] });
  }
  return [...seen.values()];
}

async function collectCli() {
  const { COMMANDS } = await imp("cli/lib/main.mjs");
  const out = [];
  for (const [id, c] of Object.entries(COMMANDS)) {
    if (c.subcommands) for (const sub of Object.keys(c.subcommands)) out.push({ id: `${id} ${sub}`, owner: owned(id === "extension" ? "app" : id, `CLI group ${id}`) });
    else out.push({ id, owner: "app" });
  }
  return out;
}

/** Every built-in capability, in definition order. */
export async function collectCapabilities() {
  const { STUDIOS_WITH_CAPABILITIES, loadCapabilities } = await imp("app/src/capabilities/registry.js");
  return (await Promise.all(STUDIOS_WITH_CAPABILITIES.map(loadCapabilities))).flatMap((r) => r.list());
}

/** The two generated modules: the command list of the start-up code and the searchable catalog. */
export function renderModules(caps) {
  const note = "// Generated by `npm run capabilities` from app/src/capabilities/defs; do not edit.\n";
  const rows = (list) => list.map((x) => `  ${JSON.stringify(x)},`).join("\n");
  const commands = caps.filter((c) => c.surfaces.command).map((c) => {
    const { id, when = "doc", icon } = c.surfaces.command;
    return [id, c.id, c.surfaces.command.label || c.label, when, ...(icon ? [icon] : [])];
  });
  const catalog = caps.map((c) => ({ id: c.id, label: c.label, summary: c.summary, keywords: c.keywords.join(", ").toLowerCase(), access: c.access, ...(c.surfaces.command && { command: c.surfaces.command.id }), ...(c.surfaces.tool && { tool: c.surfaces.tool }) }));
  return {
    commands: `${note}// Start-up code: [command id, capability id, label, enabled when, icon]\nexport const CAPABILITY_COMMANDS = [\n${rows(commands)}\n];\n`,
    catalog: `${note}// Loaded on demand (command palette): what exists, without the code.\nexport const CATALOG = [\n${rows(catalog)}\n];\n`,
  };
}

export async function collect() {
  const { CATALOG } = await imp("app/src/engine/mcp/server.js");
  const { SUITE_TOOLS } = await imp("app/src/engine/mcp/providers/suite.js");
  const tools = await collectTools(CATALOG);
  // over MCP: the entry tools, the proto_* tools of the server, and every assistant tool the policy offers
  const mcp = [
    ...SUITE_TOOLS.map((id) => ({ id, owner: "app", own: true })),
    ...CATALOG.map((c) => ({ id: c.name, owner: owned(c.name.split("_")[0], `MCP tool ${c.name}`), scope: c.scope, own: true })),
    ...tools.filter((t) => t.mcp === "suite").map((t) => ({ id: t.id, owner: t.owner })),
  ];
  return { commands: await collectCommands(), tools, skills: await collectSkills(), mcp, cli: await collectCli(), capabilities: await collectCapabilities() };
}

// ------------------------------------------------------------------ the page

const code = (list) => list.map((x) => `\`${x}\``).join(", ");
/** Rough size in tokens (4 characters each), rounded so small wording changes do not touch the page. */
const kTokens = (tools) => Math.round(tools.reduce((n, t) => n + t.size, 0) / 4000);

export function render(inv, reference) {
  const of = (kind, id) => inv[kind].filter((x) => x.owner === id);
  const L = [];
  L.push("# Capability matrix", "");
  L.push("Generated by `npm run capabilities` from the code; do not edit. A test fails when this page is out of date. The plan to close the gaps is [concepts/suite-tools-and-skills.md](concepts/suite-tools-and-skills.md).", "");
  L.push("Every item is counted once, for its owner: a studio, or a shared row at the end of the table. *With shared* adds the shared rows a studio uses, without *Whole app*. Ownership rules are in `scripts/capabilities.mjs`.", "");
  L.push("## Coverage", "");
  L.push("| Studio | Commands | Assistant tools | of these read-only | Tools with shared | Skills | MCP tools | CLI commands |", "| --- | --: | --: | --: | --: | --: | --: | --: |");
  for (const o of OWNERS) {
    const t = of("tools", o.id);
    const withShared = o.shared ? "—" : t.length + o.shares.reduce((n, s) => n + of("tools", s).length, 0);
    L.push(`| ${o.label} | ${of("commands", o.id).length} | ${t.length} | ${t.filter((x) => x.readOnly).length} | ${withShared} | ${of("skills", o.id).length} | ${of("mcp", o.id).length} | ${of("cli", o.id).length} |`);
  }
  L.push(`| **Total** | **${inv.commands.length}** | **${inv.tools.length}** | **${inv.tools.filter((x) => x.readOnly).length}** | — | **${inv.skills.length}** | **${inv.mcp.length}** | **${inv.cli.length}** |`, "");
  L.push("*Skills* include one studio guide per studio that has one. *CLI commands* of the whole app work on any `.ofini` file. *MCP tools* are what an external agent can run ([mcp-server.md](mcp-server.md)); what is kept back is listed per studio.", "");

  L.push("## Gaps", "");
  const studios = OWNERS.filter((o) => !o.shared);
  const without = (kind, min = 1) => studios.filter((o) => of(kind, o.id).length < min).map((o) => o.label).join(", ") || "none";
  const named = new Set(inv.skills.flatMap((s) => s.tools));
  const reach = inv.tools.filter((t) => t.mcp).length;
  L.push(`* Studios without assistant tools of their own: ${without("tools")}.`);
  L.push(`* Studios without commands: ${without("commands")}.`);
  L.push(`* Studios with fewer than four skills: ${without("skills", 4)}.`);
  L.push(`* Studios without MCP tools: ${without("mcp")}.`);
  L.push(`* Studios without CLI commands of their own: ${without("cli")}.`);
  L.push(`* Assistant tools an external agent can call over MCP: ${reach} of ${inv.tools.length}.`);
  L.push(`* Assistant tools no skill names: ${inv.tools.filter((t) => !named.has(t.id)).length} of ${inv.tools.length}.`);
  L.push(`* Size of all tool definitions together: about ${kTokens(inv.tools)}k tokens (4 characters per token, an estimate).`);
  const linked = inv.commands.filter((c) => c.capability).length;
  L.push(`* Commands that come from the capability registry, and so have a tool and a CLI command: ${linked} of ${inv.commands.length}. The others have no link to a tool yet.`, "");

  L.push("## Items per studio", "");
  for (const o of OWNERS) {
    L.push(`### ${o.label}`, "");
    const groups = new Map();
    for (const c of of("commands", o.id)) {
      const g = c.id.split(".")[0];
      groups.set(g, [...(groups.get(g) || []), c.id]);
    }
    const line = (title, list) => L.push(`* ${title} (${list.length}): ${list.length ? code(list) : "none"}`);
    if (groups.size) for (const [g, ids] of groups) line(`Commands, ${g}`, ids);
    else line("Commands", []);
    line("Assistant tools", of("tools", o.id).map((x) => x.id));
    line("Skills", of("skills", o.id).map((x) => x.id));
    const own = of("mcp", o.id).filter((x) => x.own);
    if (own.length) line("MCP tools with names of their own", own.map((x) => x.id));
    line("Assistant tools not offered over MCP", of("tools", o.id).filter((x) => !x.mcp).map((x) => x.id));
    line("CLI commands", of("cli", o.id).map((x) => x.id));
    L.push("");
  }
  L.push("## Registry reference", "", "The functions that are defined once in `app/src/capabilities/defs/` ([ADR 0039](adr/0039-capability-registry.md)).", "", ...reference);
  return `${L.join("\n").trimEnd()}\n`;
}

/** Every generated file with its content. */
export async function outputs(inv) {
  const { referenceLines } = await imp("app/src/capabilities/adapters/docs.js");
  const m = renderModules(inv.capabilities);
  return [[OUT, render(inv, referenceLines(inv.capabilities))], [COMMANDS_GEN, m.commands], [CATALOG_GEN, m.catalog]];
}

const read = (f) => (existsSync(f) ? readFileSync(f, "utf8").replace(/\r\n/g, "\n") : "");
/** Generated files that do not match the code. */
export const stale = (outs) => outs.filter(([f, text]) => read(f) !== text).map(([f]) => f);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  // the command modules import commands.gen.js: write it first, so the inventory sees new commands in one run
  if (!check) writeFileSync(COMMANDS_GEN, renderModules(await collectCapabilities()).commands);
  const inv = await collect();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(inv, null, 2));
  } else {
    const outs = await outputs(inv);
    if (check) {
      const old = stale(outs);
      if (old.length) {
        console.error(`Out of date: ${old.join(", ")}. Run: npm run capabilities`);
        process.exit(1);
      }
      console.log("The capability files are up to date.");
    } else {
      for (const [f, text] of outs) writeFileSync(f, text);
      console.log(`Wrote ${outs.map(([f]) => f).join(", ")}`);
    }
  }
}
