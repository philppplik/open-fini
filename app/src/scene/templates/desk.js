// Scene Studio templates: the pages and overlays around the charts of finance.js: opening, agenda, chapter, gauge, notice,
// ticker, cards, countdown. They follow the same style (house.js, styles.js); see kit.js for the words used here.
import { k, E } from "./kit.js";
import { ground, TL, BL, ML, MR, look, format, locale, decimals, rise, walk, page, leave, headType, frame, logo, over, least, chartLook } from "./house.js";

/** A mountain of a course rises, the title stands above it. */
function kickoff(S) {
  const { W, H, L, dur } = S;
  const c = look(S);
  const { u, m, top } = frame(S);
  const title = S.words("title", L("Title", "Titel"), L("Money, explained", "Geld, einfach erklärt"));
  const kick = S.words("kicker", L("Series", "Reihe"), L("Episode 12", "Folge 12"));
  const sub = S.words("sub", L("Subtitle", "Untertitel"), L("What interest does to prices", "Was Zinsen mit Preisen machen"));
  const table = S.table("data", L("Shape of the mountain", "Form des Berges"), ["", ""], walk(30, 40, 0.036, 0.13, 13).map((x, i) => [String(i + 1), x]));
  S.solid(c.back);
  const out = dur - 0.6;
  // a paler course runs ahead of the main one
  const hill = (at, h, o) => S.shape("chart", { x: W / 2, y: k([0, H - h / 2], [out, H - h / 2, E.in], [dur, H + h / 2]), w: W * 1.02, h, fill: c.accent, opacity: o, p: k([at, 0, [0.5, 0, 0.1, 1]], [at + 2, 1]), chart: { type: "spark", zero: true, table, ink: c.ink, size: 20 } });
  hill(0, H * (S.wide ? 0.8 : 0.56), 0.22);
  hill(0.25, H * (S.wide ? 0.62 : 0.44), 1);
  const type = headType(S);
  const size = (S.wide ? 190 : 165) * u * (type.caps ? 0.86 : 1);
  // the title stands in the sky above the low end of the mountain, so it is readable whatever the course does later
  const y = top + 96 * u;
  const go = { by: "all", edge: "out", y: -0.4, o: 0, dur: 0.4, at: 0.15 };
  S.text(title, { id: "title", x: m, y, pin: TL, align: "left", size, ...type, weight: Math.max(600, type.weight), lineHeight: 0.98, color: c.ink, boxW: S.wide ? W * 0.68 : W - m * 2, fitH: size * (S.tall ? 3 : 2), ani: [{ by: "word", y: 1.15, clip: true, dur: 0.9, step: 0.08, at: 0.7 }, go] });
  S.text(sub, { x: m, y: y + 34 * u, stick: { to: "title", x: 0, y: 1 }, pin: TL, align: "left", size: 54 * u, weight: 600, track: -0.015, color: c.ink.mix(c.back, 0.2), fitW: S.wide ? W * 0.55 : W - m * 2, ani: [{ by: "all", o: 0, y: 0.6, dur: 0.6, at: 1.5 }, go] });
  S.text(kick, { x: m, y: top, pin: TL, align: "left", size: 46 * u, weight: 700, color: c.ink, fitW: W * 0.6, ani: [{ by: "char", o: 0, y: 0.5, dur: 0.4, step: 0.02, at: 0.3 }, go] });
  logo(S, W - m, top, 90 * u);
}

