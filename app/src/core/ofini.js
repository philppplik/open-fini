// The .ofini document container: a ZIP archive holding
//   mimetype          application/vnd.openfini+zip (stored first, uncompressed)
//   document.json     structure, styles, text stories
//   assets/<id>.<ext> original image bytes
//   pixels/<id>.png   pixel layers (lossless)
//   web/files/<path>  files of the website project (Code studio), listed in document.json → "web"
//   office/media/<id>.<ext>  images of the Office Studio document (document.json → "office")
//   thumbnail.png     preview
import { zipSync, unzipSync, strToU8, strFromU8 } from "../../vendor/fflate/fflate.js";
import { Doc, createCanvas } from "./doc.js";
import { WebProject, attachWeb } from "./web.js";
import { OfficeProject } from "./office.js";
import { walk } from "./nodes.js";
import { migrateDocumentJson } from "./ofini-migrate.js";
import { usesOverrides, loadMasterSync } from "../engine/layout/masters.js";
import { dlState, buildPageDL, ensureMeshEngine, ensureGradientEngine, gradientExtras } from "../engine/dl.js";
import { loadPixelEngine } from "../engine/pixel/registry.js";
import { renderToCanvas } from "../engine/backends/canvas.js";

export const OFINI_MIME = "application/vnd.openfini+zip";
const EXT = { "application/vnd.iccprofile": "icc", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/bmp": "bmp", "image/svg+xml": "svg" };

export async function canvasToBytes(canvas, type = "image/png", quality) {
  const blob = canvas.convertToBlob ? await canvas.convertToBlob({ type, quality }) : await new Promise((r) => canvas.toBlob(r, type, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

async function bytesToCanvas(bytes, mime = "image/png") {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  const c = createCanvas(bmp.width, bmp.height);
  c.getContext("2d", { willReadFrequently: true }).drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

/** A document saved as “poster.ofini” is called “poster” when that file is opened again. */
const named = (json, fileName) => Object.assign(json, fileName && { name: fileName.replace(/\.ofini$/i, "") || json.name });

/**
 * Serializes a document to .ofini bytes. `embedMedia`: referenced Scene media (core/office.js) is written into the
 * file and its paths dropped, for copies that leave this computer (sharing, sending). `fileName`: the file it is
 * written to; the document in the file is called like it.
 */
export async function saveOfini(doc, { embedMedia = false, session = false, fileName = "" } = {}) {
  await doc.web?.prepare?.(session); // a folder on disk: reads the files that are not in memory yet
  const files = { mimetype: [strToU8(OFINI_MIME), { level: 0 }] };
  let officeEntries = null;
  const lent = embedMedia && Object.values(doc.office?.model.media || {}).some((m) => m.source) ? await (await import("../scene/media-data.js")).lendBytes(doc.office.model.media) : null;
  if (doc.office) doc.office.saving = { base: doc.path ? String(doc.path).replace(/[\\/][^\\/]*$/, "") || null : null, embed: !!embedMedia };
  try {
    if (doc.web) doc.web.session = session; // a copy for this device keeps only the unsaved files of a folder
    files["document.json"] = strToU8(JSON.stringify(named(doc.toJSON(), fileName)));
    if (doc.web) for (const [name, bytes] of Object.entries(doc.web.entries())) files[name] = [bytes, { level: bytes.length > 512 ? 6 : 0 }];
    officeEntries = doc.office ? doc.office.entries() : null;
  } finally {
    if (doc.office) doc.office.saving = null;
    lent?.();
  }
  for (const a of Object.values(doc.assets)) {
    if (a.bytes) files[`assets/${a.id}.${EXT[a.mime] || "bin"}`] = [a.bytes, { level: 0 }];
  }
  const jobs = [];
  const seen = new Set();
  doc.walkAll(
    (n) => {
      if (n.type === "pixel" && !seen.has(n.id)) {
        seen.add(n.id);
        const c = doc.pixels.get(n.id);
        if (c) jobs.push(canvasToBytes(c).then((b) => (files[`pixels/${n.id}.png`] = [b, { level: 0 }])));
      }
      if (n.mask) walk(n.mask, (m) => {
        if (m.type === "pixel" && !seen.has(m.id)) {
          seen.add(m.id);
          const c = doc.pixels.get(m.id);
          if (c) jobs.push(canvasToBytes(c).then((b) => (files[`pixels/${m.id}.png`] = [b, { level: 0 }])));
        }
      });
    },
    { masters: true },
  );
  if (usesOverrides(doc)) jobs.push(loadMasterSync()); // changed master items follow their master from the first edit on
  await Promise.all(jobs);
  if (doc.web?.gitFiles) for (const [name, bytes] of Object.entries(doc.web.gitEntries())) files[name] = [bytes, { level: 0 }]; // history travels with the file; objects are already zlib-compressed
  if (officeEntries) for (const [name, bytes] of Object.entries(officeEntries)) files[name] = [bytes, { level: 0 }]; // Office Studio images
  try {
    const page = doc.pages[0];
    const s = Math.min(1, 256 / Math.max(page.w, page.h));
    const thumb = renderToCanvas(buildPageDL(doc, page), { scale: s, bg: page.bg || null });
    files["thumbnail.png"] = [await canvasToBytes(thumb), { level: 0 }];
  } catch {
    /* thumbnails are optional */
  }
  // Deflating a large document.json (or website) blocks for 100+ ms (about 25 ms per MB): do it on the worker pool.
  let deflated = 0;
  for (const v of Object.values(files)) if (!Array.isArray(v)) deflated += v.length;
  else if (v[1]?.level) deflated += v[0].length;
  if (deflated < 512 * 1024) return zipSync(files, { level: 6 });
  const { runJob } = await import("./workers/index.js");
  return runJob("zip.compress", { files, level: 6 });
}

/** What loadOfini unpacks at most: parts, declared bytes per part and in total (docs/security.md, ZIP files). */
export const OFINI_LIMITS = { entries: 100000, entry: 1024 * 1048576, total: 2048 * 1048576 };

/** Loads a document from .ofini bytes. */
export async function loadOfini(bytes, { session = false } = {}) {
  let entries;
  // zip bomb guard: fflate allocates what each entry header declares, so cap entries and declared sizes up front
  let total = 0, count = 0;
  const filter = (f) => ++count <= OFINI_LIMITS.entries && f.originalSize <= OFINI_LIMITS.entry && (total += f.originalSize) <= OFINI_LIMITS.total;
  try {
    entries = unzipSync(bytes, { filter });
  } catch {
    throw new Error("This file is not a valid OpenFini document.");
  }
  if (count > OFINI_LIMITS.entries || total > OFINI_LIMITS.total) throw new Error("This document unpacks to more data than OpenFini opens (2 GiB, 100 000 parts); it may be damaged or hostile.");
  if (!entries["document.json"]) throw new Error("The document is missing its content (document.json).");
  let json;
  try {
    json = JSON.parse(strFromU8(entries["document.json"]));
  } catch {
    throw new Error("The document content (document.json) is damaged and cannot be read.");
  }
  // old files are upgraded in memory (the file stays untouched until saved); newer files open best-effort
  const mig = migrateDocumentJson(json);
  json = mig.json;
  const doc = Doc.fromJSON(json);
  doc.formatNotes = mig.notes;
  doc.formatNewer = mig.newer;
  // assets
  for (const a of Object.values(doc.assets)) {
    const key = Object.keys(entries).find((k) => k.startsWith(`assets/${a.id}.`));
    if (key) {
      a.bytes = entries[key];
      try {
        a._bitmap = await createImageBitmap(new Blob([a.bytes], { type: a.mime }));
      } catch {
        /* undecodable asset: leave placeholder */
      }
    }
  }
  // pixel layers
  const jobs = [];
  const meshes = [];
  let extras = false;
  let effects = false;
  doc.walkAll(
    (n) => {
      if (n.fill?.type === "mesh") meshes.push(n);
      if (gradientExtras(n.fill) || gradientExtras(n.stroke?.fill)) extras = true;
      if (n.type === "adjust") effects = true;
      if (n.type === "pixel") jobs.push(loadPixels(doc, n, entries));
      if (n.mask) walk(n.mask, (m) => m.type === "pixel" && jobs.push(loadPixels(doc, m, entries)));
    },
    { masters: true },
  );
  // gradients with steps, midpoints, repeat or another blend space: load the model so the first paint is right
  if (extras) jobs.push(ensureGradientEngine().catch(() => {}));
  // adjustment and live filter layers: the renderer is synchronous, so the pixel engine must be there before the first paint
  if (effects) jobs.push(loadPixelEngine().catch(() => {}));
  await Promise.all(jobs);
  // mesh gradients: load the rasterizer and sanitize the grids (an unusable grid becomes no fill)
  if (meshes.length) {
    const eng = await ensureMeshEngine();
    for (const n of meshes) n.fill = eng.normalizeMesh(n.fill);
  }
  if (json.web) {
    doc.web = WebProject.fromManifest(json.web, (path) => entries[`web/files/${path}`]);
    if (!session) delete doc.web.settings.disk; // only this device's own copies may name a folder
    attachWeb(doc);
    const git = new Map();
    for (const [name, bytes] of Object.entries(entries)) if (name.startsWith("web/git/")) git.set(name.slice(8), bytes);
    if (git.has("HEAD")) doc.web.gitFiles = git;
  }
  if (json.office && typeof json.office === "object") doc.office = OfficeProject.fromManifest(json.office, entries);
  dlState.version++;
  doc.history.clear();
  doc.saved = true;
  return doc;
}

async function loadPixels(doc, node, entries) {
  const data = entries[`pixels/${node.id}.png`];
  if (!data) return;
  doc.pixels.set(node.id, await bytesToCanvas(data));
}
