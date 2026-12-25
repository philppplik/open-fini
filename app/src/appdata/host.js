// The app's side of the databases of generated apps: one SQLite worker per project, started with the first query and
// fed from the project's file data/app.sqlite (appdata/module.js). Loaded on demand.
//
// Public API
//   serveFrame(frame, web, { scratch })   answers the data messages of this preview frame with the project's database.
//                                         scratch: a throwaway copy, so that an automatic check never touches real data
//   frameReady(frame)                     waits until its database answers
//   dropFrame(frame)                      forgets a frame and its throwaway copy
//   flushData(web)                        writes pending data into the project file now
//   dataFor(web) -> { call(message), close() }
// Invariants
//   * A frame reaches exactly one database: the one of the project it was registered for. Messages of unknown windows are
//     dropped, only the fields below are read, and nothing but rows and error texts goes back.
//   * The project file is the only truth. Writing it does not reload the preview (WebProject.setData). When the file is
//     replaced or removed by somebody else (undo, a checkpoint, the disk), the database is opened again from it.
//   * A statement that takes longer than TIME_LIMIT ends the worker; the data is what was stored last.
import { DB_PATH } from "./module.js";

const TIME_LIMIT = 15000;
const SAVE_DELAY = 250;
const MAX_MESSAGE = 5_000_000;

function startWorker(bytes) {
  const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module", name: "openfini-app-data" });
  const waiting = new Map();
  let last = 0;
  let dead = null;
  const fail = (text) => {
    dead = text;
    worker.terminate();
    for (const w of waiting.values()) w.reject(new Error(text));
    waiting.clear();
  };
  worker.onmessage = ({ data }) => {
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (!w) return;
    clearTimeout(w.timer);
    data.error ? w.reject(new Error(data.error)) : w.resolve(data);
  };
  worker.onerror = (e) => fail(`The database could not start: ${e.message || "unknown error"}`);
  const send = (m) => new Promise((resolve, reject) => {
    if (dead) return reject(new Error(dead));
    const id = ++last;
    waiting.set(id, { resolve, reject, timer: setTimeout(() => fail("The query took too long and was stopped."), TIME_LIMIT) });
    worker.postMessage({ ...m, id });
  });
  const engine = new URL("../../vendor/sqlite/sqlite3.js", import.meta.url).href;
  return { send, opened: send({ op: "open", engine, bytes }), end: () => fail("The database was closed."), get dead() { return dead; } };
}

class AppData {
  constructor(web, scratch) {
    this.web = web;
    this.scratch = scratch;
    this.w = null;
    this.timer = 0;
    this.off = scratch ? null : web.on("tree", (e) => {
      const paths = e.kind === "rename" ? e.pairs.flat() : e.paths || [e.path];
      if (paths.includes(DB_PATH)) this.close();
    });
  }

  async #worker() {
    if (this.w?.dead) this.w = null;
    if (!this.w) {
      await this.web.load?.([DB_PATH]); // a folder on disk
      this.w ||= startWorker(this.web.bytes(DB_PATH));
    }
    const { w } = this;
    await w.opened;
    return w;
  }

  async call(m) {
    const w = await this.#worker();
    const r = await w.send(m.op === "batch" ? { op: "batch", list: m.list } : { op: "exec", sql: m.sql, params: m.params });
    if (r.dirty && !this.scratch) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush().catch(() => {}), SAVE_DELAY);
    }
    return r.result;
  }

  async flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = 0;
    const { w } = this;
    if (!w || w.dead) return;
    const { result } = await w.send({ op: "export" });
    if (this.w === w) this.web.setData(DB_PATH, result);
  }

  close() {
    clearTimeout(this.timer);
    this.timer = 0;
    this.w?.end();
    this.w = null;
  }
}

const open = new WeakMap(); // WebProject → AppData
export function dataFor(web) {
  if (!open.has(web)) open.set(web, new AppData(web, false));
  return open.get(web);
}
export const flushData = (web) => open.get(web)?.flush();

const frames = new Map(); // iframe → { data, scratch }
let listening = false;

export function dropFrame(frame) {
  const x = frames.get(frame);
  if (x?.scratch) x.data.close();
  frames.delete(frame);
}

/** Waits until the database of a frame answers: its page has asked its first questions by then. */
export const frameReady = (frame) => frames.get(frame)?.data.call({ op: "exec", sql: "SELECT 1", params: [] });

export function serveFrame(frame, web, { scratch = false } = {}) {
  for (const f of [...frames.keys()]) if (!f.isConnected || f === frame) dropFrame(f);
  frames.set(frame, { data: scratch ? new AppData(web, true) : dataFor(web), scratch });
  if (listening) return;
  listening = true;
  window.addEventListener("message", async (e) => {
    const m = e.data;
    if (m?.ofData !== 1 || !e.source) return;
    const hit = [...frames].find(([f]) => f.contentWindow === e.source);
    if (!hit || !Number.isInteger(m.id) || !["exec", "batch"].includes(m.op)) return;
    const reply = { ofData: 1, id: m.id };
    try {
      if (typeof m.sql === "string" && m.sql.length > MAX_MESSAGE) throw new Error("The SQL text is too long.");
      reply.result = await hit[1].data.call(m);
    } catch (err) {
      reply.error = String(err?.message || err).slice(0, 2000);
    }
    e.source.postMessage(reply, "*");
  });
}
