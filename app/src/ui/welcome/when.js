// Does the welcome window appear at start? (docs/welcome-window.md ▸ When it appears). Small and without imports: it is
// part of the start-up code; the window itself loads only when the answer is yes.
//
//   atStart({ prefs, docs, params, automated, popout, safeMode })  →  "window" | "empty" | "document"
//     params.has("welcome") asks for it in every case (journeys, links in the documentation)
/** Browser tests, and addresses that say what they want (a studio, an empty app), do not get it. */
const ELSEWHERE = ["notour", "fresh", "studio", "popout", "vibe_oauth", "share"];

export function atStart({ prefs = {}, docs = 0, params = new URLSearchParams(), automated = false, popout = false, safeMode = false }) {
  if (popout || docs) return "empty";
  if (params.has("welcome")) return "window";
  if (automated || safeMode || ELSEWHERE.some((k) => params.has(k))) return "empty";
  if (prefs.showWelcome !== false) return "window";
  return prefs.emptyStart ? "document" : "empty";
}
