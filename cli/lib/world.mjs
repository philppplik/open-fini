// `ofini world <command>`: World scenes and 3D files from the terminal (docs/cli.md ▸ World, docs/concepts/
// world-studio.md §12, task T16). Every command reads a World scene from an `.ofini` file or any 3D format of §9 (as
// a temporary World model) and works through the engine's pure modules (app/src/engine/world/): outline, validation,
// lint, conversion and export, optimization, scripted operations, a structural diff and the software preview render.
// Commands that write never replace a file without --force (or --in-place for the scene itself).
import { existsSync } from "node:fs";
import { resolve, join, basename, dirname, extname, sep } from "node:path";
import { strFromU8 } from "../../app/vendor/fflate/fflate.js";
import { OpError, apply, applyAll } from "../../app/src/engine/world/ops.js";
import { applyScript } from "../../app/src/engine/world/anim-ops.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { stringify } from "../../app/src/engine/world/serialize.js";
import { summarize, children, roots, sceneList } from "../../app/src/engine/world/tree.js";
import { animatablePaths, animatedTargets, cameraCuts, evaluateAt } from "../../app/src/engine/world/evaluate.js";
import { pbrParams } from "../../app/src/engine/world/pbr.js";

import { toMeshData, fromMeshData } from "../../app/src/engine/world/mesh/ofwm.js";
import { decimate } from "../../app/src/engine/world/mods/decimate.js";
import { seededRandom } from "../../app/src/engine/world/ids.js";
import { bakePlan, surface, uvOverlap } from "../../app/src/engine/world/material/bake.js";
import { bakeForExport, bakeImages, needsBake } from "../../app/src/engine/world/material/bake-run.js";
import { PRESETS, expandPresets, findPresets, presetControls, presetMaterial } from "../../app/src/engine/world/material/presets.js";
import { assign } from "../../app/src/engine/world/material/edit.js";
import { renderBall } from "../../app/src/engine/world/material/ball.js";
import { mapPng } from "../../app/src/engine/world/material/bake-run.js";
import { imagesOf } from "../../app/src/engine/world/material/graph.js";
import { readPng } from "./png-read.mjs";
import { FORMATS, exportModel, optimizeModel } from "../../app/src/engine/world/formats/index.js";
import { UsageError } from "./args.mjs";
import { table, bytes as fmtBytes, sev } from "./term.mjs";
import { expandAll } from "./glob.mjs";
import { CliError, EXIT } from "./project.mjs";
import { plural, withoutExt, readInput, writeOutput, replaceFile, needArgs, eachFile, safeFileName } from "./io.mjs";
import { endpointPath, readEndpoint } from "./mcp.mjs";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { readWorld, worldBytes, problemsOf, assertWritable, baseMesh, evaluatedMesh, bakeModifiers, sceneBounds, meshStats, findScene, findNodes, fmt, vec, isObj } from "./world-model.mjs";
import { LINT_RULES, PROFILES, lintModel, sarif } from "../../app/src/engine/world/lint.js";
import { renderPreview } from "./world-render.mjs";

/** Output formats of `world convert` besides `.ofini`. */
export const MODEL_FORMATS = Object.keys(FORMATS);
const MiB = 1048576;
const isDirOut = (p) => typeof p === "string" && (p.endsWith("/") || p.endsWith(sep));
const triCount = (counts) => Math.max(0, (counts?.c || 0) - 2 * (counts?.f || 0));

async function open(ctx, path, flags = {}) {
  const input = readInput(ctx, path, { name: flags.name });
  return { input, state: await readWorld(input, flags) };
}

/** A scene as a document for the capabilities (capability-cli.mjs): { doc, state, input }. */
export async function openWorld(ctx, path, changes) {
  const { input, state } = await open(ctx, path);
  if (changes) assertWritable(state);
  const doc = new Doc({ name: withoutExt(basename(input.name || "scene")), studio: "world", width: 100, height: 100, pages: 1 });
  doc.office = new OfficeProject(state.model, "world");
  return { doc, state, input };
}

/** Stores the changed document of openWorld(): the written path. */
export async function saveWorld(ctx, { doc, state, input }, flags) {
  const { model } = doc.office;
  if (flags["in-place"]) {
    if (state.source !== "ofini") throw new UsageError("--in-place needs an .ofini scene; use --out.");
    return replaceFile(ctx, input.path, worldBytes(state, model));
  }
  return (await writeScene(ctx, state, model, flags.out, formatOf(flags.out, flags.out === "-" ? "ofini" : undefined), { force: !!flags.force, textures: textureSize(flags) })).written[0];
}

/** --texture-size of an export; the time grows with its square. */
function textureSize(flags) {
  const size = flags["texture-size"] === undefined ? 1024 : Number(flags["texture-size"]);
  if (!(Number.isInteger(size) && size >= 16 && size <= 8192)) throw new UsageError("--texture-size needs a whole number from 16 to 8192.");
  return size;
}

// ------------------------------------------------------------------------------------------------ writing

const UPS = ["y", "z"];
const UNITS = ["m", "cm", "mm", "in", "ft"];

function checkAxes(flags) {
  for (const k of ["up", "in-up"]) if (flags[k] !== undefined && !UPS.includes(flags[k])) throw new UsageError(`--${k} takes y or z.`);
  for (const k of ["units", "in-units"]) if (flags[k] !== undefined && !UNITS.includes(flags[k])) throw new UsageError(`--${k} takes ${UNITS.join(", ")}.`);
}

function formatOf(out, flag) {
  const f = String(flag || (out && out !== "-" ? extname(out).slice(1) : "")).toLowerCase();
  if (!f) throw new UsageError("Name the output format with --format when the output has no extension.");
  if (f !== "ofini" && !MODEL_FORMATS.includes(f)) throw new CliError(`World cannot write “.${f}”. Formats: ofini, ${MODEL_FORMATS.join(", ")}.`, EXIT.UNSUPPORTED);
  return f;
}

/**
 * Writes a scene to `out` in `format`; side files (.bin, .mtl, textures) go next to the main file.
 * @returns {Promise<{ written: string[], report: object|null }>}
 */
async function writeScene(ctx, state, model, out, format, o = {}) {
  if (format === "ofini") return { written: [writeOutput(ctx, out, worldBytes(state, model, basename(withoutExt(out))), { force: o.force })], report: null };
  let res;
  try {
    const graphs = ["glb", "gltf", "obj"].includes(format) ? await bakeGraphs(model, o.scene, o.textures) : { model, lines: [] };
    res = await exportModel(graphs.model, { format, name: out === "-" ? undefined : basename(withoutExt(out)), scene: o.scene, nodes: o.nodes, up: o.up, units: o.units, quantize: o.quantize });
    res.report.baked = [...graphs.lines, ...(res.report.baked || [])];
  } catch (e) {
    throw new CliError(`Export failed: ${e.detail || e.message}`, EXIT.PROBLEMS);
  }
  const main = res.files.find((f) => extname(f.name).slice(1).toLowerCase() === format) || res.files[0];
  if (out === "-") {
    if (res.files.length > 1) throw new CliError(`This ${format} export is several files (${res.files.map((f) => f.name).join(", ")}); write it to a file, or use glb.`, EXIT.UNSUPPORTED);
    return { written: [writeOutput(ctx, "-", main.bytes)], report: res.report };
  }
  const targets = res.files.map((f) => ({ f, path: f === main ? out : join(dirname(out), f.name) }));
  if (!o.force) for (const t of targets) if (existsSync(resolve(ctx.cwd, t.path))) throw new CliError(`${t.path} already exists. Use --force to overwrite it.`, EXIT.IO);
  return { written: targets.map((t) => writeOutput(ctx, t.path, t.f.bytes, { force: o.force })), report: res.report };
}

function reportLines(c, report) {
  if (!report) return [];
  return [
    ...(report.dropped || []).map((t) => `  ${c.yellow("dropped")} ${t}`),
    ...(report.warnings || []).map((t) => `  ${c.yellow("warning")} ${t}`),
    ...(report.baked || []).map((t) => `  ${c.dim("baked")}   ${t}`),
    ...(report.notes || []).map((t) => `  ${c.dim("note")}    ${t}`),
  ];
}