/** What comes today; one line can be marked as the current one. */
function agenda(S) {
  const { W, H, L, dur } = S;
  const c = look(S);
  const { u, m, top } = frame(S);
  const title = S.words("title", L("Headline", "Überschrift"), L("Today", "Heute"));
  const lines = S.words("lines", L("Points (one per line, up to 6)", "Punkte (einer je Zeile, bis 6)"), L("What interest is\nWhy prices rise\nWhat it means at home\nThree things to remember\nYour questions", "Was Zinsen sind\nWarum Preise steigen\nWas das zu Hause heißt\nDrei Dinge zum Merken\nEure Fragen"), { lines: true });
  const now = S.choice("now", L("Marked line", "Markierte Zeile"), "0", [{ v: "0", label: L("None", "Keine") }, ..."123456".split("").map((x) => ({ v: x, label: x }))]);
  S.solid(c.back);
  const side = S.wide;
  const type = headType(S);
  const x0 = side ? W * 0.4 : m;
  const w = W - x0 - m;
  const y0 = side ? m * 1.1 : top + 250 * u;
  const rh = Math.min((side ? 150 : 172) * u, (H - y0 - (S.tall ? H * 0.12 : m)) / 6);
  S.text(title, { x: m, y: side ? H / 2 : y0 - 50 * u, pin: side ? ML : BL, align: "left", size: (side ? 150 : 150) * u, ...type, weight: Math.max(600, type.weight), lineHeight: 1, color: c.accent, ...(side ? { boxW: x0 - m * 1.7, fitH: 460 * u } : { fitW: W - m * 2 }), ani: [{ by: "word", y: 1.15, clip: true, dur: 0.8, step: 0.08, at: 0.1 }, leave(S)] });
  for (let i = 0; i < 6; i++) {
    const at = 0.45 + i * 0.16;
    const y = y0 + rh * (i + 0.5);
    const off = now.pick(Object.fromEntries("0123456".split("").map((v) => [v, v === String(i + 1) ? undefined : true])));
    S.rect({ x: x0 - 24 * u, y, pin: ML, w: w + 48 * u, h: rh * 0.94, radius: rh * S.style.radius, fill: c.accent, off, opacity: k([at, 0, E.soft], [at + 0.5, 0.24], [dur - 0.5, 0.24, E.in], [dur - 0.05, 0]) });
    S.text(lines.mark(i, String(i + 1)), { x: x0, y, pin: ML, align: "left", size: rh * 0.36, weight: 500, color: c.ink.mix(c.back, 0.4), ani: [{ by: "all", o: 0, dur: 0.4, at }, leave(S)] });
    S.text(lines.line(i), { x: x0 + rh * 0.62, y, pin: ML, align: "left", size: rh * 0.44, weight: 700, track: -0.028, color: c.ink, fitW: w - rh * 0.66, ani: [{ by: "all", y: 1.15, clip: true, dur: 0.75, at }, leave(S)] });
  }
}

/** A chapter opens like a door. */
function chapter(S) {
  const { W, H, L, dur } = S;
  const c = look(S);
  const { u, m } = frame(S);
  const num = S.words("number", L("Number", "Nummer"), "2");
  const title = S.words("title", L("Title", "Titel"), L("Why prices rise", "Warum Preise steigen"));
  const type = headType(S);
  S.solid(c.back);
  const out = dur - 0.55;
  const rest = S.wide ? 0.36 : 0;
  S.rect({ x: W, y: H / 2, pin: MR, w: W + 4, h: H + 4, fill: c.accent, sx: k([0, 1], [0.55, 1, E.inOut], [1.35, rest], [out, rest, E.inOut], [dur, 1]) });
  const big = S.wide ? H * 1.02 : Math.min(W * 0.95, H * 0.5);
  S.text(num, { x: S.wide ? W * 0.82 : W - m, y: S.wide ? H * 0.5 : S.tall ? H * 0.28 : H * 0.33, pin: S.wide ? { x: 0.5, y: 0.5 } : MR, size: big, weight: 900, track: -0.07, lineHeight: 0.74, color: S.wide ? c.accent.on() : c.accent, fitW: S.wide ? W * 0.33 : W * 0.86, ani: [{ by: "all", y: 1, clip: true, dur: 0.9, at: S.wide ? 0.25 : 0.95 }, { by: "all", edge: "out", y: -1, clip: true, dur: 0.45, at: 0.15 }] });
  const size = (S.wide ? 150 : 140) * u * (type.caps ? 0.88 : 1);
  S.text(title, { x: m, y: S.wide ? H / 2 : H - (S.tall ? H * 0.14 : m * 1.1), pin: S.wide ? ML : BL, align: "left", size, ...type, weight: Math.max(600, type.weight), lineHeight: 1, color: c.ink, boxW: S.wide ? W * 0.54 : W - m * 2, fitH: size * 3, ani: [{ by: "word", y: 1.15, clip: true, dur: 0.8, step: 0.07, at: 1 }, { by: "all", edge: "out", o: 0, dur: 0.3, at: 0.3 }] });
}

