// A project folder on disk in a browser with the File System Access API, for core/web-disk.js: the same interface as
// platform/disk-native.js, over a directory handle the person picked with write access. The browser keeps the page inside the
// folder and replaces a file in one step when a writer is closed; it knows no trash and no rename of folders, so those are
// done here. Loaded on demand; tested with an in-memory handle (tests/core/web-disk.test.js).
//
// Public API
//   handleDisk(handle, { all }) -> { name, trash: false, list, read, stat, write, mkdir, rename, remove, watch }
//   hashOf(bytes) -> hex SHA-256
//   allowed(handle, ask) -> boolean           write permission; `ask` may show the browser's prompt (needs a click)
import { createIgnore } from "../engine/git/ignore.js";

const MAX_LIST = 20000;
const MAX_MOVE = 2000;
const VCS = /^\.(git|hg|svn)$/i;
/** The same names as HEAVY in src-tauri/src/workspace_files.rs. */
const HEAVY = new Set(["node_modules", "bower_components", "dist", "build", "out", "target", "coverage", "__pycache__", "venv", ".venv", ".next", ".nuxt", ".svelte-kit", ".astro", ".cache", ".parcel-cache", ".turbo", ".gradle", "$RECYCLE.BIN", "System Volume Information"]);

export async function hashOf(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const stampOf = (file) => `${file.lastModified}-${file.size}`;

export async function allowed(handle, ask = false) {
  if (!handle.queryPermission) return true;
  const mode = { mode: "readwrite" };
  return (await handle.queryPermission(mode)) === "granted" || (ask && (await handle.requestPermission(mode)) === "granted");
}

export function handleDisk(root, { all = false } = {}) {
  const split = (path) => {
    const parts = path.split("/");
    if (parts.some((p) => !p || p === "." || p === ".." || VCS.test(p))) throw new Error(`“${path}” is not a usable path.`);
    return [parts.slice(0, -1), parts.at(-1)];
  };
  const dirAt = async (parts, create = false) => {
    let d = root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create });
    return d;
  };
  const missing = (err) => {
    if (err?.name === "NotFoundError" || err?.name === "TypeMismatchError") return null;
    throw err;
  };
  const fileAt = async (path) => {
    const [dirs, name] = split(path);
    return (await dirAt(dirs)).getFileHandle(name);
  };
  const entryAt = async (path) => {
    const [dirs, name] = split(path);
    const dir = await dirAt(dirs).catch(missing);
    if (!dir) return null;
    return (await dir.getFileHandle(name).catch(missing)) || (await dir.getDirectoryHandle(name).catch(missing));
  };
  const isVersion = async (file, version) => (version.includes("-") ? stampOf(file) === version : (await hashOf(await file.arrayBuffer())) === version);
  const put = async (handle, data) => {
    const w = await handle.createWritable();
    try {
      await w.write(data);
      await w.close();
    } catch (err) {
      await w.abort?.().catch(() => {});
      throw err;
    }
  };

  return {
    kind: "handle",
    handle: root,
    name: root.name,
    all,
    trash: false,

    async list() {
      const out = { files: [], empty: [], skipped: [], truncated: false };
      const rules = new Map();
      let ignored = () => false;
      const walk = async (dir, prefix) => {
        const entries = [];
        for await (const e of dir.entries()) entries.push(e);
        entries.sort((a, b) => (a[0] < b[0] ? -1 : 1));
        const own = !this.all && entries.find(([n, h]) => n === ".gitignore" && h.kind === "file");
        if (own) {
          rules.set(`${prefix}.gitignore`, await (await own[1].getFile()).text());
          ignored = createIgnore((p) => rules.get(p) ?? null, rules.keys());
        }
        // the size and time of 32 files at once: one after the other took seconds in a folder with thousands
        const ahead = new Map();
        const fileOf = (name, h, i) => {
          if (!ahead.has(name)) {
            for (const [n, x] of [[name, h], ...entries.slice(i + 1, i + 32)]) {
              if (x.kind !== "file" || ahead.has(n)) continue;
              const p = x.getFile().catch(missing); // deleted while we look
              p.catch(() => {}); // the walk may stop before it gets there
              ahead.set(n, p);
            }
          }
          return ahead.get(name);
        };
        let n = 0;
        for (const [i, [name, h]] of entries.entries()) {
          const path = prefix + name;
          if (h.kind === "directory") {
            if (VCS.test(name)) continue;
            if (!this.all && HEAVY.has(name)) {
              if (out.skipped.length < 50) out.skipped.push(path);
              continue;
            }
            if (!this.all && ignored(path, true)) continue;
            if (!(await walk(h, `${path}/`))) out.empty.push(path);
            n++;
          } else if (!(!this.all && ignored(path)) && !name.endsWith(".crswp")) {
            if (out.files.length >= MAX_LIST) {
              out.truncated = true;
              return n;
            }
            const file = await fileOf(name, h, i);
            if (!file) continue;
            out.files.push([path, file.size, stampOf(file)]);
            n++;
          }
          if (out.truncated) return n;
        }
        return n;
      };
      await walk(root, "");
      return out;
    },

    async read(path, max = Infinity) {
      const file = await (await fileAt(path)).getFile();
      if (file.size > max) throw new Error(`“${path}” is too large.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { bytes, hash: await hashOf(bytes), stamp: stampOf(file) };
    },
    stat: (paths) => Promise.all(paths.map(async (p) => {
      const h = await fileAt(p).catch(missing);
      const f = h && (await h.getFile().catch(missing));
      return f ? stampOf(f) : null;
    })),

    async write(path, bytes, expected) {
      const [dirs, name] = split(path);
      const old = await entryAt(path);
      if (expected === "new") {
        if (old) return { conflict: "exists" };
      } else if (!old) return { conflict: "deleted" };
      else if (!(await isVersion(await old.getFile(), expected))) return { conflict: "changed" };
      const handle = old || (await (await dirAt(dirs, true)).getFileHandle(name, { create: true }));
      await put(handle, bytes);
      return { hash: await hashOf(bytes), stamp: stampOf(await handle.getFile()) };
    },

    async mkdir(path) {
      const [dirs, name] = split(path);
      await dirAt([...dirs, name], true);
    },

    /** The browser has no rename for folders: everything is copied first, and the old entry goes only when that worked. */
    async rename(from, to) {
      const src = await entryAt(from);
      if (!src) return { conflict: "deleted" };
      const [dirs, name] = split(to);
      const there = await entryAt(to);
      if (there && !(await there.isSameEntry?.(src))) return { conflict: "exists" };
      if (there) throw new Error("A browser cannot change only the case of a name.");
      const dir = await dirAt(dirs, true);
      let n = 0;
      const count = async (d) => {
        for await (const [, h] of d.entries()) {
          if (++n > MAX_MOVE) throw new Error(`“${from}” has too many files for a browser to move.`);
          if (h.kind === "directory") await count(h);
        }
      };
      const copy = async (h, into, as) => {
        if (h.kind === "file") return put(await into.getFileHandle(as, { create: true }), await h.getFile());
        const d = await into.getDirectoryHandle(as, { create: true });
        for await (const [k, c] of h.entries()) await copy(c, d, k);
      };
      if (src.kind === "directory") await count(src);
      try {
        await copy(src, dir, name);
      } catch (err) {
        await dir.removeEntry(name, { recursive: true }).catch(() => {});
        throw err;
      }
      const [oldDirs, oldName] = split(from);
      await (await dirAt(oldDirs)).removeEntry(oldName, { recursive: true });
      return {};
    },

    async remove(path, expected) {
      const h = await entryAt(path);
      if (!h) return {};
      if (expected && h.kind === "file" && !(await isVersion(await h.getFile(), expected))) return { conflict: "changed" };
      const [dirs, name] = split(path);
      await (await dirAt(dirs)).removeEntry(name, { recursive: true });
      return {};
    },

    /** The browser's own observer where it has one; else a look every few seconds, less often in slow folders. */
    watch(changed) {
      let stopped = false;
      let timer = 0;
      let observer = null;
      let soon = 0;
      const poll = (wait) => {
        timer = setTimeout(async () => {
          if (stopped) return;
          const t0 = performance.now();
          if (!document.hidden) await changed();
          poll(Math.min(30000, Math.max(2000, (performance.now() - t0) * 10)));
        }, wait);
      };
      if (globalThis.FileSystemObserver) {
        observer = new FileSystemObserver((records) => {
          if (records.some((r) => r.type === "errored")) return observer.disconnect(), poll(2000);
          if (records.every((r) => r.relativePathComponents?.some((n) => VCS.test(n) || (!this.all && HEAVY.has(n)) || n.endsWith(".crswp")))) return;
          clearTimeout(soon);
          soon = setTimeout(() => stopped || changed(), 250);
        });
        observer.observe(root, { recursive: true }).catch(() => stopped || poll(2000));
      } else poll(2000);
      return () => {
        stopped = true;
        observer?.disconnect();
        clearTimeout(timer);
        clearTimeout(soon);
      };
    },
  };
}
