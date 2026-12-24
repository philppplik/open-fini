// Accessibility Checker panel. lib.js and the shared color math are prepended by the packer.
const $ = (id) => document.getElementById(id);
const t = (key, vars) => tr(STRINGS[key] ?? key, vars);
let last = { target: "", issues: [] };

const say = (text) => { $("summary").textContent = text; };

function render() {
  const f = $("filter").value;
  const shown = last.issues.filter((it) => f === "all" || it.severity === f);
  const s = summarize(last.issues);
  $("summary").textContent = last.issues.length ? `${last.target}: ${t("summary", s)}` : last.target ? `${last.target}: ${t("clean")}` : tr("Run the audit to check the current document.");
  $("issues").replaceChildren(...shown.slice(0, 200).map((it) => {
    const li = document.createElement("li");
    li.className = `issue ${it.severity}`;
    const badge = Object.assign(document.createElement("span"), { className: "badge", textContent: tr({ error: N_("Error"), warning: N_("Warning"), info: N_("Note") }[it.severity]) });
    const msg = document.createElement("div");
    msg.className = "msg";
    msg.append(document.createTextNode(it.message));
    msg.append(Object.assign(document.createElement("span"), { className: "where", textContent: `${it.where} · ${it.rule}` }));
    const btns = document.createElement("div");
    btns.className = "btns";
    const sel = Object.assign(document.createElement("button"), { type: "button", textContent: tr("Select"), title: tr("Select the layer or element") });
    sel.addEventListener("click", async () => {
      try { if (!(await selectIssue(openfini, it))) say(tr("Could not locate it automatically: {where}", { where: it.where })); } catch (e) { say(e.message); }
    });
    btns.append(sel);
    if (it.fix) {
      const fix = Object.assign(document.createElement("button"), { type: "button", textContent: tr("Fix"), title: it.fix.label });
      fix.addEventListener("click", async () => {
        try { await applyFix(openfini, it); last.issues = last.issues.filter((x) => x !== it); render(); say(`${t("fixed")} ${it.fix.label}`); } catch (e) { say(e.message); }
      });
      btns.append(fix);
    }
    li.append(badge, msg, btns);
    return li;
  }));
}

async function run() {
  $("run").disabled = true;
  say(tr("Checking…"));
  try {
    last = await runAudit(openfini);
    await openfini.storage.set("last", { target: last.target, issues: last.issues.slice(0, 200) }).catch(() => {});
    render();
  } catch (e) { say(e.message); } finally { $("run").disabled = false; }
}

async function fixAll() {
  const fixable = last.issues.filter((it) => it.fix);
  if (!fixable.length) return say(tr("Nothing can be fixed automatically."));
  let n = 0;
  try { n = await applyFixes(openfini, fixable); } catch (e) { return say(e.message); }
  await run();
  say(`${tr("{n, plural, one {# fix applied.} other {# fixes applied.}}", { n })} ${$("summary").textContent}`);
}

async function report() {
  try {
    if (!last.target) await run();
    if (!last.target) return; // nothing was checked; run() said why
    const md = toMarkdown({ target: last.target, issues: last.issues, date: new Date().toISOString().slice(0, 10) });
    const res = await openfini.files.save({ name: "accessibility-report.md", data: md, mime: "text/markdown" });
    if (res.saved) say(t("report"));
  } catch (e) { say(e.message); }
}

$("run").addEventListener("click", run);
$("fixall").addEventListener("click", fixAll);
$("report").addEventListener("click", report);
$("filter").addEventListener("change", render);
/** Results of another document or page are not shown: their layers do not exist here. */
async function sync() {
  const { target } = await auditTarget(openfini).catch(() => ({ target: "" }));
  if (!last.target) last = (await openfini.storage.get("last", null)) || last;
  if (last.target && last.target !== target) last = { target: "", issues: [] };
  render();
}
openfini.events.on("documentChanged", (e) => { if (e.switched) sync(); });
sync();
