// Modal dialogs built on Shoelace's <sl-dialog>.
import { h, prettyShortcut } from "../core/util.js";
import { t } from "../i18n/index.js";

// Dialog texts passed by callers are English source strings: openDialog/confirmDialog/promptDialog translate them with t()
// (a string without a catalog entry, for example one built from user data, is shown as is).
import { Doc } from "../core/doc.js";
import { numField, selectField, segmented, colorField, switchField, button } from "./controls.js";
import { STUDIOS, listStudios } from "../studios/registry.js";
import { createOnceRegistry } from "../core/single-flight.js";

const keyedDialogs = createOnceRegistry();

/** True while a dialog opened with this `key` is showing (callers can skip building an expensive body). */
export function isDialogOpen(key) {
  return keyedDialogs.has(key);
}

/**
 * Opens a modal dialog. With `key`, the request is idempotent: while a dialog with the same key is open,
 * the same instance is returned and nothing new is created (one prompt per user request).
 */
export function openDialog(options = {}) {
  return options.key ? keyedDialogs.open(options.key, (release) => buildDialog(options, release)) : buildDialog(options);
}

function buildDialog({ title, body, buttons = [], width = 520, cls = "", onClose, noHeader = false, waitFor = [] } = {}, release) {
  const dlg = h("sl-dialog", { label: t(title), class: `of-dialog ${cls}`, "no-header": noHeader || undefined });
  dlg.style.setProperty("--width", `${width}px`); // custom properties need setProperty, not style["--x"]
  dlg.append(body);
  const footer = h("div", { slot: "footer", class: "of-dialog__footer" });
  let shown = false;
  let done = false;
  const gone = () => {
    if (done) return;
    done = true;
    release?.();
    dlg.remove();
    onClose?.();
  };
  const close = () => (shown ? dlg.hide() : gone()); // answered before it could open
  for (const b of buttons) {
    const btn = h("sl-button", { variant: b.variant || "default", size: "medium", outline: b.outline || undefined, autofocus: b.focus || undefined }, t(b.label));
    btn.addEventListener("click", () => b.onClick?.(close, dlg));
    footer.append(btn);
  }
  dlg.ofActions = { buttons: buttons.map((b) => ({ label: b.label, run: () => b.onClick?.(close, dlg) })), close }; // for the voice control
  if (buttons.length) dlg.append(footer);
  document.body.append(dlg);
  if (release) {
    dlg.addEventListener("sl-hide", (e) => {
      if (e.target === dlg) release();
    });
  }
  dlg.addEventListener("sl-after-hide", (e) => {
    if (e.target === dlg) gone();
  });
  // the Shoelace autoloader registers the elements lazily; show once they are defined (no dependency on animation frames)
  Promise.all(["sl-dialog", ...waitFor].map((n) => customElements.whenDefined(n))).then(() => done || ((shown = true), dlg.show?.()));
  return { dlg, close };
}

export function confirmDialog({ title = "Confirm", message, ok = "OK", cancel = "Cancel", danger = false, extra } = {}) {
  message = t(message);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const buttons = [{ label: cancel, onClick: (close) => (finish(false), close()) }];
    if (extra) buttons.push({ label: extra, onClick: (close) => (finish("extra"), close()) });
    buttons.push({ label: ok, variant: danger ? "danger" : "primary", focus: !danger, onClick: (close) => (finish(true), close()) });
    openDialog({ title, body: h("p.of-dialog__text", message), buttons, width: 440, onClose: () => finish(false) });
  });
}

export function promptDialog({ title = t("Enter a value"), label = "", value = "", ok = "OK", type = "text" } = {}) {
  label = label ? t(label) : label;
  return new Promise((resolve) => {
    let done = false;
    const input = h("sl-input", { value, label, type, autofocus: true });
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const { dlg, close } = openDialog({
      title,
      body: input,
      width: 420,
      waitFor: ["sl-input"], // so it can take the focus the moment the dialog opens
      buttons: [
        { label: "Cancel", onClick: (close) => (finish(null), close()) },
        { label: ok, variant: "primary", onClick: (close) => (finish(input.value), close()) },
      ],
      onClose: () => {
        document.removeEventListener("keydown", onKey, true);
        finish(null);
      },
    });
    // Enter accepts from the first moment on, wherever the focus still is (a button of the dialog keeps its own Enter)
    const onKey = (e) => {
      if (e.key !== "Enter" || e.isComposing || e.target?.closest?.("sl-button") || [...document.querySelectorAll("sl-dialog")].at(-1) !== dlg) return;
      e.preventDefault();
      e.stopPropagation();
      finish(input.value ?? value); // the attribute, while the field is not set up yet
      close();
    };
    document.addEventListener("keydown", onKey, true);
    // the value is selected, so typing replaces it
    const focus = () => (input.focus(), input.select?.());
    dlg.addEventListener("sl-initial-focus", (e) => (e.preventDefault(), focus()));
    dlg.addEventListener("sl-after-show", () => document.activeElement !== input && focus());
  });
}

