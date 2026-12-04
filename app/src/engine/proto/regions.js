// Guarded regions of generated code (docs/concepts/proto-studio.md §10.3, task T14). Pure: no DOM, imports in plain
// Node. The Code studio live link writes generated code between markers; code outside the markers belongs to the
// developer and is never changed.
//
//   CSS, JavaScript, TypeScript, Swift   /* @ofini-proto begin <id> hash=<h> */ … /* @ofini-proto end <id> */
//   HTML, SVG, XML                       <!-- @ofini-proto begin <id> hash=<h> --> … <!-- @ofini-proto end <id> -->
// The hash is the FNV-1a hash of the generated text last written (or acknowledged by the developer with "keep my
// edits"), so a region whose text no longer has that hash was edited by hand.
//
// Public API
//   hashText(text) → "1a2b3c4d"                      commentStyle(path) → { open, close } | null (no comments: JSON …)
//   wrapRegion(id, body, path, hash?) → text        parseRegions(text, path) → { regions, problems }
//   mergeFile({ path, current, regions, skeleton? }) → { text, results }
//       current: the file's text or null (missing); regions: [{ id, body }] (generated); skeleton(regionText) → the
//       text of a new file around its first region (HTML pages keep their head outside the guards).
//       results: [{ id, status, mine?, design? }], status:
//         created     the file or region did not exist and was written
//         updated     unchanged by hand and regenerated
//         unchanged   unchanged by hand and the design gave the same text
//         edited      edited by hand, the design did not change: kept
//         conflict    edited by hand AND changed in the design: kept until resolved (resolveRegion)
//         detached    the file exists but the markers are gone: the developer owns the code, nothing is written
//         stale       a region whose id is no longer generated: kept, reported
//   resolveRegion(text, path, id, choice, body) → text   choice "design" (overwrite) or "keep" (keep the hand edits and
//       acknowledge the design's text, so the next export only asks again when the design changes again)
//   regionAt(text, path, offset) → region | null    lineDiff(a, b, { max }) → [{ op: " " | "-" | "+", text }]
// Invariants: every byte outside the markers of a file is kept exactly; a malformed region (begin without end,
// duplicate id) is never written into and is reported as a problem.

