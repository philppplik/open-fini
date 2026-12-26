// `ofini scene …`: Scene Studio templates in the terminal (docs/cli.md ▸ Scene templates): list them, make a video
// project from one, add more and fill in their named controls. The same functions as the app and the assistant.
import { addTemplate, controls, library, look } from "../../app/src/scene/ai-design.js";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { STYLES } from "../../app/src/scene/templates/styles.js";
import * as M from "../../app/src/scene/model.js";
import { CliError, EXIT, projectKind, readOfini, writeOfini } from "./project.mjs";
import { needArgs, readInput, withoutExt, writeOutput } from "./io.mjs";
import { basename } from "node:path";

export const SCENE_SUMMARY = "Scene Studio videos: list templates, make a video from them, fill in words, colors and numbers";
const LANG = { type: "string", desc: "Language of the example words: en (default) or de" };
const FORCE = { type: "bool", short: "f", desc: "Overwrite an existing file" };
const langOf = (flags) => {
  const l = flags.lang || "en";
  if (l !== "en" && l !== "de") throw new CliError(`--lang is en or de, not “${l}”.`, EXIT.USAGE);
  return l;
};
/** "title=Hello\nworld" arguments → { title: "Hello⏎world" }; \n in a value is a line break. */
function values(ctx, args) {
  const out = {};
  for (const a of args) {
    const i = a.indexOf("=");
    if (i < 1) throw new CliError(`“${a}” is not a value. Write name=value, for example title="Night market".`, EXIT.USAGE);
    const v = a.slice(i + 1);
    // name=@file.csv reads the value from a file
    if (v[0] === "@" && v.length > 1) out[a.slice(0, i)] = new TextDecoder().decode(readInput(ctx, v.slice(1)).bytes);
    else out[a.slice(0, i)] = v.replace(/\\n/g, "\n");
  }
  return out;
}
const usage = async (fn) => {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof CliError ? err : new CliError(err.message, EXIT.USAGE);
  }
};
function open(ctx, path) {
  const file = readInput(ctx, path);
  const { doc } = readOfini(file.bytes, file.name);
  if (projectKind(doc) !== "scene") throw new CliError(`${path} is a ${projectKind(doc)} file; “ofini scene” works on videos of the Scene Studio.`, EXIT.UNSUPPORTED);
  doc.office.model = M.normalizeScene(doc.office.model);
  return doc;
}
const show = (v) => (v?.table !== undefined ? `${v.rows} rows: ${v.table.split("\n").slice(0, 4).join(" / ").replace(/\t/g, " | ")}${v.rows > 3 ? " …" : ""}` : Array.isArray(v) ? v.map((r) => `${r.l}: ${r.v}`).join("; ") : JSON.stringify(v));
function printControls(ctx, list) {
  const { c } = ctx.out;
  for (const x of list) ctx.out.result(`  ${x.id} ${c.dim(`${x.type}${x.options ? ` (${x.options.join(", ")})` : ""} · ${x.label}`)}  ${show(x.value)}`);
}

async function templates(flags, args, ctx) {
  const lang = langOf(flags);
  if (args.length) {
    const d = await usage(() => library({ id: args[0] }, { lang }));
    if (ctx.out.json) return ctx.out.data(d), EXIT.OK;
    ctx.out.result(`${ctx.out.c.bold(d.name)} ${ctx.out.c.dim(`(${d.id}, ${d.dur} s, ${d.size}${d.transparent ? ", transparent" : ""})`)}\n${d.about}`);
    printControls(ctx, d.controls);
    return EXIT.OK;
  }
  const d = await library({ query: flags.query, kind: flags.assets ? "assets" : "all" }, { lang });
  if (ctx.out.json) return ctx.out.data(d), EXIT.OK;
  for (const [head, list] of [["Templates", d.templates], ["Single assets", d.assets]]) if (list.length) ctx.out.result(`${ctx.out.c.bold(head)}\n${list.map((l) => `  ${l}`).join("\n")}`);
  if (d.note) ctx.out.result(d.note);
  return EXIT.OK;
}