/** One value on a scale from low to high. */
function meter(S) {
  const { L, dur } = S;
  const c = look(S);
  const value = S.number("value", L("Value (0 to 100)", "Wert (0 bis 100)"), 64, { min: 0, max: 100 });
  const low = S.words("low", L("Left end", "Linkes Ende"), L("0 low", "0 niedrig"));
  const high = S.words("high", L("Right end", "Rechtes Ende"), L("high 100", "hoch 100"));
  const word = S.words("word", L("In one word", "In einem Wort"), L("rather high", "eher hoch"));
  const b = page(S, { title: L("How is the mood?", "Wie ist die Stimmung?"), unit: L("Example index from 0 to 100", "Beispielindex von 0 bis 100"), period: "April 2026" }, c);
  const text = Math.max(38 * b.u, b.least);
  const R = Math.min(b.w / 2, (b.h - text * 1.9) / 1.13);
  const x = b.x + b.w / 2;
  const y = b.y + (b.h - text * 1.9 - R * 1.13) / 2 + R;
  const o = k([dur - 0.5, 1, E.in], [dur - 0.05, 0]);
  const inner = 0.74;
  S.shape("arc", { x, y, w: R * 2, h: R * 2, a0: -90, a1: k([0.4, -90, E.inOut], [1.2, 90]), inner, fill: c.ink.mix(c.back, 0.84), opacity: o });
  const turn = k([0.9, -90, E.inOut], [2.6, value.times(1.8, -90)]);
  S.shape("arc", { x, y, w: R * 2, h: R * 2, a0: -90, a1: turn, inner, fill: c.accent, opacity: o });
  // a needle across the ring
  const g = S.group({ x, y, rot: turn, opacity: o });
  S.rect({ parent: g, x: 0, y: -R * 0.87, w: 14 * b.u, h: R * 0.36, radius: 7 * b.u, fill: c.ink });
  S.text("{n}", { x, y: y - R * 0.28, size: R * 0.5, weight: 800, track: -0.05, color: c.ink, n: k([0.9, 0, E.inOut], [2.6, value]), opacity: o, fitW: R * 1.2 });
  S.text(word, { x, y: y + R * 0.035, size: Math.max(R * 0.11, text), weight: 600, color: c.ink, fitW: R * 1.2, opacity: o, ani: [{ by: "all", o: 0, y: 0.4, dur: 0.5, at: 2.3 }] });
  // the ring ends round: its caps reach 0.13 R below the middle
  const ends = { y: y + R * 0.13 + text * 0.95, size: text, weight: 600, color: c.ink.mix(c.back, 0.25), opacity: o, ani: [{ by: "all", o: 0, dur: 0.5, at: 1 }] };
  S.text(low, { ...ends, x: x - R, pin: ML, align: "left", fitW: R * 0.7 });
  S.text(high, { ...ends, x: x + R, pin: MR, align: "right", fitW: R * 0.7 });
}

