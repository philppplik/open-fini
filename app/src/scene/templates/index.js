// Scene Studio templates (docs/scene-studio.md ▸ Templates): the list, and how one is built. The list is small and
// loads with the library; the drawing code of a pack loads when one of its templates is used.
//
//   TEMPLATE_LIST [{ id, pack, category, name: [en, de], about: [en, de], dur, overlay?, formats? }]
//   await buildTemplate(id, { w, h, lang }) → composition (tracks, clips, controls) for scene/model.js ▸ comps
export const CATEGORIES = { opener: "Titles", type: "Moving type", brand: "Logos and end cards", promo: "Promos", data: "Numbers", short: "Short animations" };
const T = (id, pack, category, dur, name, about, more = {}) => ({ id, pack, category, dur, name, about, ...more });
export const TEMPLATE_LIST = [
  T("tiles", "openers", "opener", 6, ["Turning tiles", "Drehende Kacheln"], ["Geometric tiles turn in rhythm beside a large title", "Geometrische Kacheln drehen sich im Takt neben einem großen Titel"]),
  T("beat", "type", "type", 6.2, ["On the beat", "Im Takt"], ["Seven beats, one word each, every beat with its own move", "Sieben Takte mit je einem Wort, jeder mit eigener Bewegung"]),
  T("assemble", "brand", "brand", 5.5, ["Pieces become a mark", "Teile werden ein Zeichen"], ["Four pieces fly in and lock into a logo, then the name appears", "Vier Teile fliegen ein und werden zum Logo, dann erscheint der Name"]),
  T("growth", "data", "data", 8, ["The bars ride along", "Die Balken fahren mit"], ["Someone rides through the chart, and the bars grow behind the wheel", "Jemand radelt durch das Diagramm, und hinter dem Rad wachsen die Balken"]),
  T("nightboat", "shorts", "short", 14.6, ["Night boat", "Nachtboot"], ["A paper boat sails under the moon and meets a whale", "Ein Papierboot fährt unter dem Mond und trifft einen Wal"]),
  T("app", "promo", "promo", 11, ["App in three steps", "App in drei Schritten"], ["A drawn phone shows three screens while three claims pass", "Ein gezeichnetes Telefon zeigt drei Bildschirme zu drei Aussagen"]),
];
const PACKS = {
  openers: () => import("./openers.js").then((m) => m.openers),
  type: () => import("./type.js").then((m) => m.type),
  brand: () => import("./brand.js").then((m) => m.brand),
  data: () => import("./data.js").then((m) => m.data),
  shorts: () => import("./shorts.js").then((m) => m.shorts),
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
