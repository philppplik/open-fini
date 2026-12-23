// Local notation of the Spreadsheet app: how numbers, dates, truth values, errors, function names and separators are
// written in a language ("3,5", "=SUMME(A1;B1)", "TT.MM.JJJJ"). The model, files, collaboration, the assistant and
// `ofini` always hold the canonical form (point, comma, English names); this module translates at the edges of the UI,
// so two people with different languages edit the same cells. Pure; tests in tests/office/sheet-notation.test.js.
//
// Public API
//   notationFor(language) → notation                "de" → German, everything else → English
//   setNotationLanguage(pref) / notation()          the notation of this window: "auto" follows the app language
//   formulaToLocal(f, n) / formulaToCanonical(f, n) formulas without "="
//   codeToLocal(code, n) / codeToCanonical(code, n) number format codes
//   inputToCanonical(text, n)                       typed or pasted text → what model.js ▸ parseInput reads
//   editTextLocal(cell, n)                          the text a cell shows while it is edited
//   numberText(v, n), localValueText(text, n)       a number; the text form of a value (list items, chart labels)
// Reading is generous: English function names, "," between arguments where it cannot be a decimal comma, and English
// format letters work in every notation. Writing is exact: editTextLocal always reads back as the same cell.
import { locale } from "../../i18n/index.js";
import { tokenize } from "./formula.js";
import { parseInput, editText } from "./model.js";
import { formatCode, isDateCode, SYMBOLS_BY_LCID } from "./numfmt-code.js";

const DE_FUNCTIONS = {
  SUM: "SUMME", AVERAGE: "MITTELWERT", COUNT: "ANZAHL", COUNTA: "ANZAHL2", COUNTBLANK: "ANZAHLLEEREZELLEN", PRODUCT: "PRODUKT", MODE: "MODALWERT", "MODE.SNGL": "MODUS.EINF",
  STDEV: "STABW", "STDEV.S": "STABW.S", STDEVP: "STABWN", "STDEV.P": "STABW.N", VAR: "VARIANZ", VARP: "VARIANZEN", LARGE: "KGRÖSSTE", SMALL: "KKLEINSTE", RANK: "RANG", "RANK.EQ": "RANG.GLEICH",
  ROUND: "RUNDEN", ROUNDUP: "AUFRUNDEN", ROUNDDOWN: "ABRUNDEN", TRUNC: "KÜRZEN", INT: "GANZZAHL", SIGN: "VORZEICHEN", SQRT: "WURZEL", POWER: "POTENZ", MOD: "REST",
  CEILING: "OBERGRENZE", "CEILING.MATH": "OBERGRENZE.MATHEMATIK", FLOOR: "UNTERGRENZE", "FLOOR.MATH": "UNTERGRENZE.MATHEMATIK", RAND: "ZUFALLSZAHL", RANDBETWEEN: "ZUFALLSBEREICH", SUMSQ: "QUADRATESUMME", SUMPRODUCT: "SUMMENPRODUKT",
  COUNTIF: "ZÄHLENWENN", COUNTIFS: "ZÄHLENWENNS", SUMIF: "SUMMEWENN", SUMIFS: "SUMMEWENNS", AVERAGEIF: "MITTELWERTWENN", AVERAGEIFS: "MITTELWERTWENNS", MAXIFS: "MAXWENNS", MINIFS: "MINWENNS",
  IF: "WENN", IFERROR: "WENNFEHLER", IFNA: "WENNNV", IFS: "WENNS", SWITCH: "ERSTERWERT", CHOOSE: "WAHL", AND: "UND", OR: "ODER", XOR: "XODER", NOT: "NICHT", TRUE: "WAHR", FALSE: "FALSCH",
  ISBLANK: "ISTLEER", ISNUMBER: "ISTZAHL", ISTEXT: "ISTTEXT", ISNONTEXT: "ISTKTEXT", ISLOGICAL: "ISTLOG", ISERROR: "ISTFEHLER", ISERR: "ISTFEHL", ISNA: "ISTNV", ISEVEN: "ISTGERADE", ISODD: "ISTUNGERADE", NA: "NV",
  VLOOKUP: "SVERWEIS", HLOOKUP: "WVERWEIS", MATCH: "VERGLEICH", XMATCH: "XVERGLEICH", XLOOKUP: "XVERWEIS", LOOKUP: "VERWEIS", ROW: "ZEILE", COLUMN: "SPALTE", ROWS: "ZEILEN", COLUMNS: "SPALTEN",
  LEN: "LÄNGE", LEFT: "LINKS", RIGHT: "RECHTS", MID: "TEIL", UPPER: "GROSS", LOWER: "KLEIN", PROPER: "GROSS2", TRIM: "GLÄTTEN", CLEAN: "SÄUBERN", CONCAT: "TEXTKETTE", CONCATENATE: "VERKETTEN", TEXTJOIN: "TEXTVERKETTEN",
  REPT: "WIEDERHOLEN", SUBSTITUTE: "WECHSELN", REPLACE: "ERSETZEN", FIND: "FINDEN", SEARCH: "SUCHEN", EXACT: "IDENTISCH", VALUE: "WERT", FIXED: "FEST", CHAR: "ZEICHEN",
  TODAY: "HEUTE", NOW: "JETZT", DATE: "DATUM", TIME: "ZEIT", YEAR: "JAHR", MONTH: "MONAT", DAY: "TAG", HOUR: "STUNDE", SECOND: "SEKUNDE", WEEKDAY: "WOCHENTAG", EDATE: "EDATUM", EOMONTH: "MONATSENDE", DAYS: "TAGE", NETWORKDAYS: "NETTOARBEITSTAGE", DATEVALUE: "DATWERT",
  PMT: "RMZ", FV: "ZW", PV: "BW", SUBTOTAL: "TEILERGEBNIS", SORT: "SORTIEREN", SORTBY: "SORTIERENNACH", UNIQUE: "EINDEUTIG", SEQUENCE: "SEQUENZ", TRANSPOSE: "MTRANS",
};
const DE_ERRORS = { "#N/A": "#NV", "#NUM!": "#ZAHL!", "#REF!": "#BEZUG!", "#VALUE!": "#WERT!", "#SPILL!": "#ÜBERLAUF!", "#CYCLE!": "#ZYKLUS!", "#ERROR!": "#FEHLER!" };