function sayWritten(ctx, written, extra = []) {
  if (written.includes("-")) return;
  const { c } = ctx.out;
  ctx.out.result(written.map((w) => `${c.green("wrote")} ${w}`).join("\n"));
  if (extra.length && !ctx.out.quiet) ctx.out.print(extra.join("\n"));
}

/** The images of a material that this program can decode (PNG). */
function decodeImages(model, material) {
  const images = {};
  const missing = [];
  for (const id of imagesOf(material)) {
    const tex = model.textures?.[id];
    const bytes = model.media?.[tex?.media]?.bytes;
    const img = bytes instanceof Uint8Array ? readPng(bytes) : null;
    if (img) images[id] = { ...img, srgb: tex.color === "srgb", wrap: tex.wrap, filter: tex.filter };
    else missing.push(id);
  }
  return { images, missing };
}

/** glTF and OBJ know images, not nodes: materials that need it are baked for the export. */
async function bakeGraphs(model, scene, size) {
  const { model: next, baked } = await bakeForExport(model, {
    scene,
    size,
    meshOf: async (node) => (await evaluatedMesh(model, node))?.mesh || null,
    imagesFor: async (m, material) => decodeImages(m, material).images,
  });
  return { model: next, lines: baked.map((b) => `Material “${b.name}” as images (${b.size} pixels, ${b.layout === "object" ? "on the UV map of its object" : "as a repeating tile"}).${b.moves ? " It moves; the images show the start of the timeline." : ""}`) };
}

async function applyBake(ctx, model) {
  const b = await bakeModifiers(model);
  for (const w of b.warnings) ctx.out.warn(`${w.node}: ${w.message}`);
  return b.model;
}

// ------------------------------------------------------------------------------------------------ info

function sceneInfo(state) {
  const { model, report } = state;
  const s = summarize(model);
  const meshes = Object.values(model.meshes || {}).map((m) => ({ id: m.id, name: m.name || "", vertices: m.counts?.v || 0, faces: m.counts?.f || 0, triangles: triCount(m.counts), bytes: m.size || 0 }));
  const textures = Object.values(model.textures || {}).map((t) => {
    const md = model.media?.[t.media];
    return { id: t.id, name: t.name || "", mime: md?.mime || null, width: md?.w || null, height: md?.h || null, bytes: md?.bytes?.length ?? md?.size ?? null };
  });
  const extensions = new Set(report?.extensions?.used || []);
  for (const n of Object.values(model.nodes)) for (const k of Object.keys(n.gltfExtensions || {})) extensions.add(k);
  const scenes = sceneList(model).map((sc) => ({ id: sc.id, name: sc.name || "", bounds: sceneBounds(model, sc.id) }));
  const vertices = meshes.reduce((a, m) => a + m.vertices, 0);
  // what the scenes show: every mesh, primitive and shape node (instances count again), modifiers not applied
  const cache = new Map();
  let triangles = 0;
  for (const n of Object.values(model.nodes)) {
    const src = n.type === "instance" ? model.nodes[n.of] : n;
    if (!src) continue;
    const key = src.mesh || src.id;
    if (!cache.has(key)) {
      const m = baseMesh(model, src);
      cache.set(key, m ? meshStats(m).triangles : 0);
    }
    triangles += cache.get(key);
  }
  const memory = { meshes: vertices * 32 + meshes.reduce((a, m) => a + m.triangles, 0) * 12, textures: textures.reduce((a, t) => a + (t.width && t.height ? Math.round(t.width * t.height * 4 * 1.33) : 0), 0) };
  return {
    title: model.meta?.title || "", format: state.format, schema: model.schema, scenes, nodes: s.nodes, byType: s.byType, meshes, triangles,
    materials: Object.values(model.materials || {}).map((m) => ({ id: m.id, name: m.name || "", model: m.model })),
    textures,
    animation: {
      channels: s.channels, keyframes: s.keyframes, seconds: s.channels ? (model.timeline?.end ?? 0) - (model.timeline?.start ?? 0) : 0, fps: model.timeline?.fps ?? 30,
      targets: animatedTargets(model).map((x) => ({ kind: x.kind, id: x.id, name: x.entry.name || "", paths: x.paths })),
      constrained: Object.values(model.nodes).filter((n) => n.track?.target || n.track?.path).map((n) => n.id),
      cuts: cameraCuts(model).map(({ t, camera }) => ({ t, camera })),
      markers: (model.timeline?.markers || []).filter((k) => !k.camera).map(({ t, name }) => ({ t, name: name || "" })),
    },
    extensions: [...extensions].sort(), memory, errors: state.load.errors.length, warnings: state.load.warnings.length,
  };
}

function infoText(c, file, i) {
  const rows = [];
  const names = (list, f) => `${list.slice(0, 8).map(f).join(", ")}${list.length > 8 ? ", …" : ""}`;
  rows.push(["scenes", names(i.scenes, (s) => `${s.name || s.id}${s.bounds ? c.dim(` ${vec(s.bounds.max.map((v, k) => v - s.bounds.min[k]))} m`) : ""}`)]);
  rows.push(["nodes", i.nodes ? `${i.nodes}: ${Object.entries(i.byType).map(([k, v]) => `${v} ${k}`).join(", ")}` : "0"]);
  rows.push(["meshes", i.meshes.length ? `${i.meshes.length}: ${i.meshes.reduce((a, m) => a + m.vertices, 0)} vertices, ${i.meshes.reduce((a, m) => a + m.faces, 0)} faces` : "0"]);
  rows.push(["triangles", String(i.triangles)]);
  rows.push(["materials", i.materials.length ? names(i.materials, (m) => m.name || m.id) : "0"]);
  rows.push(["textures", i.textures.length ? names(i.textures, (t) => `${t.name || t.id}${t.width ? c.dim(` ${t.width}×${t.height}`) : ""}`) : "0"]);
  const a = i.animation;
  const anim = [
    a.channels ? `${plural(a.channels, "channel")} on ${plural(a.targets.length, "target")}, ${plural(a.keyframes, "keyframe")}, ${fmt(a.seconds)} s at ${a.fps} fps` : null,
    a.constrained.length ? `${plural(a.constrained.length, "node")} on a path or looking at a target` : null,
    a.cuts.length ? plural(a.cuts.length, "camera cut") : null,
    a.markers.length ? plural(a.markers.length, "marker") : null,
  ].filter(Boolean);
  rows.push(["animation", anim.join(", ") || "none"]);
  if (i.extensions.length) rows.push(["extensions", i.extensions.join(", ")]);
  rows.push(["memory", `about ${fmtBytes(i.memory.meshes + i.memory.textures)} (meshes ${fmtBytes(i.memory.meshes)}, textures ${fmtBytes(i.memory.textures)})`]);
  rows.push(["health", `${i.errors ? c.red(plural(i.errors, "error")) : c.green("no errors")}${i.warnings ? `, ${c.yellow(plural(i.warnings, "warning"))}` : ""}`]);
  return [`${c.bold(file)}${i.title ? `  ${c.dim("“")}${i.title}${c.dim("”")}` : ""}  ${c.dim(i.format === "ofini" ? `World schema ${i.schema}` : `read as ${FORMATS[i.format].label}`)}`, ...rows.map(([k, v]) => `  ${c.dim(k.padEnd(10))} ${v}`)].join("\n");
}

async function cmdInfo(flags, args, ctx) {
  needArgs(args, 1, "file");
  const files = expandAll(args, ctx.cwd);
  const { worst, results } = await eachFile(ctx, files, async (f) => {
    const { state } = await open(ctx, f, flags);
    const i = sceneInfo(state);
    if (!ctx.out.json) ctx.out.result(infoText(ctx.out.c, f, i) + (files.length > 1 ? "\n" : ""));
    return { code: 0, result: { file: f, ...i } };
  });
  if (ctx.out.json) ctx.out.data(files.length === 1 ? results[0] : results);
  return worst;
}

// ------------------------------------------------------------------------------------------------ tree and inspect

