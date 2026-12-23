// Prototype HTML export of the Proto Studio (docs/proto-studio.md ▸ Prototypes ▸ Export as an HTML prototype). Pure:
// no DOM. One self-contained, offline HTML file that plays a design's prototype the way the in-app preview does: the
// player is the same code (proto/player/core.js, render.js, animate.js, state.js and the engine modules they use),
// bundled by scripts/proto-runtime.mjs into prototype-runtime.gen.js and inlined here, so frames, every trigger and
// action (navigate, overlays, back, scroll to, variants, variables and expressions, conditions) and every transition
// (smart animate included) behave alike in both. Used by the Prototype menu (Export Prototype as HTML), the Code
// panel's format list, `ofini proto export --format prototype-html` and the assistant's `proto_to_code` tool (through
// codegen/index.js ▸ exportCode).
//
//   exportPrototype(model, opts?) → Promise<{ format, files: [{ path, text }], entry, warnings, stats }>
//     opts: { flow?: id, start?: layer id, page?: id, title?, lang?, labels?: { flow, back, restart, current, prototype,
//             empty, noscript }, runtime?: string (tests) }
//     stats: { screens, flows, interactions, media, bytes }
//
// Safety of the file: the design travels as JSON in <script type="application/json"> with <, >, &, U+2028 and U+2029
// escaped (no way to close the element or start markup); the title is HTML-escaped; the player builds everything with
// DOM calls (textContent, never innerHTML, no inline event handlers); a Content-Security-Policy allows only the
// player's own inline script (by its SHA-256 hash), inline styles and data:/blob: images, so nothing is fetched from a
// network and no other script can run. Images are embedded as base64; fonts are not (the viewer's installed fonts or
// the CSS fallbacks show). Links of `openUrl` actions open in a new tab (http, https, mailto and tel only).
import { RUNTIME_JS } from "./prototype-runtime.gen.js";
import { pageList, descendants } from "./tree.js";
import { interactionProblems, flowGraph, topOf } from "./interactions.js";
import { startOf } from "../../proto/player/state.js";
import { escHtml } from "./codegen/util.js";
import { normalizeMesh, meshKey } from "../paint/mesh-gradient.js";
import { meshPng } from "../paint/mesh-image.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/svg+xml"]);

export const PROTOTYPE_FORMAT = "prototype-html";
export const PROTOTYPE_FILE = "prototype.html";

export const DEFAULT_LABELS = Object.freeze({
  flow: "Flow",
  back: "Back",
  restart: "Restart",
  current: "Current frame",
  prototype: "Prototype",
  empty: "There is no frame to play.",
  noscript: "This prototype needs JavaScript to play.",
});

