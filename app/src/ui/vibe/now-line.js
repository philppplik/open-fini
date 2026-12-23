// What the assistant is doing right now, in plain words, above the preview in the Canvas panel. Visible only during a run.
//   nowText({ plan, fixing, waiting, last }) -> { text, step? }    pure
//   createNowLine(session) -> HTMLElement
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";

const WORDS = {
  thinking: N_("Thinking about the next part"),
  text: N_("Writing an answer"),
  create_app: N_("Setting up the app"),
  create_website: N_("Setting up the website"),
  new_document: N_("Setting up the document"),
  run_app: N_("Getting the app to run"),
  check_app: N_("Checking the app"),
  screenshot: N_("Looking at the result"),
  update_plan: N_("Planning the next step"),
};
const FILES = [
  [/\.(css|scss)$/i, N_("Working on the look")],
  [/\.(html?|jsx|tsx|vue|svelte|md)$/i, N_("Working on the page")],
  [/\.(sql|sqlite|db)$|(^|\/)(db|data|schema)\.\w+$/i, N_("Working on the data")],
  [/\.(m?js|ts|py)$/i, N_("Working on what it does")],
];

export function nowText({ plan, fixing, waiting, last }) {
  if (waiting) return { text: t("Waiting for your answer") };
  if (fixing?.state === "checking") return { text: t("Checking the app") };
  const list = plan || [];
  const at = list.findIndex((s) => s.status === "active");
  let text = t("Working on it");
  if (last?.type === "thinking" || last?.type === "text") text = t(WORDS[last.type]);
  else if (last?.type === "tool_start") {
    const path = typeof last.input?.path === "string" ? last.input.path : "";
    const file = /^(write|edit|format|delete|rename)_file$/.test(last.name) && FILES.find(([re]) => re.test(path));
    if (file) text = t(file[1]);
    else if (/^(read|list|get|find|search|describe|query)_/.test(last.name)) text = t("Looking at what is there");
    else if (Object.hasOwn(WORDS, last.name)) text = t(WORDS[last.name]);
  }
  if (fixing?.state === "fixing") return { text: t("Fixing a problem"), detail: text };
  return at >= 0 ? { text: String(list[at].text).slice(0, 160), step: t("Step {n} of {total}", { n: at + 1, total: list.length }), detail: text } : { text };
}

export function createNowLine(session) {
  const text = h("strong");
  const small = h("small");
  const el = h("div.of-vnow.hidden", { role: "status" }, h("sl-spinner", { "aria-hidden": "true" }), h("span", text, small));
  let last = null;
  const paint = () => {
    el.classList.toggle("hidden", !session.running);
    if (!session.running) return void (last = null);
    const s = session.session;
    const now = nowText({ plan: session.plan, fixing: session.fixing, waiting: !!(s.pendingPlan || s.pendingAsks.length || s.pendingApprovals.length), last });
    const more = [now.step, now.detail].filter(Boolean).join(" · ");
    // only real changes: screen readers announce every one
    if (text.textContent !== now.text) text.textContent = now.text;
    if (small.textContent !== more) small.textContent = more;
  };
  session.on("event", (ev) => {
    if (!["thinking", "text", "tool_start"].includes(ev.type) || (ev.type === last?.type && ev.type !== "tool_start")) return;
    last = ev;
    paint();
  });
  for (const e of ["status", "chat", "plan", "fix", "propose", "plan-answer", "ask", "approval"]) session.on(e, paint);
  paint();
  return el;
}
