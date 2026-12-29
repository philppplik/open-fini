// "Sent along: index.html, 1 comment" under a message: what a small request took along by itself (vibe/tools/open-now.js),
// word for word when opened, with the switch to stop it.
//
//   sentAlong(text, { off }) → element | null
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { openLabels } from "../../vibe/tools/open-now.js";

const say = (x) =>
  x.kind === "file" ? x.name : x.kind === "layers" ? t("{n, plural, one {# layer} other {# layers}}", { n: x.n }) : t("{n, plural, one {# comment} other {# comments}}", { n: x.n });

export function sentAlong(text, { off } = {}) {
  if (!text) return null;
  const what = openLabels(text).map(say).join(", ");
  const stop = h("button.of-btn.of-btn--sm", { type: "button" }, t("Do not send this along anymore"));
  stop.addEventListener("click", () => off?.());
  return h("details.of-vcheck.of-vsent", h("summary", iconEl("paperclip"), h("span", what ? t("Sent along: {what}", { what }) : t("Sent along: what is open"))), h("pre", text), stop);
}