const LEGAL = (L) => L("This video is for general information. It is not investment advice and not an offer to buy or sell anything. Values can fall as well as rise.", "Dieses Video dient der allgemeinen Information. Es ist keine Anlageberatung und kein Angebot zum Kauf oder Verkauf. Werte können steigen und fallen.");
/** The notice as a page of its own, readable and calm. */
function notice(S) {
  const { W, H, L, dur } = S;
  const c = look(S);
  const { u, m } = frame(S);
  const title = S.words("title", L("Headline", "Überschrift"), L("Please note", "Bitte beachten"));
  const body = S.words("text", L("Notice (check the words yourself)", "Hinweis (Wortlaut bitte selbst prüfen)"), LEGAL(L), { lines: true });
  ground(S, c.back);
  // the block stands in the middle; a line above it fills while it can be read, so the page is not a still
  const x = S.wide ? W * 0.34 : m;
  const mid = H * (S.wide ? 0.5 : S.tall ? 0.46 : 0.53);
  const gap = (S.wide ? 64 : 150) * u;
  const top = { stick: { to: "body", x: 0, y: 0 }, pin: TL };
  const gone = [[dur - 0.6, 1, E.in], [dur - 0.05, 0]];
  S.rect({ ...top, x: m, y: mid - gap, h: 3 * u, w: W - m * 2, fill: c.ink, opacity: 0.22, sx: k([0, 0, E.inOut], [0.9, 1], ...gone) });
  S.rect({ ...top, x: m, y: mid - gap - 2 * u, h: 7 * u, w: W - m * 2, fill: c.accent, sx: k([0.3, 0, E.lin], [dur - 0.7, 1], [dur - 0.05, 1]), opacity: k([dur - 0.6, 1, E.in], [dur - 0.1, 0]) });
  S.text(title, { ...top, x: m, y: S.wide ? mid + 4 * u : mid - gap + 34 * u, align: "left", size: 62 * u, ...headType(S), weight: 700, color: c.accent, fitW: S.wide ? x - m * 1.5 : W - m * 2, ani: [{ by: "all", y: 1.1, clip: true, dur: 0.7, at: 0.3 }, leave(S)] });
  S.text(body, { id: "body", x, y: mid, pin: ML, align: "left", size: 68 * u, weight: 500, track: -0.018, lineHeight: 1.3, color: c.ink, boxW: W - x - m, fitH: S.wide ? H * 0.62 : H * 0.55, ani: [{ by: "line", o: 0, y: 0.35, dur: 0.8, step: 0.38, at: 0.45 }, leave(S)] });
}

/** The end: the accent falls over the picture, a course runs through to the edge, one sentence and where to go stay. */
function closing(S) {
  const { W, H, L } = S;
  const c = look(S);
  const { u, m, top } = frame(S);
  const title = S.words("title", L("Last sentence", "Letzter Satz"), L("See you next week", "Bis nächste Woche"));
  const next = S.words("next", L("What comes next", "Was als Nächstes kommt"), L("Episode 13: What a loan really costs", "Folge 13: Was ein Kredit wirklich kostet"));
  const web = S.words("web", L("Address", "Adresse"), "example.org");
  const table = S.table("data", L("Shape of the course", "Form des Kurses"), ["", ""], walk(30, 40, 0.036, 0.13, 13).map((x, i) => [String(i + 1), x]));
  const on = c.accent.on();
  const y = top + (S.wide ? 30 : 70) * u;
  S.solid(c.back);
  S.rect({ x: 0, y: 0, pin: TL, w: W + 2, h: k([0, 0, [0.7, 0, 0.1, 1]], [0.9, H + 2]), fill: c.accent });
  const type = headType(S);
  const size = (S.wide ? 178 : 158) * u * (type.caps ? 0.86 : 1);
  S.text(title, { id: "title", x: m, y, pin: TL, align: "left", size, ...type, weight: Math.max(600, type.weight), lineHeight: 0.98, color: on, boxW: S.wide ? W * 0.72 : W - m * 2, fitH: size * (S.tall ? 3 : 2.02), ani: [{ by: "word", y: 1.15, clip: true, dur: 0.9, step: 0.08, at: 0.6 }] });
  S.text(next, { x: m, y: y + 40 * u, stick: { to: "title", x: 0, y: 1 }, pin: TL, align: "left", size: 54 * u, weight: 600, track: -0.015, color: on, boxW: S.wide ? W * 0.62 : W - m * 2, fitH: 130 * u, ani: [{ by: "all", o: 0, y: 0.6, dur: 0.6, at: 1.3 }] });
  const h = H * (S.wide ? 0.4 : 0.3);
  S.shape("chart", { x: W / 2, y: H - h / 2 - (S.wide ? 150 : 210) * u, w: W, h, fill: on, p: k([0.5, 0, [0.5, 0, 0.1, 1]], [2.9, 1]), opacity: 0.9, chart: { type: "spark", table, ink: on, paper: c.accent, size: 70 * u } });
  S.text(web, { x: m, y: H - (S.tall ? H * 0.06 : 66 * u), pin: ML, align: "left", size: 58 * u, weight: 700, track: -0.02, color: on, fitW: W * 0.7, ani: [{ by: "char", o: 0, y: 0.5, dur: 0.4, step: 0.02, at: 1.9 }] });
  logo(S, W - m, top, 90 * u);
}

