// Did the answer claim a change that never happened? Small models say "I've added the total" without a single call. Pure;
// used by completion.js (one check goes back) and by the end card ("Nothing was changed"). English and German.
//
//   effectOf(tool, name) → "effect" | ""       a call that can leave something behind: a document, a file, a setting, an agent
//   claimsChange(request, answer)              the answer says that something was changed, and the request was no question
//   asksForChange(request)                     the request clearly wants something in the document changed
//   unchanged({ request, answer, tried })      the calm line under the answer. When in doubt: false
//
// Every rule leans to silence. A missing line costs little; a wrong one makes people doubt work that is there.

const word = (list, flags = "iu") => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, flags);

// marked as read-only because they need no permission, but they do something
const ACTS = /^(spawn_agent|wait_agent|work_task|cancel_agent|blackboard|propose_plan|checkpoint|run_code|run_doctor|preview_interact|start_tour|check_app|[a-z]+(_[a-z]+)*_export|export_\w+)$/;
// not read-only, but they only look at another place, or talk
const MOVES = /^(ask_user|set_studio|select_layers|select_element|show_page)$/;

/** An unknown name counts too: it was at least tried, and the answer may report that it failed. */
export const effectOf = (tool, name) => (tool ? (tool.readOnly ? ACTS.test(name) : !MOVES.test(name)) : true) ? "effect" : "";

const own = (request) => String(request || "").split("\n\n[Vibe context]\n")[0].trim();

