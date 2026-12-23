// Text files as people have them: UTF-8, UTF-16 with a byte order mark, and the old Windows encoding (Windows-1252, a
// superset of Latin-1) that Excel's "CSV" export and older editors still write. Pure, no DOM.
//
//   decodeBytes(bytes)               -> { text, encoding, bom }   never loses a character: what is not valid UTF-8 is
//                                       read as Windows-1252, where every byte means something
//   textOf(bytes)                    -> the text only, for importers
//   decodeText(bytes)                -> { text, encoding, bom, eol } with "\n" line ends, for the editors
//   encodeText(text, source)         -> bytes in the encoding, byte order mark and line ending of the source; a text
//                                       with characters Windows-1252 does not have is written as UTF-8 with a mark

/** @returns {{ text: string, encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1252", bom: boolean }} */
export function decodeBytes(bytes) {
  const [a, b, c] = bytes;
  if (a === 0xff && b === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le", bom: true };
  if (a === 0xfe && b === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "utf-16be", bom: true };
  const bom = a === 0xef && b === 0xbb && c === 0xbf;
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8", bom }; // drops the mark itself
  } catch {
    if (bom) return { text: new TextDecoder("utf-8").decode(bytes), encoding: "utf-8", bom };
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252", bom: false };
  }
}

export const textOf = (bytes) => decodeBytes(bytes).text;

/** Line ending of a text: "lf", "crlf", "cr", "mixed" or "none" (a single line). */
export function detectEol(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  const cr = (text.match(/\r/g) || []).length - crlf;
  const kinds = [crlf && "crlf", lf && "lf", cr && "cr"].filter(Boolean);
  return kinds.length === 0 ? "none" : kinds.length === 1 ? kinds[0] : "mixed";
}

/** The text of a file for the editors, which work on "\n", and what is needed to write it back the same way. */
export function decodeText(bytes) {
  const { text, encoding, bom } = decodeBytes(bytes);
  const eol = detectEol(text);
  return { text: eol === "lf" || eol === "none" ? text : text.replace(/\r\n?/g, "\n"), encoding, bom, eol };
}

let cp1252 = null; // character -> byte
/** The text as Windows-1252, or null when it has a character that encoding does not have. */
function encode1252(text) {
  cp1252 ??= new Map([...new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 256 }, (_, i) => i))].map((ch, i) => [ch, i]));
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const v = cp1252.get(text[i]);
    if (v === undefined) return null;
    out[i] = v;
  }
  return out;
}

function encodeUtf16(text, little) {
  const out = new Uint8Array(text.length * 2 + 2);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0xfeff, little);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2 + 2, text.charCodeAt(i), little);
  return out;
}

/** Encodes text for writing back: the original bytes while unchanged, otherwise in the form of the source. */
export function encodeText(text, source = {}) {
  if (source.original && source.snapshot === text) return source.original;
  const out = source.eol === "crlf" ? text.replace(/\n/g, "\r\n") : source.eol === "cr" ? text.replace(/\n/g, "\r") : text; // "mixed" is written as LF once edited
  if (source.encoding === "utf-16le" || source.encoding === "utf-16be") return encodeUtf16(out, source.encoding === "utf-16le");
  const old = source.encoding === "windows-1252" ? encode1252(out) : null;
  if (old) return old;
  const body = new TextEncoder().encode(out);
  if (!source.bom && source.encoding !== "windows-1252") return body;
  const withBom = new Uint8Array(body.length + 3);
  withBom.set([0xef, 0xbb, 0xbf]);
  withBom.set(body, 3);
  return withBom;
}