/** The player's chrome (the in-app player's look, app/styles/proto.css ▸ .of-proto-player, without the device frame). */
export const PLAYER_CSS = `html,body{margin:0;height:100%;background:#1f1f23;color:#f4f4f5;font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.of-proto-player{position:fixed;inset:0;display:flex;flex-direction:column}
.of-proto-player__bar{display:flex;align-items:center;gap:6px;padding:6px 10px;background:#2a2a30;border-bottom:1px solid #3a3a42;flex:0 0 auto}
.of-proto-player__btn{min-width:28px;height:26px;padding:0 6px;border:1px solid #44444c;border-radius:5px;background:#1f1f23;color:inherit;font:inherit;cursor:pointer}
.of-proto-player__btn:disabled{opacity:.4;cursor:default}
.of-proto-player__flows{height:26px;max-width:220px;padding:0 6px;border:1px solid #44444c;border-radius:5px;background:#1f1f23;color:inherit;font:inherit}
.of-proto-player__flows[hidden]{display:none}
.of-proto-player__title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;color:#c4c4cc}
.of-proto-player__stage{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
.of-proto-player__fit{position:relative;flex:0 0 auto}
.of-proto-player__device{position:absolute;left:0;top:0;transform-origin:0 0}
.of-proto-player__viewport{position:relative;overflow:hidden;background:#fff;outline:none;isolation:isolate;box-shadow:0 20px 60px rgba(0,0,0,.5)}
html.is-clear,.is-clear body{background:transparent}
.is-clear .of-proto-player__viewport{box-shadow:none}
.of-proto-player__viewport:focus-visible{box-shadow:0 0 0 2px #0d99ff}
.of-proto-player__screen{position:absolute;left:0;top:0}
.of-proto-player__dim{position:absolute;inset:0;z-index:4}
.of-proto-player__overlay{position:absolute;z-index:5}
.of-proto-player__hints{position:absolute;pointer-events:none;z-index:10;opacity:0}
.of-proto-player__hints.is-on{animation:of-proto-hints 900ms ease-out}
.of-proto-player__hint{position:absolute;border-radius:4px;background:rgba(13,153,255,.25);box-shadow:0 0 0 2px rgba(13,153,255,.9)}
@keyframes of-proto-hints{0%{opacity:0}15%{opacity:1}70%{opacity:1}100%{opacity:0}}
.of-proto-player__empty{margin:0;padding:24px;color:#52525b}
.of-proto-player__live{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.of-proto-player__noscript{padding:24px}
@media (prefers-reduced-motion:reduce){.of-proto-player__hints.is-on{animation-duration:1ms}}`;

/** JSON that is safe inside a <script> element (and in JavaScript source): no "<", ">", "&", U+2028, U+2029. */
export function scriptJson(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** Script text that cannot end its <script> element early. */
export const scriptText = (js) => String(js).replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

function base64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function sha256Base64(text) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return base64(new Uint8Array(digest));
}

/** The design as the player needs it: layers, pages, variables, styles; no media bytes, code links or plugin data. */
function playableModel(model) {
  const out = {};
  for (const k of ["schema", "pages", "nodes", "vars", "styles", "breakpoints"]) if (model[k] !== undefined) out[k] = model[k];
  out.meta = isObj(model.meta) && typeof model.meta.title === "string" ? { title: model.meta.title } : {};
  out.media = {};
  for (const [id, m] of Object.entries(model.media || {})) {
    if (!isObj(m)) continue;
    const { bytes: _bytes, ...rest } = m;
    out.media[id] = rest;
  }
  const plain = JSON.parse(JSON.stringify(out));
  // mesh gradients play as images (the player bundle has no rasterizer): one PNG per distinct mesh
  plain.meshMedia = {};
  for (const n of Object.values(plain.nodes || {})) {
    if (!Array.isArray(n?.fills)) continue;
    n.fills = n.fills.map((f) => {
      const mesh = f?.type === "mesh" ? normalizeMesh(f) : null;
      if (!mesh) return f;
      const id = `mesh-${meshKey(mesh).replace(/[^A-Za-z0-9]/g, "")}`;
      if (!plain.meshMedia[id]) plain.meshMedia[id] = meshPng(mesh);
      plain.media[id] = { id, name: `${id}.png`, mime: "image/png" };
      const img = { type: "image", media: id, fit: "fill" };
      if (f.opacity !== undefined) img.opacity = f.opacity;
      if (f.visible !== undefined) img.visible = f.visible;
      return img;
    });
  }
  return plain;
}

/**
 * Exports the prototype of a design as one HTML file.
 * @param {object} model
 * @param {{ flow?: string, start?: string, page?: string, title?: string, lang?: string, labels?: object, runtime?: string }} [opts]
 */
