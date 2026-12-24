// 3D scene clips in the Scene Studio's workspace (docs/scene-studio.md ▸ 3D scenes): editing a scene in the World Studio
// and taking its changes back, noticing newer versions of the original, updating and unlinking. One instance per open
// film, created by scene/view.js.
//
//   createWorldLinks(ui, app) → { stateOf(mediaId), check(), update(mediaId), edit(mediaId), openOriginal(mediaId),
//                                 unlink(mediaId), facts(mediaId), setView(clipId, patch), destroy() }
// *Edit in World* opens the original when it is open or its file can be read, else the copy inside the film. While it is
// being edited that way, saving it updates the film: one undo step here, whatever happened there.
import { t } from "../i18n/index.js";
import { isLinked, isOriginal, unlink } from "../core/links.js";
import { platform } from "../platform/index.js";
import { loadOfini } from "../core/ofini.js";
import { loadModel } from "../engine/world/format.js";
import { replaceWorld, unpackWorld, worldItem, worldVersion } from "./world-link.js";
import * as M from "./model.js";

const isWorld = (d) => d?.office?.kind === "world";
const modelOf = (doc) => (doc.office.model?._raw ? loadModel(doc.office.model).model : doc.office.model);
const CHECK_EVERY = 15000; // ms between looks at files