const flip = (o) => Object.fromEntries(Object.entries(o).map(([a, b]) => [b, a]));
const make = (n) => ({ ...n, toEnglish: flip(n.functions), errorsToEnglish: flip(n.errors) });
const EN = make({ id: "en", ...SYMBOLS_BY_LCID["409"], list: ",", functions: {}, errors: {}, date: "yyyy-mm-dd", editDate: "yyyy-mm-dd", currency: null });
const DE = make({ id: "de", ...SYMBOLS_BY_LCID["407"], lcid: "407", list: ";", functions: DE_FUNCTIONS, errors: DE_ERRORS, date: "dd.mm.yyyy", editDate: "dd.mm.yyyy", currency: "EUR" });

export const notationFor = (language) => (/^de\b/i.test(String(language || "")) ? DE : EN);

let preference = "auto";
export const setNotationLanguage = (pref) => (preference = pref || "auto");
export const notation = () => notationFor(preference === "auto" ? locale() : preference);

// ------------------------------------------------------------------------------------------------------ formulas

/** Canonical formula → local notation. A formula that cannot be read stays as it is. */
export function formulaToLocal(f, n) {
  if (n === EN) return f;
  let toks;
  try {
    toks = tokenize(f);
  } catch {
    return f;
  }
  const codes = textCodes(toks);
  let out = "";
  let at = 0;
  toks.forEach((k, i) => {
    if (k.t === "end") return;
    out += f.slice(at, k.s);
    const src = f.slice(k.s, k.e);
    if (k.t === "fn") out += n.functions[k.v] || src;
    else if (k.t === "num") out += src.replace(".", n.dec);
    else if (k.t === "comma") out += n.list;
    else if (k.t === "bool") out += k.v ? n.yes : n.no;
    else if (k.t === "err") out += n.errors[k.v] || src;
    else if (codes.has(i)) out += quoted(codeToLocal(k.v.replace(`[$-${n.lcid}]`, ""), n, k.v.startsWith(`[$-${n.lcid}]`)));
    else out += src;
    at = k.e;
  });
  return out + f.slice(at);
}

const quoted = (s) => `"${s.replace(/"/g, '""')}"`;

