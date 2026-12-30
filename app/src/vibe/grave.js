// What a question is about, and what agrees to it: shared by the answers of the voice (voice-risk.js) and by the questions a run
// goes on without (session.js, level "Work through"). Loaded on demand, because the word lists of the voice come with it.
//
//   isYes(text)                agreement and nothing else: “Okay.”, “ja bitte”, “okay mach”
//   graveAbout(question)       the word patterns of sending, buying, deleting … that the question matches; empty: harmless
//   withoutAnswer({ question, options, assumption }) → { assumption, held }
//                              what a run goes on with when nobody answers; held: the thing in question is not done

import { LANGUAGES } from "./voice-words.js";
import { normalize } from "./voice-commands.js";
import { N_ } from "../i18n/index.js";

const AGREE = new Set("yes yeah yep yup ya sure ok okay okey alright right correct exactly fine good confirm confirmed allow approve approved accept agreed proceed continue definitely absolutely ja jo joa jep jup jawohl klar sicher genau richtig gut passt gerne gern weiter los mach machen machs mache tu einverstanden erlaube erlauben erlaubt bestaetige bestaetigen bestaetigt genehmigt natuerlich do go".split(" "));
const FILL = new Set("i we please it that this now then so on ahead course of thanks bitte das es mal doch jetzt dann einfach ich danke in ordnung very sehr aber".split(" "));
export const strictYes = (s) => Object.values(LANGUAGES).some((L) => L.yes.test(normalize(s)));
/** A recognizer can write "Okay" for "Rückgängig", so agreement alone never answers anything by voice. */
export function isYes(text) {
  const words = normalize(text).split(" ").filter(Boolean);
  return strictYes(text) || (words.some((w) => AGREE.has(w)) && words.every((w) => AGREE.has(w) || FILL.has(w))) || /^(?:of course|in ordnung)$/.test(words.join(" "));
}

/**
 * What leaves the document and cannot be taken back: also the model's own assumption is no permission for it. The words only
 * keep the run from going on as if somebody had agreed; what protects the person is the permission of each tool, which asks
 * again whatever was said here (session.js ▸ #policy).
 */
const OUT = [/\bsen[dt]\b|\bsending|send[eu]|schick|submit|\bmail/, /publish|veroeffentlich|\bupload|hochlad|\bdeploy|\breleas|\bgo(?:ing|es)? live\b|\blive (?:schalt|stell|geh)|\bonline (?:stell|schalt)|\bpush|\bpost(?:s|e|en|ed|ing)?\b/, /\binstall/, /\bshar(?:e|ing)|\bteil(?:e|en)\b|freigeb/, /\bbuy|purchas|(?<!\b(?:which|what|in|page|reading) )\border\b(?! by\b)|\bpay|checkout|kauf|bestell|\b(?:be)?zahl(?:e|en|t)?\b|ueberweis|\btransfer|\bdonat|\bspend(?:e|en|est)\b/, /\baccept|\bagree|akzeptier|zustimm/];
/** Questions about something that cannot be taken back, in the words a person or the assistant uses for it. */
const GRAVE = [...OUT, /delet|\bremov|\beras|loesch|entfern/, /overwrit|\breplac|ueberschreib|ersetz/];
export const graveAbout = (question) => GRAVE.filter((re) => re.test(normalize(question)));

const NOT = /\b(?:not|no|dont|never|nothing|without|nicht|kein\w*|nie|nichts|ohne|nein)\b/;
const ASKS = /\b(?:shall|should|may|can|could|do you want|ok to|okay to|soll\w*|darf|duerfen|kann|moechtest|willst)\b/;
export const NOT_DONE = N_("Not done without your answer");

/** A part of the text names something that leaves the document, without a "not" ("don't wait, send it" does). */
const goesOut = (text, out = OUT) => text.split(/[.,;:!?–]|\b(?:and|then|und|dann)\b/i).map(normalize).some((p) => out.some((re) => re.test(p)) && !NOT.test(p));

export function withoutAnswer({ question, options = [], assumption = "" }) {
  const about = graveAbout(question);
  const next = assumption || options[0] || "Your own sensible choice; note it with task_ledger (decisions).";
  // "How shall I go on?" with "Send it now" as the first choice: what the run would go on with counts too
  if (!about.length) return goesOut(next) ? { assumption: NOT_DONE, held: true } : { assumption: next, held: false };
  if (!assumption) return { assumption: NOT_DONE, held: true };
  const out = about.filter((re) => OUT.includes(re));
  if (!out.length) return { assumption, held: false };
  // it agrees with a yes, by naming the action, or to a question that asks for leave without any "not"
  const agrees = isYes(assumption) || goesOut(assumption, out) || (ASKS.test(normalize(question)) && !NOT.test(normalize(assumption)));
  return agrees ? { assumption: NOT_DONE, held: true } : { assumption, held: false };
}
