// Logo set of a bakery that opens before the others: a door with a loaf rising in it like the sun. Nine boards: the sign in
// all the versions a business needs. Every board uses the same few shapes, so a change of color is a change of swatches.
import { kit, line, SERIF, SANS } from "./kit.js";

const C = { night: "#1f3a34", crust: "#d9703a", butter: "#f6c667", flour: "#f7f0e3", ink: "#141b19", mist: "#e4e0d2" };

/** The sign, 200 wide and 300 high. `rays: false` is the simple version for small sizes. */
function sign(k, parent, name, x, y, h, { door = C.night, loaf = C.butter, cut = door, rays = true } = {}) {
  const s = h / 300;
  const g = k.group(parent, name);
  const X = (v) => (x + v * s).toFixed(2);
  const Y = (v) => (y + v * s).toFixed(2);
  const r = (v) => (v * s).toFixed(2);
  k.path(g, "Door", `M${X(0)} ${Y(100)}A${r(100)} ${r(100)} 0 0 1 ${X(200)} ${Y(100)}V${Y(300)}H${X(0)}Z`, door);
  const [cx, base, R] = [100, 262, rays ? 66 : 76];
  k.path(g, "Loaf", `M${X(cx - R)} ${Y(base)}A${r(R)} ${r(R)} 0 0 1 ${X(cx + R)} ${Y(base)}Z`, loaf);
  // three cuts of the baker's knife
  const w = rays ? 9 : 13;
  for (const [i, dx] of [-30, 0, 30].entries()) {
    const top = base - Math.sqrt(R * R - (dx + 8) ** 2) + (rays ? 15 : 17);
    const len = dx === 0 ? 30 : 25;
    k.path(g, `Cut ${i + 1}`, `M${X(cx + dx + 9)} ${Y(top)}L${X(cx + dx - 5)} ${Y(top + len)}`, null, { stroke: line(cut, w * s) });
  }
  if (rays)
    for (let i = 0; i < 5; i++) {
      const a = ((-150 + i * 30) * Math.PI) / 180;
      const [c, v] = [Math.cos(a), Math.sin(a)];
      k.path(g, `Ray ${i + 1}`, `M${X(cx + c * 84)} ${Y(base + v * 84)}L${X(cx + c * (i === 2 ? 122 : 110))} ${Y(base + v * (i === 2 ? 122 : 110))}`, null, { stroke: line(loaf, 9 * s) });
    }
  return g;
}

const words = (k, parent, x, y, size, color, { align = "left", w = size * 7, one = false } = {}) =>
  k.text(parent, "Name", x, y, w, null, one ? "Early Door" : "Early\nDoor", { font: SERIF, size, lh: 0.86, track: -22, color, align, base: true });
const small = (k, parent, name, x, y, w, text, more = {}) => k.text(parent, name, x, y, w, null, text, { font: SANS, size: 22, weight: 500, lh: 1.45, color: C.ink, base: true, ...more });