function describeNode(model, n) {
  const x = n.xf || {};
  const parts = [];
  if (x.p?.some((v) => v)) parts.push(`at ${vec(x.p)}`);
  if (x.r?.some((v) => v)) parts.push(`rot ${vec(x.r)}`);
  if (x.s?.some((v) => v !== 1)) parts.push(`scale ${vec(x.s)}`);
  if (n.prim) parts.push(n.prim.kind);
  const m = n.mesh ? model.meshes?.[n.mesh] : null;
  if (m) parts.push(`${m.counts?.v || 0}v ${m.counts?.f || 0}f`);
  if (n.type === "instance") parts.push(`of ${n.of}`);
  if (n.light) parts.push(`${n.light.kind} ${fmt(n.light.power)} ${n.light.unit}`);
  if (n.cam) parts.push(n.cam.kind === "ortho" ? "ortho" : `fov ${fmt(n.cam.fov)}`);
  if (n.mats?.length) parts.push(`mats ${n.mats.map((id) => model.materials?.[id]?.name || id).join(", ")}`);
  if (n.mods?.length) parts.push(`mods ${n.mods.map((d) => (d.on === false ? `(${d.type})` : d.type)).join(", ")}`);
  if (n.anim && Object.keys(n.anim).length) parts.push(`animated ${Object.keys(n.anim).join(", ")}`);
  if (n.track?.path) parts.push(`on path ${n.track.path}`);
  if (n.track?.target) parts.push(`looks at ${n.track.target}`);
  if (n.visible === false) parts.push("hidden");
  return parts.join("  ");
}

async function cmdTree(flags, args, ctx) {
  needArgs(args, 1, "file");
  const { state } = await open(ctx, args[0], flags);
  const { model } = state;
  const max = flags.depth !== undefined ? Number(flags.depth) : Infinity;
  if (flags.depth !== undefined && !(Number.isInteger(max) && max >= 0)) throw new UsageError("--depth needs a whole number (0 or more).");
  const { c } = ctx.out;
  const node = (id, depth, lines) => {
    const n = model.nodes[id];
    const entry = { id, type: n.type, name: n.name || "", summary: describeNode(model, n) };
    lines.push(`${"  ".repeat(depth + 1)}${c.dim(id)} ${n.type} “${entry.name}”${entry.summary ? `  ${c.dim(entry.summary)}` : ""}`);
    const kids = children(model, id) || [];
    if (depth < max) entry.children = kids.map((k) => node(k, depth + 1, lines));
    else if (kids.length) lines.push(`${"  ".repeat(depth + 2)}${c.dim(`… ${plural(kids.length, "child", "children")}`)}`);
    return entry;
  };
  const lines = [];
  let out;
  if (flags.node) out = { nodes: findNodes(model, flags.node).map((n) => node(n.id, 0, lines)) };
  else {
    const scenes = flags.scene !== undefined ? [findScene(model, flags.scene)] : sceneList(model);
    out = {
      scenes: scenes.map((s) => {
        lines.push(`${c.bold(`Scene “${s.name || s.id}”`)} ${c.dim(`(${s.id}${s.camera ? `, camera ${s.camera}` : ""})`)}`);
        return { id: s.id, name: s.name || "", camera: s.camera || null, nodes: (roots(model, s.id) || []).map((id) => node(id, 0, lines)) };
      }),
    };
  }
  if (ctx.out.json) ctx.out.data({ file: args[0], ...out });
  else ctx.out.result(lines.join("\n"));
  return 0;
}

async function cmdInspect(flags, args, ctx) {
  needArgs(args, 1, "file");
  if (!flags.node) throw new UsageError("Name the nodes with --node <ids>.");
  const { state } = await open(ctx, args[0], flags);
  const { model } = state;
  const out = [];
  for (const n of findNodes(model, flags.node)) {
    const src = n.type === "instance" ? model.nodes[n.of] || n : n;
    const mats = (n.mats?.length ? n.mats : src.mats || []).map((id) => model.materials?.[id]).filter(Boolean);
    const { body: _b, ...mesh } = model.meshes?.[src.mesh] || {};
    const entry = { node: n, animatable: { [n.id]: animatablePaths("node", n), ...Object.fromEntries(mats.map((m) => [m.id, animatablePaths("material", m)])) }, ...(mats.length ? { materials: mats } : {}), ...(src.mesh ? { mesh } : {}) };
    if (flags.evaluated) {
      const r = await evaluatedMesh(model, src);
      entry.evaluated = r ? { ...meshStats(r.mesh), modifiers: r.mods, warnings: r.warnings.map((w) => w.message || w.code) } : null;
    }
    out.push(entry);
  }
  // the JSON is the result in both modes (binary data is never part of it)
  ctx.out.result(JSON.stringify(out.length === 1 ? out[0] : out, null, 2));
  return 0;
}

// ------------------------------------------------------------------------------------------------ validate and lint

async function cmdValidate(flags, args, ctx) {
  needArgs(args, 1, "file");
  const files = expandAll(args, ctx.cwd);
  const { c } = ctx.out;
  const { worst, results } = await eachFile(ctx, files, async (f) => {
    const { state } = await open(ctx, f, flags);
    const { errors, warnings } = problemsOf(state);
    const bad = errors.length > 0 || (!!flags.strict && warnings.length > 0);
    if (!ctx.out.json) {
      ctx.out.result(bad ? `${c.red("FAIL")}  ${f}  ${c.dim(`${plural(errors.length, "error")}, ${plural(warnings.length, "warning")}`)}` : `${c.green("ok")}    ${f}${warnings.length ? c.dim(` (${plural(warnings.length, "warning")})`) : ""}`);
      const shown = [...errors, ...(bad || flags.verbose ? warnings : [])];
      if (shown.length && !ctx.out.quiet) ctx.out.print(shown.slice(0, 50).map((x) => `      ${sev(c, x.severity)} ${x.path}: ${x.message}`).join("\n"));
    }
    return { code: bad ? EXIT.PROBLEMS : 0, result: { file: f, ok: !bad, schema: state.model.schema, newer: state.load.newer, errors, warnings } };
  });
  if (ctx.out.json) ctx.out.data(files.length === 1 ? results[0] : results);
  return worst;
}

async function cmdLint(flags, args, ctx) {
  needArgs(args, 1, "file");
  const format = String(flags.format || (ctx.out.json ? "json" : "text")).toLowerCase();
  if (!["text", "json", "sarif"].includes(format)) throw new UsageError(`Unknown format “${flags.format}”. Formats: text, json, sarif.`);
  const profile = String(flags.profile || "web").toLowerCase();
  if (!Object.hasOwn(PROFILES, profile)) throw new UsageError(`Unknown profile “${flags.profile}”. Profiles: ${Object.keys(PROFILES).join(", ")}.`);
  let rules = Object.keys(LINT_RULES);
  if (flags.rules) {
    rules = String(flags.rules).split(",").map((s) => s.trim()).filter(Boolean);
    const unknown = rules.filter((r) => !Object.hasOwn(LINT_RULES, r));
    if (unknown.length) throw new UsageError(`Unknown rule “${unknown.join(", ")}”. Rules: ${Object.keys(LINT_RULES).join(", ")}.`);
  }
  const files = expandAll(args, ctx.cwd);
  const { c } = ctx.out;
  const runs = [];
  const { worst } = await eachFile(ctx, files, async (f) => {
    const { state } = await open(ctx, f, flags);
    const findings = lintModel(state.model, { rules, profile });
    const counts = { error: 0, warning: 0, note: 0 };
    for (const x of findings) counts[x.severity]++;
    const bad = counts.error > 0 || (!!flags.strict && counts.warning > 0);
    runs.push({ file: f, ok: !bad, profile, counts, findings });
    if (format === "text") {
      ctx.out.result(`${c.bold(f)}  ${counts.error ? c.red(plural(counts.error, "error")) : c.green("no errors")}, ${plural(counts.warning, "warning")}, ${plural(counts.note, "note")} ${c.dim(`(${profile})`)}`);
      if (findings.length && !ctx.out.quiet) ctx.out.print(table([], findings.map((x) => [sev(c, x.severity === "note" ? "info" : x.severity), c.dim(x.rule), x.message]), { max: 0 }).replace(/^/gm, "  "));
    }
    return { code: bad ? EXIT.PROBLEMS : 0, result: null };
  });
  if (format === "sarif") ctx.out.raw(`${JSON.stringify(sarif(runs), null, 2)}\n`);
  else if (format === "json") ctx.out.data(files.length === 1 ? runs[0] || null : runs);
  return worst;
}

