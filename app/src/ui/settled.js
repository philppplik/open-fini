// The start screen goes away when what is behind it looks finished: panels with their icons and lists, and the welcome
// window with its first pictures. Never later than the limit, whatever is missing (docs/launch-screen.md).
//   await settled(ms, doc)   → true, or false when the time was up
const seen = (el) => {
  const r = el.getBoundingClientRect();
  return r.width >= 0 && el.getClientRects().length > 0 && r.top < innerHeight && r.bottom >= 0 && r.left < innerWidth && r.right >= 0;
};

/** What a person would still see as unfinished: "component" | "icon" | "templates" | "picture" | null. */
export function unfinished(doc = document, visible = seen) {
  const all = (q) => [...doc.querySelectorAll(q)].some(visible);
  if (all(":not(:defined)")) return "component";
  if ([...doc.querySelectorAll("sl-icon")].some((i) => visible(i) && !i.shadowRoot?.querySelector("svg"))) return "icon";
  if (all(".of-wl .is-loading")) return "templates";
  if ([...doc.querySelectorAll(".of-wl img")].some((i) => visible(i) && !i.complete)) return "picture";
  return null;
}

export async function settled(ms = 4000, check = unfinished) {
  const end = performance.now() + ms;
  while (check()) {
    if (performance.now() > end) return false;
    await new Promise((r) => setTimeout(r, 40));
  }
  return true;
}
