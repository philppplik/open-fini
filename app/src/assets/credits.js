// Licenses and credits of placed assets (docs/assets.md). Pure: no DOM, imports in plain Node.
//
// A credit is a small plain record that travels with the layers it belongs to:
//   { source, name, set, author, license, licenseName?, licenseUrl?, url? }
//     source   the asset source it came from ("iconify", "openfini-icons", "ext:acme.icons:main")
//     license  an SPDX id ("MIT", "CC-BY-4.0") or "" when the source did not say
// Layers keep a list (`node.credits`), because combining two icons makes one layer with two origins. It is stored on
// the shapes, not on the group or frame around them, so ungrouping, copying and components keep it by themselves.
//
//   licenseInfo(id) → { id, name, kind, url }             kind: "free" | "notice" | "credit" | "share" | "check"
//   cleanCredit(raw) → record | null                       validated and cut to size (files, extensions and servers)
//   mergeCredits(...lists) → list | undefined              without duplicates, for operations that combine layers
//   collectCredits(doc) → [{ ...credit, count }]           every asset of a document (design pages or a Proto design)
//   creditProblems(list) → [{ credit, level, message }]    licenses that need a credit or a closer look
//   creditsText(list, { title }) / creditsHtml(list, { title })
import { t, N_ } from "../i18n/index.js";

const cc = (id, name, kind) => [id, { name, kind, url: `https://creativecommons.org/licenses/${id.slice(3).toLowerCase().replace(/-([\d.]+)$/, "/$1/")}` }];
const osi = (id, name, kind = "notice") => [id, { name, kind, url: `https://spdx.org/licenses/${id}.html` }];

/** What the common licenses of icon sets ask for. Everything else is "check". */
const LICENSES = new Map([
  ["CC0-1.0", { name: "CC0 1.0", kind: "free", url: "https://creativecommons.org/publicdomain/zero/1.0/" }],
  osi("Unlicense", "Unlicense", "free"),
  osi("0BSD", "BSD Zero Clause", "free"),
  osi("MIT-0", "MIT No Attribution", "free"),
  osi("MIT", "MIT"),
  osi("ISC", "ISC"),
  osi("Apache-2.0", "Apache 2.0"),
  osi("BSD-2-Clause", "BSD 2-Clause"),
  osi("BSD-3-Clause", "BSD 3-Clause"),
  osi("OFL-1.1", "Open Font License 1.1"),
  cc("CC-BY-3.0", "CC BY 3.0", "credit"),
  cc("CC-BY-4.0", "CC BY 4.0", "credit"),
  cc("CC-BY-SA-3.0", "CC BY-SA 3.0", "share"),
  cc("CC-BY-SA-4.0", "CC BY-SA 4.0", "share"),
]);

/** One sentence per kind, shown before an asset is placed. */
export const LICENSE_HINTS = Object.freeze({
  free: N_("No credit needed."),
  notice: N_("Free to use. Keep the license note when you pass on the files."),
  credit: N_("You have to name the author where you publish your work."),
  share: N_("You have to name the author, and share changed versions under the same license."),
  check: N_("Read the license first: it may limit how you can use this."),
});

/** Choices of the license filter (value → the kinds it lets through). */
export const LICENSE_FILTERS = Object.freeze({
  all: null,
  simple: Object.freeze(["free", "notice"]),
  free: Object.freeze(["free"]),
});

export function licenseInfo(id) {
  const known = LICENSES.get(id);
  return known ? { id, ...known } : { id: id || "", name: id || "", kind: "check", url: "" };
}

