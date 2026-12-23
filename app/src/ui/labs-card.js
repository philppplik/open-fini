// The state for a document whose studio is a Labs preview that is switched off (World scenes, Proto designs): a card
// over the canvas says what the file is and one button turns the studio on and shows the document. Without it, an empty
// page would look like a damaged file. commands/file.js loads this module when such a document becomes active.
//
//   LABS_OF / labsOff(doc, prefs) → { studio, pref } | null     pure, tested in Node
//   showLabsCard(app)                                           once per app; follows the active document from then on
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";

export const LABS_OF = { world: "labsWorld", proto: "labsProto" };
export const labsOff = (doc, prefs) => {
  const studio = doc?.office?.kind;
  const pref = Object.hasOwn(LABS_OF, studio || "") ? LABS_OF[studio] : null;
  return pref && !prefs[pref] ? { studio, pref } : null;
};

const cards = new WeakMap();

export function showLabsCard(app, host = document.querySelector(".of-canvasarea")) {
  if (cards.has(app)) return cards.get(app)();
  let card = null;
  const update = () => {
    const off = labsOff(app.doc, app.prefs);
    card?.remove();
    card = null;
    if (!off || !host) return;
    const world = off.studio === "world";
    const go = h("sl-button", { variant: "primary" }, world ? t("Turn on World Studio") : t("Turn on Proto Studio"));
    go.addEventListener("click", () => {
      app.setPref(off.pref, true); // registers the studio (studios/world.js, studios/proto.js)
      app.setStudio(off.studio, { user: true });
    });
    card = h("section.of-labscard", { "aria-labelledby": "of-labscard-title" },
      h("sl-icon", { name: world ? "box" : "phone", "aria-hidden": "true" }),
      h("h2", { id: "of-labscard-title" }, world ? t("This is a 3D scene") : t("This is an app design")),
      h("p", world ? t("World Studio opens it. The studio is a preview and is switched off; your file is safe and unchanged.") : t("Proto Studio opens it. The studio is a preview and is switched off; your file is safe and unchanged.")),
      go);
    host.append(card);
  };
  cards.set(app, update);
  app.on("doc", update);
  app.on("prefs", update);
  update();
}
