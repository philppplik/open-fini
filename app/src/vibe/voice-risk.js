// What a voice may do at once and what needs a confirmation (docs/security.md ▸ "Voice control"). Pure.
//
//   riskOf({ step, command, names }) → null | { verb, object }      a fixed command; `names`: what it would hit
//   approvalAsk(request) → { verb: "allow", object }                 an approval the assistant asks for (object "" = click only)
//   dialogAsk(dialog) → { verb: "ok", ok, object }                   the main button of a question the app asks
//                                                                verb "label": the name of the command is the sentence
//   makeAsk(risk, lang) → { …risk, say }                             `say`: the sentence that confirms, "" when only a click does
//   isYes(text)                                                  agreement and nothing else: “Okay.”, “ja bitte”, “okay mach”
//   replies(text, { question, options, permission }) → string | null             a spoken answer to a question of the assistant, null: not by voice
//   answers(text, ask, lang) → "yes" | "name" | "no" | null          "name": agreed, but without naming the thing
//
// Invariants
//   - Only a sentence with the verb AND the name of the thing, and nothing else, confirms. "Yes" never does.
//   - Without a name that can be spoken there is no spoken confirmation, only a click.
//   - Voice only ever adds a question. What the assistant has to ask for is decided by the same policy as for typed
//     requests (vibe/session.js); this file never answers for the person.
import { LANGUAGES } from "./voice-words.js";
import { normalize } from "./voice-commands.js";

/** The verbs of a confirmation: how it is shown, and the beginnings of the words that count. */
const VERBS = {
  en: { delete: ["delete", /^(?:delet|remov|eras|clear)/], share: ["share", /^shar/], send: ["send", /^sen[dt]/], leave: ["leave", /^leav/], publish: ["publish", /^publish/], overwrite: ["overwrite", /^(?:overwrit|replac)/], change: ["change", /^(?:chang|switch)/], run: ["run", /^(?:run|start|execut)/], reset: ["reset", /^reset/], allow: ["allow", /^(?:allow|approv)/], on: ["turn on", /^(?:turn|switch|enabl|activat)/] },
  de: { delete: ["lösche", /^(?:loesch|entfern|leer)/], share: ["teile", /^(?:teil|geteilt)/], send: ["sende", /^(?:send|schick)/], leave: ["verlasse", /^verlass/], publish: ["veröffentliche", /^veroeffentlich/], overwrite: ["überschreibe", /^(?:ueberschreib|ersetz)/], change: ["ändere", /^(?:aender|stell|umschalt)/], run: ["starte", /^(?:start|fuehr|ausfuehr)/], reset: ["setze zurück", /^(?:setz|zurueck)/], allow: ["erlaube", /^(?:erlaub|genehmig)/], on: ["schalte ein", /^(?:schalt|aktivier|einschalt)/] },
};

/** Commands that delete, share, publish, replace, change settings or run foreign code, by id. Only what matches is asked for. */
const RISKY = [
  [/^(?:file\.clearRecent|help\.reset\w+)$/, "reset"],
  [/(?:^|\.)(?:delete\w*|rippleDelete|clear|clearAll|clearSelection|lift|extract)$/, "delete"],
  [/^collab\.(?:share\w*|saveVersion)$/, "share"],
  [/^collab\.(?:leave|stopSharing|resync)$/, "leave"],
  [/(?:^|\.)(?:publish\w*|upload\w*)$/, "publish"],
  [/^(?:code\.assetSaveBack|proto\.(?:refreshFromCode|syncCode))$/, "overwrite"],
  [/^(?:security\.offline|world\.keymap\.\w+)$/, "change"],
  [/^(?:ext|vscode)\.(?!manage$)|^proto\.plugins\.(?:runLast|dev)$/, "run"],
];
const CLASSES = { destructive: "delete", external: "send", exec: "run" };
/** These ask for the thing they are about by name; the others are named by their own label. */
const ABOUT_SELECTION = /^(?:edit|world|slides|board|proto|scene|layer)\.(?:delete|rippleDelete)$/;

