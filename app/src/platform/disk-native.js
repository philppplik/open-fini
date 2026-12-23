// A project folder on disk in the desktop app, for core/web-disk.js. Everything goes by workspace id and relative path; the
// native side checks both (src-tauri/src/workspace_files.rs, ADR 0040). Loaded on demand.
//
// Public API (the same as platform/disk-handle.js)
//   nativeDisk({ id, path }, { all }) -> { name, root, trash, list, read, stat, write, mkdir, rename, remove, watch }
//   unframe(buffer) -> { header, bytes }      pure
import { call } from "./programs.js";
import { bytesToBase64 } from "./native-net.js";
import { basename } from "./common.js";

/** An answer with raw bytes: 4 bytes length, a JSON header, the data. */
export function unframe(buffer) {
  const b = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : Uint8Array.from(buffer);
  const n = new DataView(b.buffer).getUint32(0, true);
  return { header: JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), bytes: b.slice(4 + n) };
}

const message = (err) => new Error(String(err?.message ?? err));
const ask = (cmd, args) => call(cmd, args).catch((err) => Promise.reject(message(err)));

export function nativeDisk({ id, path }, { all = false } = {}) {
  return {
    kind: "path",
    id,
    root: path,
    name: basename(path) || path,
    all,
    trash: true,
    list() {
      return ask("workspace_list", { id, all: this.all });
    },
    async read(file, max) {
      const { header, bytes } = unframe(await ask("workspace_read", { id, path: file, max }));
      return { bytes, ...header };
    },
    async stat(paths) {
      const out = [];
      for (let i = 0; i < paths.length; i += 5000) out.push(...(await ask("workspace_stat", { id, paths: paths.slice(i, i + 5000) })));
      return out;
    },
    write: (file, bytes, expected) => ask("workspace_write", { id, path: file, body: bytesToBase64(bytes), expected }),
    mkdir: (file) => ask("workspace_mkdir", { id, path: file }),
    rename: (from, to) => ask("workspace_rename", { id, from, to }),
    remove: (file, expected, forever = false) => ask("workspace_remove", { id, path: file, expected, forever }),

    /** Calls `changed` after something in the folder changed. Looks by itself every few seconds when no watching is possible. */
    watch(changed) {
      let stopped = false;
      let watch = null;
      let timer = 0;
      const poll = () => {
        timer ||= setInterval(() => document.hidden || changed(), 4000);
      };
      const channel = new (window.__TAURI__.core.Channel)();
      channel.onmessage = (ok) => {
        if (stopped) return;
        if (!ok) poll();
        changed();
      };
      call("workspace_watch", { id, all: this.all, channel }).then(
        (n) => (stopped ? call("workspace_unwatch", { watch: n }) : (watch = n)),
        (err) => {
          console.warn("OpenFini: watching the folder failed, looking every few seconds instead", err);
          if (!stopped) poll();
        },
      );
      return () => {
        stopped = true;
        clearInterval(timer);
        if (watch != null) call("workspace_unwatch", { watch }).catch(() => {});
      };
    },
  };
}