// ------------------------------------------------------------------------------------------------ convert, export, optimize

async function cmdConvert(flags, args, ctx) {
  needArgs(args, 2, "input and output (ofini world convert <in> <out>)");
  checkAxes(flags);
  const [src, dst] = args;
  const format = formatOf(dst, flags.format);
  const { state } = await open(ctx, src, flags);
  if (state.load.newer) assertWritable(state);
  let model = state.model;
  if (flags["apply-modifiers"]) model = await applyBake(ctx, model);
  const r = await writeScene(ctx, state, model, dst, format, { force: !!flags.force, up: flags.up, units: flags.units, textures: textureSize(flags) });
  if (ctx.out.json) ctx.out.data({ input: src, from: state.format, format, written: r.written, import: state.report || null, export: r.report });
  else sayWritten(ctx, r.written, [...reportLines(ctx.out.c, state.report), ...reportLines(ctx.out.c, r.report)]);
  return 0;
}

async function cmdExport(flags, args, ctx) {
  needArgs(args, 1, "file");
  checkAxes(flags);
  if (!flags.format && !flags.out) throw new UsageError(`Choose a format with --format (${MODEL_FORMATS.join(", ")}).`);
  const format = formatOf(flags.out && !isDirOut(flags.out) ? flags.out : "", flags.format);
  if (format === "ofini") throw new UsageError(`Export writes ${MODEL_FORMATS.join(", ")}; use ofini world convert for .ofini.`);
  const files = expandAll(args, ctx.cwd);
  if (files.length > 1 && flags.out && !isDirOut(flags.out)) throw new UsageError("With several files, --out must be a folder (end it with /).");
  const { worst, results } = await eachFile(ctx, files, async (f) => {
    const { state } = await open(ctx, f, flags);
    let model = state.model;
    if (flags.bake) model = await applyBake(ctx, model);
    const scene = flags.scene !== undefined ? findScene(model, flags.scene).id : undefined;
    const nodes = flags.node ? findNodes(model, flags.node).map((n) => n.id) : undefined;
    let out = flags.out || `${withoutExt(f === "-" ? "scene" : f)}.${format}`;
    if (isDirOut(flags.out)) out = join(flags.out, `${basename(withoutExt(f))}.${format}`);
    const r = await writeScene(ctx, state, model, out, format, { force: !!flags.force, scene, nodes, up: flags.up, units: flags.units, textures: textureSize(flags) });
    if (!ctx.out.json) sayWritten(ctx, r.written, reportLines(ctx.out.c, r.report));
    return { code: 0, result: { file: f, format, written: r.written, report: r.report } };
  });
  if (ctx.out.json) ctx.out.data(files.length === 1 ? results[0] : results);
  return worst;
}

/** The meshoptimizer simplifier (app/vendor/meshopt) in the shape engine/world/optimize.js asks for. */
const meshoptCodec = {
  async simplify(data, { ratio }) {
    const r = await decimate(fromMeshData(data), { ratio, mode: "collapse", preserve: ["border"] });
    return toMeshData(r.mesh);
  },
};

async function cmdOptimize(flags, args, ctx) {
  needArgs(args, 2, "input and output (ofini world optimize <in> <out>)");
  const [src, dst] = args;
  const format = formatOf(dst, flags.format);
  const number = (k, min, max, int = true) => {
    if (flags[k] === undefined) return undefined;
    const v = Number(flags[k]);
    if (!(v >= min && v <= max) || (int && !Number.isInteger(v))) throw new UsageError(`--${k} needs a ${int ? "whole " : ""}number from ${min} to ${max}.`);
    return v;
  };
  let ratio = number("simplify", 0.001, 1, false);
  const maxTris = number("max-tris", 1, 1e9);
  if (ratio !== undefined && maxTris !== undefined) throw new UsageError("Use either --simplify or --max-tris, not both.");
  const textureMax = number("texture-max", 1, 16384);
  if (flags.webp && flags.avif) throw new UsageError("Use either --webp or --avif, not both.");
  const { state } = await open(ctx, src, flags);
  assertWritable(state);
  if (maxTris !== undefined) {
    const total = Object.values(state.model.meshes || {}).reduce((s, m) => s + triCount(m.counts), 0);
    if (total > maxTris) ratio = maxTris / total;
  }
  let res;
  try {
    res = await optimizeModel(state.model, {
      dedupe: !flags["no-dedupe"], weld: !flags["no-weld"], prune: !flags["no-prune"],
      ...(ratio !== undefined && ratio < 1 ? { simplify: ratio } : {}),
      reorder: !!flags.meshopt, textureMax, webp: !!flags.webp, avif: !!flags.avif,
      codecs: { meshopt: meshoptCodec },
    });
  } catch (e) {
    throw new CliError(`Optimization failed: ${e.message}`, EXIT.PROBLEMS);
  }
  const skipped = [...res.report.skipped, ...(flags.quantize && format !== "glb" && format !== "gltf" ? ["quantize (glTF and GLB only)"] : [])];
  const r = await writeScene(ctx, state, res.model, dst, format, { force: !!flags.force, quantize: !!flags.quantize });
  const { before, after, steps } = res.report;
  if (ctx.out.json) ctx.out.data({ input: src, format, written: r.written, steps, skipped, before, after, export: r.report });
  else {
    const { c } = ctx.out;
    for (const s of skipped) ctx.out.warn(`skipped: ${s}`);
    sayWritten(ctx, r.written, [table(["", "before", "after"].map((h) => c.dim(h)), Object.keys(before).map((k) => [`  ${k}`, k === "bytes" ? fmtBytes(before[k]) : String(before[k]), k === "bytes" ? fmtBytes(after[k]) : String(after[k])])), ...reportLines(c, r.report)]);
  }
  return 0;
}

// ------------------------------------------------------------------------------------------------ bake