export function riskOf({ step, command, names = [] }) {
  if (step.do === "studio") return step.off ? { verb: "on", object: thingName(names) } : null; // a studio from Labs: a setting
  if (step.do === "object") return step.op === "delete" ? { verb: "delete", object: thingName(names) } : null;
  if (step.do !== "command" || !command) return null;
  const verb = CLASSES[command.access] || (command.foreign ? "run" : RISKY.find(([re]) => re.test(step.id))?.[1]);
  if (!verb) return null;
  // "Delete Page" needs the page, "Delete" what is selected, "Delete Columns" says it itself
  const label = strip(command.label);
  const object = names.length && (ABOUT_SELECTION.test(step.id) || verb === "share" || /page$/i.test(step.id)) ? thingName(names) : verb === "delete" || verb === "reset" ? withoutVerb(label, verb) : label;
  // "Leave Room", "Run Last Plugin": the command itself is the sentence
  return { verb: object === label && !["delete", "reset", "change"].includes(verb) && label.includes(" ") ? "label" : verb, object, label };
}
const strip = (s) => String(s || "").replace(/\([^)]*\)/g, " ").replace(/[…:]/g, " ").replace(/\s+/g, " ").trim();
const thingName = (names) => (names.length === 1 ? strip(names[0]) : names.length ? String(names.length) : "");
function withoutVerb(label, verb) {
  const words = label.split(" ").filter((w) => !Object.values(VERBS).some((v) => v[verb][1].test(normalize(w))));
  return words.join(" ");
}

/** The name in the question of a tool: what stands in quotation marks, else the address it talks to. */
function quoted(text) {
  const q = /[“„"]([^”“"]{2,60})[”“"]/.exec(String(text || ""));
  if (q) return strip(q[1]);
  const host = /https?:\/\/([^/\s?]+)/.exec(String(text || ""));
  return host ? host[1].replace(/^www\./, "") : "";
}
// a command line, a mouse click on the screen or new code cannot be judged by ear
const CLICK_ONLY = /^(?:computer\w*|run_command|run_code|create_tool|create_extension|mcp_.*|ext_.*|install_\w+|run_extension_command)$/;
export function approvalAsk(req) {
  if (CLICK_ONLY.test(req?.name || "")) return { verb: "allow", object: "" };
  const name = quoted(req?.reason);
  // "Allow “add_shape”?" names a tool, not a thing
  return { verb: "allow", object: name === req?.name ? strip(typeof req.input?.name === "string" ? req.input.name : "") : name };
}
export const dialogAsk = ({ title, message, ok }) => ({ verb: "ok", ok, object: quoted(message) || quoted(title) });

const spokenName = (object) => {
  const words = normalize(object).split(" ").filter(Boolean);
  const s = words.slice(0, 4).join(" ");
  return /[a-z]{2}|^\d+$/.test(s) ? s : "";
};

export function makeAsk(risk, lang) {
  if (risk.verb === "label") return { ...risk, name: normalize(risk.object), say: risk.object };
  const verb = risk.verb === "ok" ? risk.ok : (VERBS[lang] || VERBS.en)[risk.verb][0];
  const name = spokenName(risk.object);
  // shown as it is written, at most the first four words
  const shown = strip(risk.object).split(" ").slice(0, 4).join(" ").replace(/[.,;!?]+$/, "");
  const [v, tail] = verb.split(" ");
  return { ...risk, name, say: name && verb ? [v, shown, tail].filter(Boolean).join(" ") : "" };
}

