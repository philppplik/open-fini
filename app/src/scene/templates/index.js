// Scene Studio templates (docs/scene-studio.md ▸ Templates): the list, and how one is built. The list is small and
// loads with the library; the drawing code of a pack loads when one of its templates is used.
//
//   TEMPLATE_LIST [{ id, pack, category, name: [en, de], about: [en, de], dur, overlay?, formats? }]
//   ASSET_LIST     single parts of the templates, the same entries plus size: [w, h] (at 1080 lines)
//   await buildTemplate(id, { w, h, lang }) → composition (tracks, clips, controls) for scene/model.js ▸ comps
export const CATEGORIES = { opener: "Titles", type: "Moving type", lower: "Lower thirds and overlays", brand: "Logos and end cards", promo: "Promos", data: "Numbers", explain: "Explainers", short: "Short animations", loop: "Backgrounds and music" };
const T = (id, pack, category, dur, name, about, more = {}) => ({ id, pack, category, dur, name, about, ...more });
export const TEMPLATE_LIST = [
  T("papercut", "paper", "opener", 7, ["Cut paper", "Papierschnitt"], ["Sheets with cut-out holes open into the deep, fish pass behind them", "Blätter mit Ausschnitten öffnen sich in die Tiefe, dahinter ziehen Fische"], { for: ["video"], words: "papier meer ozean titel intro opener" }),
  T("seed", "paper", "short", 11.5, ["The seed", "Der Samen"], ["Rain, roots, leaves, a flower and a visitor", "Regen, Wurzeln, Blätter, eine Blüte und ein Besucher"], { for: ["video", "teach"], words: "pflanze wachsen natur geschichte plant nature" }),
  T("oneline", "line", "opener", 10, ["One line", "Eine Linie"], ["A single line draws a whole trip, the camera follows the pen", "Eine einzige Linie zeichnet eine ganze Reise, die Kamera folgt dem Stift"], { for: ["video"], words: "reise urlaub zeichnung intro travel holiday drawing" }),
  T("cat", "shorts", "short", 11.5, ["Cat at the window", "Katze am Fenster"], ["Rain, a cat on the sill, and a short visit", "Regen, eine Katze auf der Fensterbank und ein kurzer Besuch"], { for: ["video"], words: "tier haustier geschichte pet cartoon" }),
  T("train", "shorts", "short", 11, ["Into the night", "In die Nacht"], ["A small train rides from the afternoon into the night, its windows light up", "Ein kleiner Zug fährt vom Nachmittag in die Nacht, seine Fenster gehen an"], { for: ["video"], words: "eisenbahn reise zug nacht travel railway" }),
  T("board", "light", "type", 6, ["Departure board", "Abfahrtstafel"], ["Flaps rush through the alphabet until your words stand", "Klappen rattern durchs Alphabet, bis deine Wörter stehen"], { still: 4.5, for: ["video"], words: "flughafen bahnhof anzeigetafel airport station flip" }),
  T("light", "light", "opener", 7, ["Slow light", "Langsames Licht"], ["Colored light drifts behind ribbed glass, thin letters come up out of it", "Farbiges Licht zieht hinter geripptem Glas, dünne Buchstaben tauchen daraus auf"], { for: ["video"], words: "ruhig elegant glas titel intro calm" }),
  T("vinyl", "light", "loop", 10, ["The record", "Die Schallplatte"], ["A record with your cover turns, bars move at 120 beats a minute", "Eine Platte mit deinem Cover dreht sich, Balken schlagen mit 120 Schlägen pro Minute"], { for: ["music", "video"], words: "musik platte song veröffentlichung release audio" }),
  T("event", "stage", "promo", 7, ["Summer party", "Sommerfest"], ["A poster that comes alive: sun, large date, three facts", "Ein Plakat, das lebendig wird: Sonne, großes Datum, drei Angaben"], { for: ["video", "promote"], words: "einladung party grillen fest termin invitation" }),
  T("rows", "stage", "type", 6, ["Rows of words", "Wortreihen"], ["Huge words run against each other, a band closes over them", "Riesige Wörter laufen gegeneinander, ein Band legt sich darüber"], { for: ["video", "promote"], words: "werbung konzert tickets text bewegt concert ad" }),
  T("tiles", "openers", "opener", 6, ["Turning tiles", "Drehende Kacheln"], ["Geometric tiles turn in rhythm beside a large title", "Geometrische Kacheln drehen sich im Takt neben einem großen Titel"], { for: ["video"], words: "muster geometrie intro bauhaus pattern" }),
  T("beat", "type", "type", 6.2, ["On the beat", "Im Takt"], ["Seven beats, one word each, every beat with its own move", "Sieben Takte mit je einem Wort, jeder mit eigener Bewegung"], { for: ["video"], words: "musik rhythmus wörter kinetic text" }),
  T("assemble", "brand", "brand", 5.5, ["Pieces become a mark", "Teile werden ein Zeichen"], ["Four pieces fly in and lock into a logo, then the name appears", "Vier Teile fliegen ein und werden zum Logo, dann erscheint der Name"], { for: ["video", "brand"], words: "logo intro marke firma company" }),
  T("growth", "data", "data", 8, ["The bars ride along", "Die Balken fahren mit"], ["Someone rides through the chart, and the bars grow behind the wheel", "Jemand radelt durch das Diagramm, und hinter dem Rad wachsen die Balken"], { for: ["video", "money", "teach"], words: "zahlen statistik umsatz diagramm chart revenue" }),
  T("nightboat", "shorts", "short", 14.6, ["Night boat", "Nachtboot"], ["A paper boat sails under the moon and meets a whale", "Ein Papierboot fährt unter dem Mond und trifft einen Wal"], { for: ["video"], words: "meer mond geschichte schlaflied sea moon story" }),
  T("app", "promo", "promo", 11, ["App in three steps", "App in drei Schritten"], ["A drawn phone shows three screens while three claims pass", "Ein gezeichnetes Telefon zeigt drei Bildschirme zu drei Aussagen"], { for: ["video", "promote", "apps"], words: "werbung handy vorstellung phone demo" }),
  T("route", "line", "explain", 7, ["The route", "Die Strecke"], ["A dotted way crosses a city map from pin to pin", "Ein gepunkteter Weg führt über einen Stadtplan von Nadel zu Nadel"], { for: ["video", "teach"], words: "karte weg anfahrt reise map directions travel" }),
  T("neon", "line", "brand", 6, ["Neon sign", "Leuchtreklame"], ["A tube traces its frame on a brick wall, then the name flickers on", "Eine Röhre zeichnet ihren Rahmen auf die Ziegelwand, dann flackert der Name auf"], { for: ["video", "brand"], words: "logo schild bar nacht sign night" }),
  T("explain", "talk", "explain", 11, ["Two people, one plan", "Zwei Menschen, ein Plan"], ["A knot of thoughts, a good question, and three steps", "Ein Knoten im Kopf, eine gute Frage und drei Schritte"], { for: ["video", "teach"], words: "erklärvideo lernen beratung explainer learning" }),
  T("chat", "talk", "short", 8.6, ["A little chat", "Ein kleiner Chat"], ["Six messages with typing dots, left and right in turn", "Sechs Nachrichten mit Tipp-Punkten, links und rechts im Wechsel"], { for: ["video"], words: "nachrichten messenger unterhaltung messages text" }),
  T("quote", "talk", "type", 10, ["A quiet quotation", "Ein stilles Zitat"], ["Words light up at reading pace while light wanders over the wall", "Wörter leuchten im Lesetempo auf, während Licht über die Wand wandert"], { for: ["video"], words: "spruch zitat text saying" }),
  T("slab", "lower", "lower", 5, ["Lower third: two slabs", "Bauchbinde: zwei Flächen"], ["Name and role on two slabs that open from one edge", "Name und Rolle auf zwei Flächen, die sich von einer Kante öffnen"], { overlay: true, for: ["video"], words: "name einblendung interview titel caption" }),
  T("hairline", "lower", "lower", 5, ["Lower third: thin line", "Bauchbinde: feine Linie"], ["The words slide out from behind a line", "Die Wörter gleiten hinter einer Linie hervor"], { overlay: true, for: ["video"], words: "name einblendung interview titel caption" }),
  T("card", "lower", "lower", 5, ["Lower third: card", "Bauchbinde: Karte"], ["A circle with a picture unfolds into a card", "Ein Kreis mit Bild klappt zur Karte auf"], { overlay: true, for: ["video"], words: "name einblendung foto interview caption" }),
  T("ticker", "lower", "lower", 10, ["News band", "Nachrichtenband"], ["A label and a text that runs through", "Ein Etikett und ein durchlaufender Text"], { overlay: true, for: ["video"], words: "laufschrift nachrichten news crawl" }),
  T("callout", "lower", "lower", 5, ["Callout", "Hinweis"], ["Points at a place in the picture; the place is set in percent", "Zeigt auf eine Stelle im Bild, die Stelle wird in Prozent gesetzt"], { overlay: true, for: ["video", "teach"], words: "pfeil markierung erklären arrow label" }),
  T("spoken", "lower", "lower", 6, ["Spoken words", "Gesprochene Wörter"], ["Large captions that jump in word by word", "Große Untertitel, die Wort für Wort hereinspringen"], { overlay: true, for: ["video"], words: "untertitel captions subtitles reel shorts" }),
  T("follow", "lower", "lower", 5, ["Follow button", "Folgen-Knopf"], ["The pointer comes, clicks, and the button answers", "Der Zeiger kommt, klickt, und der Knopf antwortet"], { overlay: true, for: ["video", "promote"], words: "abonnieren youtube instagram subscribe like" }),
  T("progress", "lower", "lower", 8, ["Chapters", "Kapitel"], ["A line runs through four chapters as long as the clip lasts", "Eine Linie läuft durch vier Kapitel, so lange der Clip dauert"], { overlay: true, for: ["video", "teach"], words: "fortschritt abschnitte balken chapters bar" }),
  T("countdown", "lower", "opener", 6.2, ["Film leader", "Filmvorspann"], ["Five to one like in the old cinema, then your word", "Von fünf bis eins wie im alten Kino, dann dein Wort"], { for: ["video"], words: "zählen kino retro film start timer" }),
  T("dots", "light", "loop", 4, ["Breathing dots", "Atmende Punkte"], ["Rings run through a field of dots; the end meets the start", "Ringe laufen durch ein Feld aus Punkten, das Ende trifft den Anfang"], { for: ["video", "music"], words: "hintergrund schleife loop background" }),
  T("product", "stage", "promo", 8.5, ["One product, three claims", "Ein Produkt, drei Aussagen"], ["Your cut-out picture hops from claim to claim, the price sticks on at the end", "Dein freigestelltes Bild hüpft von Aussage zu Aussage, am Ende klebt der Preis"], { for: ["video", "promote"], words: "werbung angebot preis verkaufen ad sale shop" }),
  T("ending", "stage", "brand", 10, ["The curtain falls", "Der Vorhang fällt"], ["A theater curtain closes, your thanks take the spotlight, two pictures come down on ropes", "Ein Theatervorhang schließt sich, dein Dank steht im Licht, zwei Bilder kommen an Seilen herab"], { for: ["video"], words: "ende danke theater outro thanks" }),
  T("credits", "stage", "brand", 14, ["Credits", "Abspann"], ["Jobs and names roll by at reading speed", "Aufgaben und Namen rollen im Lesetempo vorbei"], { for: ["video"], words: "ende namen film kino outro names" }),
];
// Single assets: parts of the templates with their own frame size (at 1080 lines) and no background.
const A = (id, category, dur, size, name, about, more = {}) => ({ id: `a-${id}`, pack: "parts", category, dur, size, name, about, overlay: true, asset: true, ...more });
export const ASSET_CATEGORIES = { figure: "Figures and things", mark: "Marks and highlights", block: "Numbers and building blocks" };
export const ASSET_LIST = [
  A("person", "figure", 5, [560, 860], ["Person waving", "Mensch, der winkt"], ["Colors of hair, skin and clothes can be set", "Farben für Haare, Haut und Kleidung einstellbar"]),
  A("rider", "figure", 5, [680, 640], ["Cyclist", "Auf dem Rad"], ["Rides on the spot; move the clip to let it ride", "Fährt auf der Stelle, durch Bewegen des Clips fährt das Rad los"]),
  A("whale", "figure", 6, [960, 560], ["Whale", "Wal"], ["Floats, blows and blinks", "Schwebt, bläst und blinzelt"]),
  A("boat", "figure", 5, [620, 480], ["Paper boat", "Papierboot"], ["Rocks on the water with a lantern", "Schaukelt mit einer Laterne auf dem Wasser"]),
  A("bee", "figure", 4, [360, 320], ["Bee", "Biene"], ["Hums on the spot, without a seam", "Summt auf der Stelle, ohne Naht"]),
  A("flower", "figure", 5, [460, 760], ["Flower", "Blume"], ["Grows, opens and nods", "Wächst, öffnet sich und nickt"]),
  A("cloud", "figure", 5.6, [560, 420], ["Cloud", "Wolke"], ["With or without rain", "Mit oder ohne Regen"]),
  A("sun", "figure", 6, [480, 480], ["Sun", "Sonne"], ["Its rays turn without a seam", "Ihre Strahlen drehen sich ohne Naht"]),
  A("moon", "figure", 6, [480, 480], ["Moon", "Mond"], ["A crescent with three stars", "Eine Sichel mit drei Sternen"]),
  A("sea", "figure", 6, [1920, 360], ["Waves", "Wellen"], ["A strip of sea without a seam", "Ein Streifen Meer ohne Naht"]),
  A("phone", "figure", 6, [560, 960], ["Phone", "Telefon"], ["With a place for your picture or video", "Mit Platz für dein Bild oder Video"]),
  A("record", "figure", 5.4, [700, 700], ["Record", "Schallplatte"], ["Turns with your cover, without a seam", "Dreht sich mit deinem Cover, ohne Naht"]),
  A("arrow", "mark", 4, [560, 340], ["Drawn arrow", "Gezeichneter Pfeil"], ["Draws itself with a loop", "Zeichnet sich selbst mit einer Schleife"]),
  A("circle", "mark", 4, [640, 390], ["Drawn ring", "Gezeichneter Kreis"], ["Goes around what matters", "Umkreist, worauf es ankommt"]),
  A("underline", "mark", 4, [640, 110], ["Marker line", "Unterstrich"], ["Two strokes under your words", "Zwei Striche unter deinen Worten"]),
  A("bubble", "mark", 4, [820, 340], ["Speech bubble", "Sprechblase"], ["Fits around its words", "Passt sich ihrem Text an"]),
  A("sticker", "mark", 5, [420, 420], ["Sticker", "Aufkleber"], ["A round one with one or two short lines", "Rund, mit ein oder zwei kurzen Zeilen"]),
  A("burst", "mark", 1, [560, 560], ["Burst", "Strahlenkranz"], ["For a click, a hit or a surprise", "Für einen Klick, einen Treffer oder eine Überraschung"], { still: 0.24 }),
  A("confetti", "mark", 4.8, [1920, 1080], ["Confetti", "Konfetti"], ["Paper falls through the picture once", "Papier fällt einmal durchs Bild"], { still: 1.7 }),
  A("check", "mark", 3, [360, 360], ["Check mark", "Haken"], ["Done, in a circle", "Erledigt, in einem Kreis"]),
  A("click", "mark", 3, [420, 420], ["Mouse click", "Mausklick"], ["The pointer comes, clicks and leaves", "Der Zeiger kommt, klickt und geht"], { still: 1.18 }),
  A("pin", "mark", 4, [460, 460], ["Map pin", "Kartennadel"], ["Lands with a name", "Landet mit einem Namen"]),
  A("counter", "block", 5, [900, 420], ["Counter", "Zähler"], ["Counts to your number", "Zählt bis zu deiner Zahl"]),
  A("ring", "block", 5, [480, 480], ["Percent ring", "Prozentring"], ["One share with its number", "Ein Anteil mit seiner Zahl"]),
  A("chart", "block", 5, [1100, 620], ["Chart", "Diagramm"], ["Columns, bars, line, area or ring from your values", "Säulen, Balken, Linie, Fläche oder Ring aus deinen Werten"]),
  A("levels", "block", 4, [900, 260], ["Sound bars", "Klangbalken"], ["A drawn rhythm at 120 beats a minute, without a seam", "Ein gezeichneter Rhythmus mit 120 Schlägen pro Minute, ohne Naht"]),
  A("tiles", "block", 5, [960, 960], ["Tile pattern", "Kachelmuster"], ["Sixteen tiles open and turn", "Sechzehn Kacheln öffnen und drehen sich"]),
];
const PACKS = {
  parts: () => import("./parts.js").then((m) => m.parts),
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
  const info = TEMPLATE_LIST.find((t) => t.id === id) || ASSET_LIST.find((t) => t.id === id);
  if (!info) throw new Error(`There is no template “${id}”. Templates: ${TEMPLATE_LIST.map((t) => t.id).join(", ")}. Assets: ${ASSET_LIST.map((t) => t.id).join(", ")}.`);
  const [{ stage }, pack] = await Promise.all([import("./kit.js"), PACKS[info.pack]()]);
  const def = pack[id];
  const u = Math.min(w, h) / 1080;
  const size = info.size ? { w: Math.round(info.size[0] * u), h: Math.round(info.size[1] * u), u } : { w, h };
  const S = stage({ id, name: info.name[lang === "de" ? 1 : 0], ...size, lang: lang === "de" ? "de" : "en", dur: def.dur, stretch: def.stretch });
  def.build(S);
  return S.done();
}