async function make(flags, args, ctx) {
  needArgs(args, 2, "template and file (ofini scene new <template> <file> [name=value …])");
  const [id, file, ...rest] = args;
  const vals = values(ctx, rest);
  const p = M.PRESETS[flags.format || "1080p"];
  if (!p) throw new CliError(`Unknown format “${flags.format}”. Formats: ${Object.keys(M.PRESETS).join(", ")}.`, EXIT.USAGE);
  const out = file === "-" || /\.ofini$/i.test(file) ? file : `${file}.ofini`;
  const title = flags.title || (file === "-" ? "Untitled scene" : basename(withoutExt(out)));
  const base = M.normalizeScene({ title, width: p.width, height: p.height, fps: 30, background: "#000000", ...(flags.style ? { look: { style: styleId(flags.style) } } : {}) });
  const r = await usage(() => addTemplate(base, { id, start: 0, values: vals }, { lang: langOf(flags) }));
  const doc = new Doc({ name: title, studio: "scene", width: p.width, height: p.height, pages: 1 });
  doc.office = new OfficeProject(M.normalizeScene(r.model), "scene");
  return save(ctx, out, doc, flags, { clip: r.result.id, controls: r.result.controls }, `${id}, ${p.width}×${p.height}, ${r.result.end} s`);
}

async function add(flags, args, ctx) {
  needArgs(args, 2, "file and template (ofini scene add <file> <template> [name=value …])");
  const [file, id, ...rest] = args;
  const doc = open(ctx, file);
  const vals = values(ctx, rest);
  const n = (k) => (flags[k] === undefined ? undefined : +flags[k]);
  const r = await usage(() => addTemplate(doc.office.model, { id, start: flags.at, dur: n("dur"), x: n("x"), y: n("y"), scale: n("scale"), values: vals }, { lang: langOf(flags) }));
  doc.office.model = M.normalizeScene(r.model);
  return save(ctx, flags.out || file, doc, { force: !flags.out || flags.force }, { clip: r.result.id, controls: r.result.controls }, `${id} as clip ${r.result.id}, ${r.result.start}–${r.result.end} s`);
}

const styleId = (id) => {
  if (!STYLES[id]) throw new CliError(`There is no style “${id}”. Styles: ${Object.keys(STYLES).join(", ")}.`, EXIT.USAGE);
  return id;
};
/** One style and brand for all templates of a project that follow them. */
async function setLook(flags, args, ctx) {
  needArgs(args, 1, "file (ofini scene look <file> [style=paper accent=#0066cc …])");
  const [file, ...rest] = args;
  const doc = open(ctx, file);
  const { style, ...brand } = values(ctx, rest);
  if (style) styleId(style);
  const bad = Object.keys(brand).find((k) => !["name", "font", "back", "ink", "accent", "up", "down", "brand"].includes(k));
  if (bad) throw new CliError(`Unknown part of a look “${bad}”. Use style, back, ink, accent, up, down, font, name, or brand=none.`, EXIT.USAGE);
  const r = await usage(() => look(doc.office.model, { ...(style ? { style } : {}), ...(brand.brand === "none" ? { brand: null } : Object.keys(brand).length ? { brand } : {}) }));
  if (!rest.length) {
    if (ctx.out.json) return ctx.out.data(r.result), EXIT.OK;
    ctx.out.result(`${ctx.out.c.bold("Style")} ${r.result.look?.style || "night"}  ${Object.entries(r.result.colors).map(([k, v]) => `${k} ${v}`).join("  ")}\n${r.result.styles.map((s) => `  ${s}`).join("\n")}`);
    return EXIT.OK;
  }
  doc.office.model = M.normalizeScene(r.model);
  return save(ctx, flags.out || file, doc, { force: !flags.out || flags.force }, r.result, `${r.result.changed} templates follow the look${r.result.colorsOnly ? `, ${r.result.colorsOnly} take the colors only` : ""}`);
}

