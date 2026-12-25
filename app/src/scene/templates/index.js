// Scene Studio templates (docs/scene-studio.md ▸ Templates): the list, and how one is built. The list is small and
// loads with the library; the drawing code of a pack loads when one of its templates is used.
//
//   TEMPLATE_LIST [{ id, pack, category, name: [en, de], about: [en, de], dur, overlay?, formats? }]
//   await buildTemplate(id, { w, h, lang }) → composition (tracks, clips, controls) for scene/model.js ▸ comps
export const CATEGORIES = { opener: "Titles", type: "Moving type", lower: "Lower thirds and overlays", brand: "Logos and end cards", promo: "Promos", data: "Numbers", explain: "Explainers", short: "Short animations", loop: "Backgrounds and music" };
const T = (id, pack, category, dur, name, about, more = {}) => ({ id, pack, category, dur, name, about, ...more });
export const TEMPLATE_LIST = [
  T("tiles", "openers", "opener", 6, ["Turning tiles", "Drehende Kacheln"], ["Geometric tiles turn in rhythm beside a large title", "Geometrische Kacheln drehen sich im Takt neben einem großen Titel"]),
  T("beat", "type", "type", 6.2, ["On the beat", "Im Takt"], ["Seven beats, one word each, every beat with its own move", "Sieben Takte mit je einem Wort, jeder mit eigener Bewegung"]),
  T("assemble", "brand", "brand", 5.5, ["Pieces become a mark", "Teile werden ein Zeichen"], ["Four pieces fly in and lock into a logo, then the name appears", "Vier Teile fliegen ein und werden zum Logo, dann erscheint der Name"]),
  T("growth", "data", "data", 8, ["The bars ride along", "Die Balken fahren mit"], ["Someone rides through the chart, and the bars grow behind the wheel", "Jemand radelt durch das Diagramm, und hinter dem Rad wachsen die Balken"]),
  T("nightboat", "shorts", "short", 14.6, ["Night boat", "Nachtboot"], ["A paper boat sails under the moon and meets a whale", "Ein Papierboot fährt unter dem Mond und trifft einen Wal"]),
  T("app", "promo", "promo", 11, ["App in three steps", "App in drei Schritten"], ["A drawn phone shows three screens while three claims pass", "Ein gezeichnetes Telefon zeigt drei Bildschirme zu drei Aussagen"]),
  T("papercut", "paper", "opener", 7, ["Cut paper", "Papierschnitt"], ["Sheets with cut-out holes open into the deep, fish pass behind them", "Blätter mit Ausschnitten öffnen sich in die Tiefe, dahinter ziehen Fische"]),
  T("seed", "paper", "short", 11.5, ["The seed", "Der Samen"], ["Rain, roots, leaves, a flower and a visitor", "Regen, Wurzeln, Blätter, eine Blüte und ein Besucher"]),
  T("oneline", "line", "opener", 10, ["One line", "Eine Linie"], ["A single line draws a whole trip, the camera follows the pen", "Eine einzige Linie zeichnet eine ganze Reise, die Kamera folgt dem Stift"]),
  T("route", "line", "explain", 7, ["The route", "Die Strecke"], ["A dotted way crosses a city map from pin to pin", "Ein gepunkteter Weg führt über einen Stadtplan von Nadel zu Nadel"]),
  T("neon", "line", "brand", 6, ["Neon sign", "Leuchtreklame"], ["A tube traces its frame on a brick wall, then the name flickers on", "Eine Röhre zeichnet ihren Rahmen auf die Ziegelwand, dann flackert der Name auf"]),
  T("explain", "talk", "explain", 11, ["Two people, one plan", "Zwei Menschen, ein Plan"], ["A knot of thoughts, a good question, and three steps", "Ein Knoten im Kopf, eine gute Frage und drei Schritte"]),
  T("chat", "talk", "short", 8.6, ["A little chat", "Ein kleiner Chat"], ["Six messages with typing dots, left and right in turn", "Sechs Nachrichten mit Tipp-Punkten, links und rechts im Wechsel"]),
  T("terminal", "talk", "promo", 9, ["In the terminal", "Im Terminal"], ["A window types two commands and ticks off the answers", "Ein Fenster tippt zwei Befehle und hakt die Antworten ab"]),
  T("quote", "talk", "type", 9, ["A quiet quotation", "Ein stilles Zitat"], ["Words light up at reading pace while light wanders over the wall", "Wörter leuchten im Lesetempo auf, während Licht über die Wand wandert"]),
  T("slab", "lower", "lower", 5, ["Lower third: two slabs", "Bauchbinde: zwei Flächen"], ["Name and role on two slabs that open from one edge", "Name und Rolle auf zwei Flächen, die sich von einer Kante öffnen"], { overlay: true }),
  T("hairline", "lower", "lower", 5, ["Lower third: thin line", "Bauchbinde: feine Linie"], ["The words slide out from behind a line", "Die Wörter gleiten hinter einer Linie hervor"], { overlay: true }),
  T("card", "lower", "lower", 5, ["Lower third: card", "Bauchbinde: Karte"], ["A circle with a picture unfolds into a card", "Ein Kreis mit Bild klappt zur Karte auf"], { overlay: true }),
  T("ticker", "lower", "lower", 10, ["News band", "Nachrichtenband"], ["A label and a text that runs through", "Ein Etikett und ein durchlaufender Text"], { overlay: true }),
  T("callout", "lower", "lower", 5, ["Callout", "Hinweis"], ["Points at a place in the picture; the place is set in percent", "Zeigt auf eine Stelle im Bild, die Stelle wird in Prozent gesetzt"], { overlay: true }),
  T("spoken", "lower", "lower", 6, ["Spoken words", "Gesprochene Wörter"], ["Large captions that jump in word by word", "Große Untertitel, die Wort für Wort hereinspringen"], { overlay: true }),
  T("follow", "lower", "lower", 5, ["Follow button", "Folgen-Knopf"], ["The pointer comes, clicks, and the button answers", "Der Zeiger kommt, klickt, und der Knopf antwortet"], { overlay: true }),
  T("progress", "lower", "lower", 8, ["Chapters", "Kapitel"], ["A line runs through four chapters as long as the clip lasts", "Eine Linie läuft durch vier Kapitel, so lange der Clip dauert"], { overlay: true }),
  T("countdown", "lower", "opener", 6.2, ["Film leader", "Filmvorspann"], ["Five to one like in the old cinema, then your word", "Von fünf bis eins wie im alten Kino, dann dein Wort"]),
  T("light", "light", "opener", 7, ["Slow light", "Langsames Licht"], ["Colored light drifts behind ribbed glass, thin letters come up out of it", "Farbiges Licht zieht hinter geripptem Glas, dünne Buchstaben tauchen daraus auf"]),
  T("board", "light", "type", 6, ["Departure board", "Abfahrtstafel"], ["Flaps rush through the alphabet until your words stand", "Klappen rattern durchs Alphabet, bis deine Wörter stehen"], { still: 4.5 }),
  T("vinyl", "light", "loop", 10, ["The record", "Die Schallplatte"], ["A record with your cover turns, bars move at 120 beats a minute", "Eine Platte mit deinem Cover dreht sich, Balken schlagen mit 120 Schlägen pro Minute"]),
  T("dunes", "light", "loop", 8, ["Dunes", "Dünen"], ["Layers of hills pass by; the end meets the start", "Hügel ziehen in Schichten vorbei, das Ende trifft den Anfang"]),
  T("dots", "light", "loop", 4, ["Breathing dots", "Atmende Punkte"], ["Rings run through a field of dots; the end meets the start", "Ringe laufen durch ein Feld aus Punkten, das Ende trifft den Anfang"]),
  T("event", "stage", "promo", 7, ["Summer party", "Sommerfest"], ["A poster that comes alive: sun, large date, three facts", "Ein Plakat, das lebendig wird: Sonne, großes Datum, drei Angaben"]),
  T("product", "stage", "promo", 8.5, ["One product, three claims", "Ein Produkt, drei Aussagen"], ["Your cut-out picture hops from claim to claim, the price sticks on at the end", "Dein freigestelltes Bild hüpft von Aussage zu Aussage, am Ende klebt der Preis"]),
  T("rows", "stage", "type", 6, ["Rows of words", "Wortreihen"], ["Huge words run against each other, a band closes over them", "Riesige Wörter laufen gegeneinander, ein Band legt sich darüber"]),
  T("share", "stage", "data", 6, ["Four rings", "Vier Ringe"], ["Four shares fill up in rings and count along", "Vier Anteile füllen sich in Ringen und zählen mit"]),
  T("years", "stage", "data", 11, ["Along the years", "Durch die Jahre"], ["The camera drives along a line from year to year", "Die Kamera fährt an einer Linie von Jahr zu Jahr"]),
  T("ending", "stage", "brand", 10, ["End card with two videos", "Abspannkarte mit zwei Videos"], ["Thanks, and two places for what comes next", "Ein Dank und zwei Plätze für das, was als Nächstes kommt"]),
  T("credits", "stage", "brand", 14, ["Credits", "Abspann"], ["Jobs and names roll by at reading speed", "Aufgaben und Namen rollen im Lesetempo vorbei"]),
  T("cat", "shorts", "short", 11.5, ["Cat at the window", "Katze am Fenster"], ["Rain, a cat on the sill, and a short visit", "Regen, eine Katze auf der Fensterbank und ein kurzer Besuch"]),
  T("train", "shorts", "short", 11, ["Into the night", "In die Nacht"], ["A small train rides from the afternoon into the night, its windows light up", "Ein kleiner Zug fährt vom Nachmittag in die Nacht, seine Fenster gehen an"]),
];
const PACKS = {
  openers: () => import("./openers.js").then((m) => m.openers),
  type: () => import("./type.js").then((m) => m.type),
  brand: () => import("./brand.js").then((m) => m.brand),
  data: () => import("./data.js").then((m) => m.data),
  shorts: () => import("./shorts.js").then((m) => m.shorts),
  paper: () => import("./paper.js").then((m) => m.paper),
  line: () => import("./line.js").then((m) => m.line),
  talk: () => import("./talk.js").then((m) => m.talk),
  lower: () => import("./lower.js").then((m) => m.lower),
  light: () => import("./light.js").then((m) => m.lights),
  stage: () => import("./stage.js").then((m) => m.stages),
  promo: () => import("./promo.js").then((m) => m.promo),
};

export async function buildTemplate(id, { w = 1920, h = 1080, lang = "en" } = {}) {
  const info = TEMPLATE_LIST.find((t) => t.id === id);
  if (!info) throw new Error(`There is no template “${id}”. Templates: ${TEMPLATE_LIST.map((t) => t.id).join(", ")}.`);
  const [{ stage }, pack] = await Promise.all([import("./kit.js"), PACKS[info.pack]()]);
  const def = pack[id];
  const S = stage({ id, name: info.name[lang === "de" ? 1 : 0], w, h, lang: lang === "de" ? "de" : "en", dur: def.dur, stretch: def.stretch });
  def.build(S);
  return S.done();
}
