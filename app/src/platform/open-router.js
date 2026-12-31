// Routes files the operating system hands to OpenFini ("Open with", file association, launch arguments, a second
// launch, the PWA file handler and share target) into the app. Everything goes through app.openFile(), so every
// format the app can open works the same from the OS as from File > Open. Folders ({ isDir: true }) go to
// ui/open-folder.js openFolderPath().
import { t } from "../i18n/index.js";
import { platform } from "./index.js";
import { typeOfName } from "./file-types.js";
import { activity } from "../core/activity.js";
import { LARGE_FILE_BYTES, samePath } from "./open-paths.js";

let busy = 0; // files currently being opened (progress text belongs to them)
const mb = (bytes) => `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB`;

/** Opens one file received from the OS. Never throws: problems become toasts. */
async function openOne(app, file) {
  // A folder handed over by the OS (Explorer "Open folder with OpenFini", `open -a`, drop on the Dock icon): no bytes,
  // just { isDir: true, name, path }. It is read by path and opened like File > Open Folder.
  if (file.isDir) {
    busy++;
    try {
      const { openFolderPath } = await import("../ui/open-folder.js");
      await openFolderPath(app, file.path);
    } finally {
      busy--;
    }
    return;
  }
  const type = typeOfName(file.name);

  // Opening a file that is already open in a tab only brings that tab forward.
  const existing = file.path && app.docs?.find((d) => samePath(d.path, file.path));
  if (existing) {
    app.activateDoc(existing);
    return;
  }

  if (type?.kind === "extension") {
    if (typeof app.installExtensionFile === "function") return app.installExtensionFile(file);
    app.toast(t("“{name}” is an OpenFini extension package. This version cannot install extensions from a file yet.", { name: file.name }), "warning", 6000);
    return;
  }

  const large = file.bytes?.length >= LARGE_FILE_BYTES;
  busy++;
  app.status(large ? t("Opening {name} ({size})…", { name: file.name, size: mb(file.bytes.length) }) : `Opening ${file.name}…`);
  try {
    await app.openFile(file);
  } catch (err) {
    // Text and code files that no other importer claimed open as a small website project in the Code studio.
    if (type?.kind === "code") {
      try {
        const { openFolderEntries } = await import("../ui/open-folder.js");
        const stem = file.name.replace(/\.[^.]+$/, "") || "Website";
        await openFolderEntries(app, [{ path: file.name, file: new File([file.bytes], file.name, { type: file.mime }) }], stem);
        return;
      } catch {
        // fall through to the original message
      }
    }
    app.toast(err?.message || t("Could not open {name}.", { name: file.name }), "danger", 6000);
  } finally {
    busy--;
    app.status("");
  }
}

/** Opens several received files one after the other. */
export async function routeOpenedFiles(app, files) {
  for (const file of files) await openOne(app, file);
}

/**
 * Subscribes to files from the OS and shows progress while large files are read. Call once at start-up.
 * @returns {Promise<() => void>} unsubscribe
 */
export async function installOpenWith(app) {
  let reading = null;
  const onProgress = (event) => {
    const { phase, count, names } = event.detail || {};
    reading?.end();
    reading = phase === "start" ? activity.begin({ label: count === 1 && names?.[0] ? t("Reading “{name}”…", { name: names[0] }) : t("Reading {n, plural, one {# file} other {# files}}…", { n: count }) }) : null;
  };
  window.addEventListener("openfini:open-progress", onProgress);
  // start-up asks whether files came with it, and waits until they are open (boot.js ▸ welcomeAtStart)
  let received = null;
  app.openingFiles = async () => (await received, !!received);
  const unsubscribe = await platform.onOpenFiles?.((files) => (received = Promise.allSettled([received, routeOpenedFiles(app, files)])));
  return () => {
    window.removeEventListener("openfini:open-progress", onProgress);
    unsubscribe?.();
  };
}
