// The assistant points to a service, model or extension that would make something possible (event "suggestion",
// docs/vibe-run-events.md). A card with what it does, costs and shares; the button only opens the place in the settings.
//   suggestCard(app, s) → HTMLElement
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { openLink } from "../links.js";
import { copyButton } from "./tool-cards.js";

const TABS = { "ai.mcp": "tools", "ai.models": "models", "ai.web": "web" };

export function suggestCard(app, s) {
  const open = () => {
    if (s.open?.settings === "extensions") return app.run("ext.manage");
    import("./settings-ai.js").then((m) => (s.id === "local-model" ? m.openLocalModels(app) : m.openAiSettings(app, TABS[s.open?.settings] || "models")));
  };
  const address = s.kind === "mcp" ? s.open?.address : "";
  const el = h("section.of-vend.of-vsuggest", { "aria-label": t("Suggestion: {name}", { name: s.name }) },
    h("div.of-vend__head", iconEl("lightbulb"), h("strong", s.name), h("small", s.does)),
    s.reason ? h("p", s.reason) : null,
    h("dl", h("dt", t("Cost")), h("dd", s.cost), h("dt", t("Privacy")), h("dd", s.privacy), address ? [h("dt", t("Address")), h("dd", h("code", address), copyButton(address, t("Copy")))] : null),
    h("div.of-vend__acts",
      h("button.of-btn.of-btn--sm.of-btn--primary", { type: "button", onclick: open }, t("Set it up…")),
      s.source ? h("button.of-btn.of-btn--sm", { type: "button", onclick: () => openLink(s.source) }, t("Read more")) : null,
      h("button.of-btn.of-btn--sm", { type: "button", onclick: () => el.remove() }, t("Not now"))));
  return el;
}
