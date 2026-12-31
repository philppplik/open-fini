// Is this a small job? Then the assistant starts with few tools and short instructions (docs/vibe-studio.md ▸ "Small jobs").
// Pure. The rule is careful on purpose: only a short sentence that names one plain change, or a short question, is small.
// Whatever it does not know is large. And a wrong guess costs one request: `outgrown` ends the small job at the first sign.
//
//   isSmallJob(text) → boolean
//   aboutDocument(text) → boolean     it is about what is open, so the page or the comments may go along (tools/open-now.js)
//   outgrown(event, { listed, known }) → boolean      an event of the agent loop (ai/agent.js) says that more is needed
import { isBigJob } from "./completion.js";

/** Everything at once, taste, other languages, new works and other places: they look small and are not. */
const NOT_SMALL = new RegExp(
  [
    // many places
    "\\b(everywhere|throughout|across|all|every|each|always|others?|rest|pages|slides|both|various|several)\\b",
    "überall|\\b(alle[nrsm]?|jede[nrsm]?|sämtliche\\w*|andere[nrsm]?|übrige\\w*|restliche\\w*|beide[nrsm]?|mehrere\\w*|seiten|folien)\\b",
    // taste: what has to change is not said
    "\\b(nicer?|better|improve\\w*|polish\\w*|modern\\w*|beautiful|pretty|professional\\w*|clean(er)?|optimi[sz]e\\w*|fix(es)?|tidy|simplify|redesign\\w*|restyle\\w*|refactor\\w*|rework\\w*|review\\w*|check)\\b",
    "schöner|besser|verbesser|aufhübsch|professionell|optimier|überarbeit|aufräum|räum\\w* .*\\bauf\\b|vereinfach|umgestalt|umbau|prüf|korrigier|reparier|behebe?",
    // the words of a whole page, in another language or another style
    "\\b(translat\\w*|rewrite|rephrase|summari[sz]e|shorten|proofread)\\b|übersetz|umschreib|umformulier|zusammenfass|kürze",
    // something new, or something for another studio
    "\\b(create|build|design|generate|develop|write|draft|convert|turn .* into|export|publish|import)\\b",
    "erstell|gestalt|entwirf|entwerf|\\bbau(e|en)?\\b|generier|entwickl|schreib|verfass|umwandel|wandle|exportier|veröffentlich|importier",
    "\\b(app|website|landing ?page|presentation|slide ?deck|spreadsheet|video|animation|animate|3d|poster|flyer|brochure|dark mode|responsive|accessib\\w*)\\b|webseite|präsentation|tabelle|animier|broschüre|barrierefrei|dunkelmodus",
    "\\b(add|insert|make)\\b.*\\b(a|an|another|new|more)\\b.*\\b(page|section|gallery|form|blog|shop|menu|footer|header|chart|logo)\\b",
    "\\bfüge?\\b.*\\b(seite|abschnitt|bereich|galerie|formular|blog|shop|menü|fußzeile|kopfzeile|diagramm|logo)\\b",
    // one after another
    "\\b(then|afterwards|after that|as well as)\\b|\\b(dann|danach|anschließend|außerdem|sowie)\\b",
  ].join("|"),
  "iu",
);
const COLORS = "red|blue|green|yellow|orange|purple|pink|black|white|gr[ae]y|brown|teal|rot|blau|grün|gelb|lila|rosa|schwarz|weiß|grau|braun|türkis|#[0-9a-f]{3,8}";
const DEGREES = "bigger|larger|smaller|wider|narrower|taller|shorter|thicker|thinner|darker|lighter|brighter|bold|italic|größer|kleiner|breiter|schmaler|höher|niedriger|dicker|dünner|dunkler|heller|fett|kursiv";
/** One plain change, named. */
const PLAIN = new RegExp(
  `\\b(change|set|replace|rename|delete|remove|move|add|insert|align|center|centre|rotate|hide|show|undo|resolve|close)\\b|\\b(make|color|colour)\\b.*\\b(${COLORS}|${DEGREES})|(^|[^\\p{L}])(änder\\w*|setz\\w*|ersetz\\w*|benenn\\w*|lösch\\w*|entfern\\w*|verschieb\\w*|füge?|trage?|zentrier\\w*|dreh\\w*|richte|schließ\\w*)(?=$|[^\\p{L}])|(^|[^\\p{L}])(mach\\w*|färb\\w*).*(${COLORS}|${DEGREES})`,
  "iu",
);
const QUESTION = /^(what|which|where|how many|how (big|large|wide)|was|welche[rs]?|wo|wie viele|wie (groß|breit|hoch))\b[^?]*\?$/iu;
const MAX = 200;

