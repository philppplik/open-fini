// The plan of a new app in the chat: short, editable in place, one button to build it (vibe/plan.js). Loaded on demand.
//   planCard({ plan, resolve }) -> HTMLElement      resolve({ plan, edited }) or resolve(null)
// Enter adds a step below, Backspace in an empty step removes it.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { MAX_STEPS } from "../../vibe/plan.js";

export function planCard({ plan, resolve }) {
  const steps = h("ol.of-plan__steps");
  const grow = (el) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  const row = (text) => {
    const input = h("textarea.of-plan__text", { rows: 1, maxlength: 240, "aria-label": t("Step"), placeholder: t("What should the app do?") });
    input.value = text;
    const li = h("li", input, h("button.of-plan__x", { type: "button", "aria-label": t("Remove this step"), onclick: () => remove(li) }, iconEl("x-lg")));
    input.addEventListener("input", () => grow(input));
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) return build.click();
        add("", li);
      } else if (e.key === "Backspace" && !input.value && steps.children.length > 1) {
        e.preventDefault();
        remove(li);
      }
    });
    return li;
  };
  const field = (li) => li?.querySelector("textarea");
  const paint = () => (more.disabled = steps.children.length >= MAX_STEPS);
  function add(text, after = steps.lastElementChild) {
    if (steps.children.length >= MAX_STEPS) return;
    const li = row(text);
    after ? after.after(li) : steps.append(li);
    paint();
    field(li).focus();
  }
  function remove(li) {
    const next = li.previousElementSibling || li.nextElementSibling;
    li.remove();
    paint();
    field(next)?.focus();
  }
  const read = () => [...steps.querySelectorAll("textarea")].map((x) => x.value.replace(/\s+/g, " ").trim()).filter(Boolean);

  const more = h("button.of-plan__add", { type: "button", onclick: () => add("") }, iconEl("plus-lg"), t("Add a step"));
  const build = h("button.of-btn.of-btn--primary", { type: "button" }, t("Build it"));
  const later = h("button.of-btn", { type: "button" }, t("Not now"));
  const acts = h("div.of-plan__acts", build, later, h("span.of-plan__where", plan.kind === "node" ? t("Runs with Node.js on this computer") : t("Runs right here, without a server")));
  const card = h("section.of-plan", { "aria-label": t("Plan for {name}", { name: plan.title }) },
    h("h3", plan.title), plan.summary ? h("p", plan.summary) : null, steps, more,
    plan.data.length ? h("p.of-plan__data", iconEl("table"), h("span", `${t("Stores")}: ${plan.data.join(" · ")}`)) : null, acts);
  steps.append(...plan.steps.map(row));
  paint();

  const finish = (label) => {
    card.classList.add("resolved");
    for (const x of card.querySelectorAll("textarea")) x.readOnly = true;
    for (const x of card.querySelectorAll(".of-plan__x")) x.remove();
    more.remove();
    acts.replaceChildren(h("em", label));
  };
  build.addEventListener("click", () => {
    const list = read();
    if (!list.length) return field(steps.firstElementChild)?.focus();
    finish(t("Approved"));
    resolve({ plan: { ...plan, steps: list }, edited: list.join("\n") !== plan.steps.join("\n") });
  });
  later.addEventListener("click", () => {
    finish(t("Not now"));
    resolve(null);
  });
  card.close = () => card.classList.contains("resolved") || finish(t("Not now"));
  requestAnimationFrame(() => {
    steps.querySelectorAll("textarea").forEach(grow);
    build.focus({ preventScroll: true });
  });
  return card;
}
