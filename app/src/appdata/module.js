// What the app builder puts into a project, and how a project is recognized as an app. Pure: no DOM, no I/O.
//
// Public API
//   DATA_MODULE               data.js of a simple app: `db.all`, `db.get`, `db.run`, `db.transaction`
//   DB_PATH, META_PATH, PLAN_PATH
//   appMeta(web) -> { version, name, kind: "simple" | "node" } | null
//   usesData(web) -> boolean  the project has our data module
//   metaText(name, kind)
// Contract between data.js and its surroundings:
//   * preview (the frame is an about:srcdoc document): { ofData: 1, id, op, sql, params, list } to the parent window,
//     which answers { ofData: 1, id, result | error }. The parent only opens the database of that one project.
//   * published app: the worker data-engine/worker.js next to data.js, with the data in the visitor's browser.

export const DB_PATH = "data/app.sqlite";
export const META_PATH = ".openfini/app.json";
export const PLAN_PATH = ".openfini/plan.md";
const MARK = "OpenFini data module";

export const metaText = (name, kind) => `${JSON.stringify({ version: 1, name, kind }, null, 2)}\n`;

export function appMeta(web) {
  try {
    const m = JSON.parse(web?.text(META_PATH) || "null");
    return m && (m.kind === "simple" || m.kind === "node") ? m : null;
  } catch {
    return null;
  }
}

export const usesData = (web) => !!web?.text("data.js")?.includes(MARK);

// The build rewrites `new URL("literal", import.meta.url)` everywhere, also in this text: keep the path in data.js computed.
export const DATA_MODULE = `// ${MARK}: the app's SQLite database. No account and no server.
// In the OpenFini preview the data is the file data/app.sqlite of this project. In the published app every visitor has
// an own database in the browser.
//
//   import { db } from "./data.js";
//   await db.run("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
//   const { id } = await db.run("INSERT INTO notes (text) VALUES (?)", ["Hello"]);
//   const notes = await db.all("SELECT * FROM notes ORDER BY id DESC");
//   const note = await db.get("SELECT * FROM notes WHERE id = ?", [id]);      // or undefined
//   await db.transaction([["DELETE FROM notes WHERE id = ?", [1]], ["DELETE FROM notes WHERE id = ?", [2]]]);
//
// Always pass values as parameters (?), never inside the SQL text.

const waiting = new Map();
let last = 0;
let ready = null;

function connect() {
  if (location.href === "about:srcdoc") {
    addEventListener("message", (e) => {
      if (e.source === parent && e.data?.ofData === 1) settle(e.data);
    });
    return Promise.resolve((m) => parent.postMessage({ ofData: 1, ...m }, "*"));
  }
  const url = (file) => new URL("./data-engine/" + file, import.meta.url).href;
  const worker = new Worker(url("worker.js"), { type: "module" });
  worker.onmessage = (e) => settle(e.data);
  worker.onerror = () => {
    for (const id of [...waiting.keys()]) settle({ id, error: "The database could not start. Open the app through a web server, not as a file." });
  };
  const send = (m) => worker.postMessage(m);
  return ask(send, { op: "open", engine: url("sqlite3.js"), store: "app-data:" + location.pathname.replace(/[^/]*$/, "") }).then(() => send);
}

function settle({ id, result, error }) {
  const w = waiting.get(id);
  waiting.delete(id);
  if (w) error ? w.fail(new Error(error)) : w.ok(result);
}

function ask(send, message) {
  return new Promise((ok, fail) => {
    const id = ++last;
    waiting.set(id, { ok, fail });
    send({ id, ...message });
  });
}

const call = async (message) => ask(await (ready ||= connect()), message);

export const db = {
  /** All rows of a query, as objects. */
  all: async (sql, params = []) => (await call({ op: "exec", sql, params })).rows,
  /** The first row, or undefined. */
  get: async (sql, params = []) => (await call({ op: "exec", sql, params })).rows[0],
  /** Runs a statement that changes something: { id: the last inserted row, changes: how many rows }. */
  run: async (sql, params = []) => {
    const { id, changes } = await call({ op: "exec", sql, params });
    return { id, changes };
  },
  /** Runs several [sql, params] pairs; all of them count, or none. */
  transaction: (list) => call({ op: "batch", list }),
};
`;