export function isSmallJob(text) {
  const own = String(text || "").split("\n\n[Vibe context]\n")[0].trim();
  // words in quotation marks are the new text, not the job
  const s = own.replace(/"[^"]*"|“[^“”]*”|„[^„“”]*[“”]|«[^«»]*»/g, "“…”");
  if (!s || s.length > MAX || s.includes("\n") || isBigJob(s) || NOT_SMALL.test(s)) return false;
  // a comma before "as", "wie" or "und" only divides a sentence, which German asks for: it adds no second job
  const parts = s.replace(/,(?=\s*(and|as|so that|please|und|wie|dass|damit|wenn|was|bitte)\b)/gi, "");
  if ((parts.match(/,|;|\band\b|\bund\b/gi) || []).length > 2) return false;
  return PLAIN.test(s) || QUESTION.test(s);
}

/** Things a document has, or "make this blue": general knowledge, small talk and other places have none of them. */
const THING = /\b(page|site|headline|heading|title|text|paragraph|button|link|image|picture|logo|icon|box|shape|layer|circle|rectangle|line|frame|section|header|footer|menu|colou?r|font|background|border|spacing|margin|padding|comment|note|feedback|remark|thread|file|document|artboard|selection|element|card|column|row|star|arrow)s?\b|(?<!\p{L})(seiten?|überschrift\w*|titel|texte?s?|absatz|absätze|knopf|knöpfe|link|bild\w*|logo|symbol|kasten|kästchen|formen?|ebenen?|kreise?s?|rechtecke?s?|linien?|rahmen|abschnitt\w*|kopfzeile|fußzeile|menü|farben?|schrift\w*|hintergrund\w*|rand|abstand|abstände|kommentare?s?|anmerkung\w*|notiz\w*|hinweise?|datei\w*|dokument\w*|auswahl|elemente?s?|karten?|spalten?|zeilen?|stern\w*|pfeile?)(?!\p{L})/iu;
/** “make this one blue”: the words in this order in one line. Three searches, because one pattern with two gaps takes forever on a long line. */
const THIS = [
  [/\b(make|color|colour)\b/giu, /\b(it|this|that|these)\b/giu, new RegExp(`\\b(${COLORS}|${DEGREES})`, "giu")],
  [/(?<!\p{L})(mach\w*|färb\w*)\s+(es|das|dies\w*|ihn|sie)(?!\p{L})/giu, new RegExp(`(${COLORS}|${DEGREES})`, "giu")],
];
function inOrder(line, words) {
  let at = 0;
  return words.every((re) => {
    re.lastIndex = at;
    const m = re.exec(line);
    at = re.lastIndex;
    return !!m;
  });
}
export function aboutDocument(text) {
  const s = String(text || "").split("\n\n[Vibe context]\n")[0].replace(/"[^"]*"|“[^“”]*”|„[^„“”]*[“”]|«[^«»]*»/g, "“…”");
  return THING.test(s) || s.split("\n").some((line) => THIS.some((words) => inOrder(line, words)));
}

/** Tools that look for more: another tool, a skill. Whoever calls them has too little. */
const LOOKING = new Set(["find_tools", "call_tool", "use_skill"]);
const MANY_STEPS = 6;

export function outgrown(ev, { listed = () => true, known = () => true } = {}) {
  if (ev.type === "step") return ev.n > MANY_STEPS;
  if (ev.type === "tool_start") return LOOKING.has(ev.name) || !known(ev.name) || !listed(ev.name);
  return ev.type === "tool_end" && !!ev.isError;
}
