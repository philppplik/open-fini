// The start screen of the Sound Studio (task SO-A7 completes it: listening to a card, the sentence field). Speech and
// effects get their cards when sound can be recorded and imported.
//
//   startScreen(app, { create(start), open: [docs], bare? }) → element      bare: only the cards, for the dialog
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";

export function startScreen(app, { create, open, bare = false }) {
  const card = (start, icon, label, text) => h("button.of-sound-start__card", { type: "button", dataset: { start }, onclick: () => create(start) }, h("sl-icon", { name: icon, "aria-hidden": "true" }), h("b", label), h("span", text));
  return h(
    "div.of-sound-start",
    { class: bare ? "is-bare" : "" },
    bare ? null : h("h2", t("Sound Studio"), h("span.of-sound-start__badge", t("Labs preview"))),
    bare ? null : h("p", t("Make anything you can hear. Everything stays on your device.")),
    h(
      "div.of-sound-start__grid",
      card("beat", "grid-3x3-gap", t("Beat"), t("A drum pattern to change and grow.")),
      card("song", "music-note-beamed", t("Song"), t("Drums, bass, chords and a melody to build on.")),
      card("empty", "file-earmark-plus", t("Empty"), t("Start from nothing.")),
    ),
    open.length ? h("div.of-sound-start__open", h("h3", t("Open sounds")), ...open.map((d) => h("button.of-sound-start__doc", { type: "button", onclick: () => app.activateDoc(d) }, h("sl-icon", { name: "music-note-beamed", "aria-hidden": "true" }), d.name))) : null,
  );
}
