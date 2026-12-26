// Settings > Profiles and backup: export / import .ofprofile files with a preview, named profiles, reset everything.
import { t as tr, tm } from "../../i18n/index.js";
import { h, kids } from "../../core/util.js";
import { platform } from "../../platform/index.js";
import { button } from "../controls.js";
import { openDialog, confirmDialog, promptDialog } from "../dialogs.js";
import { PROFILE_TEMPLATES, PROFILE_EXT, summarizeValue, validateProfile } from "../../customize/profile.js";

export function profilesPane(app) {
  const cz = app.customize;
  const root = h("div.of-cz");
  const status = h("div.of-kb__status", { role: "status", "aria-live": "polite" });
  const say = (m) => (status.textContent = m);

  async function exportFile() {
    const name = (await promptDialog({ title: tr("Export profile"), label: tr("Profile name"), value: app.prefs.profileActive || tr("My profile"), ok: "Export" }));
    if (name == null) return;
    const bytes = new TextEncoder().encode(cz.exportProfile(name.trim() || tr("My profile")));
    const r = await platform.saveFile({ suggestedName: `${(name.trim() || "profile").replace(/[^\w.-]+/g, "-")}${PROFILE_EXT}`, bytes, mime: "application/json", filters: [{ name: "OpenFini profile", extensions: ["ofprofile"] }] });
    if (r) say(tr("Saved {name}. It contains settings only: no keys, tokens or documents.", { name: r.name }));
  }

  async function importFile() {
    const [file] = await platform.openFiles({ accept: [{ description: tr("OpenFini profile"), extensions: ["ofprofile", "json"] }] });
    if (!file) return;
    previewDialog(new TextDecoder().decode(file.bytes), file.name);
  }

  function previewDialog(text, fileName) {
    const v = validateProfile(text);
    if (!v.ok) {
      openDialog({ title: tr("Cannot import this profile"), body: h("div", h("p", tr("{fileName} was not imported:", { fileName })), h("ul", ...v.errors.slice(0, 8).map((e) => h("li", tm(e))))), buttons: [{ label: "Close", variant: "primary", onClick: (c) => c() }] });
      return;
    }
    let mode = "merge";
    const body = h("div.of-cz__preview");
    const draw = () => {
      const p = cz.previewProfile(text, mode);
      body.replaceChildren(...kids(
        h("p", tr("“{name}” from {fileName}: {n, plural, =0 {nothing would change} one {# setting would change} other {# settings would change}}.", { name: p.profile.name, fileName, n: p.diff.length })),
        h("div.of-seg", { role: "group", "aria-label": tr("Import mode") }, ...[["merge", tr("Merge (keep what the file does not mention)")], ["replace", tr("Replace (everything else returns to the default)")]].map(([m, l]) => { const b = h("button.of-seg__btn", { type: "button", "aria-pressed": String(m === mode) }, l); b.addEventListener("click", () => ((mode = m), draw())); return b; })),
        p.warnings.length ? h("p.of-set__hint", p.warnings.slice(0, 4).map(tm).join(" ")) : null,
        h("table.of-cz__diff", h("thead", h("tr", h("th", tr("Setting")), h("th", tr("Now")), h("th", tr("After")))), h("tbody", ...p.diff.map((d) => h("tr", h("td", tr(d.label)), h("td", tm(summarizeValue(d.key, d.from))), h("td", tm(summarizeValue(d.key, d.to))))))),
      ));
    };
    draw();
    openDialog({
      title: tr("Import profile"),
      body,
      width: 640,
      buttons: [
        { label: "Cancel", onClick: (c) => c() },
        { label: "Apply", variant: "primary", onClick: (c) => { const n = cz.applyProfile(v.profile, mode).length; c(); say(tr("Profile applied ({n, plural, one {# change} other {# changes}}).", { n })); app.emit("prefs", "*"); } },
      ],
    });
  }

  function render() {
    const stored = cz.storedProfiles();
    const active = app.prefs.profileActive;
    const list = h("ul.of-cz__list", { "aria-label": tr("Named profiles") });
    for (const name of Object.keys(stored)) {
      list.append(h("li.of-cz__item", { class: name === active ? "active" : "" }, h("div.of-cz__names", h("span", name, name === active ? h("small", ` (${tr("active")})`) : null)),
        name === active ? button(tr("Update from current"), () => { cz.saveProfile(name); say(tr("“{name}” updated.", { name })); render(); }, { cls: "of-cz__small" }) : button("Switch", () => { cz.switchProfile(name); say(tr("Switched to “{name}”.", { name })); render(); }, { cls: "of-cz__small" }),
        button("Delete", async () => { if (await confirmDialog({ title: "Delete profile", message: tr("Delete the profile “{name}”? Your current settings stay as they are.", { name }), ok: "Delete", danger: true })) { cz.deleteProfile(name); render(); } }, { cls: "of-cz__small" })));
    }
    if (!Object.keys(stored).length) list.append(h("li.of-cz__item", h("span.of-set__hint", tr("No named profiles yet. Save your current settings, or start from a template."))));
    const tpl = h("select", { "aria-label": tr("New profile from template") }, h("option", { value: "" }, tr("New from template…")), ...PROFILE_TEMPLATES.map((t) => h("option", { value: t.id }, `${tr(t.name)}: ${tr(t.description)}`.slice(0, 90))));
    tpl.addEventListener("change", async () => {
      const t = PROFILE_TEMPLATES.find((x) => x.id === tpl.value);
      if (!t) return;
      const name = await promptDialog({ title: tr("New profile"), label: "Name", value: tr(t.name), ok: "Create" });
      if (name) { cz.createProfileFromTemplate(t.id, name); say(tr("Profile “{name}” created. Use Switch to apply it.", { name })); }
      render();
    });
    root.replaceChildren(
      h("section.of-set__group", h("h3", tr("Named profiles")), h("p.of-set__hint", tr("Switching saves the active profile first, then applies the other one completely. Profiles are stored on this device.")), list,
        h("div.of-cz__bar", button(tr("Save current settings as…"), async () => { const n = await promptDialog({ title: tr("Save profile"), label: "Name", value: tr("Work"), ok: "Save" }); if (n) { const saved = cz.saveProfile(n); say(saved ? tr("Saved as “{saved}”.", { saved }) : tr("Enter a name.")); render(); } }), tpl)),
      h("section.of-set__group", h("h3", tr("Backup and sharing")), h("p.of-set__hint", tr("A {PROFILE_EXT} file holds appearance, shortcuts, toolbox, menus, layout, workspaces and defaults. It never contains API keys, tokens, passwords or documents. Imports are checked strictly and previewed before anything changes.", { PROFILE_EXT })),
        h("div.of-cz__bar", button(tr("Export profile…"), () => exportFile().catch((e) => say(tr("Export failed: {message}", { message: e.message })))), button(tr("Import profile…"), () => importFile().catch((e) => say(tr("Import failed: {message}", { message: e.message })))))),
      h("section.of-set__group", h("h3", tr("Reset")), h("div.of-set__row", h("div", h("div.of-set__label", tr("Reset everything")), h("div.of-set__hint", tr("Every setting, shortcut, workspace and named profile on this device returns to the defaults. Documents and AI connections are not touched."))), h("div.of-set__ctl", button(tr("Reset everything…"), async () => { if (await confirmDialog({ title: "Reset everything", message: "Reset all settings, shortcuts, workspaces and profiles?", ok: "Reset everything", danger: true })) { cz.resetEverything(); say(tr("Everything was reset.")); render(); } }, { variant: "danger" })))),
      status,
    );
  }
  render();
  return root;
}
