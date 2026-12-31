// A collage of torn paper: a desert made of strips, a slice of orange as the sun, a cactus cut out of an old print.
// The torn edges are shapes, so they stay sharp; every strip can be moved, colored and torn again.
import { kit, chance, torn, toPath, SERIF, SANS } from "./kit.js";

const C = { paper: "#efe5d2", rose: "#e9a48f", clay: "#c4502e", mustard: "#e0a63a", pine: "#1f4a48", ink: "#1c1a19", fiber: "#fbf6ea", sky: "#8dbcc0" };

export async function build({ lang, media }) {
  const L = (en, de) => (lang === "de" ? de : en);
  const [W, H] = [2000, 2500];
  const k = kit({ name: L("Paper collage", "Papiercollage"), studio: "pixel", width: W, height: H, dpi: 300, unit: "px", bg: C.paper }, { swatches: Object.entries(C).map(([n, c]) => [n[0].toUpperCase() + n.slice(1), c]) });
  const { doc } = k;
  const p = doc.pages[0];
  p.name = L("Collage", "Collage");
  const cactus = await k.asset(media, "saguaro-cut.webp", 1000, 1400);
  const orange = await k.asset(media, "orange-cut.webp", 1300, 1300);
  const shelf = await k.asset(media, "clay-vase-small.jpg", 900, 1192);
  const rand = chance(41);
  const lift = (dy = 10, blur = 26, alpha = 0.38) => [{ type: "dropShadow", enabled: true, color: "#2a1710", alpha, blur, dx: 4, dy }];

  /** A strip of torn paper: colored front, the white core of the paper along the tear, a soft shadow. */
  const strip = (name, color, top, bottom = null) => {
    const g = k.group(p, name, { fx: lift(-6, 30, 0.34) });
    const edge = torn(rand, top, 20, 8);
    const low = bottom ? torn(rand, bottom, 20, 8) : [[W + 60, H + 60], [-60, H + 60]];
    // the core shows unevenly: wide here, gone there
    let t = 0;
    const core = edge.map(([x, y]) => { t = Math.max(3, Math.min(34, t + (rand() - 0.5) * 9)); return [x, y - t]; });
    t = 12;
    const under = bottom ? low.map(([x, y]) => { t = Math.max(3, Math.min(30, t + (rand() - 0.5) * 9)); return [x, y + t]; }) : low;
    k.path(g, L("Torn core", "Risskante"), toPath([...core, ...under]), C.fiber);
    k.path(g, L("Paper (change its color)", "Papier (Farbe ändern)"), toPath([...edge, ...low]), color);
    return g;
  };
  const tape = (x, y, w, deg) => {
    const pts = [];
    const n = 9;
    for (let i = 0; i <= n; i++) pts.push([x + (i % 2 ? 9 : 0), y + (78 * i) / n]);
    for (let i = n; i >= 0; i--) pts.push([x + w - (i % 2 ? 9 : 0), y + (78 * i) / n]);
    const g = k.group(p, L("Tape", "Klebestreifen"), { fx: lift(3, 8, 0.22) });
    k.path(g, L("Tape", "Klebestreifen"), toPath(pts), { type: "solid", color: "#f0dfae", alpha: 0.72 });
    const a = (deg * Math.PI) / 180;
    const [c, s, cx, cy] = [Math.cos(a), Math.sin(a), x + w / 2, y + 39];
    g.m = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    return g;
  };

  // sky
  const sky = strip(L("Sky", "Himmel"), C.rose, [[-60, 120], [520, 90], [1180, 132], [W + 60, 84]], [[W + 60, 1660], [-60, 1700]]);
  void sky;
  // the sun
  k.image(p, L("Sun: a slice of orange", "Sonne: eine Orangenscheibe"), orange, 770, 330, 1060, { deg: 8, fx: [{ type: "outline", enabled: true, color: C.fiber, alpha: 1, width: 12 }, ...lift(12, 30, 0.42)] });
  // a printed page, torn out
  const news = strip(L("Printed page", "Bedruckte Seite"), "#e6dcc4", [[-60, 760], [260, 700], [620, 742], [742, 800]], [[716, 1560], [-60, 1640]]);
  k.text(news, L("Print", "Druck"), 60, 800, 610, 1000, L(
    "Nobody waters the garden behind the quarry. It looks after itself. The saguaro at the gate grew its first arm the year the railway closed, and its second when the cinema came. Since then we count the summers by it. When the swifts are back and the evenings stay warm until ten, someone hangs a sheet between the two poles, someone else brings a projector, and the whole town carries its own chairs up the hill. There is no program on paper. You hear the title of the film when it starts.",
    "Den Garten hinter dem Steinbruch gießt niemand. Er kommt allein zurecht. Der Kaktus am Tor bekam seinen ersten Arm, als die Bahn schloss, und den zweiten, als das Kino kam. Seitdem zählen wir die Sommer nach ihm. Wenn die Mauersegler zurück sind und die Abende bis zehn warm bleiben, hängt jemand ein Laken zwischen die Masten, jemand bringt einen Projektor, und die ganze Stadt trägt ihre Stühle den Hügel hinauf. Ein Programm auf Papier gibt es nicht. Den Titel hört man, wenn der Film beginnt."),
  { font: SERIF, size: 39, lh: 1.38, color: "#4a4238", deg: -2 });

  strip(L("Far mountains", "Ferne Berge"), C.sky, [[-60, 1500], [220, 1330], [520, 1470], [900, 1290], [1260, 1450], [1640, 1320], [W + 60, 1430]]);
  strip(L("Red mountains", "Rote Berge"), C.clay, [[-60, 1700], [380, 1610], [760, 1720], [1220, 1560], [1640, 1700], [W + 60, 1600]]);

  // the cactus: its own black and white and its own print dots, only for this layer
  const plant = k.image(p, L("Cactus from an old print", "Kaktus aus einem alten Druck"), cactus, 210, 560, 960, { deg: -3, fx: [{ type: "outline", enabled: true, color: C.fiber, alpha: 1, width: 16 }, ...lift(14, 34, 0.45)] });
  plant.children = [];
  k.adjust(plant, L("Black and white", "Schwarz-Weiß"), "adjustment", "black-white", { reds: 40, yellows: 96, greens: 78, cyans: 40, blues: 20, magentas: 40 });
  k.adjust(plant, L("Contrast", "Kontrast"), "adjustment", "curves", { master: [[0, 0.03], [0.3, 0.2], [0.6, 0.72], [1, 1]] });
  k.adjust(plant, L("Print dots", "Druckraster"), "filter", "halftone", { size: 9, angle: 45, mode: "gray", mix: 62 });

  strip(L("Yellow dune", "Gelbe Düne"), C.mustard, [[-60, 1880], [420, 1950], [980, 1810], [1500, 1880], [W + 60, 1770]]);

  // a small photo with tape
  const snap = k.group(p, L("Small photo", "Kleines Foto"), { fx: lift(10, 24, 0.42) });
  k.rect(snap, L("White edge", "Weißer Rand"), 1420, 1330, 400, 500, C.fiber);
  k.picture(snap, L("Photo", "Foto"), shelf, 1444, 1354, 352, 400);
  {
    const a = (6 * Math.PI) / 180;
    const [c, s, cx, cy] = [Math.cos(a), Math.sin(a), 1620, 1580];
    snap.m = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
  }
  tape(1540, 1282, 210, -5);
  tape(-24, 730, 250, -34);

  strip(L("Dark ground", "Dunkler Boden"), C.pine, [[-60, 2070], [340, 1990], [900, 2060], [1400, 1970], [W + 60, 2050]]);

  // words
  const words = k.group(p, L("Words", "Texte"));
  k.text(words, L("Title", "Titel"), 76, 2300, W - 100, null, L("Dry Season", "Trockenzeit"), { font: SANS, size: L(342, 306), weight: 850, track: -48, lh: 1, color: C.paper, base: true });
  k.text(words, L("Line below", "Zeile darunter"), 96, 2416, 1240, null, L("Films under the open sky, 14 to 16 August", "Filme unter freiem Himmel, 14. bis 16. August"), { font: SERIF, italic: true, size: 58, lh: 1.2, color: C.mustard, base: true });
  k.text(words, L("Place", "Ort"), W - 596, 2416, 500, null, L("Old quarry, 9 pm", "Alter Steinbruch, 21 Uhr"), { font: SANS, size: 38, weight: 600, color: C.paper, align: "right", base: true });

  k.adjust(p, L("Paper grain over everything", "Papierkorn über allem"), "filter", "noise-add", { amount: 5, distribution: "gaussian", monochrome: true, seed: 3 });
  return k.done();
}
