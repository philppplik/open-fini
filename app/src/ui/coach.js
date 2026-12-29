// The card beside a control and the ring around it, shared by the tours (tour.js) and "Show me" (guide/show.js).
//   const c = createCoach({ ring?: "dim" | "clear" })   c.el, c.ring, c.live (polite announcements)
//   c.place(target, placement)     beside the target and inside the window; without a target at the lower edge
//   c.rest(area, avoid)            in the corner of the area that covers the least of the boxes to keep clear
//   c.remove()
import { h, uid as makeUid } from "../core/util.js";

export const visible = (el) => {
  const r = el?.getBoundingClientRect();
  return !!r && el.getClientRects().length > 0 && r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
};

export function createCoach({ ring: kind = "dim" } = {}) {
  const uid = makeUid("of-coach");
  const ring = h("div.of-coach__ring", { "aria-hidden": "true", class: kind === "clear" ? "is-clear" : "" });
  const el = h("div.of-coach", { role: "dialog", "aria-modal": "false", "aria-labelledby": `${uid}-t`, "aria-describedby": `${uid}-b`, tabindex: "-1" });
  const live = h("div.of-sr-only", { "aria-live": "polite", role: "status" });
  document.body.append(ring, el, live);

  function place(target, placement = "bottom") {
    const vw = innerWidth;
    const vh = innerHeight;
    const pw = el.offsetWidth;
    const ph = el.offsetHeight;
    if (!target) {
      ring.style.cssText = "display:none";
      el.style.left = `${Math.max(8, vw / 2 - pw / 2)}px`;
      el.style.top = `${Math.max(8, vh - ph - 48)}px`;
      return;
    }
    const r = target.getBoundingClientRect();
    const pad = placement === "center" ? 0 : 4;
    const menu = target.closest("sl-menu"); // the card stands beside an open menu, never on its entries
    const box = menu ? menu.getBoundingClientRect() : r;
    const big = r.width > vw * 0.5 && r.height > vh * 0.5; // huge areas (canvas, welcome): no ring, popover inside
    ring.style.cssText = big ? "display:none" : `left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px`;
    let x;
    let y;
    let p = placement;
    if (big || p === "center") {
      x = r.left + r.width / 2 - pw / 2;
      y = kind === "clear" ? r.bottom - ph - 16 : r.top + r.height / 2 - ph / 2; // the person works in there: only the edge
    } else {
      const fits = { bottom: box.bottom + 12 + ph < vh, top: box.top - 12 - ph > 0, right: box.right + 12 + pw < vw, left: box.left - 12 - pw > 0 };
      if (menu || !fits[p]) p = (menu ? ["right", "left", "bottom", "top"] : ["bottom", "top", "right", "left"]).find((k) => fits[k]) || "bottom";
      if (p === "bottom") [x, y] = [r.left + r.width / 2 - pw / 2, box.bottom + 12];
      else if (p === "top") [x, y] = [r.left + r.width / 2 - pw / 2, box.top - ph - 12];
      else if (p === "right") [x, y] = [box.right + 12, r.top + Math.min(r.height / 2, 80) - ph / 2];
      else [x, y] = [box.left - pw - 12, r.top + Math.min(r.height / 2, 80) - ph / 2];
    }
    el.style.left = `${Math.max(8, Math.min(x, vw - pw - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, vh - ph - 8))}px`;
    el.dataset.placement = p;
  }

  /** `avoid`: boxes to keep clear, the most important first. */
  function rest(area, avoid) {
    const [pw, ph] = [el.offsetWidth, el.offsetHeight];
    const [l, r, top, b] = [Math.max(8, area.left + 12), Math.min(innerWidth - 8, area.right - 12) - pw, Math.max(8, area.top + 12), Math.min(innerHeight - 8, area.bottom - 12) - ph];
    const boxes = avoid.filter((x) => x && x.width > 0 && x.height > 0);
    const above = boxes.length ? Math.max(top, Math.min(b, ...boxes.slice(0, 2).filter((x) => x.top > innerHeight / 2).map((x) => x.top - 12 - ph))) : b;
    const cost = ([x, y]) => boxes.reduce((sum, o, i) => sum + (Math.max(0, Math.min(x + pw, o.right) - Math.max(x, o.left)) * Math.max(0, Math.min(y + ph, o.bottom) - Math.max(y, o.top))) * 8 ** (boxes.length - i), 0);
    const spots = [[r, b], [l, b], [(l + r) / 2, above], [r, above], [l, above], [r, top], [l, top]];
    const [x, y] = spots.reduce((best, s) => (cost(s) < cost(best) ? s : best));
    el.style.left = `${Math.max(8, x)}px`;
    el.style.top = `${Math.max(8, y)}px`;
    el.dataset.placement = "rest";
  }

  return { el, ring, live, uid, place, rest, remove: () => [ring, el, live].forEach((x) => x.remove()) };
}
