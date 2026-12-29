// The questions about external agents (docs/mcp-server.md ▸ Permissions): one at a time over all agents, with "No" in
// focus, and without an answer in the first moment, so that a key or click meant for something else allows nothing.
//
//   askPerson({ title, lines, fields, deny, extra, allow, still }) → Promise<true | "extra" | false | null>
//        `fields`: [{ name, value, more }] is what the agent sent, shown as text. `still()` false: nobody waits for the
//        answer any more, so the question is not shown (null)
//   guardInput(target, { ms, now }) → { shown() }   swallows keys and clicks until `ms` after shown(), and a held key always
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { openDialog } from "../ui/dialogs.js";

/** How long a new question takes no answer. */
export const QUIET_MS = 600;
const EVENTS = ["pointerdown", "click", "keydown", "keyup", "sl-request-close"];

export function guardInput(target, { ms = QUIET_MS, now = () => performance.now() } = {}) {
  let at = Infinity;
  const stop = (e) => {
    const early = now() - at < ms || at === Infinity;
    const outside = e.type === "sl-request-close" && e.detail?.source === "overlay"; // a click beside the question is no answer
    if (!early && !e.repeat && !outside) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  for (const type of EVENTS) target.addEventListener(type, stop, true);
  return { shown: () => (at = now()) };
}

let last = Promise.resolve();
export function askPerson(q) {
  const mine = last.then(() => (q.still && !q.still() ? null : show(q)));
  last = mine.catch(() => {});
  return mine;
}

function show({ title, lines, fields = [], deny, extra, allow }) {
  return new Promise((resolve) => {
    const answer = (v) => (close) => (resolve(v), close());
    const body = h("div.of-agentask", ...lines.map((x) => h("p.of-dialog__text", x)));
    if (fields.length) {
      body.append(h("p.of-hint", t("What the agent sent:")), h("dl.of-agentask__fields", ...fields.flatMap((f) => [
        h("dt", f.name),
        h("dd", f.value, f.more ? h("em", ` ${t("({n} more characters are not shown)", { n: f.more })}`) : null),
      ])));
    }
    const { dlg } = openDialog({
      title, body, width: 480,
      buttons: [
        { label: deny, focus: true, onClick: answer(false) },
        ...(extra ? [{ label: extra, onClick: answer("extra") }] : []),
        { label: allow, variant: "primary", onClick: answer(true) },
      ],
      onClose: () => resolve(false),
    });
    const guard = guardInput(dlg);
    dlg.addEventListener("sl-show", (e) => e.target === dlg && guard.shown());
  });
}
