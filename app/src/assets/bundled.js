// The icons that ship with OpenFini as an asset source, so the Assets panel is useful without a network: the Bootstrap
// Icons the interface uses (MIT, app/vendor/shoelace/assets/icons, THIRD_PARTY_NOTICES.md). Logos of other companies and
// marks that only make sense inside the interface are left out.
import { AssetError } from "./svg.js";
import { t } from "../i18n/index.js";

const PATH = "vendor/shoelace/assets/icons";

export const BUNDLED = `
  activity align-bottom align-center align-end align-middle align-start align-top arrow-clockwise
  arrow-counterclockwise arrow-down-up arrow-down arrow-left-right arrow-left arrow-repeat arrow-return-right
  arrow-right-circle-fill arrow-right arrow-up-short arrow-up arrows-angle-contract arrows-collapse arrows-expand
  arrows-vertical aspect-ratio bandaid-fill bandaid bar-chart bezier2 bookmark-plus bookmark-star bookmark
  border-bottom border-left border-right border-style border-top border-width border bounding-box-circles bounding-box
  box-arrow-in-down-left box-arrow-in-down-right box-arrow-in-down box-arrow-in-left box-arrow-in-right
  box-arrow-up-right box-arrow-up box braces brush bug calculator camera-reels camera card-image card-text chat-dots
  chat-left-text chat-quote chat check-circle-fill check-circle check-lg check-square check check2-circle check2
  chevron-double-left chevron-double-right chevron-down chevron-expand chevron-left chevron-right chevron-up
  circle-half circle clipboard-plus clipboard clock-history cloud-arrow-down cloud-download cloud code-slash
  code-square code collection columns-gap columns compass copy cpu crop crosshair cup currency-dollar cursor-fill
  cursor-text cursor dash diagram-2 diagram-3 diamond display distribute-horizontal distribute-vertical download
  droplet-half droplet easel easel2 envelope eraser exclamation-circle exclamation-octagon exclamation-triangle-fill
  exclamation-triangle exposure eye-slash eye eyedropper fast-forward feather file-earmark-arrow-down
  file-earmark-check file-earmark-code file-earmark-diff file-earmark-image file-earmark-music file-earmark-pdf
  file-earmark-play file-earmark-plus file-earmark-richtext file-earmark-ruled file-earmark-spreadsheet
  file-earmark-text file-earmark-x file-earmark-zip file-earmark file-zip file files filetype-svg film filter
  folder-plus folder-symlink folder folder2-open folder2 fonts forward gear geo globe globe2 graph-up grid-3x3-gap
  grid-3x3 grid hand-index-thumb hand-index hand-thumbs-down hand-thumbs-up hash heart hexagon highlighter highlights
  house-door-fill house-door image-alt image images indent info-circle-fill info-circle info journal-text justify
  kanban key keyboard laptop layer-backward layer-forward layers-half layers layout-sidebar-inset-reverse
  layout-sidebar-inset layout-sidebar-reverse layout-sidebar layout-split layout-text-window-reverse
  layout-text-window layout-three-columns lightbulb lightning-charge lightning line link-45deg link list-check
  list-nested list-ol list-ul list lock-fill lock magic magnet map mask megaphone memory mic moon mortarboard mouse
  music-note-beamed paint-bucket palette palette2 paperclip paragraph pause pc-display pc pen pencil-square pencil
  pentagon people percent person-badge person-check person-circle person phone-landscape phone pin-angle pin play-btn
  play-circle plus-lg plus-square-dotted plus-square plus printer puzzle question-circle question quote radar record
  repeat reply rulers safe save save2 scissors search send shadows share shield-check shield-lock shield shuffle
  signal signpost-split slash-circle sliders sliders2 square stack star-fill star stars sticky stop-fill stop
  stopwatch subscript sun sunrise sunset superscript symmetry-horizontal symmetry-vertical table tablet tag tags
  terminal-fill terminal text-center text-indent-left text-indent-right text-left text-paragraph text-right text-wrap
  three-dots tools translate trash trash3 tree triangle type-h1 type-h2 type-h3 type-italic type-strikethrough
  type-underline type universal-access unlock upload vector-pen volume-up wifi-off window-dock window-plus
  window-stack window wrench x-circle-fill x-circle x-lg x-octagon x zoom-in zoom-out
`.trim().split(/\s+/);