async function cmdBake(flags, args, ctx) {
  needArgs(args, 1, "file");
  if (!flags.material) throw new UsageError("Name the material with --material <id or name>.");
  const size = flags.size !== undefined ? Number(flags.size) : 2048;
  if (!(Number.isInteger(size) && size >= 1 && size <= 8192)) throw new UsageError("--size needs a whole number from 1 to 8192.");
  const { state } = await open(ctx, args[0], flags);
  const time = flags.time !== undefined ? Number(flags.time) : (state.model.timeline?.start ?? 0);
  if (!(time >= 0)) throw new UsageError("--time needs seconds, 0 or more.");
  const model = evaluateAt(state.model, time);
  const all = Object.values(model.materials || {});
  const mat = model.materials?.[flags.material] || all.find((m) => (m.name || "").toLowerCase() === String(flags.material).toLowerCase());
  if (!mat) throw new UsageError(`No material “${flags.material}”. Materials: ${all.map((m) => `${m.name || m.id} (${m.id})`).join(", ") || "none"}.`);
  const seam = flags.seam !== undefined ? Number(flags.seam) : 0.12;
  if (!(seam >= 0 && seam <= 0.5)) throw new UsageError("--seam needs a number from 0 to 0.5.");
  const dir = flags.out || `${withoutExt(args[0] === "-" ? "scene" : args[0])}-bake`;
  const base = safeFileName(mat.name, mat.id);
  const plan = bakePlan(mat);
  const p = pbrParams(mat);
  const skipped = [];
  let mesh = null;
  if (flags.object) {
    const node = Object.values(model.nodes).find((n) => n.id === flags.object || (n.name || "").toLowerCase() === String(flags.object).toLowerCase());
    const slot = node?.mats?.indexOf(mat.id) ?? -1;
    if (slot < 0) throw new UsageError(`No object “${flags.object}” with this material.`);
    mesh = surface((await evaluatedMesh(model, node))?.mesh, slot);
    if (!mesh) throw new CliError(`“${node.name}” has no UV map.`, EXIT.PROBLEMS);
    if (uvOverlap(mesh) > 0.01) skipped.push(`the UV map of “${node.name}” overlaps or leaves the image: faces that share a place show the same pixels`);
  }
  const { images, missing } = decodeImages(model, mat);
  const file = { baseColor: "baseColor", metalness: "metallic", roughness: "roughness", normal: "normal", emissive: "emissive", height: "height" };
  let ids = ["baseColor", "metalness", "roughness"];
  if (plan.linked.has("normal")) ids.push("normal");
  if (plan.linked.has("emissive") || (p.emissiveStrength > 0 && p.emissive !== "#000000")) ids.push("emissive");
  if (plan.linked.has("height")) ids.push("height");
  const maps = [];
  // an image that cannot be decoded here is still a usable base color map
  const src = p.baseColorTexture ? model.media?.[model.textures?.[p.baseColorTexture]?.media] : null;
  if (src?.bytes && missing.includes(p.baseColorTexture) && !needsBake(mat)) {
    ids = ids.filter((m) => m !== "baseColor");
    maps.push([`${base}-baseColor.${(src.mime.split("/")[1] || "bin").replace("jpeg", "jpg")}`, src.bytes]);
    skipped.push("baseColor is an image texture that cannot be decoded here: copied at its own size");
  } else for (const id of missing) skipped.push(`the image “${model.textures[id]?.name || id}” cannot be decoded here (PNG only) and was left out`);
  for (const n of plan.notes) skipped.push(n.code === "time" ? `the material moves: the images show it at ${time} s (--time chooses another moment)` : n.code === "view" ? `“${mat.graph.nodes[n.node].name || mat.graph.nodes[n.node].type}” depends on the camera: baked as seen straight on` : "its shading model has no maps: baked as a standard material");
  const png = await bakeImages(mat, { maps: ids, size, seam: mesh ? 0 : seam, mesh, images });
  maps.push(...ids.map((m) => [`${base}-${file[m]}.png`, png[m]]));
  if (!flags.force) for (const [n] of maps) if (existsSync(resolve(ctx.cwd, join(dir, n)))) throw new CliError(`${join(dir, n)} already exists. Use --force to overwrite it.`, EXIT.IO);
  const written = maps.map(([n, bytes]) => writeOutput(ctx, join(dir, n), bytes, { force: !!flags.force }));
  if (ctx.out.json) ctx.out.data({ file: args[0], material: mat.id, size, written, skipped });
  else {
    for (const s of skipped) ctx.out.warn(s);
    sayWritten(ctx, written);
  }
  return 0;
}

// ------------------------------------------------------------------------------------------------ materials

/** One picture with a preview ball per starter material, eight in a row. */
function presetSheet(list, cell = 160) {
  const cols = Math.min(8, list.length);
  const [width, height] = [cols * cell, Math.ceil(list.length / cols) * cell];
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) (data[i] = data[i + 1] = data[i + 2] = 48), (data[i + 3] = 255);
  list.forEach((p, n) => {
    const size = cell - 12;
    const ball = renderBall(p.material, { size }).data;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const s = (y * size + x) * 4;
        const d = ((Math.floor(n / cols) * cell + 6 + y) * width + (n % cols) * cell + 6 + x) * 4;
        for (let k = 0; k < 3; k++) data[d + k] += ((ball[s + k] - data[d + k]) * ball[s + 3]) / 255;
      }
  });
  return mapPng({ data, width, height, color: "rgb" });
}

async function cmdMaterials(flags, args, ctx) {
  if (args.length && !flags.add) throw new UsageError("With a scene, --add <id> names the starter material to put into it.");
  if (!flags.add) {
    const list = findPresets(flags.search || "", flags.group || "");
    if (!list.length) throw new CliError(`No starter material fits. Groups: ${[...new Set(PRESETS.map((p) => p.group))].join(", ")}.`, EXIT.PROBLEMS);
    const written = flags.preview ? writeOutput(ctx, flags.preview, presetSheet(list), { force: !!flags.force }) : null;
    if (written === "-") return 0;
    if (ctx.out.json) ctx.out.data({ materials: list.map((p) => ({ id: p.id, name: p.name, group: p.group, tags: p.tags ? p.tags.split(" ") : [], controls: presetControls(p) })), ...(written ? { written } : {}) });
    else {
      ctx.out.print(table(["id", "name", "group", "tags"], list.map((p) => [p.id, p.name, p.group, ctx.out.c.dim(p.tags)])));
      if (written) sayWritten(ctx, [written], [ctx.out.c.dim("  in the order of the list, eight in a row")]);
    }
    return 0;
  }
  needArgs(args, 1, "file");
  if (flags["in-place"] ? flags.out : !flags.out) throw new UsageError("Choose where the changed scene goes: --out <file> or --in-place.");
  const fields = presetMaterial(flags.add, flags["material-name"]);
  if (!fields) throw new UsageError(`No starter material “${flags.add}”. List them with: ofini world materials`);
  const { input, state } = await open(ctx, args[0], flags);
  assertWritable(state);
  if (flags["in-place"] && (input.path === "-" || state.source !== "ofini")) throw new UsageError("--in-place needs an .ofini scene; use --out.");
  const made = apply(state.model, { op: "material.create", fields });
  const id = made.ids[0];
  const nodes = flags.to ? findNodes(made.model, flags.to).map((n) => n.id) : [];
  const ops = assign(made.model, nodes, id);
  if (nodes.length && !ops.length) throw new UsageError(`“${flags.to}” cannot have a material.`);
  const model = ops.length ? applyAll(made.model, ops).model : made.model;
  const written = flags["in-place"] ? replaceFile(ctx, input.path, worldBytes(state, model)) : (await writeScene(ctx, state, model, flags.out, formatOf(flags.out, flags.out === "-" ? "ofini" : undefined), { force: !!flags.force })).written[0];
  if (written === "-") return 0;
  if (ctx.out.json) ctx.out.data({ file: args[0], material: id, preset: flags.add, assigned: ops.map((o) => o.id), written });
  else ctx.out.result(`${ctx.out.c.green("wrote")} ${written}: ${fields.name} (${id})${ops.length ? ` on ${plural(ops.length, "object")}` : ""}`);
  return 0;
}

// ------------------------------------------------------------------------------------------------ apply

