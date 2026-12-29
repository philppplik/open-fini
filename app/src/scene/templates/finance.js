// Scene Studio templates: finance and business charts (see house.js for the page around them, kit.js for the words).
// Every chart names its unit, its period and its source. The numbers are invented and the source line says so.
import { E } from "./kit.js";
import { look, format, locale, decimals, rise, months, walk, days, page, place, play, chartLook } from "./house.js";

// ---------------------------------------------------------------------------------------------- courses

/** A course runs: the line moves on, the axis follows, a large number counts with it. */
function market(S) {
  const { L, dur } = S;
  const c = look(S, { up: true });
  const opt = { fmt: format(S, "pts"), loc: locale(S), dec: decimals(S, 0), rise: rise(S) };
  const v = walk(120, 1000, 0.0022, 0.022, 4);
  const table = S.table("data", L("Values", "Werte"), [L("Day", "Tag"), L("Example index", "Beispielindex")], days(120).map((d, i) => [d, v[i]]));
  const b = page(S, { title: L("Half a year of ups and downs", "Ein halbes Jahr Auf und Ab"), unit: L("Example index, points", "Beispielindex, Punkte"), period: L("January to June 2026", "Januar bis Juni 2026") }, c);
  const vh = Math.min((S.wide ? 220 : 270) * b.u, b.h * 0.36);
  const gap = 30 * b.u;
  const run = play(S, 0.8, dur - 2.2, [0.3, 0.05, 0.5, 0.95]);
  const since = S.words("since", L("Beside the change", "Neben der Veränderung"), L("since {from}", "seit {from}"));
  const base = { ...chartLook(S, c, b), ...opt, table };
  S.shape("chart", { ...run, x: b.x + b.w / 2, y: b.y + vh / 2, w: b.w, h: vh, fill: c.accent, chart: { ...base, type: "value", since } });
  S.shape("chart", { ...run, x: b.x + b.w / 2, y: b.y + (b.h + vh + gap) / 2, w: b.w, h: b.h - vh - gap, fill: c.accent, chart: { ...base, type: "line", run: "live" } });
}

/** Candles grow one after another, the newest one still moves. */
function candles(S) {
  const { L, dur } = S;
  const c = look(S, { up: true });
  const opt = { fmt: format(S, "eur"), loc: locale(S) };
  const n = S.wide ? 44 : 30;
  const v = walk(n * 6 + 1, 48, 0.0001, 0.026, 23);
  const rows = days(n, 2026, 3, 2).map((d, i) => {
    const part = v.slice(i * 6, i * 6 + 7);
    return [d, part[0], Math.max(...part), Math.min(...part), part[6]];
  });
  const table = S.table("data", L("Open, high, low, close", "Eröffnung, Hoch, Tief, Schluss"), [L("Day", "Tag"), L("Open", "Eröffnung"), L("High", "Hoch"), L("Low", "Tief"), L("Close", "Schluss")], rows);
  const b = page(S, { title: L("Every candle is one day", "Jede Kerze ist ein Tag"), unit: L("Example share, euros", "Beispielaktie, Euro"), period: L("Spring 2026", "Frühjahr 2026") }, c);
  S.shape("chart", { ...play(S, 0.7, dur - 1.8, [0.25, 0.1, 0.5, 0.95]), ...place(b), fill: c.up, chart: { ...chartLook(S, c, b), ...opt, type: "candles", run: "live", table } });
}

