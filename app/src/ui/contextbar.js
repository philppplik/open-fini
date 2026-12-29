// Context toolbar: options of the active tool, tool-specific controls and selection actions.
import { t } from "../i18n/index.js";
import { h, empty } from "../core/util.js";
import { buildControls, iconButton } from "./controls.js";

function actionButton(app, id, extra = {}) {
  const c = app.commands.get(id);
  if (!c) return null;
  const [lib, name] = c.icon?.includes(":") ? c.icon.split(":") : [undefined, c.icon];
  const b = iconButton({ icon: name || "dot", lib: lib === "of" ? "of" : undefined, label: c.label, shortcut: c.shortcut, onClick: () => app.run(id), ...extra });
  b.dataset.cmd = id;
  b.disabled = !app.isEnabled(id);
  return b;
}

export function createContextBar(app) {
  const el = h("div.of-contextbar", { role: "toolbar", "aria-label": t("Context") });
  let sig = "";
  let form = null; // the options of the tool
  let more = null; // the menu for options that do not fit

  /** Options that belong to another one (`when: {ratio: "custom"}`) show only while they have an effect. */
  function syncOptions(id) {
    const values = app.toolOptions(id);
    form.update(values);
    for (const f of form.fields) if (f.c.when) f.el.hidden = !Object.entries(f.c.when).every(([k, v]) => values[k] === v);
    fit();
  }

  /** Moves the last options into a menu until the rest fits: the buttons of the tool are never cut off. */
  function fit() {
    if (!form || !el.clientWidth || more.dd.open) return;
    form.append(...more.box.children);
    more.dd.hidden = true;
    const kids = [...form.children].filter((c) => !c.hidden);
    while (el.scrollWidth > el.clientWidth && kids.length) {
      more.dd.hidden = false;
      more.box.prepend(kids.pop());
    }
  }
  const sizes = new ResizeObserver(fit); // of the bar, and of its content once the lists have drawn themselves

  function build() {
    empty(el);
    form = null;
    sizes.disconnect();
    sizes.observe(el);
    if (app.studio === "vibe" || app.studio === "office") return; // these workspaces have no context bar content
    if (app.studio === "code") {
      // the Code studio brings its own toolbar (views, page, breakpoints, zoom)
      if (app.codeUI?.toolbar) el.append(app.codeUI.toolbar);
      return;
    }
    const tool = app.tool;
    const Cls = tool && app.toolClasses.get(tool.id);
    const left = h("div.of-contextbar__left");
    // A closed option list keeps the focus after a pick (e.g. the Crop ratio); Enter / Escape then belong to the tool
    // (apply / cancel), not to the list, which would open again.
    left.addEventListener("keydown", (ev) => {
      const t = ev.target;
      if (t?.tagName !== "SL-SELECT" || t.open || (ev.key !== "Enter" && ev.key !== "Escape") || !app.tool?.keyDown) return;
      ev.preventDefault();
      ev.stopPropagation();
      t.blur();
      app.tool.keyDown(ev);
    }, true);
    if (Cls) {
      left.append(h("span.of-contextbar__title", t(Cls.label)));
      const options = Cls.getOptions ? Cls.getOptions(app.studio) : Cls.options;
      if (options?.length) {
        const set = (k, v) => app.setToolOption(Cls.id, k, v);
        form = buildControls(options, app.toolOptions(Cls.id), { onInput: set, onChange: set });
        const box = h("div.of-form.of-contextbar__more");
        const dd = h("sl-dropdown", { hoist: true, distance: 6, hidden: true }, h("sl-button", { slot: "trigger", size: "small", caret: true }, t("More options")), h("div.of-popover", box));
        dd.addEventListener("sl-after-hide", (e) => e.target === dd && fit());
        more = { dd, box };
        left.append(form, dd);
      }
      const custom = tool.contextBar?.();
      if (custom) left.append(custom);
    }
    el.append(left);

    const right = h("div.of-contextbar__right");
    const studio = app.studio;
    const hasSel = app.selection.length > 0;
    if (app.doc && (studio === "vector" || studio === "layout") && hasSel) {
      const groups = [
        ["align.left", "align.centerH", "align.right", "align.top", "align.centerV", "align.bottom"],
        ["arrange.front", "arrange.back", "arrange.group", "arrange.ungroup"],
        ["bool.union", "bool.subtract", "bool.intersect", "bool.xor"],
        ["arrange.flipH", "arrange.flipV", "shape.convert"],
      ];
      for (const g of groups) {
        const seg = h("div.of-btngroup");
        for (const id of g) {
          const b = actionButton(app, id);
          if (b) seg.append(b);
        }
        if (seg.children.length) right.append(seg);
      }
    }
    if (app.doc) {
      const snap = actionButtonToggle(app, "view.snapping", "magnet");
      if (snap) right.append(snap);
    }
    el.append(right);
    refreshStates();
    if (form) syncOptions(Cls.id), sizes.observe(left);
  }

  function actionButtonToggle(app2, id, icon) {
    const c = app2.commands.get(id);
    if (!c) return null;
    const b = iconButton({ icon, label: c.label, onClick: () => { app2.run(id); refreshStates(); } });
    b.dataset.cmd = id;
    return b;
  }

  function refreshStates() {
    for (const b of el.querySelectorAll("[data-cmd]")) {
      const c = app.commands.get(b.dataset.cmd);
      if (!c) continue;
      b.disabled = c.enabled ? !c.enabled(app) : false;
      if (c.checked) b.classList.toggle("active", !!c.checked(app));
    }
  }

  function maybeBuild(force) {
    const s = `${app.studio}|${app.tool?.id}|${app.selection.length > 0}|${app.selection[0]?.type}|${app.doc?.id}|${app.codeUI?.doc === app.doc && app.codeUI?.built}`;
    if (!force && s === sig) return refreshStates();
    sig = s;
    build();
  }

  for (const ev of ["studio", "tool", "selection", "doc", "codeui"]) app.on(ev, () => maybeBuild(false));
  app.on("contextbar", () => maybeBuild(true));
  app.on("toolopts", ({ id }) => form && id === app.tool?.id && syncOptions(id));
  app.on("docchange", () => refreshStates());
  maybeBuild(true);
  return { el, rebuild: () => maybeBuild(true) };
}
