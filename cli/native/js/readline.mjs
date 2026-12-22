// node:readline: lines from standard input, and the line editor of the interactive mode (history with Up and Down, Tab
// completion, the usual editing keys).
import { N } from "./native.mjs";
import { TextDecoder } from "./web.mjs";
import { pending, onEvent } from "./events.mjs";
import { process } from "./process.mjs";

class Interface {
  #handlers = {};
  #decoder = new TextDecoder();
  #text = "";
  #paused = false;
  #closed = false;
  #queue = [];
  constructor(o) {
    this.output = o.output;
    this.terminal = !!o.terminal;
    this.completer = o.completer;
    this.historySize = o.historySize || 100;
    this.history = [];
    this.at = -1;
    this.line = "";
    this.cursor = 0;
    this.prompting = "> ";
    pending.add("stdin");
    if (this.terminal) N.setRaw(true);
    onEvent("stdin", (_, data) => this.#feed(data));
    onEvent("stdin-end", () => this.#end());
    N.stdinStart();
  }
  on(name, fn) {
    this.#handlers[name] = fn;
    return this;
  }
  #emit(name, ...a) {
    this.#handlers[name]?.(...a);
  }
  setPrompt(p) {
    this.prompting = p;
  }
  pause() {
    this.#paused = true;
    if (this.terminal) N.setRaw(false);
    return this;
  }
  resume() {
    if (this.#closed) return this;
    this.#paused = false;
    if (this.terminal) N.setRaw(true);
    const q = this.#queue.splice(0);
    for (const d of q) this.#feed(d);
    return this;
  }
  close() {
    if (this.#closed) return;
    this.#closed = true;
    pending.delete("stdin");
    if (this.terminal) N.setRaw(false);
    this.#emit("close");
  }
  #feed(data) {
    if (this.#closed) return;
    if (this.#paused) return void this.#queue.push(data);
    const s = this.#decoder.decode(data, { stream: true });
    if (this.terminal) return this.#keys(s);
    this.#text += s;
    const lines = this.#text.split(/\r\n|\n|\r(?!$)/);
    this.#text = lines.pop();
    for (const l of lines) this.#emit("line", l);
  }
  #end() {
    if (this.#closed) return;
    const rest = (this.#text + this.#decoder.decode()).replace(/\r$/, "");
    this.#text = "";
    if (rest && !this.terminal) this.#emit("line", rest);
    this.close();
  }

  // ---- the line editor

  prompt() {
    this.#draw();
  }
  #draw() {
    // eslint-disable-next-line no-control-regex
    const width = this.prompting.replace(/\x1b\[[0-9;]*m/g, "").length;
    const cols = Math.max(20, process.stdout.columns || 80);
    // a long line scrolls sideways, so redrawing never depends on where the terminal wraps
    const room = cols - width - 1;
    const from = Math.max(0, this.cursor - room + 1);
    const shown = this.line.slice(from, from + room);
    this.output.write(`\r\x1b[K${this.prompting}${shown}\r\x1b[${width + this.cursor - from}C`);
  }
  write(_, key) {
    if (key?.ctrl && key.name === "u") {
      this.line = this.line.slice(this.cursor);
      this.cursor = 0;
    }
  }
  #set(line) {
    this.line = line;
    this.cursor = line.length;
    this.#draw();
  }
  #insert(s) {
    this.line = this.line.slice(0, this.cursor) + s + this.line.slice(this.cursor);
    this.cursor += s.length;
    this.#draw();
  }
  #history(step) {
    const next = this.at + step;
    if (next < -1 || next >= this.history.length) return;
    this.at = next;
    this.#set(next < 0 ? "" : this.history[next]);
  }
  #enter() {
    const line = this.line;
    this.output.write("\r\n");
    this.line = "";
    this.cursor = 0;
    this.at = -1;
    if (line.trim() && this.history[0] !== line) this.history = [line, ...this.history].slice(0, this.historySize);
    this.#emit("line", line);
  }
  #complete() {
    const [list, part] = this.completer?.(this.line.slice(0, this.cursor)) || [[], ""];
    if (!list.length) return;
    let common = list[0];
    for (const x of list) while (!x.startsWith(common)) common = common.slice(0, -1);
    if (common.length > part.length) return this.#insert(common.slice(part.length) + (list.length === 1 && !common.endsWith("/") ? " " : ""));
    if (list.length === 1) return this.#insert(" ");
    this.output.write(`\r\n${list.slice(0, 100).join("  ")}\r\n`);
    this.#draw();
  }
  #keys(s) {
    // eslint-disable-next-line no-control-regex
    const re = /\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Z]|\x1b[\s\S]?|\r\n|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f]+/g;
    const all = s.match(re) || [];
    for (let i = 0; i < all.length; i++) {
      const k = all[i];
      if (this.#closed) return;
      if (this.#paused) return void this.#queue.push(new Uint8Array(N.utf8Encode(all.slice(i).join(""))));
      this.#key(k);
    }
  }
  #key(k) {
    const { line, cursor } = this;
    const move = (to) => {
      this.cursor = Math.max(0, Math.min(line.length, to));
      this.#draw();
    };
    // the character before or after the cursor, a surrogate pair counts as one
    const before = cursor - (/[\udc00-\udfff]/.test(line[cursor - 1] || "") && cursor > 1 ? 2 : 1);
    const after = cursor + (/[\ud800-\udbff]/.test(line[cursor] || "") ? 2 : 1);
    const cut = (a, b) => {
      this.line = line.slice(0, Math.max(0, a)) + line.slice(b);
      move(a);
    };
    switch (k) {
      case "\r":
      case "\n":
      case "\r\n":
        return this.#enter();
      case "\t":
        return this.#complete();
      case "\x03":
        return this.#emit("SIGINT");
      case "\x04":
        return line ? cut(cursor, after) : this.close();
      case "\x7f":
      case "\b":
        return cursor ? cut(before, cursor) : undefined;
      case "\x1b[3~":
        return cut(cursor, after);
      case "\x1b[D":
      case "\x02":
        return move(before);
      case "\x1b[C":
      case "\x06":
        return move(after);
      case "\x1b[H":
      case "\x1bOH":
      case "\x1b[1~":
      case "\x01":
        return move(0);
      case "\x1b[F":
      case "\x1bOF":
      case "\x1b[4~":
      case "\x05":
        return move(line.length);
      case "\x1b[A":
      case "\x1bOA":
      case "\x10":
        return this.#history(1);
      case "\x1b[B":
      case "\x1bOB":
      case "\x0e":
        return this.#history(-1);
      case "\x15":
        return cut(0, cursor);
      case "\x0b":
        return cut(cursor, line.length);
      case "\x17":
        return cut(line.slice(0, cursor).replace(/\S*\s*$/, "").length, cursor);
      case "\x0c":
        this.output.write("\x1b[2J\x1b[H");
        return this.#draw();
      default:
        // eslint-disable-next-line no-control-regex
        if (!/^[\x00-\x1f\x7f]/.test(k)) this.#insert(k);
    }
  }
}

export const createInterface = (o) => new Interface(o);
export default { createInterface };
