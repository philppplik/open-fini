// Scene Studio templates: finance and business (see kit.js for the words used here). One look for all of them: the
// controls back, ink, accent, up and down have the same names everywhere, so a whole series can be colored at once.
// Every chart names its unit, its period and its source. The numbers are invented and the source line says so.
import { k, E } from "./kit.js";

const TL = { x: 0, y: 0 };
const ML = { x: 0, y: 0.5 };
const MR = { x: 1, y: 0.5 };
const SERIES = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#9887ef"];

// the same colors in every template of the pack
const look = (S, used = {}) => ({
  back: used.back === false ? null : S.color("back", S.L("Background", "Hintergrund"), "#0F1715"),
  ink: S.color("ink", S.L("Text", "Schrift"), "#F2F5EF"),
  accent: used.accent === false ? null : S.color("accent", S.L("Accent", "Akzent"), "#B8F04A"),
  up: used.up ? S.color("up", S.L("Rising", "Steigend"), "#2FC28B") : null,
  down: used.up ? S.color("down", S.L("Falling", "Fallend"), "#FF6A55") : null,
});
const format = (S, def = "") => S.choice("format", S.L("Number format", "Zahlenformat"), def, [
  { v: "", label: "1,234" }, { v: "eur", label: "€" }, { v: "usd", label: "$" }, { v: "gbp", label: "£" }, { v: "chf", label: "CHF" }, { v: "pct", label: "%" }, { v: "pts", label: S.L("Points", "Punkte") },
  { v: "short", label: S.L("Short (M, B)", "Kurz (Mio., Mrd.)") }, { v: "eurshort", label: S.L("€ short", "€ kurz") }, { v: "usdshort", label: S.L("$ short", "$ kurz") },
]);
const locale = (S) => S.choice("numbers", S.L("Numbers written", "Schreibweise"), S.lang, [{ v: "en", label: S.L("English (1,234.5)", "Englisch (1,234.5)") }, { v: "de", label: S.L("German (1.234,5)", "Deutsch (1.234,5)") }]);
const decimals = (S, def) => S.number("decimals", S.L("Decimals", "Nachkommastellen"), def, { min: 0, max: 4, step: 1 });
const MONTHS = (S) => S.L(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"]);

/** An invented course: the same numbers every time. */
function walk(n, from, drift, vol, seed = 1) {
  let x = seed * 9301;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280) - 0.5;
  const out = [from];
  let push = 0;
  for (let i = 1; i < n; i++) {
    push = push * 0.55 + rnd() * vol;
    out.push(Math.max(0.01, out[i - 1] * (1 + drift + push)));
  }
  return out.map((v) => Math.round(v * 100) / 100);
}
const days = (n, y = 2026, m = 1, d = 5) => {
  const out = [];
  for (let t = Date.UTC(y, m - 1, d); out.length < n; t += 864e5) if (new Date(t).getUTCDay() % 6) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

const leave = (S, at = 0) => ({ by: "all", edge: "out", o: 0, y: -0.12, dur: 0.45, at });
/** Headline, what is measured, period and source around a chart. Returns the box that is left for the chart. */
function page(S, { title, unit, period, source }, { back, ink, accent }, { right = 0 } = {}) {
  const { W, H, L, dur } = S;
  const u = S.u * (S.tall ? 1.12 : 1);
  const m = (S.wide ? 96 : 72) * u;
  S.solid(back, { fill2: back.mix(ink, 0.07), ang: -60 });
  const head = S.words("title", L("Headline", "Überschrift"), title);
  const what = S.words("unit", L("What is measured", "Was gemessen wird"), unit);
  const when = S.words("period", L("Period", "Zeitraum"), period);
  const src = S.words("source", L("Source", "Quelle"), source || L("Example data, invented", "Beispieldaten, frei erfunden"));
  const y0 = S.tall ? 190 * u : m * 0.95;
  const room = W - m * 2 - right;
  const size = (S.wide ? 82 : 80) * u;
  const lines = S.wide ? 1 : 2;
  // a short headline sits right above the line that explains the chart, and the bar follows it
  const low = y0 + 32 * u + size * 1.1 * lines;
  S.rect({ x: m, y: low - 32 * u, stick: { to: "head", x: 0, y: 0 }, pin: TL, w: 56 * u, h: 8 * u, fill: accent, sx: k([0, 0, E.out], [0.7, 1], [dur - 0.5, 1, E.in], [dur - 0.05, 0]) });
  S.text(head, { id: "head", x: m, y: low, pin: { x: 0, y: 1 }, align: "left", size, weight: 700, track: -0.032, lineHeight: 1.06, color: ink, ...(lines > 1 ? { boxW: room, fitH: size * 2.16 } : { fitW: room }), ani: [{ by: "word", y: 1.1, clip: true, dur: 0.8, step: 0.05, at: 0.1 }, leave(S)] });
  const yy = low + 26 * u;
  const small = 33 * u;
  const sub = { size: small, weight: 500, color: ink.mix(back, 0.32), ani: [{ by: "all", o: 0, y: 0.5, dur: 0.6, at: 0.45 }, leave(S)] };
  S.text(what, { ...sub, x: m, y: yy, pin: ML, align: "left", fitW: S.wide ? room * 0.66 : room * 0.62 });
  S.text(when, { ...sub, x: W - m - right, y: yy, pin: MR, align: "right", fitW: S.wide ? room * 0.3 : room * 0.35 });
  const foot = S.tall ? H * 0.17 : m * 0.62;
  S.text(src, { ...sub, x: m, y: H - foot, pin: ML, align: "left", size: 24 * u, fitW: W - m * 2, color: ink.mix(back, 0.42) });
  const top = yy + 48 * u;
  const bottom = H - foot - 44 * u;
  return { x: m, y: top, w: W - m * 2, h: bottom - top, u, m, size: (S.wide ? 37 : 37) * u };
}
const place = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h });
/** The chart runs from `a` to `z` and leaves with the rest. */
const play = (S, a, z, e = E.lin) => ({ p: k([a, 0, e], [z, 1]), opacity: k([S.dur - 0.5, 1, E.in], [S.dur - 0.05, 0]) });