/** Up to five lines from the same start. */
function compare(S) {
  const { L, dur } = S;
  const c = look(S);
  const opt = { fmt: format(S, ""), loc: locale(S), dec: decimals(S, 0) };
  const n = 37;
  const v = [walk(n, 100, 0.012, 0.045, 3), walk(n, 100, 0.006, 0.025, 8), walk(n, 100, 0.0022, 0.008, 5)];
  const rows = Array.from({ length: n }, (_, i) => [`${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, ...v.map((x) => x[i])]);
  const table = S.table("data", L("Values", "Werte"), [L("Month", "Monat"), L("Basket A", "Korb A"), L("Basket B", "Korb B"), L("Basket C", "Korb C")], rows);
  const b = page(S, { title: L("Three baskets, one start", "Drei Körbe, ein Start"), unit: L("Start = 100, before costs", "Start = 100, vor Kosten"), period: "2023 – 2026" }, c);
  S.shape("chart", { ...play(S, 0.7, dur - 2.2, [0.4, 0, 0.3, 1]), ...place(b), fill: c.accent, chart: { ...chartLook(S, c, b), ...opt, type: "line", table, ref: S.number("ref", L("Dashed line at", "Gestrichelte Linie bei"), 100) } });
}

/** Bars overtake each other over the years. */
function race(S) {
  const { L, dur } = S;
  const c = look(S);
  const opt = { fmt: format(S, "short"), loc: locale(S), dec: decimals(S, 1) };
  const names = L(["Solar", "Wind", "Water", "Gas", "Coal", "Biomass"], ["Sonne", "Wind", "Wasser", "Gas", "Kohle", "Biomasse"]);
  const from = [2, 9, 18, 26, 42, 5];
  const to = [64, 71, 22, 17, 7, 11];
  const bend = [1.9, 1.15, 1, 0.8, 0.75, 1];
  const rows = Array.from({ length: 11 }, (_, i) => [String(2016 + i), ...from.map((v, j) => Math.round((v + (to[j] - v) * Math.pow(i / 10, bend[j])) * 1e6))]);
  const table = S.table("data", L("Values over time", "Werte im Zeitverlauf"), [L("Year", "Jahr"), ...names], rows);
  const b = page(S, { title: L("Sun and wind overtake", "Sonne und Wind überholen"), unit: L("Example country, megawatt hours", "Beispielland, Megawattstunden"), period: "2016 – 2026" }, c);
  const p = S.style.pal;
  S.shape("chart", { ...play(S, 0.7, dur - 2), ...place(b), fill: p[2], chart: { ...chartLook(S, c, b), ...opt, type: "race", table, size: b.size * 1.08, pal: [p[2], c.accent, p[0], p[3], p[4], p[1]] } });
}

// ---------------------------------------------------------------------------------------------- amounts

/** Columns with a target line. */
function columns(S) {
  const { L } = S;
  const c = look(S);
  const opt = { fmt: format(S, "eurshort"), loc: locale(S), dec: decimals(S, 2) };
  const m = months(S);
  const table = S.table("data", L("Values", "Werte"), ["", L("Sales", "Umsatz")], [82, 91, 88, 104, 97, 121, 134, 129].map((v, i) => [m[i], v * 1e4]));
  const b = page(S, { title: L("July was the best month", "Der Juli war der beste Monat"), unit: L("Sales per month", "Umsatz pro Monat"), period: L("Jan to Aug 2026", "Jan. bis Aug. 2026") }, c);
  const goal = { ref: S.number("goal", L("Goal", "Ziel"), 1e6), refl: S.words("goalname", L("Name of the goal", "Name des Ziels"), L("Goal", "Ziel")) };
  const from = S.number("from", L("Axis starts at (0 is honest)", "Achse beginnt bei (0 ist ehrlich)"), 0);
  S.shape("chart", { ...play(S, 0.6, 3), ...place(b), fill: c.ink.mix(c.back, 0.6), chart: { ...chartLook(S, c, b), ...opt, ...goal, from, type: "bar", table, hi: c.accent } });
}

/** From sales to what is left, step by step. */
function steps(S) {
  const { L } = S;
  const c = look(S, { up: true });
  const opt = { fmt: format(S, "eurshort"), loc: locale(S), dec: decimals(S, 1), rise: rise(S) };
  const table = S.table("data", L("Steps (an empty value is a sum)", "Schritte (leerer Wert = Summe)"), ["", ""], L([["Sales", 4.8], ["Goods", -1.7], ["Wages", -1.2], ["Rent", -0.4], ["Other income", 0.3], ["Taxes", -0.5], ["What is left", null]], [["Umsatz", 4.8], ["Waren", -1.7], ["Löhne", -1.2], ["Miete", -0.4], ["Sonstige Erträge", 0.3], ["Steuern", -0.5], ["Es bleiben", null]]).map(([l, v]) => [l, v === null ? null : v * 1e6]));
  const b = page(S, { title: L("Where the money goes", "Wohin das Geld geht"), unit: L("Example company, euros", "Beispielfirma, Euro"), period: "2026" }, c);
  S.shape("chart", { ...play(S, 0.6, 5.2), ...place(b), fill: S.style.id === "paper" ? c.ink : c.accent, chart: { ...chartLook(S, c, b), ...opt, type: "waterfall", table } });
}

/** Months and years as a field of colors. */
function heat(S) {
  const { L } = S;
  const c = look(S, { up: true });
  const opt = { fmt: format(S, ""), loc: locale(S), dec: decimals(S, 1), rise: rise(S) };
  let x = 77;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const mon = months(S);
  const across = S.wide || !S.portrait; // months beside each other
  const years = S.wide ? ["2021", "2022", "2023", "2024", "2025", "2026"] : ["2023", "2024", "2025", "2026"];
  const grid = years.map(() => mon.map(() => Math.round((rnd() + rnd() + rnd() - 1.38) * 62) / 10));
  const table = across
    ? S.table("data", L("Values", "Werte"), ["", ...mon], years.map((y, i) => [y, ...grid[i]]))
    : S.table("data", L("Values", "Werte"), ["", ...years], mon.map((m, j) => [m, ...years.map((_, i) => grid[i][j])]));
  const b = page(S, { title: L("Good months, bad months", "Gute Monate, schlechte Monate"), unit: L("Example index, monthly change in %", "Beispielindex, Änderung im Monat in %"), period: `${years[0]} – 2026` }, c);
  S.shape("chart", { ...play(S, 0.6, 3.6), ...place(b), fill: c.accent, chart: { ...chartLook(S, c, b), ...opt, type: "heat", table } });
}

/** A ring with the parts of a whole. */
function shares(S) {
  const { L } = S;
  const c = look(S);
  const opt = { fmt: format(S, "pct"), loc: locale(S), dec: decimals(S, 0) };
  const table = S.table("data", L("Parts", "Anteile"), ["", ""], L([["Shares", 45], ["Bonds", 25], ["Property", 15], ["Gold", 8], ["Cash", 7]], [["Aktien", 45], ["Anleihen", 25], ["Immobilien", 15], ["Gold", 8], ["Bargeld", 7]]));
  const b = page(S, { title: L("What is in the basket", "Was im Korb liegt"), unit: L("Example mix, share of the whole", "Beispielmischung, Anteil am Ganzen"), period: L("End of 2026", "Ende 2026") }, c);
  S.shape("chart", { ...play(S, 0.6, 3), ...place(b), fill: c.accent, chart: { ...chartLook(S, c, b), ...opt, type: "donut", table, size: b.size * 1.2 } });
}

/** Every state is one tile. */
function regions(S) {
  const { L } = S;
  const c = look(S);
  const opt = { fmt: format(S, ""), loc: locale(S), dec: decimals(S, 1) };
  const vals = { SH: 6.1, HH: 7.4, MV: 7.9, HB: 10.8, NI: 5.8, ST: 7.7, BE: 9.7, BB: 6.2, NW: 7.5, HE: 5.5, TH: 6.3, SN: 6.7, RP: 5.2, SL: 7.0, BW: 4.3, BY: 3.8 };
  const table = S.table("data", L("Values by state (name or short form)", "Werte nach Land (Name oder Kürzel)"), ["", ""], Object.entries(vals));
  const map = S.choice("map", L("Map", "Karte"), "de", [{ v: "de", label: L("German states", "Deutsche Bundesländer") }, { v: "eu", label: L("European Union", "Europäische Union") }]);
  const lists = { refl: S.words("most", L("List of the highest", "Liste der höchsten"), L("Highest", "Am höchsten")), since: S.words("least", L("List of the lowest", "Liste der niedrigsten"), L("Lowest", "Am niedrigsten")) };
  const b = page(S, { title: L("The south stands apart", "Der Süden hebt sich ab"), unit: L("Example value in %, one tile per state", "Beispielwert in %, eine Kachel je Land"), period: "2026" }, c);
  S.shape("chart", { ...play(S, 0.6, 3), ...place(b), fill: c.accent, chart: { ...chartLook(S, c, b), ...opt, ...lists, type: "tiles", map, table } });
}

/** Gains to the right, losses to the left. */
function movers(S) {
  const { L } = S;
  const c = look(S, { up: true });
  const opt = { fmt: format(S, "pct"), loc: locale(S), dec: decimals(S, 1), rise: rise(S) };
  const table = S.table("data", L("Values", "Werte"), ["", ""], L([["Health", 8.4], ["Energy", 5.1], ["Food", 2.2], ["Transport", -1.6], ["Building", -3.9], ["Travel", -6.3]], [["Gesundheit", 8.4], ["Energie", 5.1], ["Lebensmittel", 2.2], ["Verkehr", -1.6], ["Bau", -3.9], ["Reisen", -6.3]]));
  const b = page(S, { title: L("Who won, who lost", "Wer gewann, wer verlor"), unit: L("Example sectors, change in %", "Beispielbranchen, Änderung in %"), period: L("Week 14, 2026", "Woche 14, 2026") }, c);
  S.shape("chart", { ...play(S, 0.6, 3.2), ...place(b), fill: c.up, chart: { ...chartLook(S, c, b), ...opt, type: "hbar", sign: true, table, size: b.size * 1.1 } });
}

/** Rows and columns, one after another. */
function list(S) {
  const { L } = S;
  const c = look(S, { up: true });
  // costs: a rise is bad news
  const opt = { fmt: format(S, "eur"), loc: locale(S), dec: decimals(S, 0), rise: rise(S, "bad") };
  const table = S.table("data", L("Table (a column with % in its name shows changes)", "Tabelle (Spalte mit % im Namen zeigt Veränderungen)"), ["", "2025", "2026", S.wide ? L("Change %", "Änderung %") : L("Change %", "Änd. %")], L([["Rent", 920, 965, 4.9], ["Power, heating", 214, 189, -11.7], ["Food", 480, 507, 5.6], ["Mobility", 260, 252, -3.1], ["Insurance", 145, 145, 0], ["Total", 2019, 2058, 1.9]], [["Miete", 920, 965, 4.9], ["Strom, Heizung", 214, 189, -11.7], ["Lebensmittel", 480, 507, 5.6], ["Mobilität", 260, 252, -3.1], ["Versicherung", 145, 145, 0], ["Zusammen", 2019, 2058, 1.9]]));
  const b = page(S, { title: L("What a month costs", "Was ein Monat kostet"), unit: L("Example household, euros a month", "Beispielhaushalt, Euro im Monat"), period: L("2025 and 2026", "2025 und 2026") }, c);
  S.shape("chart", { ...play(S, 0.6, 3.4), ...place(b), fill: c.accent, chart: { ...chartLook(S, c, b), ...opt, type: "list", table, hi: c.accent, mark: "last", size: b.size * 1.15 } });
}

/** Two to six figures with their change. */
function figures(S) {
  const { L } = S;
  const c = look(S, { up: true });
  const opt = { fmt: format(S, "short"), loc: locale(S), dec: decimals(S, 1), rise: rise(S) };
  const table = S.table("data", L("Name, value, change in %", "Name, Wert, Veränderung in %"), ["", L("Value", "Wert"), L("on 2025", "zu 2025")], L([["Customers", 48200, 12.4], ["Sales in euros", 3.6e6, 8.1], ["Orders", 91500, -2.3]], [["Kundschaft", 48200, 12.4], ["Umsatz in Euro", 3.6e6, 8.1], ["Bestellungen", 91500, -2.3]]));
  const b = page(S, { title: L("The year in three figures", "Das Jahr in drei Zahlen"), unit: L("Example company", "Beispielfirma"), period: "2026" }, c);
  S.shape("chart", { ...play(S, 0.6, 2.8), ...place(b), fill: c.accent, chart: { ...chartLook(S, c, b), ...opt, type: "cards", table, size: b.size * 1.12 } });
}

/** Two amounts as circles; their areas are in proportion. */
function before(S) {
  const { L } = S;
  const c = look(S);
  const opt = { fmt: format(S, "eur"), loc: locale(S), dec: decimals(S, 0) };
  const table = S.table("data", L("Before and after", "Vorher und nachher"), ["", ""], L([["Before", 189], ["After", 74]], [["Vorher", 189], ["Nachher", 74]]));
  const b = page(S, { title: L("What changed", "Was sich verändert hat"), unit: L("Example costs a month, areas in proportion", "Beispielkosten im Monat, Flächen im Verhältnis"), period: "2026" }, c);
  S.shape("chart", { ...play(S, 0.6, 2.6, E.lin), ...place(b), fill: c.accent, chart: { ...chartLook(S, c, b), ...opt, type: "circles", table, size: b.size * 1.12 } });
}

export const finance = {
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
  figures: { build: figures, dur: 7, stretch: [3, 1] },
  before: { build: before, dur: 7, stretch: [2.8, 1] },
};
