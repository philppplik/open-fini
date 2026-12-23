// The database of an app built in the Vibe Studio: SQLite in a web worker (docs/adr/0041-vibe-app-builder.md).
// The same file runs in two places, so it imports nothing by itself:
//   * inside OpenFini, started by appdata/host.js. The page keeps the bytes as a file of the project.
//   * in a published app, copied next to it as data-engine/worker.js (appdata/publish.js). It then keeps the bytes in
//     the visitor's browser (IndexedDB), under a Web Lock, so two tabs never overwrite each other.
//
// Messages in:  { id, op: "open", engine: <url of sqlite3.js>, bytes?, store?: <name> }
//               { id, op: "exec", sql, params? } | { id, op: "batch", list: [[sql, params?], …] } | { id, op: "export" }
// Messages out: { id, result, dirty } | { id, error }
// Limits: MAX_ROWS rows per result, MAX_BYTES per database, no ATTACH, no transaction that stays open.

export const MAX_ROWS = 10000;
export const MAX_BYTES = 64 * 1024 * 1024;
const PAGE = 4096;

/** A database in memory. `sqlite3` is the initialized library, `bytes` an existing database file or nothing. */
export function createEngine(sqlite3, bytes = null) {
  const { capi, wasm, oo1 } = sqlite3;
  const db = new oo1.DB(":memory:", "c");
  if (bytes?.length) {
    const p = wasm.allocFromTypedArray(bytes);
    const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
    db.checkRc(capi.sqlite3_deserialize(db.pointer, "main", p, bytes.length, bytes.length, flags));
    db.selectValue("PRAGMA schema_version"); // throws now when this is not a database
  }
  capi.sqlite3_limit(db.pointer, capi.SQLITE_LIMIT_ATTACHED, 0);
  const guard = () => db.exec(`PRAGMA max_page_count = ${MAX_BYTES / PAGE}`);
  guard();
  db.exec("PRAGMA foreign_keys = ON");
  const mark = () => `${db.changes(true)}:${db.selectValue("PRAGMA schema_version")}:${db.selectValue("PRAGMA user_version")}`;
  const idle = () => !!capi.sqlite3_get_autocommit(db.pointer);

  function one(sql, params) {
    if (typeof sql !== "string" || !sql.trim()) throw new Error("The SQL text is empty.");
    const rows = [];
    const bind = params == null || (Array.isArray(params) && !params.length) ? undefined : clean(params);
    db.exec({ sql, bind, rowMode: "object", callback: (row) => {
      if (rows.length >= MAX_ROWS) throw new Error(`The query returns more than ${MAX_ROWS} rows. Add a LIMIT.`);
      rows.push(row);
    } });
    return { rows, changes: db.changes(), id: Number(capi.sqlite3_last_insert_rowid(db.pointer)) };
  }

  /** Runs `fn`; whatever it leaves half done is taken back. */
  function guarded(fn) {
    guard();
    const before = mark();
    try {
      const result = fn();
      if (!idle()) throw new Error("A transaction was left open. Use db.transaction([[sql, params], …]) instead of BEGIN and COMMIT.");
      return { result, dirty: mark() !== before };
    } catch (err) {
      if (!idle()) db.exec("ROLLBACK");
      throw err;
    }
  }

  return {
    exec: (sql, params) => guarded(() => one(sql, params)),
    batch: (list) => guarded(() => {
      if (!Array.isArray(list)) throw new Error("db.transaction expects a list of [sql, params] pairs.");
      db.exec("BEGIN");
      const out = list.map((x) => (Array.isArray(x) ? one(x[0], x[1]) : one(x)));
      db.exec("COMMIT");
      return out;
    }),
    export: () => capi.sqlite3_js_db_export(db.pointer),
    close: () => db.close(),
  };
}

/** Values SQLite can hold: dates and booleans are what people pass by habit. */
function clean(params) {
  const one = (v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v instanceof Date ? v.toISOString() : v !== null && typeof v === "object" && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer) ? JSON.stringify(v) : v);
  if (Array.isArray(params)) return params.map(one);
  if (typeof params === "object") return Object.fromEntries(Object.entries(params).map(([k, v]) => [/^[:@$]/.test(k) ? k : `:${k}`, one(v)]));
  return [one(params)];
}

// ------------------------------------------------------------------ storage of a published app

const request = (r) => new Promise((ok, fail) => {
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
async function openStore(name) {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => r.result.createObjectStore("files");
  const idb = await request(r);
  const at = (mode) => idb.transaction("files", mode).objectStore("files");
  return { get: () => request(at("readonly").get("app")), put: (rec) => request(at("readwrite").put(rec, "app")) };
}

// ------------------------------------------------------------------ worker

function serve(scope) {
  let sqlite3 = null;
  let engine = null;
  let store = null;
  let lock = "";
  let version = 0;
  const reopen = (bytes) => {
    engine?.close();
    engine = null;
    engine = createEngine(sqlite3, bytes);
  };
  async function handle(m) {
    if (m.op === "open") {
      const { default: init } = await import(m.engine);
      sqlite3 = await init({ print() {}, printErr() {} });
      lock = `${m.store}-data`;
      store = m.store ? await openStore(m.store) : null;
      const rec = await store?.get();
      version = rec?.version || 0;
      reopen(rec?.bytes || m.bytes || null);
      return { result: true };
    }
    if (!engine) throw new Error("The database is not open.");
    if (m.op === "export") return { result: engine.export() };
    const run = () => (m.op === "batch" ? engine.batch(m.list) : engine.exec(m.sql, m.params));
    if (!store) return run();
    const locked = async () => {
      const rec = await store.get();
      if ((rec?.version || 0) !== version) { // another tab wrote
        version = rec?.version || 0;
        reopen(rec?.bytes || null);
      }
      const r = run();
      if (r.dirty) await store.put({ version: ++version, bytes: engine.export() });
      return r;
    };
    return scope.navigator?.locks ? scope.navigator.locks.request(lock, locked) : locked();
  }
  let queue = Promise.resolve();
  scope.onmessage = ({ data: m }) => {
    queue = queue.then(() => handle(m)).then((r) => scope.postMessage({ id: m.id, ...r }), (err) => scope.postMessage({ id: m.id, error: String(err?.message || err).replace(/^SQLITE_ERROR: sqlite3 result code 1: /, "") }));
  };
}

if (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope) serve(globalThis);
