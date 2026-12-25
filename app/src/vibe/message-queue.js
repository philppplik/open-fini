// Messages the person writes while a run is active: "now" (the model reads them at its next step) or "after" (sent as a
// request of their own when the run has ended well). Pure; the session stores it with the chat.
import { uid } from "../core/util.js";

export class MessageQueue {
  constructor(items = [], onChange = () => {}) {
    // files cannot be stored with the chat: after a restart only their names are left
    this.items = (items || []).map((x) => ({ id: x.id || uid("q"), text: String(x.text || ""), files: [], mode: x.mode === "now" ? "now" : "after", ...(x.files?.length ? { lostFiles: true } : {}) }));
    this.onChange = onChange;
  }
  #changed() {
    this.onChange(this.view());
  }
  view() {
    return this.items.map(({ id, text, files, mode, lostFiles }) => ({ id, text, mode, files: files.map((f) => ({ name: f.name })), state: "waiting", ...(lostFiles ? { lostFiles } : {}) }));
  }
  add(text, files = [], mode = "after") {
    if (!String(text || "").trim() && !files.length) return null;
    const x = { id: uid("q"), text: String(text || ""), files: [...files], mode };
    this.items.push(x);
    this.#changed();
    return x.id;
  }
  #at(id) {
    return this.items.findIndex((x) => x.id === id);
  }
  edit(id, text) {
    const x = this.items[this.#at(id)];
    if (!x) return false;
    if (!String(text || "").trim() && !x.files.length) return this.remove(id);
    x.text = String(text);
    this.#changed();
    return true;
  }
  remove(id) {
    const i = this.#at(id);
    if (i < 0) return false;
    this.items.splice(i, 1);
    this.#changed();
    return true;
  }
  move(id, index) {
    const i = this.#at(id);
    if (i < 0) return false;
    const [x] = this.items.splice(i, 1);
    this.items.splice(Math.max(0, Math.min(index, this.items.length)), 0, x);
    this.#changed();
    return true;
  }
  mode(id, mode) {
    const x = this.items[this.#at(id)];
    if (!x) return false;
    x.mode = mode === "now" ? "now" : "after";
    this.#changed();
    return true;
  }
  /** Takes out all "now" messages. */
  takeNow() {
    const now = this.items.filter((x) => x.mode === "now");
    if (!now.length) return now;
    this.items = this.items.filter((x) => x.mode !== "now");
    this.#changed();
    return now;
  }
  /** Takes out the first message, whatever its mode: there is no run any more it could join. */
  next() {
    const x = this.items.shift() || null;
    if (x) this.#changed();
    return x;
  }
}
