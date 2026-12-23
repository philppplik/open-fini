// A small `Intl` for US English: number, currency, percent and date formats, collation and grapheme splitting. The
// engine formats document content with "en-US", so this covers what files contain; other locales fall back to it.
// tests/packaging/ofini-native-shims.test.js compares it with the real one.

const SYMBOLS = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", INR: "₹", CNY: "CN¥", KRW: "₩", BRL: "R$", CAD: "CA$", AUD: "A$", MXN: "MX$", NZD: "NZ$", HKD: "HK$", ILS: "₪", VND: "₫", TWD: "NT$", XAF: "FCFA", PHP: "₱" };
const NO_CENTS = new Set(["JPY", "KRW", "VND", "XAF", "CLP", "ISK", "PYG", "UGX"]);

/** Decimal digits of |v| rounded half away from zero on the shortest decimal form, as ICU does. */
function round(v, max) {
  let s = Math.abs(v).toString();
  const e = /^(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (e) {
    const digits = e[1] + (e[2] || "");
    const at = Number(e[3]) + 1;
    s = at <= 0 ? `0.${"0".repeat(-at)}${digits}` : at >= digits.length ? digits + "0".repeat(at - digits.length) : `${digits.slice(0, at)}.${digits.slice(at)}`;
  }
  const [int, frac = ""] = s.split(".");
  if (frac.length <= max) return [int, frac];
  let n = BigInt(int + frac.slice(0, max));
  if (frac.charCodeAt(max) >= 53) n += 1n;
  const t = n.toString().padStart(max + 1, "0");
  return [t.slice(0, t.length - max), max ? t.slice(-max) : ""];
}

const group = (int) => int.replace(/\B(?=(\d{3})+$)/g, ",");

export class NumberFormat {
  constructor(locale, o = {}) {
    this.o = o;
    const cents = o.style === "currency" ? (NO_CENTS.has(o.currency) ? 0 : 2) : null;
    this.min = o.minimumFractionDigits ?? cents ?? 0;
    this.max = Math.max(this.min, o.maximumFractionDigits ?? cents ?? (o.style === "percent" ? 0 : 3));
    if (o.minimumFractionDigits === undefined && this.min > (o.maximumFractionDigits ?? Infinity)) this.min = this.max = o.maximumFractionDigits;
    this.format = (v) => this.#format(v);
  }
  resolvedOptions() {
    return { locale: "en-US", numberingSystem: "latn", ...this.o };
  }
  #digits(v, min, max) {
    if (Number.isNaN(v)) return "NaN";
    if (!Number.isFinite(v)) return "∞";
    const [int, frac] = round(v, max);
    const f = frac.replace(/0+$/, "").padEnd(min, "0");
    return (this.o.useGrouping === false ? int : group(int)) + (f ? `.${f}` : "");
  }
  #format(v) {
    v = Number(v);
    const neg = v < 0 || Object.is(v, -0) ? "-" : "";
    const { style, currency, notation } = this.o;
    if (style === "percent") return `${neg}${this.#digits(shift(v, 2), this.min, this.max)}%`;
    if (style === "currency") {
      const sym = SYMBOLS[currency] || `${currency}\u00a0`;
      return `${neg}${sym}${this.#digits(v, this.min, this.max)}`;
    }
    if (notation === "compact") {
      const units = ["", "K", "M", "B", "T"];
      let i = 0;
      let x = Math.abs(v);
      while (i < 4 && x >= 1000) (x /= 1000), i++;
      // rounding can reach the next unit (999.96K is 1M)
      if (i < 4 && Number(x.toFixed(this.max)) >= 1000) (x /= 1000), i++;
      return `${neg}${this.#digits(x, 0, this.max).replace(/,/g, "")}${units[i]}`;
    }
    return neg + this.#digits(v, this.min, this.max);
  }
}

