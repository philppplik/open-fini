// The page of one extension in the manager: what it does, where to find it, what it may do, its settings, and (folded
// away) what a developer needs.
import { h, optVal, optDecode } from "../../core/util.js";
import { t, formatList } from "../../i18n/index.js";
import { STUDIOS } from "../../studios/index.js";
import { describePermission, shortTitle } from "../../extensions/manifest.js";
import { confirmDialog } from "../dialogs.js";
import { button } from "../controls.js";
import { permissionRow } from "./dialogs.js";
import { attempt, installFromUrl } from "./install.js";

const LABS = { proto: "Proto (Labs)", world: "World (Labs)" }; // while they are switched off in Settings ▸ Labs
export const studioNames = (ids) => (ids.length ? formatList(ids.map((s) => (STUDIOS[s] ? t(STUDIOS[s].label) : LABS[s] || s))) : t("every studio"));

/** One line for a card: "Panel in Layout and Vector". */
export function placeText(item) {
  const studios = studioNames(item.studios);
  return item.panels.length ? t("Panel in {studios}", { studios }) : t("Menu commands in {studios}", { studios });
}

export function toggle(checked, label, onChange) {
  const s = h("sl-switch", { size: "small", "aria-label": label });
  s.checked = checked;
  s.addEventListener("sl-change", () => onChange(s.checked));
  return s;
}

export function preview(item) {
  return h("div.of-extp__pic", { "aria-hidden": "true" }, item.preview ? h("img", { src: item.preview, alt: "", loading: "lazy" }) : h("sl-icon", { name: item.icon }));
}

function settingControl(app, host, ext, key, def, value) {
  const set = (val) => attempt(app, () => host.setSetting(ext.id, key, val));
  if (def.type === "boolean") return toggle(!!value, def.title, set);
  let ctl;
  if (def.enum) {
    ctl = h("sl-select", { size: "small", value: optVal(value), hoist: true, "aria-label": def.title }, def.enum.map((o) => h("sl-option", { value: optVal(o) }, String(o))));
    ctl.addEventListener("sl-change", () => set(def.type === "number" ? Number(optDecode(ctl.value)) : optDecode(ctl.value)));
    return ctl;
  }
  ctl = h("sl-input", { size: "small", type: def.type === "number" ? "number" : "text", value: String(value ?? ""), min: def.min, max: def.max, "aria-label": def.title });
  ctl.addEventListener("sl-change", () => set(def.type === "number" ? Number(ctl.value) : ctl.value));
  ctl.addEventListener("keydown", (e) => e.stopPropagation());
  return ctl;
}

const SOURCES = { url: () => t("from a link"), unpacked: () => t("from a folder (developer mode)"), assistant: () => t("made with the assistant"), bundled: () => t("ships with OpenFini"), file: () => t("from a file") };

function developer(app, host, ext) {
  const m = ext.manifest;
  const box = h("details.of-extp__dev", h("summary", t("For developers")));
  box.append(h("p.of-hint", `${ext.id}${m ? ` · ${t("version")} ${m.version}` : ""} · ${(SOURCES[ext.rec.source?.type] || SOURCES.file)()}`));
  const row = h("div.of-ext-actions");
  if (ext.valid && ext.state !== "disabled") row.append(button(t("Restart"), () => attempt(app, () => host.restart(ext.id)), { icon: "arrow-repeat" }));
  if (ext.dirHandle) row.append(toggle(!!ext.watching, t("Reload when a file changes"), (on) => host.watch(ext.id, on)), h("span.of-hint", t("Reload when a file changes")));
  if (row.childElementCount) box.append(row);
  const log = ext.logs.slice(-60).map((l) => `${new Date(l.t).toLocaleTimeString("en-US")} ${l.level.toUpperCase().padEnd(5)} ${l.text}`).join("\n");
  box.append(h("h3", t("Log")), h("pre.of-ext-log", { tabindex: "0" }, log || t("No entries.")));
  const main = m && ext.rec.files[m.main];
  if (main) box.append(h("details.of-ext-src", h("summary", t("Source code: {file}", { file: m.main })), h("pre", { tabindex: "0" }, new TextDecoder().decode(main.slice(0, 24000)))));
  return box;
}

/**
 * @param {{ app: object, host: object, item: import("./items.js").Item, install: (item: object) => Promise<any>, close: () => void, openDev?: boolean }} o
 * @returns {HTMLElement}
 */