const QUESTION = /^\W*(how|what|why|which|who|whose|where|when|is|are|was|were|does|do you|did|should|shall|may i|can i|could i|have you|wie|was|warum|wieso|weshalb|welche[rsnm]?|wer|wem|wessen|wo|woher|wohin|wann|womit|ist|sind|war|waren|gibt es|hast|habt|soll|sollte|darf|kann ich|könnte ich|thanks|thank you|danke|hi|hello|hey|hallo)(?![\p{L}])/iu;
const TALK = word("explain|tell me|show me how|describe|suggest\\w*|propose|recommend\\w*|review|critique|analy[sz]e|check|compare|summari[sz]e|translate|write|draft|brainstorm|ideas?|options|poem|slogans?|names|story|e-?mail|caption|erklär\\w*|sag mir|erzähl\\w*|zeig mir,? wie|beschreib\\w*|schlag\\w*|vorschl\\p{L}*|empfiehl|empfehl\\w*|bewerte\\w*|analysier\\w*|prüf\\w*|vergleich\\w*|fass\\w*|zusammenfass\\w*|übersetz\\w*|schreib\\w*|formulier\\w*|entwirf|ideen?|gedicht|namen|geschichte|optionen");
const LEAVE = /(do not|don['’]?t|without) (change|chang|touch|edit)|nothing yet|(nichts|nicht) (ändern|verändern|anfassen)|(ändere|verändere) (noch )?nichts|ohne [^.!?]{0,40}zu (ändern|verändern)/iu;
const PASTED = word("(this|the following|my|following) (text|sentence|paragraph|code|list|message)|(diese[nrs]?|folgende[nrs]?|mein(en)?) (text|satz|absatz|code|liste|nachricht)");
const WORDING = word("shorter|longer|friendlier|(more|less) (formal|friendly|casual)|kürzer|länger|freundlicher|förmlicher|lockerer|sachlicher");

const EDIT = word("add|insert|put|place|draw|change|set|move|delete|remove|replace|rename|resize|rotate|align|cent(?:er|re)|fill|recolou?r|colou?r|crop|round|duplicate|group|turn|fix|correct|sort|format|highlight|append|swap|shrink|enlarge|increase|decrease|hide|füg\\w*|einfügen|hinzufügen|ergänz\\w*|setz\\w*|zeichne\\w*|mal(?:e|en)?|änder\\w*|verschieb\\w*|lösch\\w*|entfern\\w*|ersetz\\w*|benenn\\w*|umbenennen|dreh\\w*|richte|ausrichten|zentrier\\w*|färb\\w*|einfärben|schneid\\w*|zuschneiden|rund(?:e|en)|abrunden|duplizier\\w*|gruppier\\w*|korrigier\\w*|sortier\\w*|formatier\\w*|vergrößer\\w*|verkleiner\\w*|tausch\\w*|trag\\w*|eintragen");
const MAKE = word("make|create|build|design|mach\\w*|erstell\\w*|bau\\w*|gestalte\\w*");
// what stands in a document and hardly ever only in a chat
const SHAPE = "layers?|shapes?|circles?|ellipses?|rectangles?|squares?|triangles?|stars?|lines?|box(?:es)?|backgrounds?|buttons?|slides?|logos?|icons?|posters?|flyers?|websites?|frames?|clips?|scenes?|cubes?|spheres?|cameras?|lamps?|shadows?|gradients?|borders?|margins?|ebenen?|formen|kreise?s?|ellipsen?|rechtecke?|quadrate?|dreiecke?|sterne?|linien?|kasten|kästen|hintergrund|knopf|knöpfe|schaltflächen?|folien?|plakate?|webseiten?|rahmen|szenen?|würfel|kugeln?|kameras?|lampen?|schatten|verlauf|verläufe|ränder|rand";
const PART = "titles?|headlines?|headings?|subtitles?|footers?|headers?|texts?|paragraphs?|pages?|tables?|rows?|columns?|cells?|charts?|images?|pictures?|photos?|fonts?|colou?rs?|totals?|sums?|lists?|sections?|documents?|sheets?|titel|überschrift(?:en)?|untertitel|fußzeilen?|kopfzeilen?|absatz|absätze|seiten?|tabellen?|zeilen?|spalten?|zellen?|diagramme?|bild(?:er)?|fotos?|schrift(?:en)?|farben?|summen?|gesamtsummen?|listen?|abschnitte?|dokumente?";
const THING = word(`${SHAPE}|${PART}`);
const MADE = word(`${SHAPE}`);
const THE_PART = word(`(?:the|every|each|all|both|den|die|das|dem|der|alle|jede[nrs]?|beide) (?:[\\p{L}-]+ ){0,2}(?:${SHAPE}|${PART})`);

/** Talk, questions and texts for the chat: an answer in words is all that was wanted. */
const onlyWords = (s) => !s || QUESTION.test(s) || TALK.test(s) || LEAVE.test(s) || PASTED.test(s) || WORDING.test(s);

export function asksForChange(request) {
  const s = own(request);
  if (s.length > 1000 || onlyWords(s)) return false;
  return (EDIT.test(s) && THING.test(s)) || (MAKE.test(s) && (MADE.test(s) || THE_PART.test(s)));
}

/** The answer is the thing itself: a text, code, a list or a table in the chat. */
const isProduct = (a) => a.length > 700 || /```|^\s*\|.*\|\s*$|^\s*>/m.test(a) || (a.match(/^\s*([-*•]|\d+[.)])\s+/gm) || []).length >= 3;

const NOT = word("not|no|never|nothing|already|earlier|previously|before|would|could|can|if|unable|cannot|\\p{L}+n['’]t|nicht|kein\\w*|nie|nichts|bereits|schon|vorhin|zuvor|würde\\w*|könnte\\w*|kann|kannst|falls|wenn|leider|unfortunately|sorry");
const DONE_EN = "added|inserted|placed|put|drawn|changed|updated|set|moved|deleted|removed|replaced|renamed|resized|rotated|aligned|centered|centred|filled|colou?red|recolou?red|cropped|rounded|duplicated|grouped|turned|fixed|corrected|sorted|formatted|highlighted|created|made|built|applied|adjusted|enlarged|increased|decreased|hidden";
const DONE_DE = "hinzugefügt|eingefügt|ergänzt|erstellt|angelegt|geändert|angepasst|verschoben|gelöscht|entfernt|ersetzt|umbenannt|gezeichnet|gesetzt|platziert|gemacht|eingetragen|gefärbt|eingefärbt|umgefärbt|ausgerichtet|zentriert|vergrößert|verkleinert|korrigiert|aktualisiert|formatiert|sortiert|gedreht|zugeschnitten|abgerundet|dupliziert|gruppiert|gebaut";
const CLAIMS = [
  word(`(?:I|we)(?:['’]ve| have)?(?: just| now| successfully| also)* (?:${DONE_EN}|drew)`),
  word(`(?:has|have) (?:now |just |also )?been (?:\\w+ )?(?:${DONE_EN})`),
  word(`(?:is|are) now`),
  word(`(?:habe?n?|wurden?|ist|sind)(?![\\p{L}])[^.!?]*(?<![\\p{L}])(?:${DONE_DE})`),
  word("(?:ist|sind) (?:jetzt|nun)"),
  new RegExp(`^\\W*(?:${DONE_EN}) (?:the|a|an|your)(?![\\p{L}])`, "iu"),
];
const sentences = (a) => a.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
const DONE = /^\W*(done|all done|erledigt|fertig)\s*([.!:,–-]|$)/iu; // says nothing about what: counts only for a clear request
const saysDone = (a) => sentences(a).some((x) => !/\?\s*$/.test(x) && !NOT.test(x) && CLAIMS.some((re) => re.test(x)));

export function claimsChange(request, answer) {
  const a = String(answer || "").trim();
  return !!a && !onlyWords(own(request)) && !isProduct(a) && (saysDone(a) || (DONE.test(a) && asksForChange(request)));
}

/** @param {{ request:string, answer:string, tried:number }} s tried: calls of this run that could have changed something */
export function unchanged({ request, answer, tried }) {
  const a = String(answer || "").trim();
  if (tried > 0 || !asksForChange(request) || isProduct(a) || /\?\s*[)"”»*_]*\s*$/.test(a)) return false;
  return saysDone(a) || DONE.test(a) || !NOT.test(a); // "I cannot do that" already says it
}
