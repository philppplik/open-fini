// The row of buttons under the message field: always one row. What does not fit moves into the menu behind "…", always in the
// same order. How much fits depends on the width of the row and on the labels, never on what is typed or on a running answer:
// the room for Stop, "Afterwards" and Send is kept free all the time, so that nothing moves when they appear.
//
//   createComposerBar(app, { lead, extras, fold, model, mode, later, stop, send }) → { el, fit(), paint() }
//     extras: [{ el, item() → menu item, changed() → bool }] in the order of the row; `fold` in the order they leave it
//     mode: the approval button never leaves the row; it loses its words last, and "Apply everything" stays marked
import { h } from "../../core/util.js";
import { iconButton } from "../controls.js";
import { iconEl } from "../toolbox.js";
import { showContextMenu } from "../menus.js";
import { t } from "../../i18n/index.js";

export function createComposerBar(app, { lead, extras, fold, model, mode, later, stop, send }) {
  const more = iconButton({ icon: "three-dots", label: "More for this chat", onClick: () => openMore() });
  more.classList.add("of-composer__more");
  more.setAttribute("aria-haspopup", "menu");
  const dot = h("span.of-composer__dot", { "aria-hidden": "true" });
  more.append(dot);
  const tail = h("span.of-composer__tail", later.el, stop, send);
  const el = h("div.of-composer__bar", { role: "toolbar", "aria-label": t("Composer") }, lead, extras.filter((x) => !x.pill).map((x) => x.el), h("span.of-composer__sep"), model, mode, extras.filter((x) => x.pill).map((x) => x.el), more, h("span.of-composer__spacer"), tail);

  // each step gives up a little more
  const steps = [() => {}, () => later.el.classList.add("icon"), () => el.classList.add("short"), () => el.classList.add("lamp"), ...fold.map((x) => () => x.classList.add("of-fold")), () => el.classList.add("tight"), () => later.el.classList.add("of-fold"), () => el.classList.add("least")];
  const folded = () => extras.filter((x) => x.el.classList.contains("of-fold") && !x.el.hidden);
  let width = -1;
  let key = "";

  function fit() {
    if (!el.clientWidth) return;
    // labels and what exists at all decide, not what happens to be visible right now
    const now = [el.clientWidth, model.textContent, mode.textContent, ...extras.map((x) => (x.el.hidden ? "" : `${x.el.textContent}.`)), lead.map((x) => x.hidden)].join("|");
    if (now === key) return;
    key = now;
    width = el.clientWidth;
    const focus = el.contains(document.activeElement) ? document.activeElement : null;
    el.classList.remove("short", "lamp", "tight", "least");
    for (const x of [...extras.map((e) => e.el), later.el]) x.classList.remove("of-fold", "icon");
    const parts = [later.el, stop, send];
    const hidden = parts.map((x) => x.hidden);
    for (const x of parts) x.hidden = false; // Stop, Afterwards and Send all count
    tail.style.minWidth = "";
    for (const step of steps) {
      step();
      more.hidden = !folded().length && !later.el.classList.contains("of-fold");
      if (el.scrollWidth <= width) break;
    }
    tail.style.minWidth = `${Math.ceil(tail.getBoundingClientRect().width)}px`;
    parts.forEach((x, i) => (x.hidden = hidden[i]));
    if (focus && focus.classList.contains("of-fold")) more.focus();
    paint();
  }

  function paint() {
    const changed = folded().some((x) => x.changed?.());
    dot.hidden = !changed;
    const name = changed ? t("More for this chat (something is changed)") : t("More for this chat");
    more.setAttribute("aria-label", name);
    more.setAttribute("data-tip", name);
  }

  function openMore() {
    const r = more.getBoundingClientRect();
    const items = folded().map((x) => x.item(more));
    if (later.el.classList.contains("of-fold")) items.push("-", later.item());
    showContextMenu(app, r.left, r.top - 12 - items.length * 32, items, { label: "More for this chat" });
  }

  // left and right go through the row, as in every toolbar
  el.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const all = [...el.querySelectorAll("button")].filter((b) => b.offsetParent && !b.disabled);
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length].focus();
  });

  new ResizeObserver(() => el.clientWidth !== width && fit()).observe(el);
  document.fonts?.ready.then(() => ((key = ""), fit()));
  return { el, fit, paint };
}

/** Words with an icon in front, for the pills of the row. `short` is shown when the row gets narrow. */
export function pillContent(icon, text, short = "") {
  return [iconEl(icon), h("span.of-pill-btn__text", text), short ? h("span.of-pill-btn__short", short) : null].filter(Boolean);
}
