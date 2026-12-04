// The Code project section of the Proto Studio's Code panel (task T14): the link status of the design (project, tokens
// file, one row per generated file with its sync state) and the link actions. The link itself (proto/code-link.js)
// loads only when the design is linked or the user links it.
//
//   createLinkSection(ws) → { el, render }
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";

const link = () => import("../code-link.js");

/** File and token states: label, icon and tone (docs/proto-studio.md ▸ Code studio link). */
export const STATES = {
  created: [N_("Created"), "plus", "ok"],
  updated: [N_("Updated"), "check-circle", "ok"],
  unchanged: [N_("In sync"), "check-circle", "ok"],
  synced: [N_("In sync"), "check-circle", "ok"],
  edited: [N_("Edited in code"), "pencil", "info"],
  stale: [N_("Old region"), "circle", "info"],
  detached: [N_("Markers removed"), "slash-circle", "warn"],
  conflict: [N_("Conflict"), "exclamation-triangle", "bad"],
  error: [N_("Error"), "x-circle", "bad"],
  offline: [N_("Project not open"), "exclamation-circle", "warn"],
  off: [N_("Off"), "dash", "info"],
};

const chip = (state) => {
  const [label, icon, tone] = STATES[state] || STATES.off;
  return h(`span.of-proto-link__state.is-${tone}`, { title: t(label) }, h("sl-icon", { name: icon }), t(label));
};

export function createLinkSection(ws) {
  const el = h("section.of-proto-link", { "aria-label": t("Code project") });
  let ctl = null;
  let off = null;
  const run = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      ws.app?.toast?.(e?.message || String(e), "warning", 6000);
    }
  };
  const btn = (icon, label, fn, extra = {}) => {
    const b = h("button.of-proto-code__btn", { type: "button", ...extra }, h("sl-icon", { name: icon }), label);
    b.addEventListener("click", run(fn));
    return b;
  };
  const ensure = async () => {
    if (ctl && ctl.doc === ws.doc) return ctl;
    off?.();
    ctl = (await link()).linkFor(ws.app, ws.doc);
    off = ctl.on("status", () => render());
    return ctl;
  };

  function render() {
    const m = ws.model();
    const project = m.code?.project;
    if (!project) {
      el.replaceChildren(
        h("div.of-proto-link__head", h("sl-icon", { name: "link-45deg" }), h("b", t("Code project"))),
        h("p.of-proto-design__note", t("Link this design to a Code studio project: shared tokens, and code that updates with the design.")),
        h("div.of-proto-code__actions", btn("link-45deg", t("Link to Code project…"), async () => (await link()).linkDialog(ws.app, ws.doc), { disabled: ws.readOnly })),
      );
      return;
    }
    if (!ctl || ctl.doc !== ws.doc) {
      el.replaceChildren(h("p.of-proto-design__note", t("Loading the link…")));
      ensure().then(render);
      return;
    }
    const st = ctl.status;
    const l = ctl.link;
    const pdoc = ctl.project();
    const sel = ws.selection.filter((id) => m.nodes[id]);
    const live = h("input", { type: "checkbox", checked: !!l?.live, disabled: ws.readOnly });
    live.addEventListener("change", () => ctl.setLive(live.checked));
    const tok = st.tokens || { state: "off", conflicts: [] };
    const tokState = !pdoc ? "offline" : !l?.tokensFile ? "off" : tok.state === "conflict" ? "conflict" : tok.state;
    const conflicts = (tok.conflicts?.length || 0) + st.files.filter((f) => f.status === "conflict").length;
    const rows = st.files.map((f) =>
      h(
        "li.of-proto-link__file",
        h("code", { title: f.path }, f.path.replace(`${l.dir}/`, "")),
        chip(f.status),
      ),
    );
    if (tok.css) rows.unshift(h("li.of-proto-link__file", h("code", { title: tok.css.path }, tok.css.path), chip(tok.css.status)));
    const parts = [
      h("div.of-proto-link__head", h("sl-icon", { name: "link-45deg" }), h("b", project.name), pdoc ? null : chip("offline")),
      l?.tokensFile ? h("div.of-proto-link__row", h("span", t("Tokens")), h("code", l.tokensFile), chip(tokState)) : h("div.of-proto-link__row", h("span", t("Tokens")), chip("off")),
      tok.message ? h("p.of-proto-link__error", tok.message) : null,
      st.message ? h("p.of-proto-link__error", st.message) : null,
      h("div.of-proto-link__row", h("span", t("Code")), h("span", t("{n} linked layers · {format} in {dir}/", { n: l?.ids.length || 0, format: l?.format || "html", dir: l?.dir || "" }))),
      rows.length ? h("ul.of-proto-link__files", ...rows) : null,
      h("label.of-proto-link__check", live, t("Live link")),
      h(
        "div.of-proto-code__actions",
        btn("arrow-repeat", t("Sync now"), () => ctl.syncNow({ interactive: true }), { disabled: !pdoc }),
        conflicts ? btn("exclamation-triangle", t("{n, plural, one {Resolve # conflict…} other {Resolve # conflicts…}}", { n: conflicts }), () => ctl.resolve()) : null,
        btn("gear", t("Link settings…"), async () => (await link()).linkDialog(ws.app, ws.doc), { disabled: ws.readOnly }),
        btn("x-circle", t("Unlink"), () => ctl.unlink(), { disabled: ws.readOnly }),
      ),
      sel.length
        ? h(
            "div.of-proto-code__actions",
            sel.some((id) => !m.code?.links?.[id]) ? btn("plus-lg", t("Link selection"), () => ctl.setLinked(sel, true), { disabled: ws.readOnly }) : null,
            sel.some((id) => m.code?.links?.[id]) ? btn("dash-lg", t("Unlink selection"), () => ctl.setLinked(sel, false), { disabled: ws.readOnly }) : null,
            sel.length === 1 && pdoc ? btn("code-slash", t("Open in Code"), () => ctl.openInCode(sel[0])) : null,
            sel.length === 1 && pdoc && m.code?.links?.[sel[0]] && l?.format === "html" ? btn("box-arrow-in-down", t("Update from code"), () => ctl.refreshFromCode(sel[0]), { disabled: ws.readOnly }) : null,
          )
        : null,
    ];
    el.replaceChildren(...parts.filter(Boolean));
  }
  ws.on?.("change", () => el.isConnected && render());
  ws.on?.("selection", () => el.isConnected && render());
  ws.app?.on?.("docs", () => el.isConnected && render());
  return { el, render };
}