/** v × 10^n without binary noise (0.07 → 7, not 7.000000000000001). */
const shift = (v, n) => {
  if (!Number.isFinite(v)) return v;
  const [m, e = "0"] = v.toString().split("e");
  return Number(`${m}e${Number(e) + n}`);
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DATE_STYLES = {
  full: { weekday: "long", year: "numeric", month: "long", day: "numeric" },
  long: { year: "numeric", month: "long", day: "numeric" },
  medium: { year: "numeric", month: "short", day: "numeric" },
  short: { year: "2-digit", month: "numeric", day: "numeric" },
};
const TIME_STYLES = { short: { hour: "numeric", minute: "2-digit" }, medium: { hour: "numeric", minute: "2-digit", second: "2-digit" } };

export class DateTimeFormat {
  constructor(locale, o = {}) {
    let f = { ...(DATE_STYLES[o.dateStyle] || {}), ...(TIME_STYLES[o.timeStyle] || (o.timeStyle ? TIME_STYLES.medium : {})) };
    if (!o.dateStyle && !o.timeStyle) f = o;
    if (!["weekday", "year", "month", "day", "hour", "minute", "second"].some((k) => f[k])) f = { ...f, year: "numeric", month: "numeric", day: "numeric" };
    this.f = f;
    this.o = o;
    this.format = (d) => this.#format(d);
  }
  resolvedOptions() {
    return { locale: "en-US", calendar: "gregory", timeZone: this.o.timeZone || "UTC", ...this.o };
  }
  #format(d) {
    d = d === undefined ? new Date() : new Date(d);
    if (Number.isNaN(d.getTime())) throw new RangeError("Invalid time value");
    const { f, o } = this;
    const utc = o.timeZone === "UTC";
    const get = (k) => (utc ? d[`getUTC${k}`]() : d[`get${k}`]());
    const two = (n) => String(n).padStart(2, "0");
    const year = f.year && (f.year === "2-digit" ? two(get("FullYear") % 100) : String(get("FullYear")));
    const day = f.day && (f.day === "2-digit" ? two(get("Date")) : String(get("Date")));
    const wd = f.weekday && (f.weekday === "long" ? DAYS[get("Day")] : DAYS[get("Day")].slice(0, 3));
    const m = get("Month");
    let date;
    if (f.month === "long" || f.month === "short") {
      const name = f.month === "long" ? MONTHS[m] : MONTHS[m].slice(0, 3);
      const md = [name, day].filter(Boolean).join(" ");
      date = [wd, year ? (day ? `${md}, ${year}` : `${md} ${year}`) : md].filter(Boolean).join(", ");
    } else {
      const num = [f.month && (f.month === "2-digit" ? two(m + 1) : String(m + 1)), day, year].filter(Boolean).join("/");
      date = [wd, num].filter(Boolean).join(", ");
    }
    let time = "";
    if (f.hour || f.minute || f.second) {
      const h = get("Hours");
      const h24 = o.hour12 === false || o.hourCycle === "h23";
      const hour = f.hour && (h24 ? two(h) : f.hour === "2-digit" ? two(h % 12 || 12) : String(h % 12 || 12));
      time = [hour, f.minute && two(get("Minutes")), f.second && two(get("Seconds"))].filter(Boolean).join(":");
      if (f.hour && !h24) time += `\u202f${h < 12 ? "AM" : "PM"}`;
    }
    const glue = o.dateStyle === "long" || o.dateStyle === "full" ? " at " : ", ";
    return [date, time].filter(Boolean).join(glue);
  }
}

// Collation: letters compare without case and accents first, then accents, then lower before upper case; white space,
// punctuation and symbols sort before digits, digits before letters (the order of the Unicode default table).
const ORDER = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
const primary = (c) => {
  if (/\s/u.test(c)) return 1;
  const i = ORDER.indexOf(c);
  if (i >= 0) return 2 + i;
  const code = c.codePointAt(0);
  if (code >= 48 && code <= 57) return 200 + code;
  if (/\p{L}/u.test(c)) return 1000 + code;
  return /\p{P}|\p{S}/u.test(c) ? 100 : 500 + code / 0x200000;
};
const FOLD = { ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ł: "l" };

