// .ofini format versioning and migration (pure: no DOM, no storage).
//
// document.json carries `{ format: "openfini", version: N }`. Rules (see docs/file-format.md ▸ Compatibility):
//   * Every change that an older reader cannot simply ignore bumps FORMAT_VERSION and adds ONE migration step N -> N+1
//     to MIGRATIONS. A step receives the parsed JSON, mutates/returns it, and may push human-readable notes.
//   * Old files always open: `migrateDocumentJson` runs all steps from the file's version up to FORMAT_VERSION. Files
//     without a version are treated as version 0 (before the field existed).
//   * Newer files (version > FORMAT_VERSION) are opened best-effort, because readers ignore unknown fields, and are
//     reported with `newer: true` so the app can warn before a Save would drop data the old version cannot see.
//   * Migration never touches the zip (assets, pixels, web files): entry names are part of the contract documented
//     in docs/file-format.md and only change together with a version bump and a step that is told about the entries.
//
//   * Writers stamp the OLDEST version that can represent the document (`writeVersion`), so a change that only some
//     documents use (an Office spreadsheet, version 2) does not make every other file look "newer" to old readers.
//
// Versions: 1 = 0.5 .. 0.9 documents. 2 = Office documents of another kind than "document" (`office.kind`: sheet,
// slides, board …; 0.10). Older readers would show such a document as an empty word-processor file, so they must
// see it as "newer" and warn before a Save; the 1 -> 2 step itself changes nothing (absent kind = "document").
//
// 3 = documents with mesh gradient fills (`fill.type: "mesh"`; 1.4). Older readers would draw such shapes black or
// empty, so they must see the file as "newer"; the 2 -> 3 step changes nothing (older files have no mesh fills).
//
// 4 = documents with gradient extras (1.4): hard `steps`, `spread` repeat/reflect, a blend `space` (linear, OKLab) or
// stop midpoints and easing (engine/paint/gradient.js). Older readers would draw them as plain smooth gradients, so
// they must see the file as "newer". The 3 -> 4 step tidies gradient stops older writers and importers left loose
// (`offset` or `at` instead of `o`, missing alpha, unsorted or out-of-range positions, fewer than two stops).
//
// 5 = documents that use more of master pages than one plain master per page (1.4): a master with two sides or based on
// another one, items a page changed or removed (engine/layout/masters.js). Older readers would draw changed items twice
// and spreads in the wrong place. Files with simple masters keep their version; the 4 -> 5 step changes nothing.
//
// To add a version: bump FORMAT_VERSION, add `MIGRATIONS[<old>] = (json, notes) => json`, add a fixture test in
// tests/core/ofini-migrate.test.js and describe the change in docs/file-format.md.

import { t } from "../i18n/index.js";
export const FORMAT_VERSION = 5;

/** The version a writer stamps: the oldest one that can represent `json` (see the header). */
export function writeVersion(json) {
  if (json?.masters?.some?.((m) => m?.masterId || m?.spread) || json?.pages?.some?.((p) => p?.overridden?.length)) return 5;
  if (anyNode(json, (n) => gradientExtras(n.fill) || gradientExtras(n.stroke?.fill))) return 4;
  if (usesMesh(json)) return 3;
  const kind = json?.office?.kind;
  return kind && kind !== "document" ? 2 : 1;
}

/** Does any node of the pages or masters of `json` (children and masks included) pass `test`? */
function anyNode(json, test) {
  const hit = (n, depth = 0) => {
    if (!n || typeof n !== "object" || depth > 200) return false;
    if (test(n)) return true;
    if (n.mask && hit(n.mask, depth + 1)) return true;
    return Array.isArray(n.children) && n.children.some((c) => hit(c, depth + 1));
  };
  const lists = [json?.pages, json?.masters].filter(Array.isArray);
  return lists.some((l) => l.some((p) => hit(p?.root)));
}

/** Does any node have a mesh gradient fill? */
const usesMesh = (json) => anyNode(json, (n) => n.fill?.type === "mesh");

