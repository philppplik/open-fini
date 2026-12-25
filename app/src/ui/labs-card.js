// The state for a document whose studio is a Labs preview that is switched off (World scenes, Proto designs, Sound files): a card
// over the canvas says what the file is and one button turns the studio on and shows the document. Without it, an empty
// page would look like a damaged file. commands/file.js loads this module when such a document becomes active.
//
//   LABS_OF / labsOff(doc, prefs) → { studio, pref } | null     pure, tested in Node
//   showLabsCard(app)                                           once per app; follows the active document from then on
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";

export const LABS_OF = { world: "labsWorld", proto: "labsProto", sound: "labsSound" };

/** Icon and texts per studio: [icon, title, text, button]. */
const TEXTS = {
  world: ["box", N_("This is a 3D scene"), N_("World Studio opens it. The studio is a preview and is switched off; your file is safe and unchanged."), N_("Turn on World Studio")],
  proto: ["phone", N_("This is an app design"), N_("Proto Studio opens it. The studio is a preview and is switched off; your file is safe and unchanged."), N_("Turn on Proto Studio")],
  sound: ["music-note-beamed", N_("This is a song or a sound"), N_("Sound Studio opens it. The studio is a preview and is switched off; your file is safe and unchanged."), N_("Turn on Sound Studio")],
};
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
    const [icon, title, text, turnOn] = TEXTS[off.studio];
    const go = h("sl-button", { variant: "primary" }, t(turnOn));
    go.addEventListener("click", () => {
      app.setPref(off.pref, true); // registers the studio (studios/world.js, studios/proto.js, studios/sound.js)
      app.setStudio(off.studio, { user: true });
    });
    card = h("section.of-labscard", { "aria-labelledby": "of-labscard-title" },
      h("sl-icon", { name: icon, "aria-hidden": "true" }),
      h("h2", { id: "of-labscard-title" }, t(title)),
      h("p", t(text)),
      go);
    host.append(card);
  };
  cards.set(app, update);
  app.on("doc", update);
  app.on("prefs", update);
  update();
}