/** Positions of the string tokens that are the format code of TEXT(value, "code"). */
function textCodes(toks) {
  const out = new Set();
  const stack = []; // open parentheses: { text: is it TEXT(, arg: number }
  toks.forEach((k, i) => {
    if (k.t === "lp") stack.push({ text: toks[i - 1]?.t === "fn" && toks[i - 1].v === "TEXT", arg: 0 });
    else if (k.t === "rp") stack.pop();
    else if (k.t === "comma" && stack.length) stack[stack.length - 1].arg++;
    else if (k.t === "str" && stack[stack.length - 1]?.text && stack[stack.length - 1].arg === 1 && toks[i - 1].t === "comma" && toks[i + 1]?.t === "rp") out.add(i);
  });
  return out;
}

const PART = /"(?:[^"]|"")*"?|'(?:[^']|'')+'!|#[A-Za-zÀ-ÿ/0]+[!?]?|[A-Za-z_\u00c0-\uffff][\w.\u00c0-\uffff]*|\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?|[.,]\d+|[\s\S]/g;

/**
 * Local formula → canonical. "=SUMME(1,5;A1)" → "SUM(1.5,A1)". A formula written the English way, with commas between
 * arguments ("=SUM(A1,B1)", "=ROUND(2.5,1)"), is recognized when it has no semicolon and a comma that cannot be a decimal one.
 */