// other words for the same thing, in English and German: name part → words
const WORDS = {
  house: "home start haus startseite", person: "user account profile avatar mensch benutzer konto profil", people: "users group team personen gruppe",
  gear: "settings options cog einstellungen zahnrad", search: "find magnifier lupe suche suchen", heart: "love like favorite herz favorit",
  star: "favorite rating stern bewertung", envelope: "mail email message brief post nachricht", trash: "delete remove bin papierkorb löschen",
  pencil: "edit write stift bearbeiten schreiben", image: "picture photo bild foto", camera: "photo kamera foto", film: "movie video",
  clock: "time uhr zeit", lock: "secure password schloss sicher passwort", unlock: "open schloss offen", phone: "mobile smartphone handy telefon",
  laptop: "computer notebook", display: "screen monitor desktop bildschirm", printer: "print drucker drucken", cloud: "wolke",
  sun: "light day weather sonne wetter", moon: "night dark mond nacht", lightning: "flash energy power blitz strom",
  droplet: "water drop tropfen wasser", tree: "nature plant baum natur", globe: "world web internet earth welt erde", map: "karte ort",
  compass: "navigation kompass", pin: "location marker place ort stecknadel", folder: "directory ordner", file: "document page datei dokument",
  bookmark: "save lesezeichen", download: "save herunterladen", upload: "hochladen", share: "teilen", send: "submit paper plane senden abschicken",
  link: "url chain kette verknüpfung", check: "ok done yes tick haken fertig ja", x: "close cancel no schließen abbrechen nein kreuz",
  plus: "add new hinzufügen neu", dash: "minus remove", exclamation: "warning alert error warnung achtung fehler", question: "help hilfe frage",
  info: "information about hinweis", eye: "view show visible auge sehen anzeigen", hand: "finger daumen",
  chat: "message comment talk nachricht kommentar gespräch", bug: "error insect fehler käfer", tools: "repair wrench werkzeug reparatur",
  wrench: "tool repair schraubenschlüssel werkzeug", scissors: "cut schere schneiden", brush: "paint pinsel malen", palette: "color farbe farben",
  cup: "coffee tea kaffee tasse", tag: "label price etikett preis", currency: "money dollar geld", graph: "chart statistics diagramm statistik",
  bar: "chart diagramm", mic: "microphone record voice mikrofon", volume: "sound speaker ton lautsprecher", music: "sound note musik",
  play: "start video abspielen", pause: "stop", mortarboard: "education school study bildung schule", lightbulb: "idea tip idee glühbirne",
  shield: "security protection schild schutz sicherheit", key: "password access schlüssel zugang", megaphone: "announcement marketing ansage werbung",
  puzzle: "plugin extension erweiterung", hexagon: "shape sechseck", triangle: "shape dreieck", circle: "shape kreis", square: "shape quadrat",
  arrow: "pfeil", chevron: "arrow pfeil", list: "menu liste", grid: "raster", bandaid: "health medical pflaster gesundheit",
  feather: "light write feder", keyboard: "type tastatur", mouse: "computer maus", table: "tabelle", clipboard: "zwischenablage",
  box: "package paket kiste", layers: "ebenen", filter: "trichter", sliders: "settings regler",
};

const SYNONYMS = new Map(Object.entries(WORDS));
const wordsOf = (name) => [...name.split("-"), ...name.split("-").flatMap((p) => (SYNONYMS.get(p) || "").split(" "))].filter(Boolean);

/** Best matches first: the name itself, then a word that starts with the search, then any part. */
export function searchNames(query, names = BUNDLED) {
  const terms = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (!terms.length) return names;
  const scored = [];
  for (const name of names) {
    const words = wordsOf(name);
    let score = name === terms.join("-") ? 100 : 0;
    for (const q of terms) {
      const best = Math.max(...words.map((w, i) => (w === q ? 10 : w.startsWith(q) ? 5 : q.length > 2 && w.includes(q) ? 2 : 0) - i * 0.1));
      if (best <= 0) {
        score = 0;
        break;
      }
      score += best;
    }
    if (score > 0) scored.push([score - name.length / 100, name]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

export function bundledSource({ load = readIcon } = {}) {
  const known = new Set(BUNDLED);
  const item = (name) => ({ ref: name, credit: { name, set: "Bootstrap Icons", author: "The Bootstrap Authors", license: "MIT", licenseUrl: "https://github.com/twbs/icons/blob/main/LICENSE", url: "https://icons.getbootstrap.com/" } });
  return {
    id: "openfini",
    get name() {
      return t("Included with OpenFini");
    },
    online: false,
    get terms() {
      return { summary: t("The Bootstrap Icons that ship with OpenFini. They work without a connection."), url: "https://icons.getbootstrap.com/" };
    },
    async search({ query, limit }) {
      const names = searchNames(query);
      return { items: names.slice(0, limit).map(item), more: names.length > limit };
    },
    find: async (ref) => (known.has(ref) ? item(ref) : null),
    async load({ ref }, { signal } = {}) {
      if (!known.has(ref)) throw new AssetError(t("The icon “{name}” is not included.", { name: String(ref).slice(0, 80) }), "not-found");
      return { svg: await load(ref, signal), mono: true };
    },
  };
}

async function readIcon(name, signal) {
  const res = await fetch(`${PATH}/${name}.svg`, { signal });
  if (!res.ok) throw new AssetError(t("The icon “{name}” could not be loaded.", { name }), "not-found");
  return res.text();
}
