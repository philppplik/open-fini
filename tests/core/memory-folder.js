// A folder in memory with the interface of the browser's FileSystemDirectoryHandle (for tests/core/web-disk.test.js).
const enc = new TextEncoder();
const fail = (name) => {
  throw Object.assign(new Error(name), { name });
};

export function memoryFolder(name, files = {}) {
  let clock = 1000;
  const api = { writes: 0 };
  const file = (n, bytes) => {
    const f = { kind: "file", name: n, bytes, time: ++clock };
    f.getFile = async () => ({ name: n, size: f.bytes.length, lastModified: f.time, arrayBuffer: async () => f.bytes.slice().buffer, text: async () => new TextDecoder().decode(f.bytes), bytes: f.bytes });
    f.isSameEntry = async (o) => o === f;
    f.createWritable = async () => {
      let data = null;
      return {
        write: async (d) => (data = d.bytes || d),
        close: async () => (api.writes++, (f.bytes = Uint8Array.from(data)), (f.time = ++clock)),
        abort: async () => {},
      };
    };
    return f;
  };
  const dir = (n) => {
    const d = { kind: "directory", name: n, map: new Map() };
    d.isSameEntry = async (o) => o === d;
    d.entries = async function* () {
      yield* [...d.map];
    };
    const get = (kind, make) => async (k, { create = false } = {}) => {
      const x = d.map.get(k);
      if (x && x.kind !== kind) fail("TypeMismatchError");
      if (!x && !create) fail("NotFoundError");
      if (!x) d.map.set(k, make(k));
      return d.map.get(k);
    };
    d.getFileHandle = get("file", (k) => file(k, new Uint8Array()));
    d.getDirectoryHandle = get("directory", dir);
    d.removeEntry = async (k) => void (d.map.delete(k) || fail("NotFoundError"));
    return d;
  };
  const root = dir(name);
  const at = (path) => path.split("/").reduce((d, p) => d?.map?.get(p), root);
  api.root = root;
  api.has = (p) => !!at(p);
  api.read = (p) => (at(p) ? new TextDecoder().decode(at(p).bytes) : null);
  api.remove = (p) => {
    const parts = p.split("/");
    const n = parts.pop();
    (parts.length ? at(parts.join("/")) : root).map.delete(n);
  };
  api.write = (p, content) => {
    const parts = p.split("/");
    const n = parts.pop();
    let d = root;
    for (const x of parts) d = d.map.get(x) || (d.map.set(x, dir(x)), d.map.get(x));
    if (!n) return;
    const bytes = typeof content === "string" ? enc.encode(content) : content;
    const old = d.map.get(n);
    if (old) (old.bytes = bytes), (old.time = ++clock);
    else d.map.set(n, file(n, bytes));
  };
  for (const [p, c] of Object.entries(files)) api.write(p, c);
  return api;
}
