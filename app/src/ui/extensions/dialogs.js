// Dialogs of the extension system: the install consent (permissions are always shown) and the form dialog
// behind `openfini.ui.form`.
import { h, optVal, optDecode } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { openDialog } from "../dialogs.js";
import { describePermission } from "../../extensions/manifest.js";

/** A permission as a list row: icon, plain words, one sentence. Red icon: it can change or send something. */
export function permissionRow(p, tag = "li") {
  const d = describePermission(p);
  return h(`${tag}.of-ext-perm`, { class: `risk-${d.risk}` }, h("sl-icon", { name: d.icon }), h("div", h("strong", t(d.label, d.params)), h("small", t(d.text, d.params))));
}

const SOURCES = {
  bundled: () => t("Made for OpenFini and part of the app."),
  url: (s) => t("Downloaded from {address}", { address: s.url }),
  unpacked: (s) => t("From the folder “{name}” (developer mode)", { name: s.name }),
  assistant: () => t("Written by the assistant for you."),
  file: (s) => (s.name ? t("From the file {name}", { name: s.name }) : t("From a file")),
};

/** Shows what an extension is and what it may do. Resolves true only when the user presses Install/Update. */
export function consentDialog({ manifest, existing, warnings = [], source = {}, newPermissions = [] }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const fresh = existing ? newPermissions : manifest.permissions;
    const known = manifest.permissions.filter((p) => !fresh.includes(p));
    const own = source.type === "bundled";
    const src = (SOURCES[source.type] || SOURCES.file)(source);
    const body = h(
      "div.of-ext-consent",
      manifest.description ? h("p", manifest.description) : null,
      h("p.of-ext-consent__src", src),
      existing && !fresh.length ? h("p", t("It may do the same as before.")) : null,
      !existing && !fresh.length ? h("p", t("It needs no access to your documents, files or the internet.")) : null,
      fresh.length ? h("h4", existing ? t("New: it may also") : t("It may")) : null,
      fresh.length ? h("ul.of-ext-perms", fresh.map((p) => permissionRow(p))) : null,
      existing && fresh.length && known.length ? h("details.of-ext-consent__known", h("summary", t("As before")), h("ul.of-ext-perms", known.map((p) => permissionRow(p)))) : null,
      warnings.length ? h("p.of-ext-warn", warnings.join(" ")) : null,
      own ? null : h("p.of-ext-consent__warn", t("Install it only if you trust where it comes from.")),
      h("p.of-hint", t("It runs apart from the app and can do nothing else. You can take back any permission later.")),
    );
    openDialog({
      title: existing ? t("Update {name}?", { name: existing.name }) : t("Install {name}?", { name: manifest.name }),
      body,
      width: 480,
      cls: "of-ext-dialog",
      buttons: [
        { label: t("Cancel"), onClick: (close) => (finish(false), close()) },
        { label: existing ? t("Update") : t("Install"), variant: "primary", onClick: (close) => (finish(true), close()) },
      ],
      onClose: () => finish(false),
    });
  });
}

/** `openfini.ui.form({title, fields})`: resolves with { name: value } or null when cancelled. */
export function formDialog({ title, description = "", ok = "OK", fields }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const inputs = [];
    for (const f of fields) {
      if (!f || typeof f.name !== "string" || typeof f.label !== "string") continue;
      const label = String(f.label).slice(0, 80);
      const hint = f.hint ? String(f.hint).slice(0, 160) : "";
      let el;
      if (f.type === "boolean") {
        el = h("sl-switch", { size: "small" }, label);
        el.checked = f.default === true;
      } else if (f.type === "select") {
        el = h("sl-select", { label, size: "small", hoist: true, "help-text": hint });
        const opts = (Array.isArray(f.options) ? f.options : []).slice(0, 60).map((o) => (typeof o === "object" ? { value: String(o.value), label: String(o.label ?? o.value) } : { value: String(o), label: String(o) }));
        for (const o of opts) el.append(h("sl-option", { value: optVal(o.value) }, o.label));
        el.value = optVal(f.default ?? opts[0]?.value ?? "");
      } else if (f.type === "number") {
        el = h("sl-input", { type: "number", label, size: "small", value: String(f.default ?? 0), min: f.min, max: f.max, step: f.step ?? 1, "help-text": hint });
      } else el = h("sl-input", { type: "text", label, size: "small", value: String(f.default ?? ""), "help-text": hint });
      el.addEventListener("keydown", (e) => e.stopPropagation());
      inputs.push({ f, el });
    }
    const collect = () => {
      const out = {};
      for (const { f, el } of inputs) {
        if (f.type === "boolean") out[f.name] = !!el.checked;
        else if (f.type === "number") {
          let n = Number(el.value);
          if (!Number.isFinite(n)) n = Number(f.default) || 0;
          out[f.name] = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n));
        } else out[f.name] = f.type === "select" ? optDecode(el.value) : String(el.value ?? "");
      }
      return out;
    };
    const { dlg } = openDialog({
      title,
      body: h("form.of-ext-form", { onsubmit: (e) => e.preventDefault() }, description ? h("p.of-hint", description) : null, ...inputs.map((i) => i.el)),
      width: 420,
      buttons: [
        { label: "Cancel", onClick: (close) => (finish(null), close()) },
        { label: ok, variant: "primary", onClick: (close) => (finish(collect()), close()) },
      ],
      onClose: () => finish(null),
    });
    dlg.addEventListener("sl-after-show", () => inputs[0]?.el.focus?.());
    dlg.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.tagName !== "SL-SELECT") {
        finish(collect());
        dlg.hide();
      }
    });
  });
}
