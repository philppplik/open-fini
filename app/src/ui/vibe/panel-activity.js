// Vibe Studio Activity tab: a live log of every run in the current chat (plan, tool calls with timing and result,
// approvals, errors, token usage), filter chips, per-run undo, click-to-reveal and copy/clear.
// The data comes from the pure Timeline (timeline.js) that run-log.js feeds from the session's events.
import { h, empty } from "../../core/util.js";
import { t, t as tr, localeTag } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { copyText, toolIcon } from "./tool-cards.js";
import { FILTERS, visibleEntries, undoPlan, formatLog, summarizeTouched } from "./timeline.js";
import { formatDuration, STATUS_LABEL } from "./tool-format.js";
import { undoRuns, redoRun, runScope } from "./undo-ui.js";

const FILTER_LABEL = { all: "All", changes: "Changes", errors: "Errors" };
const RUN_ICON = { running: "arrow-repeat", done: "check-circle-fill", error: "exclamation-triangle-fill", aborted: "x-circle-fill" };
const STATUS_ICON = { ok: "check2", error: "exclamation-circle", declined: "slash-circle", aborted: "x-circle", awaiting: "shield-lock" };
const time = (t) => new Date(t).toLocaleTimeString(localeTag(), { hour12: false });

export function createActivityPanel(vs) {
  const { app, session } = vs;
  let timeline = vs.timeline; // the active chat's log; rebound when the user switches chats
  let filter = "all";
  const opened = new Map(); // run id -> user's choice (true/false); default: newest run open
  let raf = 0;
  let ticker = null;

  const chips = h("div.of-vlog__chips", { role: "group", "aria-label": tr("Filter the log") });
  const copyBtn = h("button.of-btn", { type: "button", title: tr("Copy the log as plain text") }, iconEl("clipboard"), tr("Copy log"));
  const clearBtn = h("button.of-btn", { type: "button", title: tr("Clear the log (does not undo anything)") }, iconEl("trash3"), tr("Clear"));
  const summary = h("div.of-vlog__sum", { "aria-live": "off" });
  const planBox = h("div.of-vlog__plan");
  const list = h("div.of-vlog__runs");
  const el = h("div.of-vactivity", h("div.of-vlog__bar", chips, h("span.of-vlog__spacer"), copyBtn, clearBtn), summary, list, h("p.of-hint", t("Undo this run restores the documents and code files a run changed. You can also undo step by step with Ctrl+Z. The log and the undo of runs cover this chat until you close the document or OpenFini; they are not saved.")));
  void planBox;

  function paintChips() {
    empty(chips);
    for (const f of FILTERS) {
      const b = h("button.of-vlog__chip", { type: "button", "aria-pressed": String(filter === f), class: filter === f ? "active" : "" }, FILTER_LABEL[f]);
      b.addEventListener("click", () => {
        filter = f;
        paintChips();
        render();
      });
      chips.append(b);
    }
  }

  async function reveal(t) {
    const doc = app.doc;
    if (!doc) return;
    if (t.type === "node") {
      const n = doc.find?.(t.ref);
      if (!n) return app.toast("That layer no longer exists.", "warning", 1800);
      app.select(n);
      app.toast(tr("Selected “{name}”.", { name: n.name || n.type || t.ref }), "primary", 1400);
    } else if (doc.web?.has(t.ref)) {
      await app.setStudio("code");
      app.codeUI?.openFile?.(t.ref, { focus: true });
    }
  }
  const resolvable = (t) => (t.type === "node" ? !!app.doc?.find?.(t.ref) : !!app.doc?.web?.has?.(t.ref));
  const label = (t) => (t.type === "node" ? app.doc?.find?.(t.ref)?.name || t.ref : t.ref.split("/").pop());

  function entryRow(e) {
    const dur = e.ms != null ? formatDuration(e.ms) : e.status === "running" || e.status === "awaiting" ? formatDuration(Date.now() - e.at) : "";
    let icon;
    let title;
    let sub = "";
    let cls = e.kind;
    if (e.kind === "tool") {
      icon = e.status === "running" ? h("sl-spinner") : iconEl(STATUS_ICON[e.status] || toolIcon(e.name));
      title = e.title;
      sub = e.summary;
      cls = `tool ${e.status}`;
    } else if (e.kind === "approval") {
      icon = iconEl("shield-check");
      title = e.decision ? `Approval ${e.decision}` : "Approval asked";
      sub = e.text;
      cls = `approval ${e.decision || "pending"}`;
    } else if (e.kind === "fallback") {
      icon = iconEl("shuffle");
      title = e.text;
      sub = e.detail;
    } else if (e.kind === "retry") {
      icon = iconEl("arrow-repeat");
      title = e.text;
      sub = e.detail;
    } else {
      icon = iconEl("exclamation-triangle");
      title = "Error";
      sub = e.text;
    }
    const touches = (e.touches || []).filter(resolvable).slice(0, 3);
    const main = h("div.of-vlog__main", h("div.of-vlog__title", h("span", title), dur ? h("small", dur) : null), sub ? h("div.of-vlog__sub", sub) : null, e.kind === "tool" && e.status !== "ok" && e.status !== "running" && e.result ? h("div.of-vlog__sub.err", e.result) : null);
    const row = h("li.of-vlog__entry", { class: cls }, h("span.of-vlog__ico", { title: e.kind === "tool" ? t(STATUS_LABEL[e.status]) : "" }, icon), h("time.of-vlog__time", { datetime: new Date(e.at).toISOString() }, time(e.at)), main);
    if (touches.length) {
      const wrap = h("div.of-vlog__touch");
      for (const t of touches) {
        const b = h("button.of-vlog__go", { type: "button", title: t.type === "node" ? tr("Select this layer") : tr("Open this file in the Code studio") }, iconEl(t.type === "node" ? "cursor" : "file-earmark-code"), label(t));
        b.addEventListener("click", () => reveal(t));
        wrap.append(b);
      }
      main.append(wrap);
    }
    return row;
  }

  // ---- plan_work tasks: Cancel while pending or running, Undo task once final (vibe/session.js cancelTask / undoTask)
  const latestTaskRun = () => [...timeline.runs].reverse().find((r) => r.plan.some((s) => s.task));
  function taskControls(s) {
    const known = session.orch?.tasks.some((x) => x.id === s.task);
    if (!known) return null;
    const wrap = h("span.of-vplan__acts");
    if (s.state === "pending" || s.state === "running") {
      const b = h("button.of-btn.of-btn--sm", { type: "button", title: t("Stop this task and skip the tasks that depend on it") }, iconEl("x-circle"), t("Cancel"));
      b.addEventListener("click", () => {
        b.disabled = true;
        if (!session.cancelTask(s.task)) app.toast(t("This task has already finished."), "warning", 2000);
      });
      wrap.append(b);
    } else if (!s.undone && ["done", "error", "cancelled"].includes(s.state)) {
      const edits = session.taskEdits(s.task);
      const n = edits.reduce((a, x) => a + x.steps, 0);
      if (!n) return null;
      const b = h("button.of-btn.of-btn--sm", { type: "button", title: t("{n, plural, one {Undo the # edit of this task} other {Undo the # edits of this task}} in {docs}", { n, docs: edits.map((x) => x.doc.name).join(", ") }) }, iconEl("arrow-counterclockwise"), t("Undo task"));
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          const r = await session.undoTask(s.task);
          if (r.undone) app.toast(t("{n, plural, one {Undid # change.} other {Undid # changes.}}", { n: r.undone }), "success", 1800);
          if (r.reasons.length) app.toast(r.reasons.join("\n"), "warning", 6000);
        } catch (err) {
          app.toast(err.message, "warning", 4000);
        }
        schedule();
      });
      wrap.append(b);
    } else return null;
    return wrap;
  }

  function runCard(run, i, plan) {
    const isNewest = i === 0;
    const open = opened.has(run.id) ? opened.get(run.id) : isNewest;
    const dur = formatDuration((run.endedAt ?? Date.now()) - run.startedAt);
    const entries = visibleEntries(run, filter);
    const tools = run.entries.filter((e) => e.kind === "tool").length;
    const errs = run.entries.filter((e) => e.kind === "error" || (e.kind === "tool" && e.status === "error")).length;
    const touched = summarizeTouched(run);
    const meta = [time(run.startedAt), dur, t("{run, plural, one {# step} other {# steps}}", { run: run.steps || 1 }), t("{tools, plural, one {# tool call} other {# tool calls}}", { tools })];
    if (errs) meta.push(t("{n, plural, one {# error} other {# errors}}", { n: errs }));
    if (run.usage.reported) meta.push(t("{n} tokens", { n: (run.usage.input + run.usage.output).toLocaleString(localeTag()) }));
    const body = h("div.of-vlog__body", { id: `of-run-${run.id}`, hidden: !open });
    const head = h("button.of-vlog__head", { type: "button", "aria-expanded": String(open), "aria-controls": body.id }, iconEl("chevron-right"), h("span.of-vlog__rico", { class: run.status }, run.status === "running" ? h("sl-spinner") : iconEl(RUN_ICON[run.status] || "circle")), h("span.of-vlog__rtitle", { class: run.status === "running" ? "of-shimmer" : "" }, `“${run.title}”`));
    head.addEventListener("click", () => {
      opened.set(run.id, head.getAttribute("aria-expanded") !== "true");
      render();
    });
    const sub = h("div.of-vlog__meta", meta.join(" · "));
    const card = h("section.of-vlog__run", { class: `${run.status} ${open ? "open" : ""}` }, head, sub);

    // undo state
    const u = plan.get(run.id);
    const rec = run.undoRefs[0];
    const undoRow = h("div.of-vlog__undo");
    const muted = (icon, text) => h("small.of-vlog__muted", icon ? iconEl(icon) : null, text);
    if (u?.undoable) {
      const direct = u.direct;
      const newer = u.count - run.undoRefs.length;
      const scope = runScope(rec);
      const b = h("button.of-btn", { type: "button", disabled: session.running, title: direct ? t("Undo {scope}", { scope }) : t("{n, plural, one {Undo # newer run first, then this one} other {Undo # newer runs first, then this one}}", { n: newer }) }, iconEl("arrow-counterclockwise"), direct ? t("Undo this run") : t("Undo back to here"));
      b.addEventListener("click", () => undoRuns(app, session, u.count));
      undoRow.append(b, h("small", direct ? scope : `${scope} · ${t("newer runs are undone first")}`));
      if (session.runExpired(rec)) undoRow.append(muted("exclamation-triangle", t("Too old or too large to undo completely")));
    } else if (rec && session.undone.at(-1)?.rec === rec) {
      const b = h("button.of-btn", { type: "button", disabled: session.running, title: t("Puts the changes of this run back") }, iconEl("arrow-clockwise"), t("Redo this run"));
      b.addEventListener("click", () => redoRun(app, session));
      undoRow.append(muted("check2", t("Undone")), b);
    } else if (rec && session.runExpired(rec)) undoRow.append(muted("exclamation-triangle", t("Can no longer be undone")));
    else if (rec) undoRow.append(muted("check2", t("Undone")));
    else if (run.status !== "running") undoRow.append(muted(null, t("No document or file edits")));
    body.append(undoRow);

    if (touched.paths.length || touched.nodes) body.append(h("div.of-vlog__touched", iconEl("files"), [touched.nodes ? t("{nodes, plural, one {# layer} other {# layers}}", { nodes: touched.nodes }) : null, ...touched.paths.slice(0, 4), touched.paths.length > 4 ? `+${touched.paths.length - 4} files` : null].filter(Boolean).join(", ")));

    if (run.plan.length) {
      const done = run.plan.filter((s) => s.status === "done").length;
      const controls = run === latestTaskRun();
      body.append(h("div.of-vlog__plan", h("h3", tr("Plan · {done}/{n}", { done, n: run.plan.length })), run.plan.map((s) => h("div.of-vplan__step", { class: s.status }, iconEl(s.status === "done" ? "check-circle-fill" : s.status === "active" ? "arrow-right-circle-fill" : "circle"), h("span", s.text), controls && s.task ? taskControls(s) : null))));
    }
    body.append(entries.length ? h("ol.of-vlog__list", entries.map(entryRow)) : h("div.of-empty", run.entries.length ? tr("Nothing matches this filter.") : run.status === "running" ? tr("Waiting for the first step…") : tr("No tool calls in this run.")));
    card.append(body);
    return card;
  }

  function render() {
    raf = 0;
    const runs = timeline.runs;
    const t = timeline.totals();
    summary.textContent = runs.length ? tr("{runs, plural, one {# run} other {# runs}} · {tools, plural, one {# tool call} other {# tool calls}} · {errors, plural, one {# error} other {# errors}} · {formatDuration}", { runs: t.runs, tools: t.tools, errors: t.errors, formatDuration: formatDuration(t.ms) }) : "";
    copyBtn.disabled = clearBtn.disabled = !runs.length;
    empty(list);
    if (!runs.length) list.append(h("div.of-vlog__empty", iconEl("activity"), h("strong", tr("No activity yet")), h("span", tr("Ask Vibe to make something. Plan, tool calls, approvals, errors and undo points show up here while it works."))));
    else {
      const plan = undoPlan(runs, session.runs);
      runs.slice().reverse().forEach((r, i) => list.append(runCard(r, i, plan)));
    }
    const live = !!timeline.current;
    if (live && !ticker) ticker = setInterval(() => (el.isConnected ? render() : null), 1000);
    if (!live && ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  }
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(render);
  };

  copyBtn.addEventListener("click", async () => {
    const ok = await copyText(formatLog(timeline.runs, filter));
    app.toast(ok ? tr("Log copied.") : "Could not copy to the clipboard.", ok ? "success" : "warning", 1400);
  });
  clearBtn.addEventListener("click", () => timeline.clear());
  // a chat can be undone only while its edits are on top of the document history (docs/adr/0008-vibe-hub.md)

  let off = timeline.onChange(schedule);
  session.on("runs", schedule);
  session.on("chat", () => {
    if (vs.timeline === timeline) return;
    off?.();
    timeline = vs.timeline;
    off = timeline.onChange(schedule);
    opened.clear();
    schedule();
  });
  paintChips();
  render();
  return { el, show: render };
}