/** The clip renders on export in the app; here the scene is packed, linked and placed (scene/world-link.js). */
async function cmdSend(flags, args, ctx) {
  needArgs(args, 1, "scene");
  if (!flags.to) throw new UsageError("Name the film with --to <film.ofini>.");
  const { input, state } = await open(ctx, args[0], flags);
  assertWritable(state);
  const [L, M, { loadOfini, saveOfini }, { Doc }, { OfficeProject }] = await Promise.all([import("../../app/src/scene/world-link.js"), import("../../app/src/scene/model.js"), import("../../app/src/core/ofini.js"), import("../../app/src/core/doc.js"), import("../../app/src/core/office.js")]);
  const name = state.source === "ofini" && state.doc.name ? state.doc.name : basename(withoutExt(state.name));
  const linked = !flags.copy && state.source === "ofini" && input.path !== "-";
  const original = linked ? { id: state.doc.id, path: resolve(ctx.cwd, input.path), office: { kind: "world" } } : null;
  const second = (k) => {
    if (flags[k] === undefined) return null;
    const v = Number(flags[k]);
    if (!Number.isFinite(v) || v < 0) throw new UsageError(`--${k} takes seconds.`);
    return v;
  };
  const cameras = L.worldFacts(state.model).cameras;
  const camera = flags.camera ? cameras.find((c) => c.id === flags.camera || c.name.toLowerCase() === String(flags.camera).toLowerCase())?.id || flags.camera : null;
  let plan;
  try {
    plan = L.renderPlan(state.model, { from: second("from"), to: second("until"), camera, transparent: flags.transparent || undefined });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const item = await L.worldItem(state.model, { id: original?.id, path: original?.path, name, linked });
  const exists = existsSync(resolve(ctx.cwd, flags.to));
  let doc;
  if (exists) {
    doc = await loadOfini(readInput(ctx, flags.to).bytes);
    if (doc.office?.kind !== "scene") throw new CliError(`${flags.to} is not a film of the Scene Studio.`, EXIT.PROBLEMS);
  } else {
    const title = basename(withoutExt(flags.to));
    doc = new Doc({ name: title, studio: "scene", width: item.facts.w, height: item.facts.h, pages: 1 });
    doc.office = new OfficeProject(M.emptyScene({ width: item.facts.w, height: item.facts.h, fps: item.facts.fps, title }), "scene");
  }
  const film = exists ? M.normalizeScene(doc.office.model) : doc.office.model;
  const start = second("start");
  const whole = flags.from === undefined && flags.until === undefined;
  const r = L.sendWorld(film, item, { original, view: plan.view, from: plan.from - (state.model.timeline?.start || 0), dur: item.facts.still && whole ? null : plan.to - plan.from, start, again: start !== null });
  doc.office.model = r.model;
  const bytes = await saveOfini(doc);
  const out = flags.out || flags.to;
  const written = out === flags.to && exists ? (replaceFile(ctx, out, bytes), out) : writeOutput(ctx, out, bytes, { force: !!flags.force });
  if (written === "-") return EXIT.OK;
  const c = r.model.clips[r.clip];
  const report = { film: written, created: !exists, updated: r.updated, clip: r.clip, media: r.media, start: c.start, duration: c.dur, camera: c.view.camera, transparent: c.view.transparent, linked };
  if (ctx.out.json) ctx.out.data(report);
  else sayWritten(ctx, [written], [`  ${r.updated ? "Updated" : "Added"} “${name}” at ${fmt(c.start)} s for ${fmt(c.dur)} s (clip ${r.clip}${linked ? ", linked" : ""}).`]);
  return EXIT.OK;
}

async function cmdApply(flags, args, ctx) {
  needArgs(args, 1, "file");
  if (!flags.ops && args.length < 2) throw new UsageError("Give the operations as a JSON file, - for standard input, or --ops '<json>'.");
  if (flags.ops && args.length > 1) throw new UsageError("Use either an operations file or --ops, not both.");
  if (args[0] === "-" && args[1] === "-") throw new UsageError("Only one of the scene and the operations can come from standard input.");
  if (flags["in-place"] && flags.out) throw new UsageError("Use either --in-place or --out, not both.");
  if (!flags["in-place"] && !flags.out && !flags["dry-run"]) throw new UsageError("Choose where the changed scene goes: --out <file>, --in-place, or --dry-run to only check.");
  const { input, state } = await open(ctx, args[0], flags);
  assertWritable(state);
  if (flags["in-place"] && (input.path === "-" || state.source !== "ofini")) throw new UsageError("--in-place needs an .ofini scene; use --out.");
  const text = flags.ops ? String(flags.ops) : strFromU8(readInput(ctx, args[1], { name: "ops.json" }).bytes);
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new CliError(`The operations are not valid JSON (${e.message}).`, EXIT.PROBLEMS);
  }
  let ops = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.ops) && json.op !== "batch" ? json.ops : isObj(json) ? [json] : null;
  if (!ops || !ops.length) throw new CliError("Expected an operation object, an array of operations or { \"ops\": [...] }.", EXIT.PROBLEMS);
  try {
    ops = expandPresets(ops);
  } catch (e) {
    throw new CliError(e.message, EXIT.PROBLEMS);
  }
  const seed = flags.seed !== undefined ? Number(flags.seed) : null;
  if (seed !== null && !Number.isInteger(seed)) throw new UsageError("--seed needs an integer.");
  const opts = seed !== null ? { random: seededRandom(seed) } : {};
  let res;
  try {
    res = applyScript(state.model, ops, opts);
  } catch (e) {
    if (e instanceof OpError) throw new CliError(`Operation failed (${e.code || "error"}): ${e.message}`, EXIT.PROBLEMS);
    throw e;
  }
  const v = validate(res.model);
  if (!v.ok) throw new CliError(`The result is not a valid scene: ${v.errors.slice(0, 3).map((x) => `${x.path}: ${x.message}`).join("; ")}`, EXIT.PROBLEMS);
  const changed = res.model !== state.model;
  let written = null;
  if (!flags["dry-run"]) {
    if (flags["in-place"]) written = changed ? replaceFile(ctx, input.path, worldBytes(state, res.model)) : null;
    else written = (await writeScene(ctx, state, res.model, flags.out, formatOf(flags.out, flags.out === "-" ? "ofini" : undefined), { force: !!flags.force })).written[0];
  }
  const out = { file: args[0], ops: ops.length, changed, ids: res.ids || [], ...(res.map ? { map: res.map } : {}), written, warnings: v.warnings.length };
  if (ctx.out.json) {
    if (written !== "-") ctx.out.data(out);
  } else if (written !== "-") {
    const { c } = ctx.out;
    ctx.out.result(!changed ? c.dim("No change (the operations left the scene as it was).") : `${written ? `${c.green("wrote")} ${written}` : c.dim("dry run: valid")}: ${plural(ops.length, "operation")}, ${plural(out.ids.length, "entry", "entries")} touched${out.ids.length ? c.dim(` (${out.ids.slice(0, 8).join(", ")}${out.ids.length > 8 ? ", …" : ""})`) : ""}`);
  }
  return 0;
}

// ------------------------------------------------------------------------------------------------ diff

const changedFields = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].filter((k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])).sort();

/** Structural differences of two models: [{ kind: "+"|"-"|"~", what, id, detail }]. */
export function diffWorlds(A, B) {
  const a = JSON.parse(stringify(A));
  const b = JSON.parse(stringify(B));
  const changes = [];
  const add = (kind, what, id, detail = "") => changes.push({ kind, what, id, detail });
  for (const k of changedFields(a.meta, b.meta)) if (k !== "created") add("~", "meta", k, `${JSON.stringify(a.meta?.[k]) ?? "–"} → ${JSON.stringify(b.meta?.[k]) ?? "–"}`);
  for (const [map, what] of [["scenes", "scene"], ["nodes", "node"], ["meshes", "mesh"], ["materials", "material"], ["shaders", "shader"], ["textures", "texture"], ["envs", "environment"], ["renders", "render"], ["media", "media"]]) {
    const x = a[map] || {};
    const y = b[map] || {};
    for (const id of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) {
      const name = (e) => `“${e?.name || ""}”`;
      if (!(id in x)) add("+", what, id, name(y[id]));
      else if (!(id in y)) add("-", what, id, name(x[id]));
      else {
        const fields = changedFields(x[id], y[id]);
        if (!fields.length) continue;
        const counts = what === "mesh" && x[id].hash !== y[id].hash ? ` (${x[id].counts?.v} → ${y[id].counts?.v} vertices, ${x[id].counts?.f} → ${y[id].counts?.f} faces)` : "";
        add("~", what, id, `${name(y[id])}: ${fields.join(", ")}${counts}`);
      }
    }
  }
  for (const k of changedFields(a.timeline, b.timeline)) add("~", "timeline", k);
  return changes;
}

async function cmdDiff(flags, args, ctx) {
  needArgs(args, 2, "two scenes");
  const a = (await open(ctx, args[0], flags)).state;
  const b = (await open(ctx, args[1], flags)).state;
  const changes = diffWorlds(a.model, b.model);
  const counts = { added: changes.filter((x) => x.kind === "+").length, removed: changes.filter((x) => x.kind === "-").length, changed: changes.filter((x) => x.kind === "~").length };
  if (ctx.out.json) ctx.out.data({ a: args[0], b: args[1], same: !changes.length, counts, changes });
  else if (!changes.length) ctx.out.result(ctx.out.c.green("The scenes are the same."));
  else {
    const { c } = ctx.out;
    const col = { "+": c.green, "-": c.red, "~": c.yellow };
    ctx.out.result(table([], changes.map((x) => [col[x.kind](x.kind), x.what, c.dim(x.id), x.detail]), { max: 0 }));
    ctx.out.print(c.dim(`${counts.added} added, ${counts.removed} removed, ${counts.changed} changed`));
  }
  return changes.length ? EXIT.PROBLEMS : 0;
}

// ------------------------------------------------------------------------------------------------ render

