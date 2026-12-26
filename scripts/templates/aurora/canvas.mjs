// Vector, Pixel and Layout pieces of the Café Aurora templates. Each function returns code that runs in the page
// (scripts/templates-aurora.mjs) and builds the document with the app's own tools. `t(en, de)` returns the English text
// and remembers the German one.
import { C, DISPLAY, TEXT, mark } from "./brand.mjs";

const run = (name, args) => `await tool(${JSON.stringify(name)}, ${JSON.stringify(args)});`;
const doc = (name, width, height, studio) => run("new_document", { name, width, height, studio });
const rect = (name, x, y, w, h, fill, radius = 0) => run("add_shape", { type: "rect", x, y, w, h, radius, name, fill });
const oval = (name, x, y, w, h, fill) => run("add_shape", { type: "ellipse", x, y, w, h, name, fill });
const svg = (name, x, y, code) => run("import_svg", { svg: code, x, y, name });
const picture = (name, file, x, y, w, h) => `await place(${JSON.stringify(file)}, ${JSON.stringify({ name, x, y, w, h })});`;
/** A text layer; `it` sets it in italics, `track` in 1/1000 em. */
const text = (name, words, x, y, w, size, color, { font = TEXT, weight = 400, align = "left", lh, it, track } = {}) => {
  const add = `await tool("add_text", ${JSON.stringify({ text: words, x, y, w, fontFamily: font, fontSize: size, fontWeight: weight, color, align, lineHeight: lh, name })})`;
  return it || track ? `await tool("set_style", { ids: [(${add}).id], italic: ${!!it}, tracking: ${track ?? 0} });` : `${add};`;
};
const display = (name, words, x, y, w, size, color, o = {}) => text(name, words, x, y, w, size, color, { font: DISPLAY, lh: 1, ...o });
const done = `await sleep(400); openfini.run("edit.deselect");`;
const join = (...parts) => [...parts.flat(9), done].join("\n");
const fade = (angle, ...stops) => ({ type: "linear", angle, stops: stops.map(([offset, color, alpha = 1]) => ({ offset, color, alpha })) });

/** Vector: logo, colors and type of the café on one sheet, 1600 × 1200. */
export function brand(t) {
  const colors = [["Night", "Nacht", C.night, C.cream], ["Dusk", "Dämmerung", C.dusk, C.cream], ["Cream", "Creme", C.cream, C.night], ["Peach", "Pfirsich", C.peach, C.night], ["Coral", "Koralle", C.coral, C.night], ["Aurora", "Nordlicht", C.mint, C.night], ["Violet", "Violett", C.violet, C.night]];
  const w = 800 / colors.length;
  return join(
    doc(t("Café Aurora brand", "Café Aurora Marke"), 1600, 1200, "vector"),
    rect("Night", 0, 0, 900, 760, C.night),
    svg("Mark", 450, 300, mark(560)),
    display("Name", "Café Aurora", 0, 590, 900, 112, C.cream, { align: "center" }),
    rect("Cream", 900, 0, 700, 380, C.cream),
    svg("Mark on light", 1060, 190, mark(200, { cup: C.night, crop: true })),
    display("Name on light", "Café Aurora", 1152, 148, 420, 69, C.night),
    text("Line on light", t("Coffee at the end of the jetty", "Kaffee am Ende des Stegs"), 1160, 232, 420, 23, C.night),
    rect("Coral", 900, 380, 350, 380, C.coral),
    svg("Mark in one color", 1075, 570, mark(270, { one: C.night, crop: true })),
    rect("Aurora", 1250, 380, 350, 380, fade(70, [0, C.peach], [0.45, C.mint], [1, C.violet])),
    svg("Mark in one color", 1425, 570, mark(270, { one: C.night, crop: true })),
    rect("Paper", 0, 760, 800, 440, C.paper),
    display("Display sample", "Aa", 48, 812, 380, 250, C.night),
    display("Display text", t("The harbor has a new light", "Der Hafen hat ein neues Licht"), 48, 1096, 330, 32, C.night, { lh: 1.1 }),
    text("Text sample", "Aa", 430, 834, 330, 226, C.night, { weight: 600, lh: 1 }),
    text("Text text", t("Coffee, cinnamon buns and the best seat for the northern lights.", "Kaffee, Zimtschnecken und der beste Platz fürs Nordlicht."), 436, 1096, 320, 23, C.night, { lh: 1.4 }),
    colors.map(([en, de, color, ink], i) => [
      rect(en, 800 + i * w, 760, w + 0.5, 440, color),
      text(`${en} name`, t(en, de), 800 + i * w + 12, 1122, w - 14, 17, ink, { weight: 600 }),
      text(`${en} value`, color.slice(1).toUpperCase(), 800 + i * w + 12, 1148, w - 14, 17, ink),
    ]),
  );
}