async function fill(flags, args, ctx) {
  needArgs(args, 1, "file (ofini scene fill <file> [name=value …])");
  const [file, ...rest] = args;
  const doc = open(ctx, file);
  const m = doc.office.model;
  const vals = values(ctx, rest);
  const clips = M.clipList(m).filter((c) => c.type === "comp" && m.comps[c.comp]?.controls);
  if (!clips.length) throw new CliError(`${file} has no template with controls.`, EXIT.PROBLEMS);
  const list = flags.clip ? clips.filter((c) => c.id === flags.clip) : clips;
  if (!list.length) throw new CliError(`There is no template clip “${flags.clip}”. There are: ${clips.map((c) => `${c.id} (${c.name})`).join(", ")}.`, EXIT.USAGE);
  if (!rest.length) {
    const d = list.map((c) => controls(m, { id: c.id }).result);
    if (ctx.out.json) return ctx.out.data(d), EXIT.OK;
    for (const x of d) {
      ctx.out.result(`${ctx.out.c.bold(x.name)} ${ctx.out.c.dim(x.id)}`);
      printControls(ctx, x.controls);
    }
    return EXIT.OK;
  }
  if (list.length > 1) throw new CliError(`Several templates are in ${file}: choose one with --clip. ${clips.map((c) => `${c.id} (${c.name})`).join(", ")}.`, EXIT.USAGE);
  const r = await usage(() => controls(m, { id: list[0].id, values: vals }));
  doc.office.model = M.normalizeScene(r.model);
  return save(ctx, flags.out || file, doc, { force: !flags.out || flags.force }, { clip: r.result.id, controls: r.result.controls }, `${Object.keys(vals).join(", ")} set in “${r.result.name}”`);
}

function save(ctx, out, doc, flags, data, text) {
  const bytes = writeOfini(doc);
  writeOutput(ctx, out, bytes, { force: !!flags.force });
  if (ctx.out.json) ctx.out.data({ file: out, bytes: bytes.length, ...data });
  else if (out !== "-") ctx.out.result(`${ctx.out.c.green("wrote")} ${out} ${ctx.out.c.dim(`(${text})`)}`);
  return EXIT.OK;
}

const OUT = { type: "string", short: "o", desc: "Write to this file instead of the input" };
export const SCENE_COMMANDS = {
  templates: { summary: "List templates and single assets, or show the controls of one", usage: "ofini scene templates [<id>] [--query <words>] [--assets]", flags: { query: { type: "string", short: "q", desc: "Only what matches these words" }, assets: { type: "bool", desc: "Only single assets" }, lang: LANG }, run: templates, examples: ["ofini scene templates", "ofini scene templates --query chart", "ofini scene templates papercut --json"] },
  new: { summary: "Make a video project from a template", usage: "ofini scene new <template> <file> [name=value …]", flags: { format: { type: "string", desc: `Picture format: ${Object.keys(M.PRESETS).join(", ")} (default 1080p)` }, style: { type: "string", desc: `Look of templates with styles: ${Object.keys(STYLES).join(", ")}` }, title: { type: "string", desc: "Document title (default: the file name)" }, lang: LANG, force: FORCE }, run: make, examples: ['ofini scene new papercut intro.ofini title="Deep sea"', 'ofini scene new event party.ofini --format vertical day=12 month=July "title=Night\\nmarket"'] },
  add: { summary: "Add a template or an asset to a video project", usage: "ofini scene add <file> <template> [name=value …]", flags: { at: { type: "string", desc: "Start time: seconds or 1:05.5 (default: the end)" }, dur: { type: "string", desc: "Length in seconds" }, x: { type: "string", desc: "Center x in pixels" }, y: { type: "string", desc: "Center y in pixels" }, scale: { type: "string", desc: "1 = designed size" }, out: OUT, lang: LANG, force: FORCE }, run: add, examples: ['ofini scene add film.ofini slab --at 2 name="Kim" role="Baker"', "ofini scene add film.ofini a-sticker --at 4 --x 1600 --y 260"] },
  look: { summary: "Show or set one style and brand for all templates that follow them", usage: "ofini scene look <file> [style=… accent=#… font=… …]", flags: { out: OUT, force: FORCE }, run: setLook, examples: ["ofini scene look film.ofini style=paper", 'ofini scene look film.ofini accent=#0066cc "font=Source Sans 3"'] },
  fill: { summary: "Show or set the words, colors and values of the templates in a project", usage: "ofini scene fill <file> [name=value …]", flags: { clip: { type: "string", desc: "Clip id, when the project has several templates" }, out: OUT, force: FORCE }, run: fill, examples: ["ofini scene fill intro.ofini", 'ofini scene fill intro.ofini title="Hello" -o hello.ofini', "ofini scene fill report.ofini data=@sales.csv"] },
};