export async function exportPrototype(model, opts = {}) {
  const warnings = [];
  const pages = pageList(model).filter((p) => !opts.page || p.id === opts.page);
  if (opts.page && !pages.length) throw new Error(`There is no page “${opts.page}”.`);
  const flows = [];
  for (const p of pages) for (const f of Array.isArray(p.flows) ? p.flows : []) if (isObj(f) && isObj(model.nodes[f.start])) flows.push({ id: f.id, name: String(f.name || f.id), start: f.start });
  let flow = null;
  if (opts.flow) {
    flow = flows.find((f) => f.id === opts.flow || f.name === opts.flow) || null;
    if (!flow) throw new Error(`There is no flow “${opts.flow}”. Flows: ${flows.map((f) => f.name).join(", ") || "none"}.`);
  }
  let start = null;
  if (opts.start) {
    if (!isObj(model.nodes[opts.start])) throw new Error(`There is no layer “${opts.start}”.`);
    start = topOf(model, opts.start);
  }
  if (!flow && !start) flow = flows[0] || null;
  const first = startOf(model, { flow, start, page: opts.page || pages[0]?.id || null });
  if (!first) warnings.push({ key: "", message: "The design has no frame to play." });

  // what the prototype reaches, and what is wrong with its interactions
  const reach = new Set();
  for (const s of [first, ...flows.map((f) => f.start)].filter(Boolean)) for (const id of flowGraph(model, { start: s }).screens) reach.add(id);
  let interactions = 0;
  for (const top of reach)
    for (const id of [top, ...descendants(model, top)]) {
      const n = model.nodes[id];
      if (!Array.isArray(n?.proto)) continue;
      n.proto.forEach((it, i) => {
        interactions++;
        const problems = interactionProblems(model, it);
        if (problems.length) warnings.push({ key: id, message: `Interaction ${i + 1} of “${n.name || id}” may not play as designed: ${problems[0]}` });
        if (Array.isArray(it?.do) && JSON.stringify(it.do).includes('"act":"media"')) warnings.push({ key: id, message: `“${n.name || id}” uses a media action, which the player does not play yet.` });
      });
    }

  // images as data: URLs (the player turns them into blob: URLs)
  const media = {};
  for (const [id, m] of Object.entries(model.media || {})) {
    if (!isObj(m) || !(m.bytes instanceof Uint8Array)) continue;
    if (!IMAGE_MIME.has(m.mime)) {
      warnings.push({ key: id, message: `The image “${m.name || id}” (${m.mime || "unknown type"}) is left out.` });
      continue;
    }
    media[id] = `data:${m.mime};base64,${base64(m.bytes)}`;
  }

  const labels = { ...DEFAULT_LABELS, ...(isObj(opts.labels) ? opts.labels : {}) };
  const title = String(opts.title || model.meta?.title || "Prototype");
  const playable = playableModel(model);
  for (const [id, bytes] of Object.entries(playable.meshMedia)) media[id] = `data:image/png;base64,${base64(bytes)}`;
  delete playable.meshMedia;
  const data = { v: 1, model: playable, media, flows, flow: flow?.id ?? null, start: flow ? null : first, labels };
  const runtime = scriptText(opts.runtime ?? RUNTIME_JS);
  const hash = await sha256Base64(runtime);
  const csp = ["default-src 'none'", `script-src ${hash ? `'sha256-${hash}'` : "'unsafe-inline'"}`, "style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "media-src data: blob:", "base-uri 'none'", "form-action 'none'"].join("; ");
  const lang = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(opts.lang || "") ? opts.lang : "en";
  const text = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="OpenFini Proto Studio">
<title>${escHtml(title)}</title>
<style>
${PLAYER_CSS}
</style>
</head>
<body>
<noscript><p class="of-proto-player__noscript">${escHtml(labels.noscript)}</p></noscript>
<script type="application/json" id="of-proto-data">${scriptJson(data)}</script>
<script>${runtime}</script>
</body>
</html>
`;
  return {
    format: PROTOTYPE_FORMAT,
    files: [{ path: PROTOTYPE_FILE, text }],
    entry: PROTOTYPE_FILE,
    warnings,
    stats: { screens: reach.size, flows: flows.length, interactions, media: Object.keys(media).length, bytes: new TextEncoder().encode(text).length },
  };
}
