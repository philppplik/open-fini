// The console: a tab of the Code studio's terminal for people who do not want a shell (ADR 0025). One line = one program
// with arguments, run by the desktop app in the project folder. No input for programs, no time limit; Stop and Ctrl+C
// end the program and everything it started. Logic: ./terminal-model.js. Host: ./terminal.js.
import { h, empty } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { startProgram } from "../../platform/programs.js";
import { planLine, createHistory, stripAnsi, displayPath } from "./terminal-model.js";

const MAX_CHARS = 300_000; // characters kept on screen; older output is dropped from the top

/** The plan's error in the UI language (the policy's own reason is shared with the assistant and stays English). */
function errorText(plan) {
  if (plan.code === "cd-args") return t("cd takes one folder.");
  if (plan.code === "cd-outside") return t("“{folder}” is outside the project folder.", { folder: plan.arg });
  if (plan.code === "parse") return t("Not run: {reason}", { reason: plan.message });
  return t("Not allowed: {reason}", { reason: plan.message });
}

/** @param {{ workspace: string, root: string, onPort: (p) => void, onChange: () => void }} o */
export function createConsole({ workspace, root, onPort, onChange }) {
  const history = createHistory();
  const out = h("pre.of-cterm__log", { role: "log", "aria-live": "polite", "aria-label": t("Terminal output") });
  const cwdLabel = h("code.of-cterm__cwd");
  const input = h("input.of-cterm__input", { type: "text", spellcheck: false, autocomplete: "off", "aria-label": t("Command"), placeholder: t("Type a command, for example npm test, and press Enter") });
  const runBtn = h("sl-button", { size: "small", variant: "primary" }, t("Run"));
  const stopBtn = h("sl-button", { size: "small", variant: "danger", disabled: true }, h("sl-icon", { slot: "prefix", name: "stop-fill" }), t("Stop"));
  const el = h("div.of-cterm", out, h("div.of-cterm__line", cwdLabel, h("span.of-cterm__prompt", { "aria-hidden": "true" }, "›"), input, runBtn, stopBtn));
  let cwd = root;
  let running = null; // the started program, or { stop } while it starts

  function write(text, kind = "out") {
    const s = stripAnsi(text);
    if (!s) return;
    const atEnd = out.scrollTop + out.clientHeight >= out.scrollHeight - 4;
    const last = out.lastChild;
    if (last && last.dataset.kind === kind && kind !== "cmd" && kind !== "info") last.textContent += s;
    else out.append(h("span", { class: `of-cterm__${kind}`, "data-kind": kind }, s));
    let size = out.textContent.length;
    while (size > MAX_CHARS && out.firstChild) {
      size -= out.firstChild.textContent.length;
      out.firstChild.remove();
    }
    if (atEnd) out.scrollTop = out.scrollHeight;
  }
  const line = (text, kind = "info") => write(`${text}\n`, kind);

  function sync() {
    input.disabled = runBtn.disabled = !!running;
    stopBtn.disabled = !running;
    cwdLabel.textContent = displayPath(cwd, root);
    cwdLabel.title = cwd;
  }

  async function submit() {
    if (running) return;
    const text = input.value;
    input.value = "";
    history.push(text);
    const { vibeStore } = await import("../../vibe/store.js");
    await vibeStore.load();
    const plan = planLine(text, { cwd, root, policy: vibeStore.settings.terminal });
    if (plan.kind !== "none" && plan.kind !== "clear") line(`${displayPath(cwd, root)} › ${text.trim()}`, "cmd");
    switch (plan.kind) {
      case "none":
        return;
      case "clear":
        empty(out);
        return;
      case "pwd":
        return line(cwd);
      case "history":
        return line(history.list().map((s, i) => `${String(i + 1).padStart(4)}  ${s}`).join("\n"));
      case "help":
        return line(t("Runs one program with its arguments in the project folder, without a shell: pipes, redirects, variables and wildcards do not work, and programs cannot read keyboard input. Only programs on the allow list in Settings ▸ Artificial intelligence ▸ Terminal can run; the deny list always wins. Built in: cd, pwd, clear, history, help. Up and Down recall earlier commands, Ctrl+C or Stop ends a running program."));
      case "cd":
        cwd = plan.cwd;
        sync();
        return;
      case "error":
        return line(errorText(plan), "err");
      case "run":
        return run(plan);
      default:
    }
  }

  async function run(plan) {
    let stopped = false;
    running = { stop: () => (stopped = true) }; // Stop also counts while the program is starting
    sync();
    onChange();
    try {
      const p = await startProgram("proc_run", { workspace, argv: plan.argv, cwd: plan.cwd, maxOutput: 4 * 1024 * 1024 }, { onData: (stream, text) => write(text, stream === "stderr" ? "err" : "out"), onPort });
      running = p;
      if (stopped) p.stop();
      const end = await p.done;
      if (out.lastChild && !out.lastChild.textContent.endsWith("\n")) write("\n");
      if (end.reason === "exposed") line(t("Stopped: the program could be reached from other devices. Bind it to 127.0.0.1, or allow it in Settings ▸ Security and privacy ▸ Programs and terminal."), "err");
      else if (end.reason !== "ended" || end.code == null) line(t("Stopped"), "err");
      else line(t("Exit code {code}", { code: end.code }), end.code === 0 ? "ok" : "err");
    } catch (err) {
      line(t("Failed: {error}", { error: String(err?.message || err) }), "err");
    } finally {
      running = null;
      sync();
      onChange();
      input.focus();
    }
  }

  input.addEventListener("keydown", (e) => {
    e.stopPropagation(); // typing here never triggers studio shortcuts
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const v = history.prev();
      if (v != null) input.value = v;
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      input.value = history.next();
    } else if (e.key === "l" && e.ctrlKey) {
      e.preventDefault();
      empty(out);
    }
  });
  // Ctrl+C (not Cmd+C, which copies) stops the running program, also while the focus is on the output
  el.addEventListener("keydown", (e) => {
    if (running && e.key === "c" && e.ctrlKey && !e.metaKey && !String(getSelection?.() || "")) {
      e.preventDefault();
      running.stop();
    }
  });
  runBtn.addEventListener("click", submit);
  stopBtn.addEventListener("click", () => running?.stop());
  out.addEventListener("click", () => {
    if (!String(getSelection?.() || "") && !input.disabled) input.focus();
  });

  sync();
  return {
    el,
    focus: () => input.focus(),
    clear: () => empty(out),
    dispose: () => running?.stop(),
    get busy() {
      return !!running;
    },
  };
}