// ---------------------------------------------------------------------------------------------- over a video

/** The notice as a strip under the picture. */
function fineprint(S) {
  const { W, H, L, dur } = S;
  const c = look(S, { accent: false });
  const body = S.words("text", L("Notice (check the words yourself)", "Hinweis (Wortlaut bitte selbst prüfen)"), LEGAL(L), { lines: true });
  const m = (S.wide ? 90 : 60) * S.u;
  const y = H - (S.tall ? H * 0.2 : 0);
  const size = least(S) * 1.12;
  S.rect({ x: W / 2, y, pin: { x: 0.5, y: 1 }, hug: { to: ["body"], w: null, h: size * 1.6 }, w: W + 4, h: 10, fill: c.back, opacity: k([0, 0, E.soft], [0.5, 0.9], [dur - 0.5, 0.9, E.in], [dur, 0]) });
  S.text(body, { id: "body", x: m, y: y - size * 0.8, pin: BL, align: "left", size, weight: 500, lineHeight: 1.3, color: c.ink, boxW: W - m * 2, fitH: size * 7, opacity: k([0, 0, E.soft], [0.5, 1], [dur - 0.5, 1, E.in], [dur, 0]) });
}

/** News in two lines: a label and what happened. */
function banner(S) {
  const { W, L, dur } = S;
  const { u, m, low } = over(S);
  const c = look(S);
  const label = S.words("label", L("Label", "Beschriftung"), L("Just in", "Gerade eben"));
  const text = S.words("text", L("Headline", "Schlagzeile"), L("The key rate stays where it is", "Der Leitzins bleibt, wo er ist"));
  const o = dur - 0.7;
  const wide = W - m * 2;
  const h = 150 * u;
  const type = headType(S);
  // the band opens from its left end, the label slides up out of it
  S.rect({ x: m, y: low - h, pin: BL, hug: { to: ["label"], w: 56 * u, h: 28 * u }, w: 10, h: 10, fill: c.accent, sy: k([0.55, 0, E.out], [1, 1], [o, 1, E.in], [o + 0.25, 0]) });
  S.text(label, { id: "label", x: m + 28 * u, y: low - h - 32 * u, pin: ML, align: "left", size: 36 * u, weight: 800, track: -0.01, color: c.accent.on(), fitW: wide * 0.6, ani: [{ by: "all", y: 1.1, clip: true, dur: 0.5, at: 0.7 }, { by: "all", edge: "out", y: 1.1, clip: true, dur: 0.25, at: 0.45 }] });
  S.rect({ x: m, y: low, pin: BL, w: wide, h, fill: c.back, sx: k([0.1, 0, E.out], [0.75, 1], [o + 0.15, 1, E.inOut], [o + 0.65, 0]) });
  S.rect({ x: m, y: low, pin: BL, w: wide, h: 8 * u, fill: c.accent, sx: k([0, 0, E.out], [0.65, 1], [o + 0.25, 1, E.inOut], [o + 0.7, 0]) });
  S.text(text, { x: m + 36 * u, y: low - h / 2 - 3 * u, pin: ML, align: "left", size: 68 * u, ...type, weight: Math.max(600, type.weight), color: c.ink, fitW: wide - 72 * u, ani: [{ by: "word", y: 1.15, clip: true, dur: 0.7, step: 0.045, at: 0.4 }, { by: "all", edge: "out", o: 0, dur: 0.25, at: 0.35 }] });
}