/** Small mistakes of a recognizer in a name are fine: one letter in six. */
function close(a, b) {
  if (a === b) return true;
  const max = Math.floor(b.length / 6);
  if (!max || Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= max;
}

const AGREE = new Set("yes yeah yep yup ya sure ok okay okey alright right correct exactly fine good confirm confirmed allow approve approved accept agreed proceed continue definitely absolutely ja jo joa jep jup jawohl klar sicher genau richtig gut passt gerne gern weiter los mach machen machs mache tu einverstanden erlaube erlauben erlaubt bestaetige bestaetigen bestaetigt genehmigt natuerlich do go".split(" "));
const FILL = new Set("i we please it that this now then so on ahead course of thanks bitte das es mal doch jetzt dann einfach ich danke in ordnung very sehr aber".split(" "));
const strictYes = (s) => Object.values(LANGUAGES).some((L) => L.yes.test(normalize(s)));
/** A recognizer can write "Okay" for "Rückgängig", so agreement alone never answers anything by voice. */
export function isYes(text) {
  const words = normalize(text).split(" ").filter(Boolean);
  return strictYes(text) || (words.some((w) => AGREE.has(w)) && words.every((w) => AGREE.has(w) || FILL.has(w))) || /^(?:of course|in ordnung)$/.test(words.join(" "));
}

/** Questions about something that cannot be taken back, in the words a person or the assistant uses for it. */
const GRAVE = [/delet|\bremov|\beras|loesch|entfern/, /\bsen[dt]\b|\bsending|send[eu]|schick|submit|\bmail/, /publish|veroeffentlich|\bupload|hochlad/, /\bshar(?:e|ing)|\bteil(?:e|en)\b|freigeb/, /\bbuy|purchas|\border\b|\bpay|checkout|kauf|bestell|\b(?:be)?zahl(?:e|en|t)?\b|ueberweis/, /overwrit|\breplac|ueberschreib|ersetz/, /\baccept|\bagree|akzeptier|zustimm/];

export function replies(text, { question = "", options = [], permission = false }, hit = options.find((o) => normalize(o) === normalize(text))) {
  const about = GRAVE.filter((re) => re.test(normalize(question)));
  const grave = permission || about.length > 0;
  if (hit != null) return strictYes(hit) || (grave && isYes(hit)) ? null : hit;
  if (isYes(text)) return null;
  // about sending, buying or deleting: the answer says it too, or says no
  const said = normalize(text);
  const no = /^(?:no|nope|nein|ne|nee|stop|stopp|wait|warte)\b/.test(said) || Object.values(LANGUAGES).some((L) => L.never.test(said));
  return !grave || no || about.some((re) => re.test(said)) ? text : null;
}

export function answers(text, ask, lang) {
  const said = normalize(text);
  for (const L of new Set([LANGUAGES[lang] || LANGUAGES.en, ...Object.values(LANGUAGES)])) {
    if (L.cancel.test(said) || L.stop.test(said)) return "no";
    if (L.yes.test(said)) return "name";
  }
  if (Object.values(LANGUAGES).some((L) => L.never.test(said))) return null;
  if (ask.verb === "label") return close(said, ask.name) ? "yes" : null;
  const isVerb = (w) => (ask.verb === "ok" ? normalize(ask.ok).split(" ").includes(w) : Object.values(VERBS).some((v) => v[ask.verb][1].test(w)));
  const L = LANGUAGES[lang] || LANGUAGES.en;
  const bare = (s) => s.replace(/^(?:yes|ja|okay|ok) /, "").replace(L.article, "").trim();
  // the name first: it may begin with a verb or an article itself ("Start page")
  const words = bare(said).split(" ").filter(Boolean);
  const verbs = words.filter(isVerb).length;
  if (!verbs) return null;
  if (!ask.name) return "name";
  const first = words.findIndex(isVerb);
  const last = words.findLastIndex(isVerb);
  const name = bare(ask.name).replace(/ /g, "");
  const without = (i) => words.filter((_, k) => k !== i).join("").replace(ask.verb === "on" ? /^on|(?:on|ein|an)$/ : /zurueck$/, "");
  if (name && [first, last].some((i) => close(without(i), name))) return "yes";
  return verbs === words.length ? "name" : null;
}
