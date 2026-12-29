// Text files of a project folder on disk: bytes → text for the editors (LF only) and back, so that an edit changes only
// what was edited. Pure (tests/core/web-disk.test.js).
//
// Public API
//   decodeFile(path, bytes) -> { text, enc } | null       null: not text
//   encodeFile(text, enc) -> Uint8Array                   throws { code: "encoding", char } when the encoding lacks a character
//   sniffable(path)                                       may this file be text at all? (by name)
//
// enc = { encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1252", bom, eol: "\n" | "\r\n" | "\r", mixed? }
//   `mixed` holds the text as it was when a file mixes line endings: lines nobody touched keep theirs.
import { isTextPath, mimeOf } from "../engine/web/paths.js";

const BOMS = [["utf-8", [0xef, 0xbb, 0xbf]], ["utf-16le", [0xff, 0xfe]], ["utf-16be", [0xfe, 0xff]]];
/** Unicode of the bytes 0x80-0x9f in windows-1252, as TextDecoder maps them (five have no character and stay controls). */
const CP1252 = new Map([...new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 32 }, (_, i) => 0x80 + i))].map((c, i) => [c.charCodeAt(0), 0x80 + i]));

export const sniffable = (path) => isTextPath(path) || mimeOf(path) === "application/octet-stream";

function decode(path, bytes) {
  for (const [encoding, mark] of BOMS) {
    if (mark.every((b, i) => bytes[i] === b)) return { raw: new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes).slice(1), encoding, bom: true };
  }
  if (bytes.subarray(0, 8000).includes(0)) return null;
  try {
    return { raw: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), encoding: "utf-8", bom: false };
  } catch {
    // an old single-byte file: every byte survives the way back
    return isTextPath(path) ? { raw: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252", bom: false } : null;
  }
}

export function decodeFile(path, bytes) {
  const d = sniffable(path) && decode(path, bytes);
  if (!d) return null;
  const { raw, encoding, bom } = d;
  const crlf = (raw.match(/\r\n/g) || []).length;
  const lf = (raw.match(/\n/g) || []).length - crlf;
  const cr = (raw.match(/\r/g) || []).length - crlf;
  const eol = crlf > lf && crlf >= cr ? "\r\n" : cr > lf ? "\r" : "\n";
  const enc = { encoding, bom, eol };
  if ([crlf, lf, cr].filter(Boolean).length > 1) enc.mixed = raw;
  return { text: crlf || cr ? raw.replace(/\r\n?/g, "\n") : raw, enc };
}

/** Lines of a text with their endings. */
const lines = (s) => s.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) || [];

function endings(text, { eol, mixed }) {
  if (!mixed) return eol === "\n" ? text : text.replace(/\n/g, eol);
  const old = lines(mixed);
  const next = lines(text);
  const bare = (l) => l.replace(/[\r\n]+$/, "");
  const same = (a, b) => bare(a) === bare(b) && /[\r\n]$/.test(a) === /[\r\n]$/.test(b);
  let head = 0;
  while (head < old.length && head < next.length && same(old[head], next[head])) head++;
  let tail = 0;
  while (tail < old.length - head && tail < next.length - head && same(old[old.length - 1 - tail], next[next.length - 1 - tail])) tail++;
  return [...old.slice(0, head), ...next.slice(head, next.length - tail).map((l) => l.replace(/\n$/, eol)), ...old.slice(old.length - tail)].join("");
}

export function encodeFile(text, enc = { encoding: "utf-8", bom: false, eol: "\n" }) {
  const s = endings(text, enc);
  if (enc.encoding === "windows-1252") {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      const b = c < 0x80 || (c >= 0xa0 && c <= 0xff) ? c : CP1252.get(c);
      if (b === undefined) throw Object.assign(new Error(`“${String.fromCodePoint(s.codePointAt(i))}” does not exist in the file's encoding (Windows-1252).`), { code: "encoding", char: String.fromCodePoint(s.codePointAt(i)) });
      out[i] = b;
    }
    return out;
  }
  if (enc.encoding === "utf-8") {
    const body = new TextEncoder().encode(s);
    if (!enc.bom) return body;
    const out = new Uint8Array(body.length + 3);
    out.set(BOMS[0][1]);
    out.set(body, 3);
    return out;
  }
  const out = new Uint8Array(2 + s.length * 2);
  const v = new DataView(out.buffer);
  const le = enc.encoding === "utf-16le";
  v.setUint16(0, 0xfeff, le);
  for (let i = 0; i < s.length; i++) v.setUint16(2 + i * 2, s.charCodeAt(i), le);
  return out;
}

// .kube, .aws and the like; service accounts by the names their consoles give the files
const SECRET_PLACES = /(^|\/)(\.(aws|ssh|gnupg)\/.+|\.kube\/config|\.docker\/config\.json|\.git-credentials|\.dockercfg|\.htpasswd|(service[-_]?account|client_secret|application_default_credentials|firebase-adminsdk)[^/]*\.json|credentials\.json|[^/]*-firebase-adminsdk-[^/]*\.json)$/i;

/** A file that usually holds keys or passwords: it stays out of copies of the folder and of AI requests. */
export const secret = (path) => SECRET_PLACES.test(path) || /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx|keystore|jks))$/i.test(path);
