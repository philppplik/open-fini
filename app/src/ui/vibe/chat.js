// Vibe Studio chat: transcript (messages, tool cards, approvals, questions, change badges and run summaries) and the
// composer (mention chips for @ / ! / slash via composer-mentions.js, icon toolbar, message toolbars via message-actions.js).
import { h, empty } from "../../core/util.js";
import { iconButton } from "../controls.js";
import { t, N_, tm, formatNumber } from "../../i18n/index.js";
import { ta, tspan } from "../../i18n/dom.js";
import { iconEl } from "../toolbox.js";
import { renderMarkdown } from "./markdown.js";
import { vibeStore } from "../../vibe/store.js";
import { whereItGoes } from "./where-it-goes.js";
import { platform } from "../../platform/index.js";
import { showContextMenu } from "../menus.js";
import { createToolCards } from "./tool-cards.js";
import { markEl } from "./logo.js";
import { pickIdeas } from "../../vibe/ideas.js";
import { markContext } from "../context-menu/index.js";
import { registerVibeContext } from "./context.js";
import { createMentions, layerChip } from "./composer-mentions.js";
import { parseContextBlocks } from "./mentions.js";
import { sentAlong } from "./sent-along.js";
import { messageToolbar } from "./message-actions.js";
import { messageMarkdown, retryPlan, isRealUser, isCheck, CHECK_MARK } from "../../vibe/chat-ops.js";
import { badgeText } from "./changes.js";
import { undoRuns, redoRun } from "./undo-ui.js";
import { watchBubbleStyle } from "./bubble-style.js";
import { createComposerBar, pillContent } from "./composer-bar.js";
import { thinkingOptions } from "../../ai/thinking.js";
import { createNowLine } from "./now-line.js";
import { createQueueList } from "./queue-list.js";
import { createStream } from "./stream-text.js";
import { endCard, resumeCard } from "./run-end.js";
import { shortModel } from "./run-line.js";
import { timingLine, otherModels } from "./run-timing.js";
import { refusalCard } from "./native-help.js";

const CHIP_ICON = { file: "file-earmark-code", document: "files", layer: "layers", attachment: "paperclip", member: "people", tool: "wrench", skill: "mortarboard" };

