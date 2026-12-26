// Settings ▸ Security and privacy ▸ Programs and terminal (lazy, ui/security-center.js): what may run on this computer.
// The settings belong to the desktop app (src-tauri/src/proc_policy.rs), not to the app's preferences: the assistant's
// tools cannot reach them, and loosening one is confirmed in a native dialog. Every loosened control says in one plain
// sentence what it exposes. Docs: docs/security.md ▸ "Programs and the terminal".
import { h, empty } from "../core/util.js";
import { t, localeTag } from "../i18n/index.js";
import { button } from "./controls.js";
import { programsAvailable, call, savePolicy } from "../platform/programs.js";

const row = (label, hint, ctl, warn = false) => h("div.of-set__row", h("div", h("div.of-set__label", label), h("div.of-set__hint", { class: warn ? "of-prog__warn" : "" }, hint)), h("div.of-set__ctl", ctl));
const lines = (s) => s.split(/\n+/).map((x) => x.trim()).filter(Boolean);

export function programSettings(app) {
  const host = h("div.of-prog");
  if (!programsAvailable()) {
    host.append(h("p.of-hint", t("Running programs needs the OpenFini desktop app. In the browser nothing can start on your computer.")));
    return host;
  }
  let more = false; // the less common controls are open

  async function draw() {
    try {
      const [{ policy, approved }, trusted, running] = await Promise.all([call("proc_policy"), call("workspace_trusted"), call("proc_list")]);
      render(policy, approved, trusted, running);
    } catch (err) {
      host.replaceChildren(h("p.of-hint", t("Failed: {error}", { error: String(err?.message || err) })));
    }
  }
  const act = (fn) => () => fn().then(draw).catch((err) => (app.toast(String(err?.message || err), "danger", 6000), draw()));

  function render(p, approved, trusted, running) {
    empty(host);
    const save = (patch) => act(() => savePolicy({ ...p, ...patch }))();
    const toggle = (key, label, safe, exposed) => {
      const s = h("sl-switch", { size: "small", "aria-label": label });
      s.checked = p[key];
      s.addEventListener("sl-change", () => save({ [key]: s.checked }));
      return row(label, p[key] ? safe : exposed, s, !p[key]);
    };
    const area = (label, value, key) => {
      const a = h("textarea.of-vfield__in", { rows: 3, spellcheck: false, "aria-label": label });
      a.value = value.join("\n");
      a.addEventListener("keydown", (e) => e.stopPropagation());
      a.addEventListener("change", () => save({ [key]: lines(a.value) }));
      return a;
    };

    if (running.length) host.append(h("div.of-prog__list", h("div.of-set__label", t("Running now")), running.map((r) => h("div.of-prog__item", h("code", r.title), h("span.of-hint", r.origin === "agent" ? t("started by the assistant") : r.origin === "app" ? t("started by OpenFini") : t("started by you")), button("Stop", act(() => call("proc_stop", { id: r.id }).then(() => new Promise((ok) => setTimeout(ok, 300)))))))));

    host.append(
      toggle("trust", t("Ask before programs run in a new folder"), t("Nothing in a folder can start before you agree, once per folder."), t("Programs can start in every folder you open, also in one you downloaded and did not check.")),
      h("div.of-prog__list", h("div.of-set__label", t("Trusted folders")),
        trusted.length ? trusted.map((w) => h("div.of-prog__item", h("code", { title: w.path }, w.path), button("Remove", act(() => call("workspace_untrust", { id: w.id })), { title: t("Ends the programs running there and asks again next time") }))) : h("p.of-hint", t("None yet. You are asked when something wants to run for the first time."))),
    );

    const MODES = {
      always: [t("Ask every time"), t("Every command of the assistant waits for you.")],
      once: [t("Ask once per command"), t("A command you approved once runs again without a question until it or its script changes.")],
      list: [t("Ask unless it is on my list"), t("The assistant can run the commands on your list with your rights without asking.")],
      never: [t("Never ask"), t("The assistant can run any allowed program with your rights without asking; a manipulated web page or file could make it do so.")],
    };
    const mode = h("select", { "aria-label": t("Commands of the assistant") }, Object.entries(MODES).map(([v, [label]]) => h("option", { value: v, selected: v === p.approval }, label)));
    mode.addEventListener("change", () => save({ approval: mode.value }));
    host.append(row(t("Commands of the assistant"), MODES[p.approval][1], mode, p.approval !== "always"));
    if (p.approval === "list") host.append(row(t("Commands without a question"), t("One per line. “npm test” also covers “npm test -- --watch”."), area(t("Commands without a question"), p.list, "list")));
    if (p.approval === "once" && approved.length) host.append(row(t("Approved commands"), approved.slice(-20).join(" · "), button(t("Forget all"), act(() => call("proc_approvals_clear")))));

    const box = h("details.of-prog__more", { open: more }, h("summary", t("Variables, network and log")),
      toggle("filterEnv", t("Pass on only known environment variables"), t("Programs get the variables they need to work, not passwords or keys stored in others."), t("Every program can read all your environment variables, including passwords and keys stored there.")),
      p.filterEnv ? row(t("Further variables"), t("Names to pass on as well, one per line. Every program can read them."), area(t("Further variables"), p.env, "env")) : null,
      toggle("loopback", t("Development servers on this computer only"), t("A command that opens a port to your network is stopped. In your own terminal you are told instead."), t("Other devices in your network can open development servers and what they serve.")),
      toggle("log", t("Keep a log of programs"), t("Records on this device what ran, where, and whether you or the assistant started it. Values that look like secrets are hidden."), t("You cannot look up later which programs ran and who started them.")),
      row(t("Log"), t("Changes of trust and of these settings are always recorded."), [button(t("Show…"), () => showLog()), button("Clear", act(() => call("proc_log_clear")))]));
    box.addEventListener("toggle", () => (more = box.open));
    host.append(box, h("p.of-hint", t("There is no sandbox: a program you allow can do everything you can. Only you can change these settings, never the assistant.")));
  }

  async function showLog() {
    const rows = await call("proc_log");
    const text = rows.map((r) => [new Date(r.time).toLocaleString(localeTag()), r.event, r.folder, r.detail].filter(Boolean).join("  ")).join("\n");
    const { openDialog } = await import("./dialogs.js");
    openDialog({ title: t("Log of programs"), width: 760, cls: "of-dlg-760", body: h("pre.of-diag__preview", { tabindex: 0 }, text || t("Nothing has run yet.")), buttons: [{ label: "Close", variant: "primary", onClick: (c) => c() }] });
  }

  draw();
  return host;
}