// ------------------------------------------------------------------ units

export const UNITS = [
  { value: "px", label: "px" },
  { value: "mm", label: "mm" },
  { value: "cm", label: "cm" },
  { value: "in", label: "in" },
  { value: "pt", label: "pt" },
];

/** Converts a length in `unit` to pixels at `dpi`. */
export function toPx(v, unit, dpi) {
  switch (unit) {
    case "in":
      return v * dpi;
    case "mm":
      return (v * dpi) / 25.4;
    case "cm":
      return (v * dpi) / 2.54;
    case "pt":
      return (v * dpi) / 72;
    default:
      return v;
  }
}
export function fromPx(px, unit, dpi) {
  switch (unit) {
    case "in":
      return px / dpi;
    case "mm":
      return (px * 25.4) / dpi;
    case "cm":
      return (px * 2.54) / dpi;
    case "pt":
      return (px * 72) / dpi;
    default:
      return px;
  }
}

// ------------------------------------------------------------------ new document

/** Creates a configured Doc (pixel studio documents start with an empty pixel layer). */
export function createDocument(app, o) {
  const doc = new Doc({ name: o.name || "Untitled", width: o.width, height: o.height, dpi: o.dpi, unit: o.unit === "px" ? "px" : o.unit, bg: o.transparent ? null : o.bg, studio: o.studio, pages: o.pages || 1 });
  const bleedPx = toPx(o.bleed || 0, "mm", o.dpi);
  if (bleedPx) for (const p of doc.pages) p.bleed = bleedPx;
  if (o.studio === "layout") {
    const m = Math.round(toPx(12, "mm", o.dpi));
    for (const p of doc.pages) p.margins = { top: m, right: m, bottom: m, left: m };
  }
  if (o.facing) {
    doc.settings.facing = true;
    doc.relayoutPages(true);
  }
  doc.history.clear();
  doc.saved = true;
  return doc;
}

// ------------------------------------------------------------------ preferences / shortcuts

let asked = 0;
export function preferencesDialog(app, section, opts) {
  const mine = ++asked; // imports of one module do not finish in the order of the calls: only the newest link counts
  import("./settings-dialog.js").then((m) => mine === asked && m.settingsDialog(app, section, opts));
}

export function shortcutsDialog(app) {
  openDialog({ title: t("Keyboard Shortcuts"), body: shortcutsContent(app), width: 720, buttons: [{ label: t("Close"), variant: "primary", onClick: (c) => c() }] });
}

export function shortcutsContent(app) {
  const groups = new Map();
  const group = (c) => c.id.split(".")[0];
  const names = { file: t("File"), edit: t("Edit"), arrange: t("Arrange"), align: t("Align"), view: t("View"), studio: t("Studios"), layer: t("Layer"), select: t("Select"), doc: t("Document"), help: t("Help"), bool: t("Shape"), shape: t("Shape"), pixel: "Pixel", filter: t("Filter"), distribute: t("Align"), scene: t("Scene") };
  for (const c of app.commands.values()) {
    if (!c.shortcut) continue;
    const g = names[group(c)] || t("Other");
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(c);
  }
  const toolRows = [];
  for (const C of app.toolClasses.values()) if (C.shortcut) toolRows.push(h("div.of-sc__row", h("span", t(C.label)), h("kbd", C.shortcut)));
  return h(
    "div.of-shortcuts",
    ...[...groups].map(([g, cmds]) => h("section", h("h3", g), ...cmds.map((c) => h("div.of-sc__row", h("span", c.label), h("kbd", prettyShortcut(c.shortcut)))))),
    h("section", h("h3", t("Tools")), ...toolRows),
    h("section", h("h3", t("Navigation")), h("div.of-sc__row", h("span", t("Pan")), h("kbd", t("Space + drag"))), h("div.of-sc__row", h("span", t("Zoom")), h("kbd", t("Ctrl + wheel"))), h("div.of-sc__row", h("span", t("Constrain / uniform")), h("kbd", "Shift")), h("div.of-sc__row", h("span", t("From center / copy")), h("kbd", "Alt"))),
  );
}

export function colorDialog(app, which) {
  const picker = h("sl-color-picker", { inline: true, value: app.style[which], format: "hex", size: "large", "no-format-toggle": false });
  picker.addEventListener("sl-input", () => {
    app.style[which] = picker.value;
    app.emit("colors");
  });
  openDialog({ title: which === "primary" ? t("Foreground Color") : t("Background Color"), body: h("div.of-center", picker), width: 360, buttons: [{ label: t("Done"), variant: "primary", onClick: (c) => c() }] });
}

export { button };