export function createWorldLinks(ui, app) {
  const states = new Map(); // media id → "current" | "changed" | "missing" | "closed"
  const versions = new WeakMap(); // World model → Promise<version>
  const facts = new Map(); // media bytes → facts
  const editing = new Map(); // World document → media id being edited from this film
  const film = ui.doc;
  const model = () => ui.model();
  const worlds = () => Object.values(model().media).filter((x) => x.kind === "world");
  const versionNow = (m) => (versions.has(m) || versions.set(m, worldVersion(m)), versions.get(m));
  const openOriginalDoc = (link) => app.docs.find((d) => !d.assetLink && isOriginal(link, d));
  let looked = 0;
  let dead = false;

  const canRead = (link) => !!link.path && platform.isDesktop && !!platform.readFile;
  async function readOriginal(link) {
    if (!canRead(link)) return null;
    try {
      const doc = await loadOfini(await platform.readFile(link.path));
      if (!isWorld(doc)) return null;
      doc.path = link.path;
      return doc;
    } catch {
      return null;
    }
  }

  /** Looks whether the originals have changed (when the film shows, and after something was saved). */
  async function check({ files = false } = {}) {
    const now = performance.now();
    const withFiles = files || now - looked > CHECK_EVERY;
    if (withFiles) looked = now;
    let told = false;
    for (const md of worlds()) {
      const link = model().links?.[md.id];
      if (!isLinked(link)) continue;
      const open = openOriginalDoc(link);
      let state = states.get(md.id) || "closed";
      if (open) state = (await versionNow(modelOf(open))) === link.version ? "current" : "changed";
      else if (!canRead(link)) state = "closed";
      else if (withFiles) {
        const doc = await readOriginal(link);
        state = !doc ? "missing" : (await worldVersion(modelOf(doc))) === link.version ? "current" : "changed";
      }
      if (dead) return;
      if (states.get(md.id) !== state) told = states.set(md.id, state);
    }
    if (told) ui.linksChanged();
  }

  async function take(mediaId, doc, { back = false } = {}) {
    const old = model().links?.[mediaId];
    const linked = isLinked(old) && isOriginal(old, doc);
    const item = await worldItem(modelOf(doc), { id: doc.id, path: doc.path || old?.path || null, name: doc.name, linked });
    if (!app.docs.includes(film) || model().media[mediaId]?.kind !== "world") throw new Error(t("The film no longer uses this 3D scene."));
    if (item.version !== old?.version) ui.commit("Update 3D Scene", replaceWorld(model(), mediaId, item));
    states.set(mediaId, "current");
    ui.linksChanged();
    const go = () => (app.activateDoc(film), app.setStudio("scene"));
    if (back) go();
    app.toast(t("“{name}” is up to date in the film.", { name: item.name }), "success", 4000, app.doc === film ? undefined : { label: t("Back to the film"), run: go });
    return true;
  }

  async function update(mediaId) {
    const link = model().links?.[mediaId];
    if (!isLinked(link)) return false;
    const doc = openOriginalDoc(link) || (await readOriginal(link));
    if (!doc) {
      states.set(mediaId, "missing");
      ui.linksChanged();
      app.toast(t("The original “{name}” was not found. Its last version stays here.", { name: link.name }), "warning", 6000);
      return false;
    }
    return take(mediaId, doc);
  }

  async function editCopy(mediaId) {
    const open = app.docs.find((d) => d.assetLink?.film === film && d.assetLink.media === mediaId);
    if (open) return show(open);
    const md = model().media[mediaId];
    await unpackWorld(md.bytes); // says what is wrong before anything opens
    const doc = await loadOfini(md.bytes);
    doc.name = md.name;
    doc.saved = true;
    doc.assetLink = {
      film,
      media: mediaId,
      sourceDoc: film,
      path: md.name,
      save: async (_app, d, o = {}) => {
        try {
          await take(mediaId, d, o);
          d.saved = true;
          app.emit("saved");
          app.emit("docchange", {});
          return true;
        } catch (err) {
          app.toast(`${err.message} ${t("Use File ▸ Save As to keep your changes.")}`, "warning", 7000);
          return false;
        }
      },
    };
    show(doc);
    app.toast(t("Editing the 3D scene “{name}” of your film. File ▸ Save writes it back.", { name: md.name }), "primary", 7000, { label: t("Save back"), run: () => doc.assetLink.save(app, doc, { back: true }) });
    return doc;
  }

  function show(doc) {
    app.setStudio("world");
    app.openDoc(doc);
    app.setStudio("world");
    return doc;
  }

  async function edit(mediaId) {
    const link = model().links?.[mediaId];
    const original = isLinked(link) ? openOriginalDoc(link) || (await readOriginal(link)) : null;
    if (!app.prefs.labsWorld) return app.toast(t("Turn on the World Studio under Settings ▸ Labs to edit 3D scenes."), "warning", 6000);
    try {
      if (!original) return await editCopy(mediaId);
      editing.set(original, mediaId);
      show(original);
      app.toast(t("Save “{name}” and the film is updated.", { name: original.name }), "primary", 5000, { label: t("Back to the film"), run: () => (app.activateDoc(film), app.setStudio("scene")) });
      return original;
    } catch (err) {
      return app.toast(t("The 3D scene cannot be opened: {message}", { message: err.message }), "danger", 7000);
    }
  }

  const offs = [
    app.on("saved", () => {
      const doc = app.doc;
      const mediaId = editing.get(doc);
      if (mediaId && doc.saved) take(mediaId, doc).catch((err) => app.toast(err.message, "warning", 6000));
      else if (isWorld(doc)) check();
    }),
  ];

  return {
    check,
    update,
    edit,
    stateOf: (id) => states.get(id) || "closed",
    async openOriginal(mediaId) {
      return edit(mediaId);
    },
    unlink(mediaId) {
      ui.commit("Unlink", unlink(model(), mediaId));
      ui.linksChanged();
    },
    /** Facts of the scene of a media item, or null until it is loaded (then `ui.linksChanged()` follows). */
    facts(mediaId) {
      const md = model().media[mediaId];
      if (facts.has(md?.bytes)) return facts.get(md.bytes);
      if (!md?.bytes) return null;
      facts.set(md.bytes, null);
      ui.store.worldLoad(mediaId).then((r) => facts.set(md.bytes, r.facts), (err) => facts.set(md.bytes, { error: err.message })).then(() => !dead && ui.linksChanged());
      return null;
    },
    setView(clipId, patch) {
      const c = ui.seqModel().clips[clipId];
      if (c?.type === "world") ui.commitSeq("Change 3D Scene", M.updateClip(ui.seqModel(), clipId, { view: { ...c.view, ...patch } }));
    },
    destroy() {
      dead = true;
      for (const off of offs) off?.();
    },
  };
}
