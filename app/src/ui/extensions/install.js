// Ways to install an extension: one that ships with OpenFini, a file, a folder, an address, or a new one from the
// template. Every way ends in the consent dialog, and in a message that leads to the extension.
import { platform } from "../../platform/index.js";
import { t } from "../../i18n/index.js";
import { activity } from "../../core/activity.js";
import { promptDialog } from "../dialogs.js";
import { consentDialog } from "./dialogs.js";

export async function hostOf(app) {
  await app.extensionsReady;
  if (!app.extensions) throw new Error(t("Extensions are not running (safe mode, or they failed to load)."));
  return app.extensions;
}

/** Runs an action of a person; a failure becomes a message. Resolves to null then. */
export async function attempt(app, fn) {
  try {
    return await fn();
  } catch (err) {
    app.toast(err.message, "danger", 8000);
    return null;
  }
}

/** Says that it worked and offers the next step: opening the panel. */
export function installed(app, host, done) {
  const ext = done && host.get(done.id);
  if (!ext) return done;
  const panel = ext.manifest.contributes.panels.length > 0;
  const text = done.updated ? t("{name} was updated.", { name: ext.name }) : panel ? t("{name} is ready.", { name: ext.name }) : t("{name} is ready. Find it under Studio ▸ Extension Commands.", { name: ext.name });
  app.toast(text, "success", 6000, panel && !done.updated ? { label: t("Open"), run: () => host.openPanel(ext.id) } : undefined);
  return done;
}

export async function installFromFile(app) {
  const host = await hostOf(app);
  const [file] = await platform.openFiles({ accept: [{ description: t("OpenFini extension"), extensions: ["ofext", "zip"] }], multiple: false });
  if (!file) return null;
  const { unpackExtension } = await import("../../extensions/zip.js");
  return attempt(app, async () => installed(app, host, await host.install({ files: unpackExtension(file.bytes), source: { type: "file", name: file.name } }, consentDialog)));
}

export async function installFromFolder(app, { dev = false } = {}) {
  const host = await hostOf(app);
  let files;
  let handle = null;
  let name;
  if (dev && window.showDirectoryPicker) {
    try {
      handle = await window.showDirectoryPicker({ mode: "read" });
    } catch {
      return null; // cancelled
    }
    name = handle.name;
    files = await attempt(app, async () => (await import("../../extensions/host.js")).readDirHandle(handle));
    if (!files) return null;
  } else {
    const { pickFiles, entriesFromPicked } = await import("../code/import.js");
    const picked = await pickFiles({ directory: true });
    if (!picked.length) return null;
    files = {};
    for (const e of entriesFromPicked(picked, { directory: true })) files[e.path] = new Uint8Array(await e.file.arrayBuffer());
    name = picked[0].webkitRelativePath?.split("/")[0] || "folder";
  }
  const done = await attempt(app, async () => installed(app, host, await host.install({ files, source: { type: dev ? "unpacked" : "file", name }, dirHandle: handle }, consentDialog)));
  if (done && handle) host.watch(done.id, true);
  return done;
}

export async function installFromUrl(app, url) {
  const host = await hostOf(app);
  url ??= await promptDialog({ title: t("Install from a link"), label: t("Address of the extension (an .ofext file, https)"), ok: t("Download") });
  if (!url) return null;
  return attempt(app, async () => installed(app, host, await host.install(await activity.run({ label: t("Downloading the extension…") }, () => host.fetchPackage(url.trim())), consentDialog)));
}

export async function newExtension(app) {
  const host = await hostOf(app);
  const name = await promptDialog({ title: t("New extension"), label: t("Name"), value: t("My Extension"), ok: t("Create") });
  if (!name) return null;
  const { buildScaffold } = await import("../../extensions/scaffold.js");
  const s = buildScaffold({ name, hostVersion: host.hostVersion });
  const files = Object.fromEntries(Object.entries(s.files).map(([k, text]) => [k, new TextEncoder().encode(text)]));
  return attempt(app, async () => installed(app, host, await host.install({ files, source: { type: "assistant", name } }, consentDialog)));
}
