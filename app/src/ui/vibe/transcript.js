// The last things the assistant said and did, as short lines for the live transcript above the pill (hud.js). Pure.
//   const log = createTranscript(label)      label({ name, input }) → the sentence of a call
//   log.feed(ev)                             events of the session (docs/vibe-run-events.md), also from session.live
//   log.lines                                [{ kind: "text" | "step" | "you" | "helper", text, state? }], newest last
import { endStatus } from "./tool-format.js";

const MAX_LINES = 60;
const MAX_TEXT = 700;
const SILENT = new Set(["update_plan", "propose_plan", "task_ledger", "ask_user", "wait_agent", "find_tools"]);

/** Markdown as plain words: the transcript is read at a glance. */
export const plain = (s) => s.replace(/```[\s\S]*?(```|$)/g, " … ").replace(/^#{1,6}\s+|^[ \t]*[-*+]\s+|^>\s?/gm, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]{0,500})\]\([^)]*\)?/g, "$1").replace(/\s+/g, " ").trim();

export function createTranscript(label) {
  const lines = [];
  let raw = ""; // the text that is being written
  let open = null; // its line
  const add = (line) => {
    lines.push(line);
    if (lines.length > MAX_LINES) lines.shift();
    return line;
  };
  const close = () => {
    raw = "";
    open = null;
  };
  return {
    lines,
    feed(ev) {
      switch (ev.type) {
        case "text": {
          raw = (raw + ev.delta).slice(-MAX_TEXT);
          const text = plain(raw);
          if (!text) return;
          open ||= add({ kind: "text", text });
          open.text = text;
          return;
        }
        case "retry": // the text is written again
          if (open) lines.splice(lines.indexOf(open), 1);
          return close();
        case "step":
          return close();
        case "steer":
          close();
          return void add({ kind: "you", text: plain(ev.text.split("\n\n[Vibe context]\n")[0]) });
        case "tool_start":
          close();
          if (!SILENT.has(ev.name)) add({ kind: "step", id: ev.id, text: label({ name: ev.name, input: ev.input }), state: "running" });
          return;
        case "tool_end": {
          const line = lines.findLast((x) => x.id === ev.id);
          if (line) line.state = endStatus(ev.isError, ev.result);
          return;
        }
        case "agent_status": {
          const id = `agent:${ev.agent.id}`;
          const line = lines.findLast((x) => x.id === id) || add({ kind: "helper", id, text: "" });
          line.text = `${ev.agent.role}: ${plain(String((ev.agent.status !== "running" && ev.agent.summary) || ev.agent.task || "")).slice(0, 160)}`;
          line.state = { queued: "running", running: "running", done: "ok", error: "error" }[ev.agent.status] || "aborted";
          return;
        }
        default:
      }
    },
    /** The run has ended: nothing is "running" any more. */
    settle() {
      close();
      for (const x of lines) if (x.state === "running") x.state = "aborted";
    },
  };
}