/** Twelve icons on a grid of 48, one line width, one coral detail in each. */
const ICONS = [
  ["Coffee", "Kaffee", "M9 20h24v8a11 11 0 0 1-11 11h-2A11 11 0 0 1 9 28zM33 23h3a5 5 0 0 1 0 10h-4M6 43h30", "M16 15c-3-4 3-5 0-9M26 15c-3-4 3-5 0-9", 0],
  ["Bun", "Zimtschnecke", "M24 8c10 0 17 7 17 16s-7 16-17 16S7 33 7 24 14 8 24 8", "M24 24c0-2 4-2 4 1s-4 5-7 3-3-9 3-10 11 3 10 9-7 9-12 8", 0],
  ["Cake", "Kuchen", "M6 24 31 11c7 2 11 7 11 13zM6 24v16h36V24M6 32h36", "M33 8m-3.5 0a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0", 1],
  ["Breakfast", "Frühstück", "M8 27c0-10 7-17 16-17s16 7 16 17-7 12-16 12S8 37 8 27", "M24 27m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0", 1],
  ["Lighthouse", "Leuchtturm", "M19 17h10l3 24H16zM16 17h16M19 17V9h10v8M18 9l6-5 6 5M12 41h24M17.7 28h12.6", "M34 12l8-3M34 14l8 3M14 12 6 9M14 14l-8 3", 0],
  ["Boat", "Boot", "M6 31h36l-5 9H11zM23 27V6", "M26 9c7 3 11 9 12 17H26z", 1],
  ["Campfire", "Lagerfeuer", "M9 42l30-8M39 42 9 34", "M24 5c1 6 9 9 9 17a9 9 0 0 1-18 0c0-4 3-6 4-9 2 1 3 2 3 4 3-3 3-7 2-12z", 1],
  ["Windmill", "Windmühle", "M18 25h12l4 17H14zM24 18 38 6M24 18 36 32M24 18 10 30M24 18 12 6", "M24 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0", 1],
  ["Fish", "Fisch", "M6 24c6-9 18-13 28-3l8-7v20l-8-7C24 37 12 33 6 24zM22 17c3 4 3 10 0 14", "M14 23m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0", 1],
  ["Night", "Nacht", "M39 29A17 17 0 1 1 20 8a14 14 0 0 0 19 21z", "M34 7l1.8 4.7L40 13.500l-4.200 1.800L34 20l-1.800-4.700L28 13.500l4.200-1.800z", 1],
  ["Books", "Bücher", "M8 9h8v32H8zM16 13h8v28h-8zM26 15l8-3 9 27-8 3zM5 41h38", "M16 20h8M16 34h8", 0],
  ["Here", "Hier", "M24 44C15 33 10 26 10 19a14 14 0 0 1 28 0c0 7-5 14-14 25z", "M24 19m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0", 1],
];

/** Vector: the icon set, 1600 × 1240. */
export function icons(t) {
  const size = 200;
  return join(
    doc(t("Café Aurora icons", "Café Aurora Symbole"), 1600, 1240, "vector"),
    rect("Cream", 0, 0, 1600, 1240, C.cream),
    ICONS.map(([en, de, line, accent, filled], i) => {
      const cx = 235 + (i % 4) * 376;
      const cy = 178 + Math.floor(i / 4) * 390;
      const st = 'fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"';
      const a = filled ? `fill="${C.coral}" stroke="none"` : `${st} stroke="${C.coral}"`;
      const box = '<path d="M0 0h48v48H0z" fill="none"/>';
      return [
        svg(en, cx, cy, `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">${box}${filled ? `<path d="${accent}" ${a}/>` : ""}<path d="${line}" ${st} stroke="${C.night}"/>${filled ? "" : `<path d="${accent}" ${a}/>`}</svg>`),
        display(`${en} label`, t(en, de), cx - 170, cy + 116, 340, 32, C.night, { align: "center" }),
      ];
    }),
  );
}

/** Pixel: the harbor picture with its retouching on layers of their own; the picture below stays as it was. */
export const photo = (t) => `
  await openPicture("harbor.jpg", ${JSON.stringify(t("Harbor picture", "Hafenbild"))});
  await sleep(1200);
  ${run("apply_adjustment", { kind: "adjustment", id: "exposure", params: { exposure: 0.45 } })}
  ${run("apply_adjustment", { kind: "adjustment", id: "curves", params: { master: [[0, 0], [0.25, 0.19], [0.7, 0.78], [1, 1]] } })}
  ${run("apply_adjustment", { kind: "adjustment", id: "vibrance", params: { vibrance: 38 } })}
  ${run("apply_adjustment", { kind: "adjustment", id: "white-balance", params: { temperature: 16 } })}
  ${run("apply_adjustment", { kind: "filter", id: "vignette", params: {} })}
  await sleep(600);`;

/** Pixel: a post for the opening, 1080 × 1350. */
export const post = (t) => join(
  `await openPicture("post.jpg", ${JSON.stringify(t("Opening post", "Beitrag zur Eröffnung"))}); await sleep(800);`,
  rect("Darker sky", 0, 0, 1080, 760, fade(90, [0, C.night, 0.86], [0.5, C.night, 0.5], [1, C.night, 0])),
  display("Headline", t("The first\ncup is on us.", "Die erste Tasse\ngeht auf uns."), 72, 84, 940, 130, C.cream, { lh: 0.98 }),
  svg("Mark", 944, 262, mark(140, { crop: true })),
  rect("Date plate", 72, 1100, 936, 178, C.coral, 89),
  display("Date", t("1 May", "1. Mai"), 140, 1137, 420, 108, C.night),
  text("Place", t("from 9 am\nat the end of the jetty", "ab 9 Uhr\nam Ende des Stegs"), 560, 1142, 400, 33, C.night, { weight: 600, align: "right", lh: 1.3 }),
);