export const allowedBy = (filter, license) => !LICENSE_FILTERS[filter] || LICENSE_FILTERS[filter].includes(licenseInfo(license).kind);

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g; // also what reorders or hides text
const text = (v, max) => (typeof v === "string" ? v.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** An absolute http(s) address without credentials, or "". */
export function cleanUrl(v) {
  if (typeof v !== "string" || v.length > 1000) return "";
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
}

export function cleanCredit(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = { source: text(raw.source, 140), name: text(raw.name, 120), set: text(raw.set, 120), author: text(raw.author, 160), license: text(raw.license, 60) };
  if (!out.name && !out.set) return null;
  const licenseName = text(raw.licenseName, 80);
  if (licenseName && licenseName !== licenseInfo(out.license).name) out.licenseName = licenseName;
  const licenseUrl = cleanUrl(raw.licenseUrl);
  if (licenseUrl) out.licenseUrl = licenseUrl;
  const url = cleanUrl(raw.url);
  if (url) out.url = url;
  return out;
}

const keyOf = (c) => [c.source, c.set, c.name, c.author, c.license, c.licenseName || "", c.licenseUrl || "", c.url || ""].join("\u0001");
const MAX_PER_NODE = 32;

export function mergeCredits(...lists) {
  const out = new Map();
  for (const l of lists) for (const c of Array.isArray(l) ? l : []) if (c && !out.has(keyOf(c))) out.set(keyOf(c), c);
  return out.size ? [...out.values()].slice(0, MAX_PER_NODE).map((c) => ({ ...c })) : undefined;
}

/** Every layer of a document that may hold credits: design pages, master pages and Proto designs. */
function* nodesOf(doc) {
  const walk = function* (n) {
    if (!n) return;
    yield n;
    for (const c of n.children || []) yield* walk(c);
    if (n.mask) yield* walk(n.mask);
  };
  for (const p of [...(doc?.pages || []), ...(doc?.masters || [])]) yield* walk(p.root);
  if (doc?.office?.kind === "proto") yield* Object.values(doc.office.model?.nodes || {});
}

/** Assets used in the document, sorted by set and name; `count` is the number of shapes that hold the credit. */
export function collectCredits(doc) {
  const out = new Map();
  for (const n of nodesOf(doc)) {
    for (const raw of Array.isArray(n.credits) ? n.credits : []) {
      const c = cleanCredit(raw);
      if (!c) continue;
      const k = keyOf(c);
      const hit = out.get(k);
      if (hit) hit.count++;
      else out.set(k, { ...c, count: 1 });
    }
  }
  return [...out.values()].sort((a, b) => a.set.localeCompare(b.set) || a.name.localeCompare(b.name));
}

export const licenseLabel = (c) => c.licenseName || licenseInfo(c.license).name || t("License not stated");

export function creditProblems(list) {
  const out = [];
  for (const credit of list) {
    const { kind } = licenseInfo(credit.license);
    if (kind === "credit" || kind === "share") out.push({ credit, level: "credit", message: t(LICENSE_HINTS[kind]) });
    else if (kind === "check") out.push({ credit, level: "check", message: t(LICENSE_HINTS.check) });
  }
  return out;
}

/** Assets of one set by one author share a line: "Lucide (house, star) by Lucide Contributors, ISC". */
function bySet(list) {
  const out = new Map();
  for (const c of list) {
    const k = [c.source, c.set, c.author, c.license, c.licenseName, c.licenseUrl, c.url].join("\u0001");
    if (!out.has(k)) out.set(k, { ...c, names: [] });
    if (c.name && !out.get(k).names.includes(c.name)) out.get(k).names.push(c.name);
  }
  return [...out.values()];
}
const licenseHref = (c) => c.licenseUrl || licenseInfo(c.license).url;

export function creditsText(list, { title = "" } = {}) {
  const lines = [title ? t("Credits for {name}", { name: title }) : t("Credits"), ""];
  for (const c of bySet(list)) {
    lines.push(`${c.set || c.names.join(", ")}${c.set && c.names.length ? `: ${c.names.join(", ")}` : ""}`);
    if (c.author) lines.push(`  ${t("Author: {name}", { name: c.author })}`);
    lines.push(`  ${t("License: {name}", { name: licenseLabel(c) })}${licenseHref(c) ? ` (${licenseHref(c)})` : ""}`);
    if (c.url) lines.push(`  ${c.url}`);
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const link = (label, href, rel = "noopener") => (href ? `<a href="${esc(href)}" rel="${rel}">${esc(label)}</a>` : esc(label));

/** A `<section>` to paste into a page: no styles and no scripts. */
export function creditsHtml(list, { title = "" } = {}) {
  const items = bySet(list).map((c) => {
    const what = c.set && c.names.length ? `${link(c.set, c.url)}: ${esc(c.names.join(", "))}` : link(c.set || c.names.join(", "), c.url);
    return `    <li>${what}${c.author ? `. ${esc(t("Author: {name}", { name: c.author }))}` : ""}. ${link(licenseLabel(c), licenseHref(c), "license noopener")}</li>`;
  });
  return `<section class="credits">\n  <h2>${esc(title ? t("Credits for {name}", { name: title }) : t("Credits"))}</h2>\n  <ul>\n${items.join("\n")}\n  </ul>\n</section>\n`;
}