/** FNV-1a 32-bit hash of a string (UTF-16 code units), as 8 hex digits. */
export function hashText(text) {
  let h = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const ext = (path) => String(path).toLowerCase().split(".").pop();
const BLOCK = new Set(["css", "scss", "less", "js", "mjs", "cjs", "jsx", "ts", "tsx", "swift", "kt", "java", "c", "h", "go", "rs", "dart"]);
const MARKUP = new Set(["html", "htm", "xhtml", "svg", "xml", "vue", "md"]);

/** The comment delimiters for markers in a file, or null when the format has no comments (JSON). */
export function commentStyle(path) {
  const e = ext(path);
  if (BLOCK.has(e)) return { open: "/*", close: "*/" };
  if (MARKUP.has(e)) return { open: "<!--", close: "-->" };
  return null;
}

const ID_RE = /^[A-Za-z0-9_.:/-]{1,128}$/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One region as text: begin marker, body, end marker (the body is followed by a newline when it lacks one). */
export function wrapRegion(id, body, path, hash = hashText(body)) {
  const c = commentStyle(path);
  if (!c) throw new Error(`“${path}” cannot hold guarded regions (its format has no comments).`);
  if (!ID_RE.test(id)) throw new Error(`“${id}” is not a valid region id.`);
  const b = body.endsWith("\n") || body === "" ? body : `${body}\n`;
  return `${c.open} @ofini-proto begin ${id} hash=${hash} ${c.close}\n${b}${c.open} @ofini-proto end ${id} ${c.close}`;
}

/**
 * The regions of a file. Each region: { id, hash, start, end, bodyStart, bodyEnd, body, edited } (offsets in `text`;
 * `start`..`end` covers both markers, `body` is the text between them without the newline after the begin marker).
 */
export function parseRegions(text, path) {
  const c = commentStyle(path);
  const regions = [];
  const problems = [];
  if (!c || typeof text !== "string") return { regions, problems };
  const re = new RegExp(`${esc(c.open)}\\s*@ofini-proto\\s+(begin|end)(?:\\s+([A-Za-z0-9_.:/-]{1,128}))?(?:\\s+hash=([0-9a-f]{1,16}))?\\s*${esc(c.close)}`, "g");
  let open = null;
  const seen = new Set();
  for (let m; (m = re.exec(text)); ) {
    const [all, kind, id = "", hash = ""] = m;
    if (kind === "begin") {
      if (open) problems.push({ id: open.id, message: `The region “${open.id}” has no end marker before the next region.` });
      open = { id, hash, start: m.index, bodyStart: m.index + all.length };
      if (text[open.bodyStart] === "\r" && text[open.bodyStart + 1] === "\n") open.bodyStart += 2;
      else if (text[open.bodyStart] === "\n") open.bodyStart += 1;
      continue;
    }
    if (!open) {
      problems.push({ id, message: `An end marker${id ? ` of “${id}”` : ""} has no begin marker.` });
      continue;
    }
    if (id && id !== open.id) {
      problems.push({ id: open.id, message: `The region “${open.id}” ends with the marker of “${id}”.` });
      open = null;
      continue;
    }
    const r = { id: open.id, hash: open.hash, start: open.start, end: m.index + all.length, bodyStart: open.bodyStart, bodyEnd: m.index };
    r.body = text.slice(r.bodyStart, r.bodyEnd);
    r.edited = hashText(r.body) !== r.hash;
    open = null;
    if (seen.has(r.id)) {
      problems.push({ id: r.id, message: `The region “${r.id}” appears twice; only the first one is updated.` });
      continue;
    }
    seen.add(r.id);
    regions.push(r);
  }
  if (open) problems.push({ id: open.id, message: `The region “${open.id}” has no end marker.` });
  return { regions, problems };
}

/** The region whose markers or body contain `offset`, or null. */
export function regionAt(text, path, offset) {
  return parseRegions(text, path).regions.find((r) => offset >= r.start && offset <= r.end) || null;
}

const normalize = (body) => (body.endsWith("\n") || body === "" ? body : `${body}\n`);
const splice = (text, from, to, insert) => text.slice(0, from) + insert + text.slice(to);

/**
 * Merges generated regions into a file (see the header).
 * @param {{ path: string, current: string|null, regions: { id: string, body: string }[], skeleton?: (regionText: string, id: string) => string }} o
 */
export function mergeFile({ path, current, regions, skeleton = null }) {
  const results = [];
  if (!commentStyle(path)) throw new Error(`“${path}” cannot hold guarded regions (its format has no comments).`);
  if (current == null) {
    const parts = regions.map((r) => wrapRegion(r.id, normalize(r.body), path));
    const text = skeleton && parts.length === 1 ? skeleton(parts[0], regions[0].id) : `${parts.join("\n\n")}\n`;
    for (const r of regions) results.push({ id: r.id, status: "created" });
    return { text, results, problems: [] };
  }
  let text = current;
  const { regions: found, problems } = parseRegions(current, path);
  const bad = new Set(problems.map((p) => p.id));
  const byId = new Map(found.map((r) => [r.id, r]));
  const wanted = new Set(regions.map((r) => r.id));
  // edits from the end of the file to its start keep the earlier offsets valid
  const edits = [];
  for (const g of regions) {
    const body = normalize(g.body);
    const design = hashText(body);
    const r = byId.get(g.id);
    if (!r || bad.has(g.id)) {
      results.push({ id: g.id, status: "detached" });
      continue;
    }
    if (!r.edited) {
      if (r.body === body && r.hash === design) results.push({ id: g.id, status: "unchanged" });
      else {
        edits.push([r.start, r.end, wrapRegion(g.id, body, path, design)]);
        results.push({ id: g.id, status: "updated" });
      }
      continue;
    }
    // edited by hand
    if (r.body === body) {
      // the developer typed exactly what the design now gives: acknowledge
      edits.push([r.start, r.end, wrapRegion(g.id, body, path, design)]);
      results.push({ id: g.id, status: "updated" });
    } else if (r.hash === design) results.push({ id: g.id, status: "edited" });
    else results.push({ id: g.id, status: "conflict", mine: r.body, design: body });
  }
  for (const r of found) if (!wanted.has(r.id)) results.push({ id: r.id, status: "stale" });
  edits.sort((a, b) => b[0] - a[0]);
  for (const [from, to, insert] of edits) text = splice(text, from, to, insert);
  return { text, results, problems };
}

/** Resolves one conflicting region: "design" writes the generated body, "keep" keeps the hand edits (see the header). */
export function resolveRegion(text, path, id, choice, body) {
  const r = parseRegions(text, path).regions.find((x) => x.id === id);
  if (!r) return text;
  const b = normalize(body);
  if (choice === "design") return splice(text, r.start, r.end, wrapRegion(id, b, path));
  if (choice === "keep") return splice(text, r.start, r.end, wrapRegion(id, r.body, path, hashText(b)));
  throw new Error(`Unknown choice “${choice}”.`);
}

/**
 * A line diff of `a` (mine) to `b` (design): [{ op: " " | "-" | "+", text }]. Longest common subsequence on lines
 * between the common head and tail; above `max` lines in the middle it falls back to "all removed, all added".
 */
export function lineDiff(a, b, { max = 2000 } = {}) {
  const x = String(a).split("\n");
  const y = String(b).split("\n");
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const head = x.slice(0, s).map((text) => ({ op: " ", text }));
  const tail = x.slice(x.length - e).map((text) => ({ op: " ", text }));
  const xm = x.slice(s, x.length - e);
  const ym = y.slice(s, y.length - e);
  let mid = [];
  if (xm.length * ym.length > max * max || xm.length > max || ym.length > max) mid = [...xm.map((text) => ({ op: "-", text })), ...ym.map((text) => ({ op: "+", text }))];
  else {
    const n = xm.length;
    const m = ym.length;
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = xm[i] === ym[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && xm[i] === ym[j]) {
        mid.push({ op: " ", text: xm[i++] });
        j++;
      } else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) mid.push({ op: "-", text: xm[i++] });
      else mid.push({ op: "+", text: ym[j++] });
    }
  }
  return [...head, ...mid, ...tail];
}