export function formulaToCanonical(text, n) {
  if (n === EN) return text;
  const parts = text.match(PART) || [];
  const numberAt = (i) => /^[\d.,]/.test(parts[i] || "") && /\d/.test(parts[i]);
  const semicolons = parts.includes(";");
  // "(A1,…", "1,2,3" and "2.5,1" have a comma that separates arguments, so every comma does
  const english = !semicolons && parts.some((p, i) => (p === "," && i > 0) || (/^,\d/.test(p) && i > 0 && (numberAt(i - 1) || !/^[\s(+\-*/^&=<>;]$/.test(parts[i - 1]))));
  const out = parts.map((p, i) => {
    if (p === ";") return ",";
    if (numberAt(i)) return english ? p : p.replace(",", ".");
    if (p[0] === '"' || p[0] === "'") return p;
    if (p[0] === "#") return n.errorsToEnglish[p.toUpperCase()] || p;
    if (/^[A-Za-z_\u00c0-\uffff]/.test(p)) {
      const name = p.toUpperCase();
      let j = i + 1;
      while (parts[j] === " ") j++;
      if (parts[j] === "(") return n.toEnglish[name] || p;
      if (parts[j] !== "!" && parts[i - 1] !== "!") return name === n.yes ? "TRUE" : name === n.no ? "FALSE" : p;
    }
    return p;
  }).join("");
  if (!/\bTEXT\s*\(/i.test(out)) return out;
  let toks;
  try {
    toks = tokenize(out);
  } catch {
    return out;
  }
  let res = "";
  let at = 0;
  for (const i of textCodes(toks)) {
    const k = toks[i];
    res += out.slice(at, k.s) + quoted(english ? k.v : withLanguage(codeToCanonical(k.v, n), n));
    at = k.e;
  }
  return res + out.slice(at);
}

/** TEXT() results are part of the document, so the code says in which language they are written: [$-407]#,##0.00. */
const withLanguage = (code, n) => (/[.,]|m{3}|d{3}/i.test(code) && !/^\[\$-/.test(code) ? `[$-${n.lcid}]${code}` : code);

// ------------------------------------------------------------------------------------------------------ format codes

/** Applies fn to each section of a code, outside of quoted text, escapes and brackets. */
function mapCode(code, isDate, fn) {
  return (code.match(/(?:"[^"]*"?|\\.|\[[^\]]*\]?|[^;"\\[])+|;/g) || [])
    .map((sec) => {
      if (sec === ";") return sec;
      const date = isDate(sec);
      return sec.replace(/"[^"]*"?|\\.|\[[^\]]*\]?|[^"\\[]+/g, (part) => (/^["\\[]/.test(part) ? part : fn(part, date)));
    })
    .join("");
}
const swap = (s) => s.replace(/[.,]/g, (c) => (c === "." ? "," : "."));

export function codeToLocal(code, n, local = true) {
  if (n === EN || !local) return code;
  return mapCode(code, isDateCode, (s, date) => {
    if (/^general$/i.test(s.trim())) return s.replace(/general/i, "Standard");
    return date ? s.replace(/AM\/PM|A\/P|[dy]/gi, (c) => (c.length > 1 ? c : c.toLowerCase() === "d" ? "T" : "J")).replace(/m+/g, (m) => m.toUpperCase()) : swap(s);
  });
}

export function codeToCanonical(code, n) {
  if (n === EN) return code;
  const plain = (s) => s.replace(/"[^"]*"?|\\.|\[[^\]]*\]?/g, "");
  const isDate = (sec) => /[tmjhsdy]/i.test(plain(sec).replace(/standard|general/gi, "")) && !/[0#?]/.test(plain(sec));
  return mapCode(code, isDate, (s, date) => {
    if (/^standard$/i.test(s.trim())) return s.replace(/standard/i, "General");
    return date ? s.replace(/AM\/PM|A\/P|[tjm]/gi, (c) => (c.length > 1 ? c : { t: "d", j: "y", m: "m" }[c.toLowerCase()])) : swap(s);
  });
}

// ------------------------------------------------------------------------------------------------------ cell input

const LOCAL_NUMBER = /^([+-]?)\s?(\d{1,3}(?:\.\d{3})+|\d*)(?:,(\d+))?([eE][+-]?\d+)?(\s?[€%])?$/;

/** What a person typed or pasted, in the form parseInput reads. Text that is nothing special comes back unchanged. */
export function inputToCanonical(text, n) {
  const src = String(text ?? "");
  if (n === EN || !src || src[0] === "'") return src;
  if (src[0] === "=" && src.length > 1) return `=${formulaToCanonical(src.slice(1), n)}`;
  const s = src.trim();
  if (s.toUpperCase() === n.yes) return "TRUE";
  if (s.toUpperCase() === n.no) return "FALSE";
  const d = /^(\d{1,2})\.(\d{1,2})\.(\d{2})?$/.exec(s); // 28.10.26 and 28.10. (this year)
  if (d) {
    const full = `${d[1]}.${d[2]}.${d[3] ? (Number(d[3]) < 30 ? 2000 : 1900) + Number(d[3]) : new Date().getFullYear()}`;
    return parseInput(full).nf ? full : src;
  }
  const m = LOCAL_NUMBER.exec(s);
  if (!m || (!m[2] && !m[3])) return src;
  return `${m[1]}${m[2].replace(/\./g, ",")}${m[3] === undefined ? "" : `.${m[3]}`}${m[4] || ""}${(m[5] || "").trim()}`;
}

/** Today as a date that parseInput reads and formats the local way (Ctrl+;). */
export function todayText(n) {
  const d = new Date();
  const pad = (x) => String(x).padStart(2, "0");
  return n.date === "dd.mm.yyyy" ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}` : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A number with the local decimal separator, ungrouped. */
export const numberText = (v, n) => String(v).replace(".", n.dec).replace("e", "E");

/** The text form of a value ("3.5", "TRUE") in local notation; other text stays. */
export function localValueText(text, n) {
  if (n === EN) return text;
  if (/^-?\d+\.\d+$/.test(text)) return text.replace(".", n.dec);
  return text === "TRUE" ? n.yes : text === "FALSE" ? n.no : n.errors[text] || text;
}

/** The text a cell shows in the editor. Dates and percentages show as such, not as 46054 and 0.5. */
export function editTextLocal(cell, n) {
  if (!cell) return "";
  if (typeof cell.f === "string") {
    const local = `=${formulaToLocal(cell.f, n)}`;
    return inputToCanonical(local, n) === `=${cell.f}` || n === EN ? local : sameFormula(local, cell.f, n) ? local : `=${cell.f}`;
  }
  const v = cell.v;
  if (typeof v === "boolean") return v ? n.yes : n.no;
  const reads = (text) => parseInput(inputToCanonical(text, n))?.v === v;
  if (typeof v === "number") {
    const nf = cell.s?.nf;
    if (nf && isDateCode(nf)) {
      for (const code of [n.editDate, "hh:mm", "hh:mm:ss"]) {
        const text = formatCode(v, code).text;
        if (reads(text)) return text;
      }
    } else if (nf?.includes("%")) {
      const text = `${numberText(Number((v * 100).toPrecision(15)), n)}%`;
      if (reads(text)) return text;
    }
    return numberText(v, n);
  }
  if (typeof v !== "string") return "";
  if (v === "" || reads(v)) return v;
  return n === EN ? editText(cell) : `'${v}`;
}

/** Whether a local formula reads back as the stored one, apart from spaces around separators and letter case. */
function sameFormula(local, f, n) {
  const norm = (x) => x.replace(/\s+/g, "").toUpperCase();
  return norm(inputToCanonical(local, n)) === norm(`=${f}`.replace(/;/g, ","));
}