/** [primary weights, accents, case] of a string. */
function keys(s, numeric) {
  const p = [];
  let accents = "";
  let cases = "";
  const text = s.normalize("NFD");
  for (let i = 0; i < text.length; ) {
    const c = String.fromCodePoint(text.codePointAt(i));
    if (numeric && c >= "0" && c <= "9") {
      const run = /^\d+/.exec(text.slice(i))[0];
      const n = run.replace(/^0+(?=\d)/, "");
      p.push(200 + 48, n.length, ...[...n].map(Number));
      i += run.length;
      continue;
    }
    i += c.length;
    if (/\p{M}/u.test(c)) {
      accents += `${String(p.length).padStart(5, "0")}${c}`;
      continue;
    }
    const low = c.toLowerCase();
    for (const x of FOLD[low] || low) p.push(primary(x));
    cases += c === low ? "0" : "1";
  }
  return [p, accents, cases];
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export class Collator {
  constructor(locale, o = {}) {
    this.o = o;
    this.compare = (a, b) => compare(String(a), String(b), this.o);
  }
  resolvedOptions() {
    return { locale: "en-US", ...this.o };
  }
}

function compare(a, b, { numeric = false, sensitivity = "variant" } = {}) {
  if (a === b) return 0;
  const [pa, aa, ca] = keys(a, numeric);
  const [pb, ab, cb] = keys(b, numeric);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  if (pa.length !== pb.length) return pa.length < pb.length ? -1 : 1;
  if (sensitivity !== "base" && sensitivity !== "case" && aa !== ab) return cmp(aa, ab);
  if (sensitivity !== "base" && sensitivity !== "accent") return cmp(ca, cb);
  return 0;
}

const GRAPHEME = /\r\n|\p{RI}\p{RI}|\p{Emoji}(?:\p{EMod}|\ufe0f\u20e3?)?(?:\u200d\p{Emoji}(?:\p{EMod}|\ufe0f)?)*[\p{M}\u200d]*|[\u1100-\u1112][\u1161-\u1175][\u11a8-\u11c2]?|\P{M}[\p{M}\u200d]*|\p{M}+/gsu;

export class Segmenter {
  constructor(locale, o = {}) {
    this.o = o;
  }
  segment(input) {
    const re = this.o.granularity === "word" ? /[\p{L}\p{N}_'’]+|\s+|[^\p{L}\p{N}_\s]/gsu : GRAPHEME;
    return {
      *[Symbol.iterator]() {
        for (const m of input.matchAll(re)) yield { segment: m[0], index: m.index, input, isWordLike: /[\p{L}\p{N}]/u.test(m[0]) };
      },
    };
  }
}

export const Intl = { NumberFormat, DateTimeFormat, Collator, Segmenter, getCanonicalLocales: (l) => [l].flat().filter(Boolean) };

/** Replaces the locale methods of the built-in objects. */
export function install(g) {
  g.Intl = Intl;
  const def = (proto, name, value) => Object.defineProperty(proto, name, { value, writable: true, configurable: true });
  def(String.prototype, "localeCompare", function (b, l, o) {
    return compare(String(this), String(b), o);
  });
  def(Number.prototype, "toLocaleString", function (l, o) {
    return new NumberFormat(l, o).format(this);
  });
  const date = (o) => new Set(["weekday", "year", "month", "day", "dateStyle"]).isDisjointFrom(new Set(Object.keys(o)));
  const time = (o) => new Set(["hour", "minute", "second", "timeStyle"]).isDisjointFrom(new Set(Object.keys(o)));
  const D = { year: "numeric", month: "numeric", day: "numeric" };
  const T = { hour: "numeric", minute: "2-digit", second: "2-digit" };
  def(Date.prototype, "toLocaleDateString", function (l, o = {}) {
    return new DateTimeFormat(l, date(o) ? { ...D, ...o } : o).format(this);
  });
  def(Date.prototype, "toLocaleTimeString", function (l, o = {}) {
    return new DateTimeFormat(l, time(o) ? { ...T, ...o } : o).format(this);
  });
  def(Date.prototype, "toLocaleString", function (l, o = {}) {
    return new DateTimeFormat(l, date(o) && time(o) ? { ...D, ...T, ...o } : o).format(this);
  });
}