const GRADIENTS = new Set(["linear", "radial", "conic"]);
const plainStop = (s) => !s || ((s.mid === undefined || s.mid === 0.5) && (!s.ease || s.ease === "linear"));
/** A gradient paint with steps, spread, a blend space, midpoints or easing (same test as engine/dl.js). */
function gradientExtras(f) {
  if (!f || !GRADIENTS.has(f.type) || !Array.isArray(f.stops)) return false;
  return f.steps >= 2 || (!!f.spread && f.spread !== "pad") || (!!f.space && f.space !== "srgb") || !f.stops.every(plainStop);
}

/** Tidies the stops of a gradient paint in place (version 3 -> 4). */
function tidyGradient(f) {
  if (!f || !GRADIENTS.has(f.type)) return;
  const fin = (v) => typeof v === "number" && Number.isFinite(v);
  const stops = (Array.isArray(f.stops) ? f.stops : [])
    .filter((s) => s && typeof s === "object")
    .map((s) => {
      const { offset, at, ...rest } = s;
      const o = fin(s.o) ? s.o : fin(offset) ? offset : fin(at) ? at : 0;
      return { ...rest, o: Math.min(1, Math.max(0, o)), color: typeof s.color === "string" ? s.color : "#000000", alpha: fin(s.alpha) ? Math.min(1, Math.max(0, s.alpha)) : 1 };
    })
    .sort((a, b) => a.o - b.o);
  if (!stops.length) stops.push({ o: 0, color: "#000000", alpha: 1 });
  if (stops.length === 1) stops.push({ ...stops[0], o: 1 }), (stops[0] = { ...stops[0], o: 0 });
  f.stops = stops;
}

/** MIGRATIONS[n] upgrades a version-n document.json to version n + 1. */
export const MIGRATIONS = {
  // version 0 (no `version` field): the earliest files. Fill the fields every later reader may rely on.
  0(json, notes) {
    if (!Array.isArray(json.pages)) json.pages = [];
    if (!Array.isArray(json.masters)) json.masters = [];
    if (!json.styles || typeof json.styles !== "object") json.styles = { paragraph: {}, character: {} };
    if (!Array.isArray(json.swatches)) json.swatches = [];
    if (!json.settings || typeof json.settings !== "object") json.settings = {};
    notes.push("This file is from a very early version of OpenFini; missing fields were filled with defaults.");
    return json;
  },
  // version 1 -> 2: nothing to convert (version 2 only adds office.kind; absent means "document")
  1(json) {
    return json;
  },
  // version 2 -> 3: nothing to convert (version 3 only adds mesh gradient fills)
  2(json) {
    return json;
  },
  // version 3 -> 4: gradient stops in the document spelling (version 4 adds steps, spread, blend spaces, midpoints)
  3(json) {
    anyNode(json, (n) => {
      tidyGradient(n.fill);
      tidyGradient(n.stroke?.fill);
      return false;
    });
    return json;
  },
  // version 4 -> 5: nothing to convert (version 5 adds fields to pages, masters and their items)
  4(json) {
    return json;
  },
};

/**
 * @param {any} json parsed document.json
 * @param {{ target?: number, steps?: Record<number, Function> }} [o] overrides for tests
 * @returns {{ json: any, from: number, to: number, newer: boolean, notes: string[] }}
 */
export function migrateDocumentJson(json, { target = FORMAT_VERSION, steps = MIGRATIONS } = {}) {
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("The document content is not valid.");
  if (json.format !== undefined && json.format !== "openfini") throw new Error("This file is not an OpenFini document.");
  const raw = json.version;
  const from = raw === undefined ? 0 : Number(raw);
  if (!Number.isInteger(from) || from < 0) throw new Error("The document has an unreadable format version.");
  const notes = [];
  if (from > target) {
    notes.push(`This document was saved by a newer version of OpenFini (format ${from}; this version understands ${target}). It opens with what this version can read; saving may drop newer features, so save a copy.`);
    return { json, from, to: from, newer: true, notes };
  }
  let v = from;
  while (v < target) {
    const step = steps[v];
    if (typeof step !== "function") throw new Error(`No upgrade path from document format ${v} to ${v + 1}.`);
    json = step(json, notes) || json;
    v += 1;
    json.version = v;
  }
  json.format = "openfini";
  if (from < target && notes.length) notes.unshift(t("Upgraded from format {from} to {target}. The file on disk stays unchanged until you save.", { from, target }));
  return { json, from, to: v, newer: false, notes };
}