export function detailPage({ app, host, item, install, close, openDev = false }) {
  const { ext, entry } = item;
  const m = ext?.manifest;
  const on = ext && ext.state !== "disabled";
  const box = h("article.of-extp", { "aria-label": item.name });

  const main = h("div.of-extp__main");
  if (item.state === "available") main.append(button(t("Install"), () => install(item), { variant: "primary", icon: "plus-lg" }));
  if (item.state === "update") main.append(button(t("Update"), () => install(item), { variant: "primary", icon: "cloud-arrow-down" }));
  if (item.state === "incompatible") main.append(h("span.of-hint", t("Needs a newer version of OpenFini.")));
  if (on && m?.contributes.panels.length && item.state !== "broken") main.append(button(t("Open"), () => (host.openPanel(ext.id), close()), { variant: item.state === "update" ? "default" : "primary", icon: "box-arrow-up-right" }));
  if (item.state === "broken" && ext.valid) main.append(button(t("Restart"), () => attempt(app, () => host.restart(ext.id)), { variant: "primary", icon: "arrow-repeat" }));
  if (ext?.valid) main.append(h("label.of-extp__on", toggle(on, t("Turn {name} on or off", { name: item.name }), (v) => attempt(app, () => host.setEnabled(ext.id, v))), h("span", { "aria-hidden": "true" }, on ? t("On") : t("Off"))));

  box.append(h("header.of-extp__head", preview(item), h("div", h("h2", { tabindex: "-1" }, item.name), h("p", item.description), main)));
  if (ext?.error) box.append(h("div.of-extp__error", { role: "alert" }, h("strong", ext.valid ? t("This extension was stopped.") : t("This extension cannot run.")), h("p", ext.error)));

  const where = h("ul.of-extp__where");
  for (const p of item.panels) where.append(h("li", h("sl-icon", { name: "layout-sidebar-inset-reverse" }), h("span", t("Panel “{panel}” in {studios}", { panel: p, studios: studioNames(item.studios) }))));
  if (item.commands.length) where.append(h("li", h("sl-icon", { name: "list" }), h("span", t("Studio ▸ Extension Commands ▸ {name}", { name: item.name }), h("small", item.commands.map((c) => shortTitle(c, item.name)).join(" · ")))));
  if (item.tools) where.append(h("li", h("sl-icon", { name: "stars" }), h("span", t("The assistant can use it: just ask in Vibe. It asks you before each change."))));
  const c = m?.contributes;
  const extra = c && [[c.themes, t("Themes"), "label"], [c.templates, t("Templates"), "label"], [c.importers, t("Opens files"), "title"], [c.exporters, t("Saves files"), "title"]].filter(([l]) => l.length);
  for (const [list, label, key] of extra || []) where.append(h("li", h("sl-icon", { name: "plus-lg" }), h("span", `${label}: ${list.map((x) => x[key]).join(", ")}`)));
  if (where.childElementCount) box.append(h("h3", t("Where to find it")), where);

  box.append(h("h3", t("What it may do")));
  if (!item.permissions.length) box.append(h("p.of-hint", t("Nothing besides showing what is listed above.")));
  else if (ext && on) {
    for (const p of item.permissions.filter((x) => m?.permissions.includes(x))) {
      const d = describePermission(p);
      const row = permissionRow(p, "div");
      row.append(toggle(ext.rec.granted.includes(p), t(d.label, d.params), (v) => host.setGranted(ext.id, v ? [...new Set([...ext.rec.granted, p])] : ext.rec.granted.filter((x) => x !== p))));
      box.append(row);
    }
  } else box.append(h("ul.of-ext-perms", item.permissions.map((p) => permissionRow(p))));

  const props = Object.entries(c?.settings?.properties || {});
  if (props.length && on) {
    const vals = host.settingsOf(ext);
    box.append(h("h3", t("Settings")));
    for (const [k, def] of props) box.append(h("div.of-ext-permrow", h("div", h("strong", def.title), def.description ? h("small", def.description) : null), settingControl(app, host, ext, k, def, vals[k])));
  }

  if (ext) {
    const dev = developer(app, host, ext);
    dev.open = openDev;
    const foot = h("div.of-ext-actions.of-extp__foot");
    if (ext.rec.source?.type === "url") foot.append(button(t("Check for update"), () => installFromUrl(app, ext.rec.source.url), { icon: "cloud-arrow-down" }));
    foot.append(button(t("Uninstall"), async () => {
      if (await confirmDialog({ title: t("Uninstall {name}?", { name: item.name }), message: entry ? t("Its settings and stored data are deleted. Your documents stay as they are. You can install it again at any time.") : t("Its settings and stored data are deleted. Your documents stay as they are."), ok: t("Uninstall"), danger: true })) await host.uninstall(ext.id);
    }, { variant: "danger", icon: "trash" }));
    box.append(foot, dev);
  }
  return box;
}
