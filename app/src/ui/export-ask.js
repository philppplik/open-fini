// "Export asks first" (docs/export.md): no export of a person renders or saves before they have seen its settings and
// confirmed them. The image, video, sound and Office dialogs have settings of their own; every other export uses this one.
//   askExport(app, { title, name, formats, format?, fields?, more?, make })
//     formats  [{ id, label, ext, mime, hint?, filter? }]    `ext` may be a function of the settings
//     fields   [{ key, label, value, options, when? }]       more settings (a select each); when(settings): shown at all
//     more     [{ label, onClick(close) }]                  other ways out, for example to the render dialog
//     make(settings, { signal, progress }) → { bytes, notes? }     settings: { format, name, …fields }
//     write(settings) → string                              in place of `make`: writes by itself, returns what to say
//   nameField(value) → { el, value() }                      the file name, for the dialogs with settings of their own
//
// Order: the settings, the confirming click, the place (the save window of the system), then the work with progress and
// Cancel. Not for the assistant, the command line and extensions: they call the exporters directly.
import { downloadName, h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { activity } from "../core/activity.js";
import { openDialog } from "./dialogs.js";
import { selectField } from "./controls.js";

export function nameField(value) {
  const input = h("sl-input", { size: "small", value, "aria-label": t("File name"), spellcheck: "false" });
  input.addEventListener("keydown", (e) => e.stopPropagation()); // typing must not trigger tool shortcuts
  return { el: h("div.of-select.of-exportname", h("span.of-num__label", t("File name")), input), input, value: () => String(input.value || "").trim() || value };
}

export function askExport(app, { title = N_("Export"), name, formats, format = formats[0].id, fields = [], more = [], make, write }) {
  const st = { format: formats.some((f) => f.id === format) ? format : formats[0].id, ...Object.fromEntries(fields.map((f) => [f.key, f.value])) };
  const now = () => formats.find((f) => f.id === st.format);
  const file = nameField(name);
  const hint = h("p.of-hint");
  const bar = h("sl-progress-bar", { value: "0", style: "display:none", "aria-label": t("Progress") });
  const status = h("p.of-hint", { role: "status" });
  const extra = fields.map((f) => ({ f, ...selectField({ label: f.label, value: f.value, options: f.options, onChange: (v) => ((st[f.key] = v), sync()) }) }));
  const pick = formats.length > 1 ? selectField({ label: N_("Format"), value: st.format, options: formats.map((f) => ({ value: f.id, label: f.label })), onChange: (v) => ((st.format = v), sync()) }) : null;
  const sync = () => {
    hint.textContent = now().hint ? t(now().hint) : "";
    for (const x of extra) x.el.hidden = !!x.f.when && !x.f.when(st);
  };
  sync();
  const body = h("div.of-form.of-exportask", file.el, pick?.el, extra.map((x) => x.el), hint, bar, status);
  let stop = null;

  async function run(close) {
    if (stop) return;
    const ctl = (stop = new AbortController());
    const f = now();
    const settings = { ...st, name: file.value() };
    const inputs = body.querySelectorAll("sl-input, sl-select");
    for (const el of inputs) el.disabled = true;
    let task = null;
    try {
      if (write) {
        const said = await write(settings);
        if (said) app.toast(said, "success", 3000);
        return close();
      }
      let notes = [];
      const ext = typeof f.ext === "function" ? f.ext(settings) : f.ext;
      const bytesFor = async () => {
        // the place is known: now the work begins
        status.textContent = t("Exporting…");
        bar.style.display = "";
        bar.indeterminate = true;
        task = activity.begin({ label: t("Exporting {name}…", { name: settings.name }), cancel: () => ctl.abort() });
        const progress = (p) => {
          bar.indeterminate = false;
          bar.value = Math.round(p * 100);
          task.update({ progress: p });
        };
        const out = await make(settings, { signal: ctl.signal, progress });
        ctl.signal.throwIfAborted();
        notes = out.notes || [];
        return out.bytes;
      };
      const res = await platform.saveFile({ suggestedName: downloadName(settings.name, ext), bytesFor, mime: f.mime, filters: [{ name: t(f.filter || f.label), extensions: [ext] }] });
      if (ctl.signal.aborted) status.textContent = t("Export cancelled.");
      else if (!res) status.textContent = "";
      else {
        app.toast([t("Exported as {name}", { name: res.name }), ...notes].join(". "), notes.length ? "warning" : "success", notes.length ? 8000 : 2500);
        close();
      }
    } catch (err) {
      if (ctl.signal.aborted) status.textContent = t("Export cancelled.");
      else {
        console.warn("Export:", err);
        status.textContent = err.i18n ? t(...err.i18n) : err.message || t("Export failed.");
      }
    } finally {
      task?.end();
      stop = null;
      bar.style.display = "none";
      for (const el of inputs) el.disabled = false;
    }
  }

  return openDialog({
    key: "export-ask",
    title,
    body,
    width: 440,
    cls: "of-exportdialog",
    onClose: () => stop?.abort(),
    buttons: [
      { label: "Cancel", onClick: (close) => (stop && !write ? stop.abort() : close()) },
      ...more,
      { label: "Export", variant: "primary", focus: true, onClick: run },
    ],
  });
}