// ---------------------------------------------------------------------------------------------- courses

/** A course runs: the line moves on, the axis follows, a large number counts with it. */
function market(S) {
  const { L, dur } = S;
  const c = look(S, { up: true });
  const fmt = format(S, "pts");
  const loc = locale(S);
  const dec = decimals(S, 0);
  const line = S.color("line", L("Line", "Linie"), "#B8F04A");
  const v = walk(120, 1000, 0.0022, 0.022, 4);
  const table = S.table("data", L("Values", "Werte"), [L("Day", "Tag"), L("Example index", "Beispielindex")], days(120).map((d, i) => [d, v[i]]));
  const b = page(S, { title: L("Half a year of ups and downs", "Ein halbes Jahr Auf und Ab"), unit: L("Example index, points", "Beispielindex, Punkte"), period: L("January to June 2026", "Januar bis Juni 2026") }, c);
  const side = S.wide;
  const vh = (side ? 210 : 230) * b.u;
  const opt = { table, fmt, loc, dec, ink: c.ink, paper: c.back, up: c.up, down: c.down };
  const run = play(S, 0.8, dur - 2.2, [0.3, 0.05, 0.5, 0.95]);
  const since = S.words("since", L("Beside the change", "Neben der Veränderung"), L("since {from}", "seit {from}"));
  S.shape("chart", { ...run, x: b.x + b.w / 2, y: b.y + vh / 2, w: b.w, h: vh, fill: line, chart: { ...opt, type: "value", since, size: b.size } });
  S.shape("chart", { ...run, x: b.x + b.w / 2, y: b.y + (b.h + vh + 36 * b.u) / 2, w: b.w, h: b.h - vh - 36 * b.u, fill: line, chart: { ...opt, type: "line", run: "live", size: b.size } });
}