/** Layout: the poster for the opening, 1000 × 1414 (A2 and smaller). */
export function poster(t) {
  const curtain = (d, from, to, name) => run("add_path", { d, name, fill: fade(90, [0, from, 0], [0.45, to, 0.6], [1, to, 0]) });
  return join(
    doc(t("Opening poster", "Plakat zur Eröffnung"), 1000, 1414, "layout"),
    rect("Sky", 0, 0, 1000, 1414, fade(90, [0, C.night], [0.62, C.dusk], [0.86, "#b04a63"], [1, C.peach])),
    curtain("M0 0 L170 0 C130 200 260 330 190 560 C160 660 80 760 0 780 Z", "#3a3f8f", "#5fd3b8", "Northern lights 1"),
    curtain("M150 0 L330 0 C290 160 370 250 300 420 C260 520 200 600 170 720 C200 420 90 260 150 0 Z", "#2a2f6e", "#8b7cf6", "Northern lights 2"),
    curtain("M1000 0 L800 0 C850 180 720 330 800 540 C840 680 920 760 1000 780 Z", "#3a3f8f", "#5fd3b8", "Northern lights 3"),
    curtain("M830 0 L640 0 C680 150 620 240 690 400 C730 500 790 600 830 720 C800 420 900 250 830 0 Z", "#2a2f6e", "#8b7cf6", "Northern lights 4"),
    display("Kicker", t("The harbor has a new light", "Der Hafen hat ein neues Licht"), 60, 100, 880, 42, C.cream, { align: "center", it: true }),
    svg("Mark", 500, 490, mark(660)),
    display("Name", "Café Aurora", 40, 836, 920, 142, C.cream, { align: "center" }),
    display("Date", t("1 May", "1. Mai"), 40, 1010, 920, 172, "#ffffff", { align: "center" }),
    text("Opening", t("Opening day, from 9 am", "Eröffnung ab 9 Uhr"), 40, 1206, 920, 34, "#ffffff", { weight: 600, align: "center" }),
    text("Footer", t("Coffee · cinnamon buns · northern lights", "Kaffee · Zimtschnecken · Nordlicht"), 40, 1318, 920, 27, C.night, { weight: 600, align: "center" }),
  );
}

/** Layout: the menu card, two pages: outside with the harbor, inside with the prices; 1000 × 1414 (A5). */
export function menu(t) {
  const groups = [
    [t("Coffee", "Kaffee"), [["Filter coffee", "Filterkaffee", "3.20"], ["Flat white", "Flat White", "3.90"], ["Oat cappuccino", "Cappuccino mit Hafer", "4.10"], ["Hot chocolate", "Heiße Schokolade", "3.80"]]],
    [t("From the oven", "Aus dem Ofen"), [["Cinnamon bun", "Zimtschnecke", "2.80"], ["Cardamom bun", "Kardamomknoten", "2.90"], ["Apple cake", "Apfelkuchen", "4.20"]]],
    [t("Harbor breakfast", "Hafenfrühstück"), [["Bread, cheese, smoked salmon, egg", "Brot, Käse, Räucherlachs, Ei", "9.50"], ["Porridge with berries", "Porridge mit Beeren", "6.40"]]],
  ];
  const out = [
    doc(t("Menu card", "Speisekarte"), 1000, 1414, "layout"),
    rect("Paper", 0, 0, 1000, 1414, C.cream),
    picture("Harbor", "band.jpg", 0, 0, 1000, 420),
    rect("Darker sky", 0, 0, 1000, 420, fade(0, [0, C.night, 0.9], [0.62, C.night, 0.35], [1, C.night, 0])),
    display("Title", t("Menu", "Karte"), 84, 108, 600, 190, C.cream),
    text("Hours", t("Every day from 9 am", "Täglich ab 9 Uhr"), 92, 318, 500, 27, C.cream, { weight: 600 }),
  ];
  let y = 468;
  for (const [title, items] of groups) {
    out.push(display(`${title} title`, title, 88, y, 820, 52, C.rust));
    y += 74;
    for (const [en, de, price] of items) {
      out.push(text(en, t(en, de), 90, y, 680, 29, C.night), text(`${en} price`, t(price, price.replace(".", ",")), 760, y, 150, 29, C.night, { weight: 600, align: "right" }), rect("Rule", 90, y + 43, 820, 1.5, C.line));
      y += 58;
    }
    y += 30;
  }
  out.push(display("Footer", t("If it is full, take your cup down to the water.", "Wenn alles voll ist, nimm die Tasse mit ans Wasser."), 90, 1332, 700, 29, C.night, { it: true }), svg("Mark", 882, 1338, mark(84, { cup: C.night, crop: true })));
  return join(out);
}
