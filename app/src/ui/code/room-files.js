// What a live room adds to the Explorer (docs/collaboration.md ▸ Files of a Code project): the mark of files that stay on
// this computer, and what others changed that is not in the folder on disk yet.
//
//   stayMark(web, path) → element | null
//   roomNotes(ws) → elements above the file list
//   beforeGuests(app, web)     hook for DiskProject: files that decide what runs are named before the next start
//   beforeFolder(app, doc, disk)    the same when a project that others changed is saved to a folder
import { h, empty } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { runsPrograms, isCode } from "../../collab/shared-path.js";
import { openDialog } from "../dialogs.js";

const REASONS = {
  key: () => t("It usually holds keys or passwords."),
  name: () => t("Its name does not work on every computer."),
  size: () => t("It is too large to share."),
  many: () => t("The room shares at most 2,000 files of a project."),
  total: () => t("The project would become too large to share."),
  twin: () => t("Another file has the same name except for upper and lower case."),
  kept: () => t("The others deleted it, but this folder has no recycle bin."),
  role: () => t("Your role in this room is view only."),
  older: () => t("It was shared with an older version of OpenFini."),
};

export function stayMark(web, path) {
  const why = web.stays?.get(path);
  if (!why) return null;
  const text = `${t("Stays on this computer.")} ${REASONS[why]?.() || ""}`.trim();
  return h("sl-icon.of-tree__stays", { name: "laptop", role: "img", "aria-label": text, title: text });
}

/** [{ path, who: [names], kind }] of what others changed and nobody saved. */
function waiting(web) {
  if (!web.disk) return [];
  const list = [...web.guests].filter(([path]) => web.isDirty(path)).map(([path, who]) => {
    const f = web.get(path);
    return { path, who: [...who], kind: f?.from ? t("Renamed, before: {path}", { path: f.from }) : f?.stamp || f?.hash ? t("Changed") : t("New") };
  });
  for (const [path, g] of web.gone) if (g.who) list.push({ path, who: [g.who], kind: t("Deleted"), gone: true });
  return list.sort((a, b) => (a.path < b.path ? -1 : 1));
}

export function roomNotes(ws) {
  const { web } = ws;
  const out = [];
  if (web.roomNote) out.push(h("div.of-roomnote", { role: "status" }, h("sl-icon", { name: "exclamation-triangle", "aria-hidden": "true" }), h("span", web.roomNote)));
  const list = waiting(web);
  if (list.length) {
    const names = [...new Set(list.flatMap((x) => x.who))].join(", ");
    const button = (label, run, primary) => h(`button.of-btn.of-btn--sm${primary ? ".of-btn--primary" : ""}`, { type: "button", onclick: run }, label);
    out.push(
      h("div.of-roomnote", { role: "status" },
        h("sl-icon", { name: "people", "aria-hidden": "true" }),
        h("span", t("{n, plural, one {# file} other {# files}} changed by {names}, not saved in your folder yet.", { n: list.length, names })),
        h("div.of-roomnote__acts", button(t("Save"), () => save(ws), true), button(t("Look at them"), () => look(ws)))),
    );
  }
  return out;
}

const save = async (ws) => (await import("./disk-folder.js")).saveFolder(ws.app, ws.doc);

function look(ws) {
  const { web } = ws;
  const view = h("div.of-roomfiles__diff");
  const show = async (x) => {
    const f = web.get(x.path);
    if (x.gone || f?.text === undefined) return view.replaceChildren(h("p.of-hint", x.gone ? t("This file goes to the recycle bin when you save.") : t("This file has no text to compare.")));
    const { renderDiff } = await import("./git-diff.js");
    view.replaceChildren(h("p.of-hint", t("Red lines are only on disk, green lines come with the next save.")), renderDiff({ oldText: f.base ?? "", newText: f.text }));
  };
  const rows = h("ul.of-roomfiles");
  empty(rows);
  for (const x of waiting(web)) rows.append(h("li", h("button.of-roomfiles__row", { type: "button", onclick: () => show(x) }, h("strong", x.path), h("span", `${x.kind} · ${x.who.join(", ")}`), runsPrograms(x.path) ? h("span.of-roomfiles__runs", t("Decides what programs do")) : null)));
  openDialog({
    title: t("Changes of others that are not in your folder yet"),
    body: h("div", rows, view),
    width: 860,
    buttons: [{ label: t("Close"), onClick: (close) => close() }, { label: t("Save all"), variant: "primary", onClick: (close) => (close(), save(ws)) }],
  });
}

/** Called before files of others are written. What runs in the folder ends, and the next start names them and asks. */
export function beforeGuests(app, web) {
  return async (files) => {
    if (!web.disk?.root) return;
    const list = files.filter((f) => runsPrograms(f.path));
    const code = files.filter((f) => isCode(f.path));
    if (!list.length && !code.length) return;
    const { noteGuestFiles, programsRun } = await import("../../platform/programs.js");
    if (!list.length) {
      if (await programsRun(web.disk.root))
        app.toast(t("{who} changed program code ({files}). A program that runs in this folder may use it at once. OpenFini cannot judge what code does.", { who: [...new Set(code.flatMap((f) => f.who))].join(", "), files: code.map((f) => f.path).slice(0, 4).join(", ") }), "warning", 12_000);
      return;
    }
    if (await noteGuestFiles(web.disk.root, list))
      app.toast(t("{who} changed files that decide what runs here ({files}). Programs of this folder were ended. OpenFini asks before the next start.", { who: [...new Set(list.flatMap((f) => f.who))].join(", "), files: list.map((f) => f.path).slice(0, 4).join(", ") }), "warning", 12_000);
  };
}

/** A project with changes of a room, or of unknown origin, gets a folder: programs that may run there ask again. */
export async function beforeFolder(app, doc, disk) {
  if (!disk.root || !(doc.untrusted || doc.web.settings.agentChanged)) return;
  const list = doc.web.paths.filter(runsPrograms).map((path) => ({ path, who: [t("Someone")] }));
  if (list.length) await (await import("../../platform/programs.js")).noteGuestFiles(disk.root, list, { ifOpen: true });
}