async function cmdRender(flags, args, ctx) {
  needArgs(args, 1, "file");
  const m = /^(\d+)(?:[x×](\d+))?$/.exec(String(flags.size || "1024x1024"));
  const width = m ? Number(m[1]) : 0;
  const height = m ? Number(m[2] || m[1]) : 0;
  if (!(width >= 1 && height >= 1 && width <= 8192 && height <= 8192)) throw new UsageError("--size takes WIDTHxHEIGHT, at most 8192 per side.");
  const frames = flags.turntable !== undefined ? Number(flags.turntable) : 1;
  if (!(Number.isInteger(frames) && frames >= 1 && frames <= 720)) throw new UsageError("--turntable takes a frame count from 1 to 720.");
  if (flags.background !== undefined && !/^#[0-9a-f]{6}$/i.test(flags.background)) throw new UsageError("--background takes a color such as #ffffff.");
  if (flags.transparent && flags.background !== undefined) throw new UsageError("Use either --background or --transparent.");
  if (!flags.preview) {
    const running = !!readEndpoint(flags.endpoint || endpointPath(ctx.io.env || process.env));
    throw new CliError(
      running ? "GPU rendering through the running app is not available yet. Use --preview for the software render." : "GPU rendering needs the running OpenFini desktop app, and none was found. Use --preview for the software render.",
      EXIT.UNSUPPORTED,
    );
  }
  const time = flags.time !== undefined ? Number(flags.time) : null;
  if (time !== null && !(Number.isFinite(time) && time >= 0)) throw new UsageError("--time takes seconds (0 or more).");
  const { state } = await open(ctx, args[0], flags);
  const model = evaluateAt(state.model, time ?? state.model.timeline?.start ?? 0);
  const scene = findScene(model, flags.scene);
  const camera = flags.camera ? findNodes(model, flags.camera).find((n) => n.type === "camera") : null;
  if (flags.camera && !camera) throw new UsageError(`“${flags.camera}” is not a camera.`);
  const stem = withoutExt(args[0] === "-" ? "scene" : args[0]);
  const folder = frames > 1;
  if (folder && flags.out === "-") throw new UsageError("A turntable is several files; give --out a folder.");
  const paths = Array.from({ length: frames }, (_, i) => (folder ? join(flags.out || `${stem}-turntable`, `frame-${String(i + 1).padStart(4, "0")}.png`) : isDirOut(flags.out) ? join(flags.out, `${basename(stem)}.png`) : flags.out || `${stem}.png`));
  if (!flags.force) for (const p of paths) if (p !== "-" && existsSync(resolve(ctx.cwd, p))) throw new CliError(`${p} already exists. Use --force to overwrite it.`, EXIT.IO);
  const r = await renderPreview(model, { width, height, scene: scene.id, camera: camera?.id, frames, edges: !!flags.edges, background: flags.transparent ? null : flags.background });
  for (const w of r.warnings) ctx.out.warn(w);
  const written = r.images.map((bytes, i) => writeOutput(ctx, paths[i], bytes, { force: !!flags.force }));
  if (ctx.out.json) {
    if (!written.includes("-")) ctx.out.data({ file: args[0], written, width, height, frames, triangles: r.triangles, approximate: true });
  } else sayWritten(ctx, written.length > 4 ? [`${plural(written.length, "frame")} to ${dirname(written[0])}`] : written, [ctx.out.c.dim("  software preview (approximate: no shadows, image lighting or textures)")]);
  return 0;
}

// ------------------------------------------------------------------------------------------------ command table

const IO = { name: { type: "string", desc: "File name to assume for standard input (-)" }, "in-up": { type: "string", desc: "Up axis of a 3D input file: y or z (default per format)" }, "in-units": { type: "string", desc: "Units of a 3D input file: m, cm, mm, in or ft (default per format)" } };
const FORCE = { force: { type: "bool", short: "f", desc: "Overwrite existing files" } };
/** Also for the commands of the registry (capability-cli.mjs). */
export const TEXTURES = { "texture-size": { type: "string", desc: "Edge of the images that materials made of nodes become in glTF and OBJ, in pixels (default 1024); smaller is much faster" } };
const AXES = { up: { type: "string", desc: "Up axis of OBJ, STL and PLY output: y or z" }, units: { type: "string", desc: "Units of OBJ, STL and PLY output: m, cm, mm, in or ft" } };

export const WORLD_SUMMARY = "3D scenes: info, outline, lint, convert, optimize, export, scripted edits and preview render (Labs)";

export const WORLD_COMMANDS = {
  info: { summary: "Scenes, nodes, meshes, materials, textures, animation, bounds and memory", usage: "ofini world info <file...>", flags: { ...IO }, run: cmdInfo, examples: ["ofini world info scene.ofini", "ofini world info 'models/*.glb' --json"] },
  tree: { summary: "The scene outline (ids, types, names, transforms, meshes, materials, modifiers)", usage: "ofini world tree <file> [--scene <s>] [--node <ids>] [--depth <n>]", flags: { ...IO, scene: { type: "string", desc: "Scene id, name or number (default: every scene)" }, node: { type: "string", desc: "Only these nodes and their children (ids or names, comma-separated)" }, depth: { type: "string", short: "d", desc: "Levels below the starting nodes (0: only them)" } }, run: cmdTree, examples: ["ofini world tree scene.ofini", "ofini world tree chair.glb --depth 1"] },
  inspect: { summary: "Full JSON of nodes, their materials and meshes", usage: "ofini world inspect <file> --node <ids> [--evaluated]", flags: { ...IO, node: { type: "string", desc: "Node ids or names (comma-separated)" }, evaluated: { type: "bool", desc: "Add the statistics of the mesh after the modifier stack" } }, run: cmdInspect, examples: ["ofini world inspect scene.ofini --node Product --evaluated"] },
  validate: { summary: "Check schema, references, limits and mesh bodies; exit code 1 on errors", usage: "ofini world validate <file...> [--strict]", flags: { ...IO, strict: { type: "bool", desc: "Treat warnings as errors" }, verbose: { type: "bool", short: "v", desc: "Also list warnings of valid scenes" } }, run: cmdValidate, examples: ["ofini world validate 'scenes/*.ofini'"] },
  lint: {
    summary: "Scene lint with budgets per profile; exit code 1 on errors",
    usage: "ofini world lint <file...> [--rules <ids>] [--format text|json|sarif] [--profile web|print|realtime]",
    flags: { ...IO, rules: { type: "string", desc: "Rules to run (default all)" }, format: { type: "string", short: "t", desc: "text (default), json or sarif (for CI annotations)" }, profile: { type: "string", desc: "Budgets: web (default), print or realtime" }, strict: { type: "bool", desc: "Exit code 1 also for warnings" } },
    details: Object.entries(LINT_RULES).map(([k, v]) => `${k.padEnd(17)} ${v.severity.padEnd(8)} ${v.summary}`),
    run: cmdLint,
    examples: ["ofini world lint scene.ofini --profile print", "ofini world lint 'models/*.glb' --format sarif > world.sarif"],
  },
  convert: { summary: "Convert between .ofini (World), GLB, glTF, OBJ, STL and PLY", usage: "ofini world convert <in> <out> [--up y|z] [--units m|cm|mm|in] [--apply-modifiers]", flags: { ...IO, ...FORCE, ...AXES, ...TEXTURES, format: { type: "string", short: "t", desc: "Output format when the output name has no extension" }, "apply-modifiers": { type: "bool", desc: "Write meshes with their modifier stacks applied" } }, run: cmdConvert, examples: ["ofini world convert chair.glb chair.ofini", "ofini world convert scene.ofini part.stl --apply-modifiers"] },
  optimize: { summary: "Smaller models: merge duplicates, weld, prune, simplify, quantize; with a report", usage: "ofini world optimize <in> <out> [--simplify 0.5|--max-tris <n>] [--meshopt] [--quantize] [--texture-max 2048] [--webp|--avif]", flags: { ...IO, ...FORCE, format: { type: "string", short: "t", desc: "Output format when the output name has no extension" }, simplify: { type: "string", desc: "Triangle ratio to keep, e.g. 0.5" }, "max-tris": { type: "string", desc: "Simplify to about this many triangles" }, meshopt: { type: "bool", desc: "Reorder for the vertex cache (skipped without the encoder)" }, quantize: { type: "bool", desc: "glTF and GLB: KHR_mesh_quantization" }, "texture-max": { type: "string", desc: "Largest image edge (needs an image codec: skipped headless)" }, webp: { type: "bool", desc: "Images as WebP (needs an image codec: skipped headless)" }, avif: { type: "bool", desc: "Images as AVIF (needs an image codec: skipped headless)" }, dedupe: { type: "bool", desc: "Merge equal meshes and materials (on by default)" }, prune: { type: "bool", desc: "Remove unused entries (on by default)" }, "no-dedupe": { type: "bool", desc: "Keep duplicates" }, "no-weld": { type: "bool", desc: "Keep duplicate vertices" }, "no-prune": { type: "bool", desc: "Keep unused entries" } }, run: cmdOptimize, examples: ["ofini world optimize scan.glb web.glb --max-tris 100000 --quantize"] },
  export: { summary: "Export a scene or some nodes to GLB, glTF, OBJ, STL or PLY", usage: "ofini world export <file...> --format glb|gltf|obj|stl|ply [--scene <s>] [--node <ids>] [--bake] [--out <path>]", flags: { ...IO, ...FORCE, ...AXES, ...TEXTURES, format: { type: "string", short: "t", desc: MODEL_FORMATS.join(", ") }, out: { type: "string", short: "o", desc: "Output file, folder (ending in /) or - for standard output" }, scene: { type: "string", desc: "Scene id, name or number (default: the first)" }, node: { type: "string", desc: "Only these nodes and their children" }, bake: { type: "bool", desc: "Apply modifier stacks first" } }, run: cmdExport, examples: ["ofini world export scene.ofini --format glb", "ofini world export scene.ofini -t stl --node Box --bake -o box.stl"] },
  bake: { summary: "Bake a material's nodes into images: color, metal, roughness, normal, emission, height", usage: "ofini world bake <file> --material <id> [--size 2048] [--object <node>] [--seam 0.12] [--time <s>] [--out <folder>]", flags: { ...IO, ...FORCE, material: { type: "string", desc: "Material id or name" }, size: { type: "string", desc: "Edge of the maps in pixels (default 2048)" }, object: { type: "string", desc: "Bake on the UV map of this object instead of a repeating tile" }, seam: { type: "string", desc: "Part of the tile that crossfades to its other side, 0 to 0.5 (default 0.12)" }, time: { type: "string", desc: "Moment of a moving material in seconds (default: the start of the timeline)" }, out: { type: "string", short: "o", desc: "Output folder (default: <name>-bake)" } }, run: cmdBake, examples: ["ofini world bake scene.ofini --material Red --size 512"] },
  materials: {
    summary: "Starter materials: list, search, preview, or put one into a scene",
    usage: "ofini world materials [--search <words>] [--group <g>] [--preview <png>] | <file> --add <id> [--to <nodes>] (--out <file> | --in-place)",
    flags: { ...IO, ...FORCE, search: { type: "string", desc: "Words to look for in names, groups and tags" }, group: { type: "string", desc: [...new Set(PRESETS.map((p) => p.group))].join(", ") }, preview: { type: "string", desc: "Write a PNG with a picture of every listed material" }, add: { type: "string", desc: "Id of the starter material to add to the scene" }, to: { type: "string", desc: "Objects that get it (ids or names, comma-separated)" }, "material-name": { type: "string", desc: "Name of the new material" }, out: { type: "string", short: "o", desc: "Write the changed scene here" }, "in-place": { type: "bool", desc: "Replace the scene file (atomically)" } },
    details: ["The ids are stable. In `ofini world apply`, { \"op\": \"material.create\", \"id\": \"mtoak\", \"preset\": \"oak\" } does the same.", "--json lists the controls of each material with their path for material.update."],
    run: cmdMaterials,
    examples: ["ofini world materials --search metal", "ofini world materials --preview materials.png", "ofini world materials scene.ofini --add oak --to Floor --in-place"],
  },
  apply: {
    summary: "Apply World operations from JSON as one all-or-nothing batch",
    usage: "ofini world apply <file> <ops.json|-> (--out <file> | --in-place | --dry-run) [--seed <n>]",
    flags: { ...IO, ...FORCE, out: { type: "string", short: "o", desc: "Write the changed scene here" }, "in-place": { type: "bool", desc: "Replace the scene file (atomically)" }, "dry-run": { type: "bool", short: "n", desc: "Check only; write nothing" }, ops: { type: "string", desc: "The operations as a JSON string instead of a file" }, seed: { type: "string", desc: "Seed for new ids (reproducible scripts)" } },
    details: ["Operations are the engine's (node.create, node.update, node.move, node.delete, material.create, scene.update, …).", "Animation: anim.key { id, t, set: { \"xf.p\": [x, y, z] }, ease? }, anim.unkey, anim.clear, anim.turntable, anim.orbit, anim.dolly, anim.followPath, anim.lookAt, anim.cut and anim.marker; `ofini world inspect` lists what each node can animate.", "One object, an array, or { \"ops\": [...] }; several run as one batch."],
    run: cmdApply,
    examples: ["ofini world apply scene.ofini ops.json --in-place", "ofini world apply scene.ofini --ops '{\"op\":\"node.create\",\"type\":\"mesh\"}' -o out.ofini", "ofini world apply scene.ofini --ops '{\"op\":\"anim.turntable\",\"ids\":[\"n1\"]}' --in-place"],
  },
  diff: { summary: "Structural diff of two scenes; exit code 1 when they differ", usage: "ofini world diff <a> <b>", flags: { ...IO }, run: cmdDiff, examples: ["ofini world diff v1.ofini v2.ofini"] },
  send: {
    summary: "Put a scene on the timeline of a film (Scene Studio) as a linked clip, or update it there",
    usage: "ofini world send <scene> --to <film.ofini> [--camera <id>] [--transparent] [--from <s>] [--until <s>] [--start <s>] [--copy] [--out <file>]",
    flags: { ...IO, ...FORCE, to: { type: "string", desc: "The film; a new one is created when the file does not exist" }, camera: { type: "string", desc: "Camera id or name (default: the scene's camera with its cuts)" }, transparent: { type: "bool", desc: "No background, to put it over other clips" }, from: { type: "string", desc: "First second of the scene's timeline" }, until: { type: "string", desc: "Last second of the scene's timeline" }, start: { type: "string", desc: "Second of the film where it starts (adds a further clip)" }, copy: { type: "bool", desc: "An independent copy without a link" }, out: { type: "string", short: "o", desc: "Write the film here instead of changing it" } },
    details: ["A film that shows this scene already gets its new version; clips keep their place, length and look."],
    run: cmdSend,
    examples: ["ofini world send shoe.ofini --to film.ofini", "ofini world send logo.ofini --to film.ofini --transparent --start 2"],
  },
  render: {
    summary: "Render to PNG: --preview is the software rasterizer (approximate)",
    usage: "ofini world render <file> --preview [--camera <id>] [--size 1024x1024] [--time <s>] [--turntable <n>] [--out <file|folder>]",
    flags: { ...IO, ...FORCE, preview: { type: "bool", desc: "Software render, works without the app" }, camera: { type: "string", desc: "Camera node (default: the scene's camera)" }, scene: { type: "string", desc: "Scene id, name or number (default: the first)" }, size: { type: "string", desc: "WIDTHxHEIGHT (default 1024x1024)" }, time: { type: "string", desc: "Seconds on the timeline (default: its start)" }, turntable: { type: "string", desc: "Number of frames of one turn around the vertical axis" }, out: { type: "string", short: "o", desc: "PNG file, folder for a turntable, or -" }, background: { type: "string", desc: "Background color, e.g. #ffffff" }, transparent: { type: "bool", desc: "No background" }, edges: { type: "bool", desc: "Draw polygon edges" }, endpoint: { type: "string", desc: "Endpoint file of the app (default: the app's data folder)" } },
    details: ["Without --preview the render needs the running desktop app (exit code 4 otherwise)."],
    run: cmdRender,
    examples: ["ofini world render scene.ofini --preview", "ofini world render chair.glb --preview --size 512x512 --turntable 36 -o frames/"],
  },
};

