// A black-and-white portrait of a thing. The photo stays in color below; five layers on top make the look, and each can be
// opened and changed. The title stands behind the spines because the plant lies on top of it once more, cut out.
import { kit, SERIF, SANS } from "./kit.js";

export async function build({ lang, media }) {
  const L = (en, de) => (lang === "de" ? de : en);
  const [W, H] = [2000, 2500];
  const k = kit({ name: L("Portrait in black and white", "Porträt in Schwarz-Weiß"), studio: "pixel", width: W, height: H, dpi: 300, unit: "px", bg: "#1b1b1b" }, { swatches: [["Paper", "#f3efe8"], ["Coal", "#141312"], ["Silver", "#a9a6a1"]] });
  const { doc } = k;
  const p = doc.pages[0];
  p.name = L("Portrait", "Porträt");
  const photo = await k.asset(media, "cactus.jpg", W, H);
  const cut = await k.asset(media, "cactus-cut.webp", W, H);

  const pic = k.group(p, L("Photo (in color, untouched)", "Foto (in Farbe, unverändert)"));
  k.image(pic, L("Photo", "Foto"), photo, 0, 0, W);
  k.text(p, L("Title, behind the plant", "Titel, hinter der Pflanze"), 60, 640, W - 120, 620, L("Patience", "Geduld"), { font: SERIF, size: L(530, 600), track: -34, lh: 1, color: "#f3efe8", align: "center", base: true });
  k.image(p, L("Plant cut out (hide this for another photo)", "Pflanze freigestellt (für ein anderes Foto ausblenden)"), cut, 0, 0, W);

  const look = [
    [L("1 Black and white: how bright each color becomes", "1 Schwarz-Weiß: wie hell jede Farbe wird"), "adjustment", "black-white", { reds: 62, yellows: 96, greens: 88, cyans: 40, blues: 10, magentas: 60, tint: true, tintColor: "#c9a77a", tintAmount: 7 }],
    [L("2 Contrast", "2 Kontrast"), "adjustment", "curves", { master: [[0, 0.012], [0.16, 0.085], [0.45, 0.46], [0.75, 0.86], [1, 1]] }],
    [L("3 Clear details", "3 Klare Details"), "filter", "clarity", { amount: 34, radius: 26 }],
    [L("4 Dark corners", "4 Dunkle Ecken"), "filter", "vignette", { amount: -46, midpoint: 46, feather: 78 }],
    [L("5 Film grain", "5 Filmkorn"), "filter", "noise-add", { amount: 11, distribution: "gaussian", monochrome: true, seed: 7 }],
  ];
  for (const [name, group, id, params] of look) k.adjust(p, name, group, id, params);

  const words = k.group(p, L("Small words", "Kleine Texte"));
  const small = { font: SANS, size: 34, weight: 500, lh: 1.5, color: "#f3efe8", base: true };
  k.text(words, L("Upper left", "Oben links"), 110, 150, 900, null, L("Portraits of quiet things", "Porträts stiller Dinge"), small);
  k.text(words, L("Upper right", "Oben rechts"), W - 710, 150, 600, null, L("No. 7 of 24", "Nr. 7 von 24"), { ...small, align: "right" });
  k.text(words, L("Lower left", "Unten links"), 110, H - 170, 1000, null, L("Golden barrel, forty years old.\nIt has been moved twice.", "Goldkugelkaktus, vierzig Jahre alt.\nZweimal umgezogen."), { ...small, font: SERIF, size: 46, italic: true, weight: 400, lh: 1.35 });
  return k.done();
}
