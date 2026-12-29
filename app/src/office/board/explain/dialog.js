// "Explain…" on the whiteboard: one question for the assistant, or a ready explanation that plays without it.
import { h } from "../../../core/util.js";
import { t, locale } from "../../../i18n/index.js";
import { commitOffice } from "../../../core/office.js";
import { openDialog } from "../../toolkit/ui.js";
import { buildExplanation } from "./build.js";
import { addExplanation } from "./insert.js";
import { listSamples, sampleScript } from "./samples.js";

/** Puts an explanation on the page that is shown and plays it. One undo step. */
export function insertExplanation(board, script) {
  const built = buildExplanation(script, { seed: (Math.random() * 1e6) | 0 });
  const { model, frame } = addExplanation(board.doc.office.model, built, { page: board.page });
  commitOffice(board.doc, "Explain", model);
  return board.playExplanation(frame);
}

export function explainDialog(app, board) {
  const lang = locale() === "de" ? "de" : "en";
  const input = h("input.of-oinput", { type: "text", maxlength: "500", placeholder: t("For example: why the moon has phases"), "aria-label": t("What should Vibe explain?") });
  const ask = () => {
    const what = input.value.trim();
    if (!what) return input.focus();
    dlg.close();
    import("../../../vibe/quick-actions.js").then((m) =>
      m.runQuickAction(app, {
        label: "Explain",
        prompt: `Explain this on the whiteboard, drawn and written step by step, with the tool board_explain (load the skill explain-on-board first): ${what}`,
        target: { kind: "office", label: what.slice(0, 40), studio: "office", docId: board.doc.id, docName: board.doc.name, docType: "office-board" },
      }),
    );
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && (e.preventDefault(), ask()));
  const go = h("button.of-btn.of-btn--primary", { type: "button" }, t("Explain"));
  go.addEventListener("click", ask);
  const items = listSamples(lang).map((s) => {
    const b = h("button.of-xdlg__item", { type: "button" }, h("strong", s.title), h("span", s.about));
    b.addEventListener("click", () => {
      dlg.close();
      insertExplanation(board, sampleScript(s.id, lang));
    });
    return h("li", b);
  });
  const dlg = openDialog({
    title: t("Explain on the whiteboard"),
    width: 720,
    body: h("div.of-xdlg",
      h("div.of-xdlg__ask", input, go),
      h("p.of-hint", t("Vibe writes and draws the answer step by step. It checks its sums and shapes, not every fact: read it before you teach with it.")),
      h("h3", t("Ready to play, without AI")),
      h("ul.of-xdlg__list", items)),
  });
  requestAnimationFrame(() => input.focus());
  return dlg;
}
