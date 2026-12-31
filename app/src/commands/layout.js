// Layout-studio commands: pages, linked text frames, fields, tables, table of contents.
import { t, N_ } from "../i18n/index.js";
import { clone, uid } from "../core/util.js";
import * as T from "../engine/layout/text-model.js";
import { addTextNode, docUnit } from "../core/text-ops.js";
import { installSliceOverlay } from "../studios/tools/layout.js";
import { registerCapabilityCommands } from "../capabilities/adapters/command.js";

const hasDoc = (a) => !!a.doc;
const textFrames = (a) => a.selection.filter((n) => n.type === "text" && a.doc.stories[n.storyId]);

function reindex(doc, sid) {
  const chain = doc.framesOfStory(sid);
  chain.forEach((f, i) => doc.set(f, { flowIndex: i, linked: chain.length > 1 }));
}

export function registerLayoutCommands(app) {
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, ...extra });
  installSliceOverlay(app);

  registerCapabilityCommands(app); // pages and master pages (capabilities/defs/layout)

  const masters = () => import("../ui/master-canvas.js");
  def("layout.editMaster", "Edit Master Page", async (a) => (await masters()).openMaster(a), { enabled: hasDoc });
  def("layout.closeMaster", "Done Editing Master Page", async (a) => (await masters()).closeMaster(a), { enabled: (a) => !!a.doc?.masters?.includes(a.page) });

  // ---- linked frames
  def("layout.linkFrames", "Link Text Frames", (a) => {
    const frames = textFrames(a).filter((n) => n.w != null);
    if (frames.length < 2) return a.toast(t("Select two or more text frames to link."), "warning");
    const doc = a.doc;
    const sid = frames[0].storyId;
    doc.tx("Link Frames", () => {
      let story = doc.stories[sid].story;
      for (const f of frames.slice(1)) {
        if (f.storyId === sid) continue;
        const other = doc.stories[f.storyId]?.story;
        if (other && T.plainText(other).trim()) story = T.insertStory(story, T.storyLength(story), other);
        doc.set(f, { storyId: sid, mode: "frame" });
      }
      doc.setStory(sid, story, "Link Frames");
      // new frames go after the existing chain, in selection order
      const existing = doc.framesOfStory(sid).filter((f) => !frames.includes(f) || f === frames[0]);
      const order = [...new Set([...existing, ...frames])];
      order.forEach((f, i) => doc.set(f, { flowIndex: i, linked: true }));
    });
    a.toast(t("Linked {n} frames — text now flows through them.", { n: frames.length }), "success");
  }, { enabled: (a) => textFrames(a).length >= 2 });

  def("layout.unlinkFrames", "Unlink Text Frame", (a) => {
    const doc = a.doc;
    const frames = textFrames(a).filter((n) => n.linked);
    if (!frames.length) return;
    doc.tx("Unlink Frame", () => {
      for (const f of frames) {
        const old = f.storyId;
        const sid = doc.createStory(T.emptyStory());
        const entry = doc.stories[old];
        if (entry?.defaults) doc.stories[sid].defaults = clone(entry.defaults);
        doc.set(f, { storyId: sid, flowIndex: 0, linked: false });
        reindex(doc, old);
      }
    });
  }, { enabled: (a) => textFrames(a).some((n) => n.linked) });

  // the parts that flow text over pages and write the table of contents load when they are used
  const flow = () => import("../core/text-flow.js");
  const canFlow = (a) => textFrames(a).some((n) => n.w != null);
  def("layout.addFlowFrame", "Flow Text into a New Frame", async (a) => (await flow()).flowText(a, { once: true }), { enabled: canFlow });
  def("layout.autoflow", "Autoflow Text into New Pages", async (a) => (await flow()).flowText(a), { enabled: canFlow });

  // ---- fields
  const insertField = (field, label) => (a) => {
    a.tool?.startPending?.(); // a frame was just drawn
    const ed = a.textEditor;
    if (ed) {
      const doc = a.doc;
      const story = doc.stories[ed.node.storyId].story;
      const at = Math.min(ed.caret, ed.anchor);
      const next = T.insertText(T.deleteRange(story, at, Math.max(ed.caret, ed.anchor)), at, field === "date" ? "00/00/0000" : "#", { ...T.getAttrsAt(story, at), field });
      doc.setStory(ed.node.storyId, next, `Insert ${label}`);
      ed.caret = ed.anchor = at + (field === "date" ? 10 : 1);
      a.emit("textcaret");
      return;
    }
    const p = a.page;
    const u = docUnit(a.doc);
    const w = (field === "date" ? 120 : 60) * u;
    a.doc.tx(`Insert ${label}`, () => {
      const node = addTextNode(a, { text: "#", x: (p.w - w) / 2, y: p.h - (p.margins.bottom || 40) - 24 * u, w, h: 28 * u, defaults: { char: { fontSize: 14 * u }, para: { align: "center" } }, label: t("Insert {label}", { label }) });
      const entry = a.doc.stories[node.storyId];
      a.doc.setStory(node.storyId, T.applyCharAttrs(entry.story, 0, T.storyLength(entry.story), { field }), `Insert ${label}`);
    });
  };
  def("text.insertPageNumber", "Insert Page Number", insertField("pageNumber", "Page Number"), { enabled: hasDoc });
  def("text.insertPageCount", "Insert Page Count", insertField("pageCount", N_("Page Count")), { enabled: hasDoc });
  def("text.insertDate", "Insert Date", insertField("date", "Date"), { enabled: hasDoc });

  // tables and charts: see commands/data.js

  // ---- table of contents
  def("layout.toc", "Generate Table of Contents", async (a) => (await flow()).generateToc(a), { enabled: hasDoc });

  // ---- data merge
  def("layout.dataMerge", "Data Merge…", (a) => import("../ui/data/merge-section.js").then((m) => m.openMerge(a)), { enabled: hasDoc });
}

export { uid };