/** A chart beside the person who speaks. */
function inset(S) {
  const { W, H, L, dur } = S;
  const c = look(S);
  const u = S.u * (S.tall ? 1.16 : 1);
  const title = S.words("title", L("Headline", "Überschrift"), L("Prices at the till", "Preise an der Kasse"));
  const unit = S.words("unit", L("Unit, period and source", "Einheit, Zeitraum und Quelle"), L("Example index, 2023 to 2026, invented", "Beispielindex, 2023 bis 2026, erfunden"));
  const opt = { fmt: format(S, ""), loc: locale(S), dec: decimals(S, 1) };
  const table = S.table("data", L("Values", "Werte"), ["", ""], walk(40, 100, 0.005, 0.012, 21).map((x, i) => [`${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, x]));
  const [w, h] = S.wide ? [W * 0.5, H * 0.76] : [W - 80 * S.u, S.tall ? H * 0.4 : H * 0.5];
  const x = W - w / 2 - (S.wide ? 48 : 40) * S.u;
  const y = S.wide ? H / 2 : H - h / 2 - (S.tall ? H * 0.22 : 40 * S.u);
  const g = S.group({ x: k([0, x + 60 * u, E.out], [0.8, x]), y, opacity: k([0, 0, E.soft], [0.4, 1], [dur - 0.45, 1, E.in], [dur, 0]) });
  const p = 42 * u;
  const small = Math.max(31 * u, least(S));
  S.rect({ parent: g, x: 0, y: 0, w, h, radius: over(S).r, fill: c.back, opacity: 0.96 });
  S.text(title, { parent: g, x: -w / 2 + p, y: -h / 2 + p, pin: TL, align: "left", size: 58 * u, ...headType(S), color: c.ink, fitW: w - p * 2 });
  S.text(unit, { parent: g, x: -w / 2 + p, y: -h / 2 + p + 80 * u, pin: TL, align: "left", size: small, weight: 500, color: c.ink.mix(c.back, 0.3), fitW: w - p * 2 });
  const top = p + 80 * u + small * 1.8;
  S.shape("chart", { parent: g, x: 0, y: (top - p * 0.8) / 2, w: w - p * 2, h: h - top - p * 0.8, fill: c.accent, p: k([0.6, 0, [0.3, 0.05, 0.5, 0.95]], [dur - 1.8, 1]), chart: { ...chartLook(S, c, { size: 36 * u }), ...opt, type: "line", run: "live", table } });
}

/** A band with names, values and changes runs along the lower edge. */
function quotes(S) {
  const { W, L, dur } = S;
  const { u, low } = over(S);
  const c = look(S, { up: true });
  const label = S.words("label", L("Label", "Beschriftung"), L("Example values", "Beispielwerte"));
  const opt = { fmt: format(S, ""), loc: locale(S), dec: decimals(S, 2), rise: rise(S) };
  const table = S.table("data", L("Name, value, change in %", "Name, Wert, Veränderung in %"), ["", L("Value", "Wert"), "%"], L([["Index North", 4210.5, 0.84], ["Index South", 1874.2, -0.36], ["Gold", 2391, 0.12], ["Oil", 78.4, -1.93], ["Euro in dollars", 1.09, 0.05], ["Ten-year rate", 2.61, 0.03]], [["Index Nord", 4210.5, 0.84], ["Index Süd", 1874.2, -0.36], ["Gold", 2391, 0.12], ["Öl", 78.4, -1.93], ["Euro in Dollar", 1.09, 0.05], ["Zehnjahreszins", 2.61, 0.03]]));
  const h = 96 * u;
  const open = k([0, 0, E.out], [0.6, 1], [dur - 0.5, 1, E.in], [dur, 0]);
  S.rect({ x: W / 2, y: low + h / 2, pin: { x: 0.5, y: 1 }, w: W + 4, h, fill: c.back, opacity: 0.96, sy: open });
  S.shape("chart", { x: W / 2, y: low, w: W, h, fill: c.accent, opacity: k([0.3, 0, E.out], [0.8, 1], [dur - 0.6, 1, E.in], [dur - 0.3, 0]), p: k([0, 0], [dur, 1]), chart: { ...chartLook(S, c, { size: 43 * u }), ...opt, type: "ticker", table } });
  S.rect({ x: 0, y: low - h / 2, pin: BL, hug: { to: ["label"], w: 56 * u, h: 26 * u }, w: 10, h: 10, fill: c.accent, sy: open });
  S.text(label, { id: "label", x: 28 * u, y: low - h / 2 - 30 * u, pin: ML, align: "left", size: 32 * u, weight: 700, track: -0.01, color: c.accent.on(), fitW: W * 0.7, ani: [{ by: "all", y: 1.1, clip: true, dur: 0.6, at: 0.35 }, { by: "all", edge: "out", y: 1.1, clip: true, dur: 0.3, at: 0.1 }] });
}

/** A card with one value: name, number that runs, change and a small course. */
function price(S) {
  const { L, dur } = S;
  const { u, m, low, r } = over(S);
  const c = look(S, { up: true });
  const name = S.words("name", L("Name", "Name"), L("Example share", "Beispielaktie"));
  const note = S.words("since", L("Beside the change", "Neben der Veränderung"), L("this week", "diese Woche"));
  const opt = { fmt: format(S, "eur"), loc: locale(S), dec: decimals(S, 2), rise: rise(S) };
  const table = S.table("data", L("Course", "Verlauf"), ["", ""], walk(26, 61, 0.001, 0.012, 6).map((v, i) => [String(i + 1), v]));
  const [w, h] = [620 * u, 370 * u];
  const g = S.group({ x: m, y: low, s: k([0, 0.9, E.out], [0.7, 1]), opacity: k([0, 0, E.soft], [0.35, 1], [dur - 0.4, 1, E.in], [dur, 0]) });
  const at = (x, y) => ({ parent: g, x: x * u, y: y * u - h });
  S.rect({ ...at(0, 370), pin: BL, w, h, radius: r, fill: c.back, opacity: 0.96 });
  S.text(name, { ...at(40, 58), pin: ML, align: "left", size: 42 * u, weight: 700, track: -0.02, color: c.ink, fitW: w - 80 * u });
  const run = { p: k([0.4, 0, E.inOut], [Math.min(dur - 1, 3.4), 1]) };
  const base = { ...chartLook(S, c, { size: 34 * u }), ...opt, table };
  S.shape("chart", { ...run, ...at(310, 182), w: 540 * u, h: 180 * u, fill: c.accent, chart: { ...base, type: "value", since: note } });
  S.shape("chart", { ...run, ...at(310, 322), w: 620 * u, h: 90 * u, fill: c.accent, chart: { ...base, type: "spark", size: 24 * u } });
}

/** Minutes and seconds until it starts. The clip runs as long as the countdown. */
function timer(S) {
  const { W, H, L, dur } = S;
  const { u, r } = over(S);
  const c = look(S);
  const words = S.words("words", L("Words above", "Text darüber"), L("We start in", "Es geht los in"));
  const secs = S.number("seconds", L("Seconds", "Sekunden"), 60, { min: 1, max: 3600, step: 1 });
  const [w, h] = [640 * u, 330 * u];
  const g = S.group({ x: W / 2, y: S.tall ? H * 0.4 : H / 2, s: k([0, 0.86, E.out], [0.7, 1]), opacity: k([0, 0, E.soft], [0.3, 1]) });
  S.rect({ parent: g, x: 0, y: 0, w, h, radius: r * 1.2, fill: c.back, opacity: 0.96 });
  S.text(words, { parent: g, x: 0, y: -100 * u, size: 44 * u, weight: 600, track: -0.02, color: c.ink, fitW: w - 90 * u });
  S.text("{n}", { parent: g, x: 0, y: 36 * u, size: 190 * u, weight: 800, track: -0.05, color: S.style.id === "night" ? c.accent : c.ink, n: k([0, secs, E.lin], [dur, secs.times(1, -dur)]), fmt: "clock", fitW: w - 70 * u });
}

export const desk = {
  kickoff: { build: kickoff, dur: 6, stretch: [3.2, 0.8] },
  agenda: { build: agenda, dur: 7, stretch: [2.4, 0.8] },
  chapter: { build: chapter, dur: 4.5, stretch: [2.4, 0.8] },
  meter: { build: meter, dur: 7, stretch: [2.9, 1] },
  notice: { build: notice, dur: 7, stretch: [2, 0.8] },
  closing: { build: closing, dur: 6, stretch: [3, 0.2] },
  fineprint: { build: fineprint, dur: 7, stretch: [0.6, 0.6] },
  banner: { build: banner, dur: 7, stretch: [1.6, 0.8] },
  inset: { build: inset, dur: 10, stretch: [0.9, 1.7] },
  quotes: { build: quotes, dur: 14 },
  price: { build: price, dur: 6, stretch: [3.6, 0.5] },
  timer: { build: timer, dur: 3600 },
};
