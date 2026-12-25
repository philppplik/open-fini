// Messages that wait for the assistant (docs/vibe-studio.md ▸ "Writing while it works"): "now" is read at its next step,
// "afterwards" is sent when the run has ended. Above the composer; edit in place, reorder (also Alt+Up and Alt+Down), delete.
//   createQueueList(session, { note }) → HTMLElement
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { parseContextBlocks } from "./mentions.js";

const CONTEXT = "\n\n[Vibe context]\n";

export function createQueueList(session, { note = () => {} } = {}) {
  const list = h("ul");
  const head = h("span");
  const send = h("button.of-btn.of-btn--sm.of-btn--primary", { type: "button", onclick: () => session.queueStart()?.catch((err) => note(err.message, "error")) }, t("Send"));
  const spoken = h("span.of-sr-only", { role: "status" });
  const el = h("section.of-vqueue", { "aria-label": t("Waiting messages"), hidden: true }, h("div.of-vqueue__head", iconEl("clock-history"), head, send), list, spoken);
  let editing = null; // { id, input }
  let focus = null; // [id, selector] after the next paint

  const btn = (icon, label, run, extra = {}) => h("button.of-vqueue__btn", { type: "button", title: label, "aria-label": label, onclick: run, ...extra }, iconEl(icon));
  function edit(x) {
    const at = x.text.indexOf(CONTEXT);
    const input = h("textarea.of-vqueue__in", { rows: 1, "aria-label": t("Edit the waiting message") });
    input.value = parseContextBlocks(x.text).text;
    const grow = () => ((input.style.height = "auto"), (input.style.height = `${Math.min(140, input.scrollHeight)}px`));
    const done = (save) => {
      if (editing?.input !== input) return;
      editing = null;
      focus = [x.id, ".of-vqueue__text"];
      const text = input.value.trim();
      if (save && text) session.queueEdit(x.id, text + (at >= 0 ? x.text.slice(at) : ""));
      paint();
    };
    input.addEventListener("input", grow);
    input.addEventListener("blur", () => done(true));
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") done(false);
      else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) e.preventDefault(), done(true);
    });
    editing = { id: x.id, input };
    paint();
    input.focus();
    grow();
  }
  function row(x, i, n) {
    const now = x.mode === "now";
    const text = parseContextBlocks(x.text).text || x.files.map((f) => f.name).join(", ");
    const mode = h("button.of-vqueue__mode", { type: "button", "data-mode": x.mode, title: now ? t("Read at the next step. Click: send it afterwards.") : t("Sent when this run has ended. Click: say it now."), onclick: () => ((focus = [x.id, ".of-vqueue__mode"]), now ? session.queueLater(x.id) : session.queueNow(x.id)) }, now ? t("Now") : t("Afterwards"));
    const move = (d) => {
      if (i + d < 0 || i + d >= n) return;
      focus = [x.id, d < 0 ? ".of-vqueue__up" : ".of-vqueue__down"];
      session.queueMove(x.id, i + d);
      spoken.textContent = t("Place {n} of {total}", { n: i + d + 1, total: n });
    };
    const li = h("li", { "data-id": x.id }, mode,
      editing?.id === x.id ? editing.input : h("button.of-vqueue__text", { type: "button", title: t("Edit"), onclick: () => edit(x) }, text),
      x.files.length || x.lostFiles ? h("small", { title: x.files.map((f) => f.name).join(", ") }, x.lostFiles ? t("files are gone, attach them again") : t("{n, plural, one {# file} other {# files}}", { n: x.files.length })) : null,
      n > 1 ? h("span.of-vqueue__move", btn("arrow-up", t("Move up"), () => move(-1), { class: "of-vqueue__btn of-vqueue__up", disabled: i === 0 }), btn("arrow-down", t("Move down"), () => move(1), { class: "of-vqueue__btn of-vqueue__down", disabled: i === n - 1 })) : null,
      btn("x-lg", t("Delete this message"), () => {
        focus = [session.queue[i + 1]?.id || session.queue[i - 1]?.id, ".of-vqueue__text"];
        session.queueRemove(x.id);
      }));
    li.addEventListener("keydown", (e) => {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.target === editing?.input) return;
      e.preventDefault();
      e.stopPropagation();
      move(e.key === "ArrowUp" ? -1 : 1);
    });
    return li;
  }
  function paint() {
    const q = session.queue || [];
    if (editing && !q.some((x) => x.id === editing.id)) editing = null;
    el.hidden = !q.length;
    const running = session.running;
    head.textContent = running ? t("Waiting messages") : t("Not sent yet");
    send.hidden = running || !q.length;
    const typing = document.activeElement === editing?.input;
    list.replaceChildren(...q.map((x, i) => row(x, i, q.length)));
    if (typing) editing.input.focus();
    else if (focus) {
      const b = list.querySelector(`[data-id="${CSS.escape(focus[0] || "")}"]`);
      (b?.querySelector(`${focus[1]}:not(:disabled)`) || b?.querySelector("button"))?.focus();
    }
    focus = null;
  }
  for (const e of ["queue", "status", "chat"]) session.on(e, paint);
  paint();
  return el;
}