/** Candles grow one after another, the newest one still moves. */
function candles(S) {
  const { L, dur } = S;
  const c = look(S, { up: true });
  const fmt = format(S, "eur");
  const loc = locale(S);
  const n = 44;
  const v = walk(n * 6 + 1, 48, 0.0001, 0.026, 23);
  const rows = days(n, 2026, 3, 2).map((d, i) => {
    const part = v.slice(i * 6, i * 6 + 7);
    return [d, part[0], Math.max(...part), Math.min(...part), part[6]];
  });
  const table = S.table("data", L("Open, high, low, close", "Eröffnung, Hoch, Tief, Schluss"), [L("Day", "Tag"), L("Open", "Eröffnung"), L("High", "Hoch"), L("Low", "Tief"), L("Close", "Schluss")], rows);
  const b = page(S, { title: L("Every candle is one day", "Jede Kerze ist ein Tag"), unit: L("Example share, euros", "Beispielaktie, Euro"), period: L("March and April 2026", "März und April 2026") }, c);
  S.shape("chart", { ...play(S, 0.7, dur - 1.8, [0.25, 0.1, 0.5, 0.95]), ...place(b), fill: c.up, chart: { type: "candles", run: "live", table, fmt, loc, ink: c.ink, paper: c.back, up: c.up, down: c.down, size: b.size } });
}

