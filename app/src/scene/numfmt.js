// Scene Studio number formats by name (docs/scene-studio.md ▸ Numbers): one way to write amounts for texts, counters,
// chart axes and tables, in English and German. Own rules instead of Intl, so a film looks the same on every machine.
// Pure; tested in tests/scene/table.test.js.
//
//   formatValue(1234.5, { fmt: "eur", loc: "de" }) → "1.234,50 €"      fmt "" = a plain number with separators
//   "clock" writes seconds as 4:59 or 1:04:59
//   sign: true writes a plus for gains; dec sets the decimals (default: what suits the format)
export const NUMBER_FORMATS = ["", "eur", "usd", "gbp", "chf", "pct", "pts", "short", "eurshort", "usdshort", "clock"];
export const LOCALES = ["en", "de"];
const SYMBOL = { eur: "€", usd: "$", gbp: "£", chf: "CHF" };
const UNITS = { en: [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]], de: [[1e12, "Bio."], [1e9, "Mrd."], [1e6, "Mio."], [1e3, "Tsd."]] };
const NB = " ";

/** Decimals a format uses when nobody says otherwise. */
export const defaultDec = (fmt) => (SYMBOL[fmt] ? 2 : fmt === "pct" || fmt === "pts" || /short$/.test(fmt || "") ? 1 : 0);

const digits = (v, dec, de) => {
  const [i, f] = v.toFixed(dec).split(".");
  return i.replace(/\B(?=(\d{3})+$)/g, de ? "." : ",") + (f ? (de ? "," : ".") + f : "");
};

/** `scale` fixes the unit of short forms (a counter should not jump from K to M on its way). */
export function formatValue(v, { fmt = "", loc = "en", dec, sign = false, scale = v } = {}) {
  if (fmt === "clock") {
    const t = Math.max(0, Math.ceil(v - 1e-6));
    const two = (x) => String(x).padStart(2, "0");
    return t >= 3600 ? `${Math.floor(t / 3600)}:${two(Math.floor(t / 60) % 60)}:${two(t % 60)}` : `${Math.floor(t / 60)}:${two(t % 60)}`;
  }
  const de = loc === "de";
  const short = /short$/.test(fmt);
  const cur = SYMBOL[short ? fmt.slice(0, -5) : fmt];
  let n = Math.abs(v);
  let unit = "";
  if (short) {
    const u = UNITS[de ? "de" : "en"].find(([x]) => Math.abs(scale) >= x);
    if (u) [n, unit] = [n / u[0], u[1]];
  }
  const d = dec ?? (short && !unit ? 0 : defaultDec(fmt));
  let s = digits(n, d, de);
  const zero = !/[1-9]/.test(s);
  if (de) s += (unit && NB + unit) + (cur ? NB + cur : "");
  else s = (cur ? cur + (cur.length > 1 ? NB : "") : "") + s + unit;
  if (fmt === "pct") s += de ? `${NB}%` : "%";
  if (fmt === "pts") s += NB + (de ? "Pkt." : "pts");
  return (zero ? "" : v < 0 ? "−" : sign ? "+" : "") + s;
}