export function build({ lang }) {
  const de = lang === "de";
  const L = (en, d) => (de ? d : en);
  const [W, H, GAP] = [1600, 1000, 120];
  const k = kit({ name: L("Logo set", "Logo-Set"), studio: "vector", width: W, height: H, dpi: 96, unit: "px", pages: 9, bg: C.flour }, {
    swatches: [["Night", C.night], ["Crust", C.crust], ["Butter", C.butter], ["Flour", C.flour], ["Mist", C.mist], ["Ink", C.ink], ["Black", "#000000"], ["White", "#ffffff"]],
  });
  const { doc } = k;
  const names = [L("1 Main logo", "1 Hauptlogo"), L("2 The sign", "2 Das Zeichen"), L("3 Stacked, on dark", "3 Gestapelt, auf Dunkel"), L("4 One line", "4 Einzeilig"), L("5 One color", "5 Einfarbig"), L("6 Small sizes", "6 Kleine Größen"), L("7 Stamp", "7 Stempel"), L("8 In use", "8 Im Einsatz"), L("9 Colors and type", "9 Farben und Schrift")];
  const bgs = [C.flour, C.crust, C.night, "#ffffff", "#ffffff", C.mist, C.butter, C.mist, C.flour];
  doc.pages.forEach((p, i) => Object.assign(p, { name: names[i], bg: bgs[i], x: (i % 3) * (W + GAP), y: Math.floor(i / 3) * (H + GAP) }));
  const [main, big, dark, wide, mono, sizes, stamp, use, sheet] = doc.pages;
  const bread = L("BAKERY · BREAD FROM SIX", "BÄCKEREI · BROT AB SECHS");

  // 1 main logo
  let g = k.group(main, "Logo");
  sign(k, g, "Sign", 392, 290, 420);
  words(k, g, 740, 462, 232, C.night, { w: 640 });
  small(k, g, "Line below", 748, 700, 640, bread, { size: 27, weight: 600, track: 128, color: C.crust });

  // 2 the sign alone, cut by the edge like a poster
  sign(k, big, "Sign", 340, 95, 1380, { door: C.night, loaf: C.butter });

  // 3 stacked
  g = k.group(dark, "Logo stacked");
  sign(k, g, "Sign", 690, 150, 330, { door: C.butter, loaf: C.night });
  words(k, g, 300, 690, 190, C.flour, { align: "center", w: 1000, one: true });
  small(k, g, "Line below", 300, 786, 1000, bread, { size: 25, weight: 600, track: 128, color: C.butter, align: "center" });

  // 4 one line for signs and letterheads
  g = k.group(wide, "Logo in one line");
  sign(k, g, "Sign", 268, 393, 214, { rays: false });
  words(k, g, 456, 588, 218, C.night, { w: 1010, one: true });

  // 5 one color: black on white, white on black
  k.rect(mono, "Dark half", 800, 0, 800, H, "#000000");
  for (const [x, ink, paper, name] of [[0, "#000000", "#ffffff", "Black"], [800, "#ffffff", "#000000", "White"]]) {
    g = k.group(mono, `${name} version`);
    sign(k, g, "Sign", x + 310, 230, 270, { door: ink, loaf: paper });
    words(k, g, x + 100, 672, 124, ink, { align: "center", w: 600, one: true });
  }

  // 6 small sizes: the rays go below 48 pixels
  const row = [[256, 190], [128, 530], [64, 752], [32, 912], [16, 1040]];
  for (const [h, x] of row) {
    sign(k, sizes, `${h} px`, x, 560 - h, h, { rays: h >= 48 });
    small(k, sizes, `Label ${h}`, x, 622, 160, `${h} px`, { size: 20 });
  }
  k.path(sizes, "Ground line", "M190 584H1130", null, { stroke: line(C.ink, 1.5, { cap: "butt" }) });
  const icon = k.group(sizes, "App icon");
  k.rect(icon, "Tile", 1210, 344, 216, 216, C.night, { r: 50 });
  sign(k, icon, "Sign", 1267, 376, 152, { door: C.butter, loaf: C.night, rays: false });
  small(k, sizes, "Label icon", 1210, 622, 260, L("App icon", "App-Symbol"), { size: 20 });
  small(k, sizes, "Rule", 190, 730, 760, L("Below 48 pixels the rays leave and the loaf grows. The sign stays readable in a browser tab.", "Unter 48 Pixeln fallen die Strahlen weg und das Brot wird größer. So bleibt das Zeichen auch im Browser-Tab lesbar."), { size: 26, font: SERIF, lh: 1.35 });

  // 7 stamp: the door as a label
  g = k.group(stamp, "Stamp");
  const arch = (i) => `M${540 + i} ${360 + 0}A${260 - i} ${260 - i} 0 0 1 ${1060 - i} 360V${890 - i}H${540 + i}Z`;
  k.path(g, "Border", arch(0), null, { stroke: line(C.night, 10, { join: "miter" }) });
  k.path(g, "Inner border", arch(24), null, { stroke: line(C.night, 3, { join: "miter" }) });
  sign(k, g, "Sign", 720, 178, 240, { door: C.night, loaf: C.butter });
  words(k, g, 580, 556, 104, C.night, { align: "center", w: 440, one: true });
  k.path(g, "Rule above", "M620 596H980", null, { stroke: line(C.night, 3, { cap: "butt" }) });
  small(k, g, "Product", 580, 668, 440, L("Rye & Caraway", "Roggen & Kümmel"), { font: SERIF, italic: true, size: 50, align: "center", color: C.night });
  small(k, g, "Details", 580, 730, 440, L("SOURDOUGH · 750 G", "SAUERTEIG · 750 G"), { size: 21, weight: 600, track: 100, align: "center", color: C.night });
  k.path(g, "Rule below", "M620 764H980", null, { stroke: line(C.night, 3, { cap: "butt" }) });
  small(k, g, "Town", 580, 818, 440, L("BAKED ON HARBOR LANE", "GEBACKEN IN DER HAFENGASSE"), { size: 17, weight: 600, track: 90, align: "center", color: C.night });

  // 8 in use: bag, hanging sign, loyalty card
  const bag = k.group(use, "Paper bag");
  k.path(bag, "Shadow", "M196 868L640 868L700 905L236 905Z", { type: "solid", color: "#8d8a7c", alpha: 0.35 });
  k.path(bag, "Bag", "M170 250L186 238L202 250L218 238L234 250L250 238L266 250L282 238L298 250L314 238L330 250L346 238L362 250L378 238L394 250L410 238L426 250L442 238L458 250L474 238L490 250L506 238L522 250L538 238L554 250L570 238L586 250L602 238L618 250V880H170Z", "#c99a68");
  k.path(bag, "Side fold", "M570 238L586 250L602 238L618 250V880H570Z", "#b68654");
  k.path(bag, "Fold line", "M170 780H618", null, { stroke: line("#a87a4b", 2, { cap: "butt" }) });
  sign(k, bag, "Sign", 283, 378, 260, { door: C.night, loaf: "#e9c08a" });
  words(k, bag, 170, 726, 74, C.night, { align: "center", w: 400, one: true });
  const hang = k.group(use, "Hanging sign");
  k.path(hang, "Bracket", "M700 170H1010M752 170V232M958 170V232", null, { stroke: line(C.ink, 11, { cap: "butt" }) });
  k.circle(hang, "End of the bracket", 1010, 170, 13, C.ink);
  k.path(hang, "Board", "M720 366A135 135 0 0 1 990 366V600H720Z", C.night);
  k.path(hang, "Board line", "M736 366A119 119 0 0 1 974 366V584H736Z", null, { stroke: line(C.butter, 3) });
  sign(k, hang, "Sign", 795, 302, 180, { door: C.butter, loaf: C.night });
  k.text(hang, "Opening hour", 736, 550, 238, null, L("open from 6", "offen ab 6"), { font: SERIF, italic: true, size: 40, color: C.butter, align: "center", base: true });
  const card = k.group(use, "Loyalty card");
  k.rect(card, "Shadow", 806, 676, 640, 270, { type: "solid", color: "#6f6c60", alpha: 0.25 }, { r: 16, deg: -4 });
  const face = k.group(card, "Card");
  k.rect(face, "Paper", 800, 660, 640, 270, C.flour, { r: 14 });
  sign(k, face, "Sign", 838, 698, 104, { rays: false });
  words(k, face, 926, 778, 62, C.night, { one: true, w: 420 });
  small(k, face, "Offer", 840, 842, 520, L("Ten loaves, then one on us.", "Zehn Brote, das elfte schenken wir dir."), { font: SERIF, italic: true, size: 25, color: C.night });
  for (let i = 0; i < 10; i++) {
    const x = 846 + i * 55;
    k.path(face, `Loaf ${i + 1}`, `M${x} 898A20 20 0 0 1 ${x + 40} 898Z`, i < 4 ? C.crust : null, { stroke: line(C.crust, 3) });
  }
  // the card lies a little askew
  const a = (-4 * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  face.m = [c, s, -s, c, 1120 - c * 1120 + s * 795, 795 - s * 1120 - c * 795];

  // 9 colors and type
  const chips = [["Night", C.night, C.flour], ["Crust", C.crust, C.flour], ["Butter", C.butter, C.ink], ["Mist", C.mist, C.ink]];
  chips.forEach(([name, col, on], i) => {
    const x = 120 + i * 172;
    k.path(sheet, `Swatch ${name}`, `M${x} 246A76 76 0 0 1 ${x + 152} 246V560H${x}Z`, col);
    small(k, sheet, `Name ${name}`, x + 18, 508, 130, name, { size: 21, weight: 600, color: on });
    small(k, sheet, `Value ${name}`, x + 18, 538, 130, col.toUpperCase(), { size: 17, color: on });
  });
  k.text(sheet, "Sample serif", 890, 330, 640, null, "Aa", { font: SERIF, size: 260, color: C.night, base: true, track: -20 });
  small(k, sheet, "Label serif", 1244, 246, 300, L("Domitian\nNames, headlines", "Domitian\nNamen, Überschriften"), { size: 21 });
  k.text(sheet, "Sample sans", 890, 556, 640, null, "Aa", { font: SANS, weight: 600, size: 210, color: C.crust, base: true, track: -30 });
  small(k, sheet, "Label sans", 1244, 500, 300, L("Inter\nEverything small", "Inter\nAlles Kleine"), { size: 21 });
  k.path(sheet, "Rule", "M120 660H1480", null, { stroke: line(C.night, 2, { cap: "butt" }) });
  small(k, sheet, "How to use this file", 120, 722, 640, L("*Make it yours.* Double-click the name and type your own. It is live text on every board, so change it on each one you need.", "*Mach es zu deinem.* Doppelklicke auf den Namen und tippe deinen eigenen. Er ist auf jeder Tafel echter Text, ändere ihn also überall, wo du ihn brauchst."), { font: SERIF, size: 28, lh: 1.35, color: C.night });
  small(k, sheet, "How to export", 840, 722, 640, L("*Send it out.* File ▸ Export writes every board on its own: SVG for sign makers and the web, PDF for print, PNG for everything else.".replace("▸", "›"), "*Gib es weiter.* Datei › Exportieren schreibt jede Tafel einzeln: SVG für Schilder und Web, PDF für den Druck, PNG für alles andere."), { font: SERIF, size: 28, lh: 1.35, color: C.night });
  return k.done();
}