/** Up to five lines from the same start. */
function compare(S) {
  const { L, dur } = S;
  const c = look(S);
  const fmt = format(S, "");
  const loc = locale(S);
  const pal = [c.accent, SERIES[0], SERIES[1], SERIES[4], SERIES[5]];
  const n = 37;
  const [a, b1, d] = [walk(n, 100, 0.012, 0.045, 3), walk(n, 100, 0.006, 0.025, 8), walk(n, 100, 0.0022, 0.008, 5)];
  const rows = Array.from({ length: n }, (_, i) => [`${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, a[i], b1[i], d[i]]);
  const table = S.table("data", L("Values", "Werte"), [L("Month", "Monat"), L("Basket A", "Korb A"), L("Basket B", "Korb B"), L("Basket C", "Korb C")], rows);
  const b = page(S, { title: L("Three baskets, one start", "Drei Körbe, ein Start"), unit: L("Start = 100, before costs", "Start = 100, vor Kosten"), period: "2023 – 2026" }, c);
  S.shape("chart", { ...play(S, 0.7, dur - 2.2, [0.4, 0, 0.3, 1]), ...place(b), fill: c.accent, chart: { type: "line", table, fmt, loc, dec: 0, pal, ink: c.ink, paper: c.back, size: b.size, ref: S.number("ref", L("Dashed line at", "Gestrichelte Linie bei"), 100) } });
}

/** Bars overtake each other over the years. */
function race(S) {
  const { L, dur } = S;
  const c = look(S);
  const fmt = format(S, "short");
  const loc = locale(S);
  const names = L(["Solar", "Wind", "Water", "Gas", "Coal", "Biomass"], ["Sonne", "Wind", "Wasser", "Gas", "Kohle", "Biomasse"]);
  const from = [2, 9, 18, 26, 42, 5];
  const to = [64, 71, 22, 18, 7, 11];
  const rows = Array.from({ length: 11 }, (_, i) => {
    const t = i / 10;
    return [String(2016 + i), ...from.map((v, j) => Math.round((v + (to[j] - v) * Math.pow(t, [1.9, 1.15, 1, 0.8, 0.75, 1][j])) * 1e6))];
  });
  const table = S.table("data", L("Values over time", "Werte im Zeitverlauf"), [L("Year", "Jahr"), ...names], rows);
  const b = page(S, { title: L("Sun and wind overtake", "Sonne und Wind überholen"), unit: L("Example country, megawatt hours", "Beispielland, Megawattstunden"), period: "2016 – 2026" }, c);
  S.shape("chart", { ...play(S, 0.7, dur - 2), ...place(b), fill: SERIES[3], chart: { type: "race", table, fmt, loc, dec: 1, pal: [SERIES[3], c.accent, SERIES[0], SERIES[4], "#8a9691", SERIES[2]], ink: c.ink, paper: c.back, size: b.size * 1.1 } });
}

// ---------------------------------------------------------------------------------------------- amounts

/** Columns with a target line. */
function columns(S) {
  const { L, dur } = S;
  const c = look(S);
  const fmt = format(S, "eurshort");
  const loc = locale(S);
  const m = MONTHS(S);
  const table = S.table("data", L("Values", "Werte"), ["", L("Sales", "Umsatz")], [82, 91, 88, 104, 97, 121, 134, 129].map((v, i) => [m[i], v * 1e4]));
  const b = page(S, { title: L("July was the best month", "Der Juli war der beste Monat"), unit: L("Sales per month", "Umsatz pro Monat"), period: L("January to August 2026", "Januar bis August 2026") }, c);
  S.shape("chart", { ...play(S, 0.6, 3), ...place(b), fill: c.ink.mix(c.back, 0.62), chart: { type: "bar", table, fmt, loc, dec: 2, hi: c.accent, ink: c.ink, paper: c.back, size: b.size, ref: S.number("goal", L("Goal", "Ziel"), 1e6), refl: S.words("goalname", L("Name of the goal", "Name des Ziels"), L("Goal", "Ziel")) } });
  void dur;
}

/** From sales to what is left, step by step. */
function steps(S) {
  const { L } = S;
  const c = look(S, { up: true });
  const fmt = format(S, "eurshort");
  const loc = locale(S);
  const table = S.table("data", L("Steps (an empty value is a sum)", "Schritte (leerer Wert = Summe)"), ["", ""], L([["Sales", 4.8], ["Goods", -1.7], ["Wages", -1.2], ["Rent", -0.4], ["Other income", 0.3], ["Taxes", -0.5], ["What is left", null]], [["Umsatz", 4.8], ["Waren", -1.7], ["Löhne", -1.2], ["Miete", -0.4], ["Sonstiges", 0.3], ["Steuern", -0.5], ["Es bleiben", null]]).map(([l, v]) => [l, v === null ? null : v * 1e6]));
  const b = page(S, { title: L("Where the money goes", "Wohin das Geld geht"), unit: L("Example company, euros", "Beispielfirma, Euro"), period: "2026" }, c);
  S.shape("chart", { ...play(S, 0.6, 5.2), ...place(b), fill: c.accent, chart: { type: "waterfall", table, fmt, loc, ink: c.ink, paper: c.back, up: c.up, down: c.down, size: b.size } });
}

/** Months and years as a field of colors. */
function heat(S) {
  const { L } = S;
  const c = look(S, { up: true, accent: true });
  const fmt = format(S, "");
  const loc = locale(S);
  const wide = S.wide;
  let x = 77;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const val = () => Math.round((rnd() + rnd() + rnd() - 1.38) * 62) / 10;
  const mon = MONTHS(S);
  const years = ["2021", "2022", "2023", "2024", "2025", "2026"];
  const grid = years.map(() => mon.map(val));
  const table = wide
    ? S.table("data", L("Values", "Werte"), ["", ...mon], years.map((y, i) => [y, ...grid[i]]))
    : S.table("data", L("Values", "Werte"), ["", ...years], mon.map((m, j) => [m, ...years.map((_, i) => grid[i][j])]));
  const b = page(S, { title: L("Good months, bad months", "Gute Monate, schlechte Monate"), unit: L("Example index, change per month in %", "Beispielindex, Veränderung pro Monat in %"), period: "2021 – 2026" }, c);
  S.shape("chart", { ...play(S, 0.6, 3.6), ...place(b), fill: c.up, chart: { type: "heat", table, fmt, loc, dec: 1, ink: c.ink, paper: c.back, up: c.up, down: c.down, size: b.size } });
}

/** A ring with the parts of a whole. */
function shares(S) {
  const { L } = S;
  const c = look(S);
  const fmt = format(S, "pct");
  const loc = locale(S);
  const table = S.table("data", L("Parts", "Anteile"), ["", ""], L([["Shares", 45], ["Bonds", 25], ["Property", 15], ["Gold", 8], ["Cash", 7]], [["Aktien", 45], ["Anleihen", 25], ["Immobilien", 15], ["Gold", 8], ["Bargeld", 7]]));
  const b = page(S, { title: L("What is in the basket", "Was im Korb liegt"), unit: L("Example mix, share of the whole", "Beispielmischung, Anteil am Ganzen"), period: L("End of 2026", "Ende 2026") }, c);
  S.shape("chart", { ...play(S, 0.6, 3), ...place(b), fill: c.accent, chart: { type: "donut", table, fmt, loc, dec: 0, pal: [c.accent, SERIES[0], SERIES[1], SERIES[3], "#8a9691", SERIES[4]], ink: c.ink, paper: c.back, size: b.size * 1.3 } });
}

/** Every state is one tile. */
function regions(S) {
  const { L } = S;
  const c = look(S);
  const fmt = format(S, "");
  const loc = locale(S);
  const vals = { SH: 6.1, HH: 7.4, MV: 7.9, HB: 10.8, NI: 5.8, ST: 7.7, BE: 9.7, BB: 6.2, NW: 7.5, HE: 5.5, TH: 6.3, SN: 6.7, RP: 5.2, SL: 7.0, BW: 4.3, BY: 3.8 };
  const table = S.table("data", L("Values by state (name or short form)", "Werte nach Land (Name oder Kürzel)"), ["", ""], Object.entries(vals));
  const map = S.choice("map", L("Map", "Karte"), "de", [{ v: "de", label: L("German states", "Deutsche Bundesländer") }, { v: "eu", label: L("European Union", "Europäische Union") }]);
  const b = page(S, { title: L("The south stands apart", "Der Süden hebt sich ab"), unit: L("Example value in %, one tile per state", "Beispielwert in %, eine Kachel je Land"), period: "2026" }, c);
  S.shape("chart", { ...play(S, 0.6, 3), ...place(b), fill: c.accent, chart: { type: "tiles", map, refl: S.words("most", L("List of the highest", "Liste der höchsten"), L("Highest", "Am höchsten")), since: S.words("least", L("List of the lowest", "Liste der niedrigsten"), L("Lowest", "Am niedrigsten")), table, fmt, loc, dec: 1, ink: c.ink, paper: c.back, size: b.size } });
}

/** Gains to the right, losses to the left. */
function movers(S) {
  const { L } = S;
  const c = look(S, { up: true });
  const fmt = format(S, "pct");
  const loc = locale(S);
  const table = S.table("data", L("Values", "Werte"), ["", ""], L([["Health", 8.4], ["Energy", 5.1], ["Food", 2.2], ["Transport", -1.6], ["Building", -3.9], ["Travel", -6.3]], [["Gesundheit", 8.4], ["Energie", 5.1], ["Lebensmittel", 2.2], ["Verkehr", -1.6], ["Bau", -3.9], ["Reisen", -6.3]]));
  const b = page(S, { title: L("Who won, who lost", "Wer gewann, wer verlor"), unit: L("Example sectors, change in %", "Beispielbranchen, Veränderung in %"), period: L("Week 14, 2026", "Woche 14, 2026") }, c);
  S.shape("chart", { ...play(S, 0.6, 3.2), ...place(b), fill: c.up, chart: { type: "hbar", sign: true, table, fmt, loc, dec: 1, ink: c.ink, paper: c.back, up: c.up, down: c.down, size: b.size * 1.12 } });
}

/** Rows and columns, one after another. */
function list(S) {
  const { L } = S;
  const c = look(S, { up: true });
  const fmt = format(S, "eur");
  const loc = locale(S);
  const table = S.table("data", L("Table (a column with % in its name shows changes)", "Tabelle (Spalte mit % im Namen zeigt Veränderungen)"), ["", "2025", "2026", L("Change %", "Änderung %")], L([["Rent", 920, 965, 4.9], ["Power and heating", 214, 189, -11.7], ["Food", 480, 507, 5.6], ["Mobility", 260, 252, -3.1], ["Insurance", 145, 145, 0], ["Total", 2019, 2058, 1.9]], [["Miete", 920, 965, 4.9], ["Strom und Heizung", 214, 189, -11.7], ["Lebensmittel", 480, 507, 5.6], ["Mobilität", 260, 252, -3.1], ["Versicherungen", 145, 145, 0], ["Zusammen", 2019, 2058, 1.9]]));
  const b = page(S, { title: L("What a month costs", "Was ein Monat kostet"), unit: L("Example household, euros per month", "Beispielhaushalt, Euro pro Monat"), period: L("2025 and 2026", "2025 und 2026") }, c);
  S.shape("chart", { ...play(S, 0.6, 3.4), ...place(b), fill: c.accent, chart: { type: "list", table, fmt, loc, dec: 0, hi: c.accent, mark: "last", ink: c.ink, paper: c.back, up: c.up, down: c.down, size: b.size * 1.2 } });
}

// ---------------------------------------------------------------------------------------------- over a video

const over = (S) => ({ u: S.u * (S.tall ? 1.35 : S.portrait ? 1.15 : 1), m: (S.wide ? 90 : 60) * S.u, low: S.H - (S.tall ? S.H * 0.27 : S.wide ? 90 * S.u : 110 * S.u) });

/** A band with names, values and changes runs along the lower edge. */
function ticker(S) {
  const { W, L, dur } = S;
  const { u, low } = over(S);
  const c = look(S, { up: true });
  const label = S.words("label", L("Label", "Beschriftung"), L("Example values", "Beispielwerte"));
  const fmt = format(S, "");
  const loc = locale(S);
  const table = S.table("data", L("Name, value, change in %", "Name, Wert, Veränderung in %"), ["", L("Value", "Wert"), "%"], L([["Index North", 4210.5, 0.84], ["Index South", 1874.2, -0.36], ["Gold", 2391, 0.12], ["Oil", 78.4, -1.93], ["Euro in dollars", 1.09, 0.05], ["Ten-year rate", 2.61, 0.03]], [["Index Nord", 4210.5, 0.84], ["Index Süd", 1874.2, -0.36], ["Gold", 2391, 0.12], ["Öl", 78.4, -1.93], ["Euro in Dollar", 1.09, 0.05], ["Zehnjahreszins", 2.61, 0.03]]));
  const h = 92 * u;
  const y = low;
  const up = k([0, 0, E.out], [0.6, 1], [dur - 0.5, 1, E.in], [dur, 0]);
  S.rect({ x: W / 2, y: y + h / 2, pin: { x: 0.5, y: 1 }, w: W + 4, h, fill: c.back, opacity: 0.94, sy: up });
  S.shape("chart", { x: W / 2, y, w: W, h, fill: c.accent, opacity: k([0.3, 0, E.out], [0.8, 1], [dur - 0.6, 1, E.in], [dur - 0.3, 0]), p: k([0, 0], [dur, 1]), chart: { type: "ticker", table, fmt, loc, dec: 2, ink: c.ink, paper: c.back, up: c.up, down: c.down, size: 40 * u } });
  const tag = [{ by: "all", y: 1.1, clip: true, dur: 0.6, at: 0.35 }, { by: "all", edge: "out", y: 1.1, clip: true, dur: 0.3, at: 0.1 }];
  S.rect({ x: 0, y: y - h / 2, pin: { x: 0, y: 1 }, hug: { to: ["label"], w: 56 * u, h: 26 * u }, w: 10, h: 10, fill: c.accent, sy: up });
  S.text(label, { id: "label", x: 28 * u, y: y - h / 2 - 29 * u, pin: ML, align: "left", size: 30 * u, weight: 700, track: -0.01, color: c.accent.on(), fitW: W * 0.7, ani: tag });
}

/** A card with one value: name, number that runs, change and a small course. */
function price(S) {
  const { L, dur } = S;
  const { u, m, low } = over(S);
  const c = look(S, { up: true });
  const name = S.words("name", L("Name", "Name"), L("Example share", "Beispielaktie"));
  const note = S.words("since", L("Beside the change", "Neben der Veränderung"), L("this week", "diese Woche"));
  const fmt = format(S, "eur");
  const loc = locale(S);
  const table = S.table("data", L("Course", "Verlauf"), ["", ""], walk(26, 61, 0.001, 0.012, 6).map((v, i) => [String(i + 1), v]));
  const [w, h] = [620 * u, 330 * u];
  const g = S.group({ x: m, y: low, s: k([0, 0.9, E.out], [0.7, 1]), opacity: k([0, 0, E.soft], [0.35, 1], [dur - 0.4, 1, E.in], [dur, 0]) });
  const at = (x, y) => ({ parent: g, x: x * u, y: y * u - h });
  S.rect({ ...at(0, 330), pin: { x: 0, y: 1 }, w, h, radius: 26 * u, fill: c.back, opacity: 0.95 });
  S.text(name, { ...at(40, 58), pin: ML, align: "left", size: 38 * u, weight: 700, track: -0.02, color: c.ink, fitW: w - 80 * u });
  const run = { p: k([0.4, 0, E.inOut], [Math.min(dur - 1, 3.4), 1]) };
  const opt = { table, fmt, loc, ink: c.ink, paper: c.back, up: c.up, down: c.down };
  S.shape("chart", { ...run, ...at(310, 172), w: 540 * u, h: 150 * u, fill: c.accent, chart: { ...opt, type: "value", since: note, size: 30 * u } });
  S.shape("chart", { ...run, ...at(310, 285), w: 620 * u, h: 90 * u, fill: c.accent, chart: { ...opt, type: "spark", size: 24 * u } });
}

/** Minutes and seconds until it starts. The clip runs as long as the countdown. */
function timer(S) {
  const { W, H, L, dur } = S;
  const u = over(S).u;
  const c = look(S);
  const words = S.words("words", L("Words above", "Text darüber"), L("We start in", "Es geht los in"));
  const secs = S.number("seconds", L("Seconds", "Sekunden"), 60, { min: 1, max: 3600, step: 1 });
  const y = S.tall ? H * 0.4 : H / 2;
  const [w, h] = [640 * u, 330 * u];
  const g = S.group({ x: W / 2, y, s: k([0, 0.86, E.out], [0.7, 1]), opacity: k([0, 0, E.soft], [0.3, 1]) });
  S.rect({ parent: g, x: 0, y: 0, w, h, radius: 34 * u, fill: c.back, opacity: 0.95 });
  S.text(words, { parent: g, x: 0, y: -100 * u, size: 40 * u, weight: 600, track: -0.02, color: c.ink, fitW: w - 90 * u });
  S.text("{n}", { parent: g, x: 0, y: 36 * u, size: 190 * u, weight: 800, track: -0.05, color: c.accent, n: k([0, secs, E.lin], [dur, secs.times(1, -dur)]), fmt: "clock", fitW: w - 70 * u });
}

export const finance = {
  quotes: { build: ticker, dur: 14 },
  price: { build: price, dur: 6, stretch: [3.6, 0.5] },
  timer: { build: timer, dur: 3600 },
  market: { build: market, dur: 12, stretch: [1, 2] },
  candles: { build: candles, dur: 12, stretch: [1, 1.7] },
  compare: { build: compare, dur: 9, stretch: [1, 2] },
  race: { build: race, dur: 12, stretch: [1, 1.8] },
  columns: { build: columns, dur: 8, stretch: [3.2, 1] },
  steps: { build: steps, dur: 9, stretch: [5.4, 1] },
  heat: { build: heat, dur: 8, stretch: [3.8, 1] },
  shares: { build: shares, dur: 8, stretch: [3.2, 1] },
  regions: { build: regions, dur: 8, stretch: [3.2, 1] },
  movers: { build: movers, dur: 8, stretch: [3.4, 1] },
  list: { build: list, dur: 9, stretch: [3.6, 1] },
};