const textOfMessage = (m) => (typeof m.content === "string" ? m.content : (m.content || []).filter((b) => b.type === "text" && !/^\[Attached/.test(b.text)).map((b) => b.text).join("\n"));

const LEVEL_NAMES = { auto: N_("Automatic"), off: N_("Off"), on: N_("On"), minimal: N_("Minimal"), low: N_("Low"), medium: N_("Medium"), high: N_("High"), xhigh: N_("Very high"), max: N_("Maximum") };
const THINKING = { auto: N_("Thinking automatic"), off: N_("Thinking off"), on: N_("Thinking on"), minimal: N_("Thinking minimal"), low: N_("Thinking low"), medium: N_("Thinking medium"), high: N_("Thinking high"), xhigh: N_("Thinking very high"), max: N_("Thinking maximum") };
const thinkingLabel = (value) => t(THINKING[value] || THINKING.auto);

const IDEA_GROUP_LABELS = { app: N_("App"), vector: N_("Vector studio"), pixel: N_("Pixel studio"), layout: N_("Layout studio"), code: N_("Code studio"), office: N_("Office studio"), scene: N_("Scene studio"), automation: N_("Automation and memory") };

export function createChat(vs) {
  const { app, session } = vs;
  const scroller = h("div.of-vchat__scroll", { role: "log", ...ta({ "aria-label": t("Conversation") }), tabindex: "0" });
  const thread = h("div.of-vchat__thread");
  let pendingText;
  const pending = h("div.of-vchat__tail.hidden", { "aria-hidden": "true" }, h("div.of-vmsg.of-vmsg--assistant", h("div.of-vmsg__avatar", markEl()), (pendingText = h("span.of-vpending.of-shimmer")))); // keeps its height during a run: nothing jumps when it comes and goes
  scroller.append(thread, pending);
  const jump = h("button.of-vjump.hidden", { type: "button", ...ta({ "aria-label": t("Jump to latest message") }) }, iconEl("arrow-down"), tspan("Jump to latest"));
  // where a right-click AI chat came from (chat.target, vibe/quick-actions.js): "Go to selection" jumps back
  const targetBar = h("div.of-vtarget.hidden", { role: "note" });
  const paintTarget = () => {
    const tg = session.chat?.target;
    targetBar.classList.toggle("hidden", !tg);
    if (!tg) return targetBar.replaceChildren();
    const go = h("button.of-btn.of-btn--sm", { type: "button" }, iconEl("crosshair"), tspan("Go to selection"));
    go.addEventListener("click", () => import("../../vibe/quick-actions.js").then((m) => m.jumpToTarget(app, tg)));
    targetBar.replaceChildren(iconEl("cursor"), h("span.of-vtarget__text", t("Context: {what} in “{doc}”", { what: tg.label || tg.kind, doc: tg.docName || t("no document") })), go);
  };
  paintTarget();
  // sub-threads (chat.parent, ui/vibe/context.js): a bar with the way back and "Use in main thread"
  const threadBar = h("div.of-vthreadbar.hidden", { role: "note" });
  const paintThread = () => {
    const p = session.chat?.parent;
    threadBar.classList.toggle("hidden", !p);
    if (!p) return threadBar.replaceChildren();
    const back = h("button.of-btn.of-btn--sm", { type: "button" }, iconEl("arrow-return-right"), t("Back to main thread"));
    back.addEventListener("click", () => session.openChat(p.id).then((s) => !s && app.toast(t("The main thread was deleted."), "warning", 2400)));
    const use = h("button.of-btn.of-btn--sm", { type: "button", title: t("Opens the main thread with the last answer of this sub-thread in the composer; you decide whether to send it.") }, t("Use in main thread"));
    use.addEventListener("click", async () => {
      const last = [...session.chat.messages].reverse().find((m) => m.role === "assistant" && messageMarkdown(m).trim());
      const title = session.chat.title;
      const s = await session.openChat(p.id);
      if (!s) return app.toast(t("The main thread was deleted."), "warning", 2400);
      if (last) vs.chat?.setInput(t("Result from the sub-thread “{title}”:", { title }) + `\n\n${messageMarkdown(last)}`);
    });
    threadBar.replaceChildren(iconEl("diagram-2"), h("span", t("Sub-thread of “{title}”", { title: p.title || t("a chat") })), back, use);
  };
  paintThread();
  const main = h("div.of-vchat__main", threadBar, targetBar, scroller, jump);

  // ---- follow the bottom while the assistant streams; stop when the user scrolls up
  let stick = true;
  let lastTop = 0;
  let raf = 0;
  const gap = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  const reduced = () => document.documentElement.classList.contains("of-reduce-motion");
  const showJump = (on) => {
    jump.classList.toggle("hidden", !on);
    if (!on) jump.classList.remove("fresh");
  };
  const follow = () => {
    if (!stick) {
      if (!jump.classList.contains("hidden")) jump.classList.add("fresh");
      return;
    }
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!thread.querySelector(".of-vempty")) scroller.scrollTop = scroller.scrollHeight; // the start page reads from the top
    });
  };
  const toBottom = (smooth = false) => {
    stick = true;
    showJump(false);
    if (smooth && !reduced()) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
    else follow();
  };
  scroller.addEventListener("scroll", () => {
    const top = scroller.scrollTop;
    if (gap() < 24) {
      stick = true;
      showJump(false);
    } else if (top < lastTop - 2) {
      stick = false;
      showJump(true);
    }
    lastTop = top;
  });
  jump.addEventListener("click", () => {
    toBottom(true);
    input.focus({ preventScroll: true });
  });
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(follow); // growing tool cards, images, a taller composer
    ro.observe(thread);
    ro.observe(scroller);
  }

  let msgIndex = -1; // index in session.chat.messages of the message being rendered (-1: live, not stored yet)
  registerVibeContext(vs);
  const tools = createToolCards({ settings: () => vibeStore.settings, saveSettings: (p) => vibeStore.saveSettings(p), onGrow: follow, cancelAgent: (id) => vs.hub.active?.agentMgr?.cancel(id, t("Cancelled by you.")), describe: (call) => (call.name === "ask_user" ? t("A question for you") : vs.hub.describeTool?.(call)), describeRefusal: (r) => refusalCard(app, r) });

  // ------------------------------------------------------------ transcript
  let cur = null; // current assistant bubble { body, text, all, tail, group, thinking }

  function assistantBubble() {
    if (cur) return cur;
    const body = h("div.of-vmsg__body");
    const el = h("div.of-vmsg.of-vmsg--assistant", h("div.of-vmsg__avatar", markEl()), body);
    if (msgIndex >= 0) el.dataset.index = String(msgIndex);
    markContext(el, "vibe-message", { role: "assistant", index: msgIndex, el });
    thread.append(el);
    cur = { el, body, text: "", all: [], textEl: null, tail: null, group: null, thinking: null, index: msgIndex };
    return cur;
  }
  const breakTools = (b) => {
    b.tail = null;
    b.group = null;
  };
  function endThinking(b, ms) {
    if (b.thinking && !b.thinking.done) b.thinking.finish(ms);
  }
  function appendText(delta) {
    const b = assistantBubble();
    endThinking(b);
    breakTools(b);
    b.text += delta;
    if (!b.textEl) {
      b.textEl = h("div.of-vmsg__text");
      b.body.append(b.textEl);
      b.all.push("");
      if (msgIndex < 0) b.stream = createStream(b.textEl, { instant: reduced, onGrow: follow });
    }
    b.all[b.all.length - 1] = b.text;
    if (b.stream) b.stream.push(delta);
    else b.textEl.replaceChildren(renderMarkdown(b.text));
    follow();
  }
  function endText() {
    if (cur) {
      cur.stream?.finish();
      cur.stream = null;
      cur.text = "";
      cur.textEl = null;
    }
  }
  /** The model writes its answer again (event "retry"): the unfinished text goes. */
  function dropText() {
    if (!cur?.textEl) return;
    const el = cur.textEl;
    endText();
    el.remove();
    cur.all.pop();
  }
  /** What waits for the person: a question, an approval or a plan. */
  const waiting = () => [...thread.querySelectorAll(".of-approval, .of-ask:not(.resolved), .of-plan:not(.resolved)")].at(-1);
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    const o = scroller.getBoundingClientRect();
    return r.height > 0 && r.bottom <= o.bottom + 2 && r.bottom > o.top + 24;
  };
  function reveal() {
    const el = waiting();
    if (!el) return;
    for (let g = el.closest(".of-tgroup"); g; g = null) if (!g.classList.contains("open")) g.querySelector(".of-tgroup__head").click();
    el.scrollIntoView({ block: el.offsetHeight > scroller.clientHeight ? "end" : "center", behavior: "auto" });
    el.querySelector("button, input, textarea")?.focus({ preventScroll: true });
  }
  /** The errors of an app that went back to the assistant: one line, the text on demand. */
  function checkNote(text) {
    const n = Number(/reported (\d+) problems/.exec(text)?.[1]) || 1;
    const list = /<app-output>\n([\s\S]*?)\n<\/app-output>/.exec(text)?.[1] || text;
    return h("details.of-vcheck", h("summary", iconEl("wrench"), h("span", t("{n, plural, one {The app reported # problem} other {The app reported # problems}}", { n }))), h("pre", list));
  }
  function userBubble(msg) {
    if (msg.auto || (isCheck(msg) && !/<app-output>|reported \d+ problems/.test(textOfMessage(msg)))) {
      const going = msg.auto === "continue";
      thread.append(h("details.of-vcheck", h("summary", iconEl(going ? "play-circle" : "check2-circle"), h("span", going ? t("Continued") : t("OpenFini compared the result with the task"))), h("pre", textOfMessage(msg))));
      return follow();
    }
    if (isCheck(msg)) {
      thread.append(checkNote(textOfMessage(msg)));
      return follow();
    }
    const blocks = typeof msg.content === "string" ? [{ type: "text", text: msg.content }] : msg.content;
    const body = h("div.of-vmsg__body");
    for (const b of blocks) {
      if (b.type === "text") {
        if (b.text.length > 1500 && b.text.startsWith("[Attached")) {
          body.append(h("div.of-vmsg__text", h("em", `${b.text.split("\n")[0]}`)));
          continue;
        }
        // mention chips travel as a "[Vibe context]" section: show them as chips, not as raw blocks
        const p = parseContextBlocks(b.text);
        const at = p.text.indexOf(CHECK_MARK);
        body.append(h("div.of-vmsg__text", at > 0 ? p.text.slice(0, at).trim() : p.text));
        if (at > 0) body.append(checkNote(p.text.slice(at)));
        if (p.chips.length) body.append(h("div.of-mchips.of-mchips--sent", { role: "list", "aria-label": t("Targets sent with this message") }, p.chips.map((c) => h("span.of-mchip", { role: "listitem", class: `of-mchip--${c.kind}` }, iconEl(CHIP_ICON[c.kind] || "at"), h("span", c.kind === "tool" ? `!${c.label}` : c.kind === "skill" ? `/${c.label}` : `@${c.label}`)))));
      } else if (b.type === "image") body.append(h("img.of-vmsg__img", { src: `data:${b.mime};base64,${b.data}`, alt: t("Attached image") }));
    }
    if (msg.open) body.append(sentAlong(msg.open, { off: stopSending }));
    const index = session.chat.messages.indexOf(msg);
    const uel = markContext(h("div.of-vmsg.of-vmsg--user", body), "vibe-message", { role: "user", index, el: body });
    if (msg.steer) body.prepend(h("small.of-vmsg__steer", t("said while Vibe was working")));
    if (session.chat.pins?.includes(index)) uel.classList.add("of-vmsg--pinned");
    uel.dataset.index = String(index);
    body.append(messageToolbar(vs, { role: "user", index: () => session.chat.messages.indexOf(msg), el: uel, getText: () => parseContextBlocks(textOfMessage(msg)).text, getMarkdown: () => messageMarkdown(msg), onEdit: () => editMessage(msg) }));
    thread.append(uel);
    follow();
  }
  /** What is open stays here from now on; the switch is in the settings of the tools. */
  async function stopSending() {
    await vibeStore.saveSettings({ sendOpen: false });
    app.toast(t("What is open is no longer sent along. Vibe reads it with its tools when it needs it. You can change this under Settings ▸ Artificial intelligence ▸ Tools."), "primary", 6000);
  }
  /** Puts a sent message back into the composer; sending it continues the conversation from that turn. */
  function editMessage(msg) {
    if (session.running) return;
    const text = parseContextBlocks(textOfMessage(msg)).text;
    const i = session.chat.messages.indexOf(msg);
    editing = i >= 0 && retryPlan(session.chat.messages, i) ? i : -1;
    editingIn = session.chat.messages;
    input.value = text;
    autosize();
    input.focus();
    app.toast(editing >= 0 ? t("Edit the message and send: the conversation continues from there.") : t("Edit and send it as a new message."), "primary", 2200);
  }
  /** Copy (and, on the newest answer, retry) under a finished assistant bubble. */
  function finishBubble(b, last) {
    if (!b || b.finished) return;
    b.finished = true;
    const text = b.all.filter(Boolean).join("\n\n");
    if (!text && !last) return;
    if (last) thread.querySelectorAll(".of-vact--retry").forEach((x) => x.remove());
    const index = b.index;
    const row = messageToolbar(vs, { role: "assistant", index: () => index, el: b.el, last, getText: () => text, getMarkdown: () => text, onRetry: () => retryLast(), onRetryAt: (i) => retryAt(i) });
    if (text.length > 2400) b.el.classList.add("of-vmsg--long");
    b.body.append(row);
  }
  function retryAt(i) {
    const plan = retryPlan(session.chat.messages, i);
    if (!plan || session.running) return;
    send(plan.text, plan.keep);
  }
  function retryLast() {
    if (session.running) return;
    const msgs = session.chat.messages;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (isRealUser(m)) {
        const t = textOfMessage(m);
        if (t) send(t);
        return;
      }
    }
  }
  const chooseModel = () => vs.openModelPicker(modelPill);
  const notice = (n) => note(n.text, n.kind === "mcp" ? "error" : "info", n.action === "model" ? { label: t("Choose another model"), run: chooseModel } : null);
  function note(text, kind = "info", action = null) {
    const el = h("div.of-vnote", { class: kind, role: kind === "error" ? "alert" : "status" }, iconEl(kind === "error" ? "exclamation-triangle" : "info-circle"), h("span.of-vnote__text", text));
    if (action) el.append(h("button.of-btn", { type: "button", onclick: () => { el.remove(); action.run(); } }, action.label));
    thread.append(el);
    follow();
  }

  function renderHistory() {
    empty(thread);
    tools.reset();
    pending.classList.add("hidden");
    cur = null;
    const msgs = session.chat.messages;
    if (!msgs.length) {
      thread.append(emptyState());
      return toBottom();
    }
    const results = new Map();
    for (const m of msgs) if (m.role === "user" && Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_result") results.set(b.toolUseId, b);
    for (const m of msgs) {
      msgIndex = msgs.indexOf(m);
      if (m.role === "user") {
        if (Array.isArray(m.content) && m.content.every((b) => b.type === "tool_result")) continue;
        finishBubble(cur, false);
        cur = null;
        userBubble(m);
      } else {
        // one bubble per run: the steps of a run (assistant, tool results, assistant, ...) share it
        const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
        for (const b of blocks) {
          if (b.type === "text" && b.text) appendText(b.text), endText();
          else if (b.type === "thinking" && b.text) {
            const bb = assistantBubble();
            breakTools(bb);
            const t = tools.thinking(bb);
            t.append(b.text);
            t.finish(-1);
          } else if (b.type === "tool_use") {
            const bb = assistantBubble();
            endText();
            tools.add(bb, b.id, b.name, b.input);
            const r = results.get(b.id);
            if (r) tools.end(b.id, r.content, r.isError, null);
            else tools.end(b.id, /* i18n-ignore: tool result */ "Aborted by the user.", true, null);
          }
        }
      }
    }
    finishBubble(cur, true);
    cur = null;
    msgIndex = -1;
    for (const n of session.limitNotes.values()) notice(n);
    paintPins();
    toBottom();
  }

  // pinned turns: a strip at the top of the transcript; clicking one scrolls to it
  function paintPins() {
    thread.querySelector(".of-vpins")?.remove();
    const pins = (session.chat.pins || []).filter((i) => i < session.chat.messages.length);
    for (const el of thread.querySelectorAll(".of-vmsg--pinned")) el.classList.remove("of-vmsg--pinned");
    if (!pins.length) return;
    const bar = h("nav.of-vpins", { "aria-label": t("Pinned messages") }, iconEl("pin-angle"));
    for (const i of pins) {
      const target = thread.querySelector(`.of-vmsg[data-index="${i}"]`);
      target?.classList.add("of-vmsg--pinned");
      const label = parseContextBlocks(textOfMessage(session.chat.messages[i])).text.replace(/\s+/g, " ").slice(0, 40) || t("Message");
      bar.append(h("button.of-vpins__item", { type: "button", onclick: () => target?.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" }) }, label));
    }
    thread.prepend(bar);
  }

  // ---- change sets (change-recorder.js): a badge + "View changes" on mutating tool cards, a summary card per run
  const openChanges = (o) => import("./diff-view.js").then((m) => m.openChangesDialog(vs, o));
  function decorateCard(id) {
    const rec = vs.changes?.call(id);
    if (!rec || rec.stat.empty) return;
    const btn = h("button.of-vchg", { type: "button", "aria-label": t("View changes: {stat}", { stat: badgeText(rec.stat) }) }, iconEl("file-earmark-diff"), h("span", t("View changes")), h("span.of-vchg__stat", badgeText(rec.stat)));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openChanges({ title: t("Changes by {tool}", { tool: rec.name }), set: rec.set, doc: rec.doc, runId: null });
    });
    tools.decorate(id, btn);
  }
  const undoRows = new Map(); // run id → repaint of the undo state in its summary card
  function undoRow(runId) {
    const row = h("span.of-vsum__undo");
    let seen = false; // the record is written right after the card
    undoRows.set(runId, () => {
      if (!row.isConnected && seen) return undoRows.delete(runId);
      const rec = session.runs.find((r) => r.run === runId);
      seen ||= !!rec;
      const last = session.undone.at(-1);
      const btn = (icon, label, title, run) => h("button.of-btn.of-btn--sm", { type: "button", title, disabled: session.running, onclick: run }, iconEl(icon), label);
      const newer = rec ? session.runs.length - 1 - session.runs.indexOf(rec) : 0;
      row.replaceChildren(...[
        rec && !newer ? btn("arrow-counterclockwise", t("Undo this run"), t("Restores every document and file this run changed"), () => undoRuns(app, session)) : null,
        !rec && last?.rec.run === runId ? btn("arrow-clockwise", t("Redo this run"), t("Puts the changes of this run back"), () => redoRun(app, session)) : null,
        !rec && seen && last?.rec.run !== runId ? h("small", session.undone.some((u) => u.rec.run === runId) ? t("Undone") : t("Undone or no longer undoable")) : null,
      ].filter(Boolean));
    });
    undoRows.get(runId)();
    return row;
  }
  const stepLists = new Map(); // run id → repaint of its steps (step-list.js)
  const paintUndo = () => [...undoRows.values(), ...stepLists.values()].forEach((f) => f());
  session.on("runs", paintUndo);
  session.on("status", paintUndo);
  session.on("chat", () => (undoRows.clear(), stepLists.clear()));

  async function runSummary(runId) {
    const r = runId && vs.changes?.run(runId);
    if (!r || r.stat.empty) return;
    const own = session.session;
    const [{ changeSummaryList }, { stepList }] = await Promise.all([import("./diff-view.js"), import("./step-list.js")]);
    if (session.session !== own || own.running || thread.querySelector(`.of-vsum[data-run="${CSS.escape(runId)}"]`)) return;
    const steps = stepList(app, session, runId);
    if (steps) stepLists.set(runId, steps.paint);
    const card = h("section.of-vsum", { "aria-label": t("Changes of this run"), "data-run": runId },
      h("div.of-vsum__head", iconEl("file-earmark-diff"), h("strong", t("Changed in this run")), h("span.of-vchg__stat", badgeText(r.stat))),
      changeSummaryList(r.set),
      steps?.el,
      h("div.of-vsum__acts",
        h("button.of-btn.of-btn--sm.of-btn--primary", { type: "button", onclick: () => openChanges({ title: t("Review changes"), set: r.set, doc: r.doc, runId }) }, iconEl("eye"), t("Review changes")),
        r.set.layers.length ? h("button.of-btn.of-btn--sm", { type: "button", onclick: () => vs.openTab("canvas") || vs.canvas?.compare(runId) }, iconEl("layout-split"), t("Before / after")) : null,
        undoRow(runId),
      ),
    );
    const anchor = thread.lastElementChild;
    if (anchor?.classList.contains("of-vusage")) anchor.before(card);
    else thread.append(card);
    follow();
  }

  // ---- building apps: the plan of a new app and the automatic correction (docs/vibe-studio.md ▸ "Building apps")
  let planEl = null;
  async function showPlan(p) {
    const { planCard } = await import("./plan-card.js");
    if (session.session.pendingPlan !== p || planEl?.plan === p) return;
    showPending(false);
    const b = assistantBubble();
    endText();
    breakTools(b);
    planEl = planCard(p);
    planEl.plan = p;
    b.body.append(planEl);
    follow();
  }
  session.on("propose", showPlan);
  session.on("plan-answer", (r) => {
    planEl?.close();
    planEl = null;
    if (!r) return;
    showPending(true);
    if (matchMedia("(min-width: 900px)").matches) vs.openTab("canvas"); // the app appears there
  });
  let fixEl = null;
  session.on("fix", (st) => {
    const text = {
      checking: st.round ? t("Checking the app again…") : t("Checking the app…"),
      fixing: t("{n, plural, one {Fixing # problem} other {Fixing # problems}} (round {round} of {max})…", { n: st.problems?.length || 0, round: st.round, max: st.max }),
      clean: st.round ? t("The problems are fixed.") : t("Checked: no problems."),
      unchecked: st.note,
      "gave-up": { rounds: t("Some problems are left after {n} rounds.", { n: st.round }), cost: t("Stopped: the limit for automatic fixes is used up."), same: t("The same problem came back, so automatic fixing stopped.") }[st.reason],
    }[st.state];
    fixEl?.remove();
    if (!text) return;
    fixEl = h("div.of-vnote", { role: "status" }, iconEl(st.state === "clean" ? "check2-circle" : st.state === "gave-up" ? "exclamation-triangle" : "wrench"), h("span.of-vnote__text", text));
    const last = !["checking", "fixing"].includes(st.state);
    if (last && st.state === "gave-up") fixEl.append(h("button.of-btn", { type: "button", onclick: () => session.send(`${t("Fix the problems this app reports.")}\n\n${st.report}`) }, t("Try again")));
    thread.append(fixEl);
    if (last) fixEl = null;
    follow();
  });

  function askCard(q) {
    const b = assistantBubble();
    endText();
    breakTools(b);
    const free = q.allowText !== false;
    const choices = q.choices?.length ? q.choices : (q.options || []).map((label) => ({ label }));
    const input = h("input.of-ask__in", { type: "text", ...ta({ placeholder: "Your answer…" }), "aria-label": q.question });
    const close = (v) => {
      card.classList.add("resolved");
      card.querySelector(".of-ask__row").replaceChildren(h("em", v));
    };
    const answer = (v) => {
      if (!v) return;
      close(v);
      q.resolve(v);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") answer(input.value.trim());
    });
    const card = h("div.of-ask", { role: "group", ...ta({ "aria-label": t("Question from Vibe") }) }, h("div.of-ask__q", iconEl("question-circle"), h("span", q.question)), h("div.of-ask__row", ...choices.map((o) => h("button.of-btn.of-ask__choice", { type: "button", onclick: () => answer(o.label) }, h("span", o.label), o.description ? h("small", o.description) : null)), free ? input : null, free ? h("button.of-btn.of-btn--primary", { type: "button", onclick: () => answer(input.value.trim()) }, t("Send")) : null));
    asks.set(q, close);
    b.body.append(card);
    follow();
    // never out of the hands of someone who is writing
    setTimeout(() => !composerBusy() && card.querySelector(free ? "input" : "button")?.focus({ preventScroll: true }), 50);
  }
  const asks = new Map(); // question → closes its card
  const composerBusy = () => document.activeElement?.closest?.(".of-composer") && !!input.value.trim();
  /** Requests can be answered elsewhere too: in the live transcript, by voice, by Stop. */
  function syncRequests() {
    const s = session.session;
    tools.syncApprovals(s.pendingApprovals.map((r) => r.id));
    for (const [q, close] of asks) {
      if (s.pendingAsks.includes(q)) continue;
      asks.delete(q);
      const card = [...thread.querySelectorAll(".of-ask:not(.resolved)")].find((c) => c.querySelector(".of-ask__q span")?.textContent === q.question);
      if (card) close(q.answer || t("Answered"));
    }
  }

  function emptyState() {
    // a handful of ideas from a curated pool (vibe/ideas.js): the studio you came from first, "More ideas" rotates
    const studio = ["code", "pixel", "vector", "layout", "office", "scene"].includes(app.studio) ? app.studio : "";
    let round = 0;
    const grid = h("div.of-vempty__ideas");
    const draw = () => grid.replaceChildren(...pickIdeas(studio, round).map((i) => { const p = t(i.prompt); return h("button.of-videa", { type: "button", onclick: () => { input.value = p; autosize(); input.focus(); } }, h("strong", t(i.title)), h("span", p.length > 90 ? `${p.slice(0, 88)}…` : p), h("small", t(IDEA_GROUP_LABELS[i.group]))); }));
    draw();
    return h(
      "div.of-vempty",
      h("div.of-vempty__logo", markEl()),
      h("h1", t("What do you want to make?")),
      h("p", t("Vibe works inside OpenFini. Describe it — it draws, edits photos, lays out pages and builds websites and apps with your studios, and you can undo everything in one click.")),
      // no AI is connected yet: the way without an account comes first
      platform.isDesktop && !vibeStore.settings.activeProvider ? h("button.of-btn.of-btn--primary.of-vempty__local", { type: "button", onclick: () => import("./settings-ai.js").then((m) => m.openLocalModels(app)) }, iconEl("shield-lock"), t("Set up private AI on this device")) : null,
      grid,
      h("button.of-btn.of-vempty__more", { type: "button", onclick: () => { round++; draw(); } }, iconEl("shuffle"), t("More ideas")),
    );
  }

  // ------------------------------------------------------------ composer
  const input = h("textarea.of-composer__in", { rows: 1, ...ta({ placeholder: "Ask Vibe to design, edit or build something…  (@ files and layers, / skills, ! tools)", "aria-label": t("Message Vibe") }) });
  const chips = h("div.of-composer__chips");
  let files = [];
  let editing = -1; // index of a sent message being edited (sending forks the chat there)
  let editingIn = null; // and the transcript it belongs to: in another chat the text is a new message
  const fileInput = h("input", { type: "file", multiple: true, style: { display: "none" }, accept: "image/*,.pdf,.ai,.psd,.psb,.idml,.sketch,.txt,.md,.csv,.json,.html,.css,.js,.svg,.xml,.yml,.yaml,.ts,.py,.sql" });
  const tip = (icon, label, onClick, extra = {}) => {
    const b = iconButton({ icon, label: t(label), onClick });
    b.setAttribute("data-tip", t(label));
    for (const [k, v] of Object.entries(extra)) b.setAttribute(k, v);
    return b;
  };
  // one attach button: a click opens a small menu (file or a screenshot of the current page); the prompt library lives in the "/" menu
  const attach = tip("paperclip", t("Attach files or images"), () => openAttachMenu(attach), { "aria-haspopup": "menu" });
  const mic = tip("mic", t("Dictate (speech input)"), () => dictate());
  const toolsBtn = tip("tools", t("Tools for this chat"), () => openToolsPopover(toolsBtn), { "aria-haspopup": "dialog" });
  // what the next request sends (context-panel.js, lazy): tokens per item, drop items, memory for this chat
  const ctxBtn = tip("stack", "Context window", () => openContext(ctxBtn), { "aria-haspopup": "dialog" });
  const sendBtn = h("button.of-composer__send", { type: "button", ...ta({ "aria-label": t("Send") }) }, iconEl("arrow-up"));
  // while a run is active: Stop stays, and a draft can be said now (Enter) or kept for afterwards
  const stopBtn = h("button.of-composer__send.running", { type: "button", hidden: true, "aria-label": t("Stop"), title: t("Stop (Esc)"), onclick: () => session.abort() }, iconEl("stop-fill"));
  const laterBtn = h("button.of-btn.of-btn--sm.of-composer__later", { type: "button", hidden: true, "aria-label": t("Afterwards"), title: t("Send it when this run has ended (Ctrl+Enter)"), onclick: () => send(undefined, null, "after") }, iconEl("clock-history"), h("span", t("Afterwards")));
  const paintSend = () => {
    const { running } = session;
    const can = !!input.value.trim() || files.length > 0 || mentions.chips.length > 0;
    stopBtn.hidden = !running;
    laterBtn.hidden = !running || !can;
    sendBtn.hidden = running && !can;
    sendBtn.classList.toggle("idle", !can);
    sendBtn.setAttribute("aria-disabled", String(!can));
    sendBtn.setAttribute("aria-label", running ? t("Say it now") : t("Send"));
    sendBtn.title = running ? t("Say it now: Vibe reads it at its next step (Enter)") : t("Send (Enter)");
  };
  const modelPill = h("button.of-pill-btn.of-composer__model", { type: "button", "aria-haspopup": "dialog", "data-tip": t("Model for this chat") });
  const modePill = h("button.of-pill-btn.of-composer__mode", { type: "button", "aria-haspopup": "menu", ...ta({ tip: "How much Vibe may do without asking" }) });
  const thinkPill = h("button.of-pill-btn.of-composer__think", { type: "button", "aria-haspopup": "menu", hidden: true, ...ta({ tip: "How much this model thinks before it answers" }) });
  const suggestEl = h("div.of-skillsug.hidden", { role: "status", "aria-live": "polite" });

  // slash commands: /skill-name, /new, /undo, /clear, /create-skill (the "/" menu of composer-mentions.js)
  let skillCache = [];
  const loadSkills = () => vs.allSkills?.().then((l) => (skillCache = l)).catch(() => {});
  loadSkills();
  vibeStore.on("change", (g) => (g === "skills" || g === "all") && loadSkills());
  const useSkill = async (s, rest = "") => {
    let args = null;
    if (s.params?.length) {
      const { skillArgsDialog } = await import("./skill-form.js");
      args = await skillArgsDialog(s);
      if (!args) return;
    }
    mentions.add({ kind: "skill", name: s.name, args: args || undefined });
    if (rest && !input.value.trim()) input.value = rest;
    autosize();
    input.focus();
  };
  vs.useSkill = useSkill;
  const COMMANDS = () => [
    { name: "new", hint: t("Start a new chat (other chats keep running)"), run: () => session.newChat() },
    { name: "undo", hint: t("Undo the last AI run of this chat"), run: () => undoRuns(app, session) },
    { name: "screenshot", hint: t("Attach a screenshot of the current page"), run: () => attachScreenshot() },
    { name: "prompt-library", hint: t("Prompt library: recent and saved prompts, templates"), run: () => openLibrary(input) },
    { name: "clear", hint: t("Clear the draft and its chips"), run: () => { input.value = ""; mentions.clear(); files = []; renderChips(); } },
    { name: "stop-all", hint: t("Stop every running chat and sub-agent"), run: () => app.toast(t("Stopped {hub} chat(s).", { hub: vs.hub.stopAll() }), "primary", 1500) },
    { name: "create-skill", hint: t("Turn what Vibe did in this chat into a reusable skill (draft)"), run: () => (input.value = /* i18n-ignore: prompt */ "Distill the workflow you performed in this chat into a reusable skill: call create_skill with a concrete numbered workflow (exact tools and arguments that worked), rules with numbers, {{param}} placeholders for what changes between uses (declare them in params), token-saving tips and a ## Verify section. Keep it under 120 lines.") },
    { name: "skills", hint: t("Manage skills (Settings ▸ Artificial intelligence ▸ Skills)"), run: () => vs.openTab("skills") },
    { name: "tools", hint: t("Manage tools and MCP servers (Settings ▸ Artificial intelligence ▸ Tools)"), run: () => vs.openTab("tools") },
    ...(skillCache.length ? skillCache : vs.skills() || []).map((s) => ({ skill: true, name: s.name, hint: `${s.argumentHint ? `[${s.argumentHint}] ` : s.params?.length ? `[${s.params.map((p) => p.name).join(", ")}] ` : ""}${s.description}`, run: (rest) => useSkill(s, rest) })),
  ];
  const mentions = createMentions({ vs, input, commands: COMMANDS, onChange: () => paintSend() });
  let voiceOn = false; // voice chat: speech in, reply read aloud, listen again
  const voiceBtn = tip("volume-up", "Voice chat", () => toggleVoice(), { "aria-pressed": "false" });
  const openContext = (anchor) => import("./context-panel.js").then((m) => m.openContextPanel(vs, anchor, { draft: input.value }));
  const toolsOff = () => session.overrides?.disabledTools?.length > 0;
  const bar = createComposerBar(app, {
    lead: [attach, mic],
    extras: [
      { el: voiceBtn, item: () => ({ label: t("Voice chat"), icon: "volume-up", checked: voiceOn, run: () => toggleVoice() }), changed: () => voiceOn },
      { el: toolsBtn, item: (at) => ({ label: `${t("Tools for this chat")}: ${toolsOff() ? t("some are off") : t("all are on")}`, icon: "tools", run: () => openToolsPopover(at) }), changed: toolsOff },
      { el: ctxBtn, item: (at) => ({ label: t("Context window"), icon: "stack", run: () => openContext(at) }) },
      { el: thinkPill, pill: true, item: () => ({ label: thinkingLabel(thinkingNow().value), icon: "lightbulb", items: thinkingItems() }), changed: () => thinkingNow().value !== thinkingNow().facts?.standard },
    ],
    fold: [ctxBtn, toolsBtn, voiceBtn, thinkPill],
    model: modelPill,
    mode: modePill,
    later: { el: laterBtn, item: () => ({ label: t("Send after this run"), icon: "clock-history", shortcut: "Mod+Enter", disabled: laterBtn.hidden, run: () => send(undefined, null, "after") }) },
    stop: stopBtn,
    send: sendBtn,
  });
  const box = h("div.of-composer", suggestEl, mentions.chipsEl, chips, input, bar.el, mentions.popover, mentions.live);
  const whereEl = h("p.of-composer__hint");
  const root = h("div.of-vchat", main, h("div.of-vchat__dock", createNowLine(app, vs.hub, session, { reveal, seen: () => !waiting() || inView(waiting()), other: (b) => otherModels(app, vs, session, b) }), createQueueList(session, { note }), box, whereEl));

  // grows with the text up to 40% of the panel height (max 220 px), then scrolls inside
  const autosize = () => {
    input.style.height = "auto";
    const max = Math.max(60, Math.min(220, Math.round((root.clientHeight || 600) * 0.4)));
    input.style.height = `${Math.min(max, input.scrollHeight)}px`;
    input.style.overflowY = input.scrollHeight > max ? "auto" : "hidden";
    paintSend();
  };
  input.addEventListener("input", () => {
    if (!rec) speech?.stopSpeaking(); // typing interrupts a reading (dictation fills the field itself)
    autosize();
    mentions.update();
    suggest();
  });
  input.addEventListener("keyup", (e) => (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") && mentions.update());

  // "Use skill X?" chip: cheap BM25 match of the draft against skill names, descriptions, tags and when-to-use
  let sugTimer = 0;
  const dismissed = new Set();
  function suggest() {
    clearTimeout(sugTimer);
    sugTimer = setTimeout(async () => {
      const text = input.value.trim();
      const hide = () => suggestEl.classList.add("hidden");
      if (vibeStore.settings.suggestSkills === false || text.length < 12 || text.startsWith("/") || mentions.chips.some((c) => c.kind === "skill") || !skillCache.length) return hide();
      const { suggestSkills } = await vs.hub.ai();
      const best = suggestSkills(text, skillCache, { limit: 1, min: 2 })[0];
      if (!best || dismissed.has(best.skill.name)) return hide();
      const s = best.skill;
      suggestEl.replaceChildren(
        iconEl("mortarboard"),
        h("span", t("Use this skill?"), " ", h("strong", s.name)),
        h("button.of-btn.of-btn--sm", { type: "button", onclick: () => { suggestEl.classList.add("hidden"); useSkill(s).then(() => autosize()); } }, t("Use")),
        h("button.of-skillsug__x", { type: "button", "aria-label": t("Do not suggest {name} again in this chat", { name: s.name }), onclick: () => { dismissed.add(s.name); hide(); } }, "×"),
      );
      suggestEl.classList.remove("hidden");
    }, 300);
  }

  let chipUrls = [];
  function renderChips() {
    empty(chips);
    chipUrls.forEach((u) => URL.revokeObjectURL(u));
    chipUrls = [];
    paintSend();
    files.forEach((f, i) => chips.append(h("span.of-chip2", { title: f.name }, /^image\//.test(f.type) ? h("img", { src: (chipUrls[i] = URL.createObjectURL(f)), alt: "" }) : iconEl("file-earmark"), h("span.of-chip2__name", f.name),/\.(pdf|ai|psd|psb|idml|sketch)$/i.test(f.name) ? h("button", { type: "button", class: "of-chip2__open", title: t("Import this file into OpenFini so the assistant can work with it"), onclick: async () => { try { await app.openFile({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), mime: f.type }); } catch (err) { app.toast(err.message, "danger", 5000); } } }, t("Open as document")) : null, h("button", { type: "button", "aria-label": t("Remove {name}", { name: f.name }), onclick: () => { files.splice(i, 1); renderChips(); } }, "×"))));
  }
  function addFiles(list) {
    for (const f of list) if (files.length < 8) files.push(f);
    renderChips();
  }
  fileInput.addEventListener("change", () => {
    addFiles([...fileInput.files]);
    fileInput.value = "";
  });
  box.addEventListener("dragover", (e) => {
    e.preventDefault();
    box.classList.add("drop");
  });
  box.addEventListener("dragleave", () => box.classList.remove("drop"));
  box.addEventListener("drop", (e) => {
    box.classList.remove("drop");
    if (mentions.handleDrop(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      e.stopPropagation();
      addFiles([...e.dataTransfer.files]);
    }
  });
  input.addEventListener("paste", (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (imgs.length) {
      e.preventDefault();
      addFiles(imgs);
    }
  });

  function openAttachMenu(anchor) {
    const r = anchor.getBoundingClientRect();
    showContextMenu(app, r.left, Math.max(8, r.top - 12 - 70), [
      { label: t("Attach file…"), icon: "paperclip", run: () => fileInput.click() },
      { label: t("Attach screenshot of current page"), icon: "camera", disabled: !app.doc, run: () => attachScreenshot() },
    ]);
  }

  async function attachScreenshot() {
    const page = app.page;
    if (!app.doc || !page) return app.toast(t("Open a document first."), "warning", 2000);
    try {
      const { exportRaster } = await import("../../core/io.js");
      const k = Math.min(1, 1600 / Math.max(page.w, page.h));
      const r = await exportRaster(app, { page, format: "png", scale: k });
      addFiles([new File([r.bytes], `${(page.name || app.doc.name || "page").replace(/[^\w.-]+/g, "_")}.png`, { type: "image/png" })]);
    } catch (err) {
      app.toast(err?.message || t("Could not capture the page."), "warning", 3000);
    }
  }

  // prompt library: recent prompts (local), saved prompts with names, and per-studio templates
  const SAVED_KEY = "of-vibe-saved-prompts";
  const readSaved = () => {
    try {
      return JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
    } catch {
      return [];
    }
  };
  const TEMPLATES = [
    ["Vector", t("Design a clean logo for {name}: three variations with different color schemes.")],
    ["Pixel", t("Brighten the shadows, add warmth and a subtle vignette with adjustment layers.")],
    ["Layout", t("Lay out a one-page flyer for {event}: headline, date, place and a call to action.")],
    ["Code", t("Add a responsive navigation bar with a mobile menu to the website.")],
    ["Office", t("Proofread the document, fix grammar and keep my tone.")],
  ];
  function openLibrary(anchor) {
    const r = anchor.getBoundingClientRect();
    const saved = readSaved();
    const recent = mentions.recentPrompts().slice(0, 8);
    const put = (text) => {
      input.value = text;
      autosize();
      input.focus();
    };
    const items = [];
    if (recent.length) items.push({ label: t("Recent prompts"), disabled: true }, ...recent.map((p) => ({ label: p.length > 60 ? `${p.slice(0, 60)}…` : p, icon: "clock-history", run: () => put(p) })), "-");
    if (saved.length) items.push({ label: t("Saved prompts"), disabled: true }, ...saved.map((p) => ({ label: p.name, icon: "bookmark-star", run: () => put(p.text) })), "-");
    items.push({ label: t("Templates"), disabled: true }, ...TEMPLATES.map(([s, p]) => ({ label: `${s}: ${p.slice(0, 50)}…`, icon: "lightbulb", run: () => put(p) })), "-");
    items.push({ label: t("Save the current prompt…"), icon: "bookmark-plus", disabled: !input.value.trim(), run: async () => {
      const { promptDialog } = await import("../dialogs.js");
      const name = await promptDialog?.({ title: t("Save prompt"), label: t("Name"), value: input.value.trim().slice(0, 40) });
      if (!name) return;
      const list = readSaved().filter((x) => x.name !== name);
      list.unshift({ name, text: input.value.trim() });
      try {
        localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 50)));
        app.toast(t("Prompt saved."), "success", 1400);
      } catch {
        app.toast(t("Could not save the prompt in this browser."), "warning", 2400);
      }
    } });
    if (saved.length) items.push({ label: t("Delete saved prompts…"), icon: "trash3", run: () => { try { localStorage.removeItem(SAVED_KEY); } catch { /* ignore */ } } });
    showContextMenu(app, r.left, Math.max(8, r.top - 12 - Math.min(480, items.length * 30)), items);
  }

  // per-chat tool groups: switched-off groups go to the chat's overrides (session.settings merges them)
  async function openToolsPopover(anchor) {
    const { TOOL_GROUPS } = await import("../../vibe/tools/index.js");
    const off = new Set(session.overrides?.disabledTools || []);
    const r = anchor.getBoundingClientRect();
    const items = Object.entries(TOOL_GROUPS).map(([g, names]) => ({
      label: `${g} (${names.length})`,
      checked: !names.every((n) => off.has(n)),
      run: () => {
        const all = names.every((n) => off.has(n));
        for (const n of names) all ? off.delete(n) : off.add(n);
        session.setOverrides({ disabledTools: off.size ? [...off] : null });
        paintPills();
      },
    }));
    if (session.settings().compactTools) items.unshift({ note: t("All tools are there: the assistant starts with a short list for what is open and looks up the others when it needs them.") }, "-");
    items.push("-", { label: t("Turn every group on"), disabled: !off.size, run: () => { session.setOverrides({ disabledTools: null }); paintPills(); } }, { label: t("Manage tools and MCP servers…"), icon: "gear", run: () => vs.openTab("tools") });
    showContextMenu(app, r.left, Math.max(8, r.top - 12 - Math.min(520, items.length * 30)), items);
  }

  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (mentions.handleKey(e)) return;
    if (e.key === "Escape" && session.running) return session.abort();
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(undefined, null, e.ctrlKey || e.metaKey ? "after" : "now");
    }
  });
  sendBtn.addEventListener("click", () => send());

  /** `when`: during a run "now" (read at the next step) or "after" (a request of its own when the run has ended). */
  async function send(override, keep = null, when = "now") {
    const own = typeof override !== "string";
    let text = own ? input.value.trim() : override.trim();
    if (!text && !files.length && !(own && mentions.chips.length)) return;
    const { running } = session;
    if (running && !own) return;
    speech?.stopSpeaking();
    // typed "@selection" without a chip still works (older habit): it becomes a selection chip
    if (own && /(^|\s)@selection\b/.test(text) && app.selection.length && !mentions.chips.some((c) => c.kind === "selection")) {
      text = text.replace(/(^|\s)@selection\b/g, "$1the selected layers").trim();
      mentions.add({ kind: "selection" });
    }
    const f = own ? files : [];
    const draft = input.value;
    const chipList = own ? mentions.chips.slice() : [];
    const message = own ? mentions.compose(text || (f.length ? t("Please look at the attached files.") : "")) : text;
    const edited = editing;
    if (own) {
      // edit and resend: continue from the edited turn
      if (!running && editing >= 0 && editingIn === session.chat.messages) keep = retryPlan(editingIn, editing)?.keep;
      editing = -1;
    }
    if (own) {
      mentions.rememberPrompt(text);
      files = [];
      renderChips();
      mentions.clear();
      input.value = "";
    }
    autosize();
    suggestEl.classList.add("hidden");
    toBottom(true);
    input.focus({ preventScroll: true });
    if (running) return void (when === "after" ? session.enqueue(message, f) : session.steer(message, f));
    try {
      await session.send(message || t("Please look at the attached files."), f, keep);
    } catch (err) {
      // nothing was sent: give the draft back
      if (own && !input.value) {
        input.value = draft;
        files = f;
        for (const c of chipList) mentions.add(c);
        renderChips();
        autosize();
        if (keep) editing = edited;
      }
      note(tm(err.message), "error", { label: t("Try again"), run: () => (own ? send() : send(override, keep)) });
    }
  }

  // speech input, spoken replies and voice chat (vibe/speech-runtime.js, loaded on first use; docs/vibe-voice.md)
  const voiceCfg = () => vibeStore.settings.voice || {};
  const sttEngine = () => voiceCfg().stt || "system";
  const speechLang = () => {
    const l = app.i18n?.locale?.() || "en";
    return l.includes("-") ? l : { de: "de-DE", en: "en-US" }[l] || l;
  };
  let speech = null; // the runtime module once loaded
  let rec = null;
  const loadSpeech = async () => (speech ||= await import("../../vibe/speech-runtime.js"));
  function stopVoice() {
    voiceOn = false;
    voiceBtn.classList.remove("active");
    voiceBtn.setAttribute("aria-pressed", "false");
    bar.paint();
    rec?.stop();
    speech?.stopSpeaking();
  }
  async function dictate({ auto = false } = {}) {
    if (rec) return rec.stop();
    const R = await loadSpeech();
    R.stopSpeaking();
    const local = sttEngine() === "local";
    if (!local && (sttEngine() === "off" || !R.systemSttAvailable())) {
      app.toast(t("Speech input is off or not available here (Settings ▸ Artificial intelligence ▸ Voice)."), "warning", 3000);
      return stopVoice();
    }
    const base = input.value;
    let heard = "";
    mic.classList.add("active");
    try {
      // local: a registered on-device engine (platform/engines.js); none is bundled, listenLocal says so
      rec = await (local ? R.listenLocal : R.listen)({
        model: voiceCfg().sttModel || "",
        lang: speechLang(),
        continuous: !auto, // voice chat: one utterance, then send
        onText: (text) => {
          heard = text;
          input.value = `${base} ${text}`.trim();
          autosize();
        },
        onEnd: async () => {
          mic.classList.remove("active");
          rec = null;
          if (!auto || !voiceOn) return;
          // a bare yes can be misheard and can be the answer to a question: the person sends it by hand
          if ((await import("../../vibe/grave.js")).isYes(heard)) {
            stopVoice();
            return app.toast(t("“{text}” was not sent by itself. Press Enter to send it.", { text: heard.trim() }), "info", 5000);
          }
          heard.trim() ? send() : stopVoice();
        },
        onError: (e) => ["no-speech", "aborted"].includes(e.code) || import("../../vibe/voice-input.js").then((m) => app.toast(t(m.PROBLEMS[m.problemOf(e)]), "warning", 6000)),
      });
    } catch (e) {
      mic.classList.remove("active");
      rec = null;
      app.toast(e.message, "warning", 3000);
    }
  }
  /** Reads the newest answer aloud (spoken replies or voice chat), then listens again in voice chat. */
  async function speakReply() {
    if ((!voiceOn && !voiceCfg().tts) || app.voice?.speaks(session.id)) return; // the voice bar answers itself
    const last = [...session.chat.messages].reverse().find((m) => m.role === "assistant" && messageMarkdown(m).trim());
    if (!last) return;
    const R = await loadSpeech();
    try {
      await R.speak(messageMarkdown(last), voiceCfg(), app.i18n?.locale?.() || "en");
    } catch (e) {
      app.toast(e.message, "warning", 4000);
      return stopVoice();
    }
    if (voiceOn && !session.running && !R.isSpeaking()) dictate({ auto: true });
  }
  function toggleVoice() {
    if (voiceOn) return stopVoice();
    voiceOn = true;
    voiceBtn.classList.add("active");
    voiceBtn.setAttribute("aria-pressed", "true");
    bar.paint();
    dictate({ auto: true });
  }
  const paintVoice = () => {
    voiceBtn.hidden = !voiceCfg().voiceMode;
    mic.hidden = sttEngine() === "off" || (sttEngine() === "system" && !(window.SpeechRecognition || window.webkitSpeechRecognition));
    if (voiceBtn.hidden && voiceOn) stopVoice();
  };
  paintVoice();
  // ------------------------------------------------------------ pills
  const MODES = { careful: N_("Ask for every change"), balanced: N_("Ask for risky steps"), auto: N_("Auto-apply") };
  const MODES_SHORT = { careful: N_("Always ask"), balanced: N_("Ask if risky"), auto: N_("Applies everything") };
  app.vibeWhere = () => whereItGoes(session);
  function paintPills() {
    whereEl.textContent = `${t("Vibe can make mistakes. Changes can be undone in the Activity tab or with Ctrl+Z.")} ${whereItGoes(session)}`;
    app.emit("vibestatus");
    const s = session.settings ? session.settings() : vibeStore.settings;
    const ov = session.overrides || {};
    const p = s.activeProvider ? vibeStore.provider(s.activeProvider) : null;
    const model = `${s.activeProvider && s.model ? `${t(p?.label || "Provider")} · ${s.model.split("/").pop()}` : t("Demo (offline)")}${ov.model ? ` ${t("(this chat)")}` : ""}${(s.routes || []).some((r) => r.id === s.activeRoute && r.targets.some((x) => x.enabled !== false)) && ov.fallback !== false ? " ↪" : ""}`;
    modelPill.replaceChildren(...pillContent("cpu", model, s.activeProvider && s.model ? s.model.split("/").pop() : t("Demo (offline)")), iconEl("chevron-down"));
    modelPill.setAttribute("aria-label", `${t("Model for this chat")}: ${model}`);
    modelPill.setAttribute("data-tip", `${t("Model for this chat")}: ${model}`);
    const mode = `${t(MODES[s.approval])}${ov.approval ? ` ${t("(this chat)")}` : ""}`;
    modePill.replaceChildren(...pillContent(s.approval === "auto" ? "lightning-charge" : s.approval === "careful" ? "shield-check" : "shield", mode, t(MODES_SHORT[s.approval])));
    modePill.dataset.mode = s.approval;
    modePill.setAttribute("aria-label", `${t("How much Vibe may do without asking")}: ${mode}`);
    modePill.setAttribute("data-tip", `${t("How much Vibe may do without asking")}: ${mode}`);
    paintVoice();
    const thinking = thinkingNow({ ask: true });
    thinkPill.hidden = !thinking.facts; // nothing to set for this model, or not known yet
    thinkPill.setAttribute("aria-label", thinkingLabel(thinking.value));
    thinkPill.setAttribute("data-tip", thinkingLabel(thinking.value));
    thinkPill.classList.toggle("changed", !!thinking.facts && thinking.value !== thinking.facts.standard);
    if (thinking.facts) thinkPill.replaceChildren(...pillContent("lightbulb", thinkingLabel(thinking.value)));
    paintSend();
    bar.fit();
    bar.paint();
  }
  /** What can be set about the thinking of this chat's model, and what is set. */
  function thinkingNow(o) {
    const s = session.settings();
    const [id, model] = [s.activeProvider, s.model];
    return { id, model, facts: vs.hub.thinking.facts(id, model, o), value: vs.hub.thinking.choice(id, model) };
  }
  function thinkingItems() {
    const { id, model, facts, value } = thinkingNow();
    return thinkingOptions(facts).map((k) => ({ label: t(LEVEL_NAMES[k]), checked: value === k, run: () => vs.hub.thinking.choose(id, model, k) }));
  }
  modelPill.addEventListener("click", () => vs.openModelPicker(modelPill));
  modePill.addEventListener("click", () => {
    const r = modePill.getBoundingClientRect();
    const own = session.overrides?.approval;
    const toggle = (key, label) => ({ label, checked: vibeStore.settings[key] !== false, run: () => vibeStore.saveSettings({ [key]: vibeStore.settings[key] === false }) });
    // how long it works before it comes back; never changes what needs a yes
    const level = session.settings().autonomy ?? null;
    const LEVELS = [[null, t("Automatic")], ["ask", t("Ask often")], ["balanced", t("Ask when it matters")], ["through", t("Work through, note questions for later")]];
    showContextMenu(app, r.left, Math.max(8, r.top - 370), [
      ...Object.entries(MODES).map(([k, v]) => ({ label: t(v), checked: (own || vibeStore.settings.approval) === k, run: () => (own ? session.setOverrides({ approval: k }) : vibeStore.saveSettings({ approval: k })) })),
      { label: own ? t("Use the default mode in this chat") : t("Pin this mode to this chat (then changes apply only here)"), run: () => session.setOverrides({ approval: own ? null : vibeStore.settings.approval }) },
      "-",
      { label: t("How independently Vibe works"), disabled: true },
      ...LEVELS.map(([k, label]) => ({ label, checked: level === k, run: () => (session.overrides?.autonomy ? session.setOverrides({ autonomy: k }) : vibeStore.saveSettings({ autonomy: k })) })),
      "-",
      toggle("planApps", t("Show a plan before building an app")),
      toggle("autoFix", t("Fix errors in apps automatically")),
    ]);
  });
  thinkPill.addEventListener("click", () => {
    const r = thinkPill.getBoundingClientRect();
    const items = thinkingItems();
    showContextMenu(app, r.left, Math.max(8, r.top - 12 - items.length * 32), items);
  });
  vs.hub.thinking.on("change", paintPills);
  vibeStore.on("change", paintPills);
  session.on("status", paintPills);

  // ------------------------------------------------------------ session events
  const TAIL = { preparing: N_("Getting ready…"), thinking: N_("Thinking…"), checking: N_("Checking the result…"), network: N_("Waiting for the AI service…") };
  let quietTail = true;
  function paintTail() {
    const word = TAIL[session.runStatus?.state];
    const on = session.running && !quietTail && !!word;
    pending.classList.toggle("hidden", !session.running);
    pending.classList.toggle("quiet", !on);
    if (on && pendingText.textContent !== t(word)) pendingText.textContent = t(word);
  }
  const showPending = (on) => {
    quietTail = !on;
    paintTail();
    if (on) follow();
  };
  const resume = () => {
    const card = resumeCard(session, { fail: (err) => note(err.message, "error") });
    if (card) thread.append(card), follow();
  };
  session.on("run", () => (paintTail(), syncRequests()));
  session.on("chat", () => {
    paintTarget();
    paintThread();
    renderHistory();
    // switching to a chat that is still working: its live events are replayed next (hub SessionView)
    asks.clear();
    showPending(session.running);
    if (!session.running) runSummary(vs.hub.active?.runId), resume();
    paintPills();
    suggest();
  });
  session.on("open", (m) => {
    const body = thread.querySelector(`.of-vmsg--user[data-index="${session.chat.messages.indexOf(m)}"] .of-vmsg__body`);
    if (!body || body.querySelector(".of-vsent")) return;
    body.insertBefore(sentAlong(m.open, { off: stopSending }), body.lastElementChild);
    follow();
  });
  session.on("message", (m) => {
    if (thread.querySelector(".of-vempty")) empty(thread);
    thread.querySelectorAll(".of-vact--retry").forEach((x) => x.remove());
    finishBubble(cur, false);
    cur = null;
    userBubble(m);
    showPending(true);
    toBottom(true);
    paintSend();
  });
  session.on("event", (ev) => {
    switch (ev.type) {
      case "text":
        showPending(false);
        appendText(ev.delta);
        break;
      case "thinking": {
        showPending(false);
        const b = assistantBubble();
        if (!b.thinking || b.thinking.done) {
          endText();
          breakTools(b);
          b.thinking = tools.thinking(b);
        }
        b.thinking.append(ev.delta);
        break;
      }
      case "tool_start": {
        showPending(false);
        const b = assistantBubble();
        endThinking(b);
        endText();
        if (ev.name !== "propose_plan") tools.add(b, ev.id, ev.name, ev.input); // the card says it all
        break;
      }
      case "tool_end":
        tools.end(ev.id, ev.result, ev.isError, ev.ms);
        decorateCard(ev.id);
        if (session.running && !tools.running()) showPending(true);
        break;
      case "tool_note":
        tools.note(ev.id, ev.notes);
        break;
      case "step": // a new answer after a check starts its own paragraph; one that was cut off goes on where it stopped
        if (/[.!?:…)"”“*`]\s*$/.test(cur?.text || "")) endText();
        break;
      case "retry": // the state line has said why
        dropText();
        showPending(true);
        break;
      case "agent_status":
        tools.agentStatus(ev.agent);
        break;
      case "agent_event":
        tools.agentEvent(ev);
        break;
      default:
        break;
    }
  });
  session.on("approval", (req) => {
    showPending(false);
    if (tools.approve(req)) return;
    if (req.agent && tools.agentApprove(req)) return;
    const b = assistantBubble();
    endText();
    tools.add(b, req.id, req.name, req.input);
    tools.approve(req);
  });
  session.on("ask", (q) => {
    showPending(false);
    askCard(q);
  });
  session.on("notice", (n) => {
    // auto-saved memories come with Undo (restores the previous text of an updated memory, else deletes it)
    if (n.kind === "memory" && n.memory) return note(n.text, "info", { label: t("Undo"), run: () => (n.memory.previous ? vibeStore.updateMemory(n.memory.id, n.memory.previous) : vibeStore.deleteMemory(n.memory.id)).catch(() => {}) });
    notice(n);
  });
  session.on("suggestion", async (s) => {
    const { suggestCard } = await import("./suggest-card.js");
    thread.append(suggestCard(app, s));
    follow();
  });
  const settleRun = () => {
    showPending(false);
    endText();
    tools.settle();
    if (cur) endThinking(cur);
  };
  /** The end of a run: what came out, what is open, how to go on. */
  function ended() {
    const status = session.runStatus;
    if (session.session.switching) {
      note(t("Goes on with {model}. What is done stays.", { model: shortModel(session.session.switching) }), "info");
      return true;
    }
    const card = endCard(session, status, { fail: (err) => note(err.message, "error") });
    if (!card) return false;
    if (status.reason === "error") card.querySelector(".of-vend__acts")?.append(h("button.of-btn.of-btn--sm", { type: "button", onclick: () => (card.remove(), retryLast()) }, t("Start again")), h("button.of-btn.of-btn--sm", { type: "button", onclick: chooseModel }, t("Choose another model")));
    thread.append(card);
    follow();
    return true;
  }
  /** Where the time went; and when a service made us wait for long, a quicker way for the next request. */
  function timing(usage) {
    const status = session.runStatus;
    const el = timingLine(status, usage);
    if (!el) return;
    thread.append(el);
    const x = status.spent;
    if (!x?.limited || x.wait < 10_000 || x.wait < x.total / 3) return;
    const b = h("button.of-btn.of-btn--sm", { type: "button" }, t("Another model"));
    b.addEventListener("click", () => otherModels(app, vs, session, b));
    el.append(b);
  }
  session.on("error", (err) => {
    settleRun();
    if (!ended()) note(tm(err.message || String(err)), "error", { label: t("Try again"), run: retryLast });
    finishBubble(cur, true);
    cur = null;
    runSummary(vs.hub.active?.runId); // what was done before the problem can be undone
  });
  session.on("done", (res) => {
    settleRun();
    finishBubble(cur, true);
    cur = null;
    ended();
    timing(res.usage);
    runSummary(vs.hub.active?.runId);
    if (res.stopReason !== "aborted") speakReply();
    follow();
    if (!document.activeElement || document.activeElement === document.body) input.focus({ preventScroll: true });
  });
  session.on("status", (st) => st === "idle" && settleRun());

  watchBubbleStyle(app, root); // chat bubble look from Settings (customize/bubbles.js)
  renderHistory();
  paintPills();
  return { el: root, focus: () => input.focus({ preventScroll: true }), setInput: (t) => { input.value = t; autosize(); input.focus(); }, send: (t, f) => send(t), sendRaw: (t, f) => session.send(t, f), paintPills, note, addFiles, useSkill, addChip: (c) => mentions.add(c), addLayer: (n) => mentions.add(layerChip(n)) };
}
