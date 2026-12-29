// The badge of linked content, the same in every studio (core/links.js, docs/concepts/ai-native-suite.md ▸ IX-1): what
// it is linked to, whether there is a newer version, and *Update*, *Open the original* and *Unlink*.
//
//   linkBadge({ link, state, icon, compact, onUpdate, onOpen, onUnlink }) → element
//     state: "current" | "changed" | "missing" | "closed" (the original is not open, so nobody knows)
//     compact: only the note that there is a newer version, with its button (lists); null when there is nothing to say
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { isLinked } from "../core/links.js";

const button = (label, run, primary) => {
  const b = h(`button.of-link-badge__btn${primary ? ".is-primary" : ""}`, { type: "button" }, label);
  b.addEventListener("click", (e) => (e.stopPropagation(), run()));
  return b;
};

export function linkBadge({ link, state = "current", icon = "link-45deg", compact = false, onUpdate, onOpen, onUnlink }) {
  const changed = isLinked(link) && state === "changed";
  if (compact) return changed ? h("span.of-link-badge.is-changed.is-compact", { title: t("“{name}” has changed since", { name: link.name }) }, button(t("Update"), onUpdate, true)) : null;
  if (!isLinked(link)) return h("div.of-link-badge", h("sl-icon", { name: icon }), h("span.of-link-badge__text", t("Not linked: this is a copy.")));
  const text = {
    changed: t("“{name}” has changed since.", { name: link.name }),
    missing: t("The original “{name}” was not found. Its last version stays here.", { name: link.name }),
  }[state] || t("Linked to “{name}”.", { name: link.name });
  return h(
    `div.of-link-badge${changed ? ".is-changed" : state === "missing" ? ".is-missing" : ""}`,
    { role: changed ? "status" : null },
    h("sl-icon", { name: state === "missing" ? "exclamation-triangle" : icon }),
    h("span.of-link-badge__text", text),
    h("span.of-link-badge__btns", changed ? button(t("Update"), onUpdate, true) : null, state === "missing" || !onOpen ? null : button(t("Open the original"), onOpen), button(t("Unlink"), onUnlink)),
  );
}
