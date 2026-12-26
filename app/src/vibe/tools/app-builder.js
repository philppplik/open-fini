// App builder tools (group "App builder", docs/vibe-studio.md ▸ "Building apps"): a plan the person approves, a working
// start from a template, the check of the running app and the development server of Node apps.
import { tool, S } from "./helpers.js";
import { Doc } from "../../core/doc.js";
import { ensureWeb, createdProjects } from "../../core/web.js";
import { appMeta, PLAN_PATH, META_PATH } from "../../appdata/module.js";
import { normalizePlan, planText } from "../plan.js";
import { t } from "../../i18n/index.js";

const server = () => import("../app-server.js");
const desktop = async () => (await import("../../platform/programs.js")).programsAvailable();

export function appBuilderTools(app, ctx = {}) {
  const current = () => {
    const web = app.doc?.web;
    if (!appMeta(web)) throw new Error("The active document is not an app of the app builder. Use create_app first.");
    return web;
  };
  const described = new Map(); // action → the description the person saw, used once

  return [
    tool("propose_plan", "Shows the user a short plan for a new app and waits: the user can edit the steps, approve or decline. Returns the approved version, which is the one to build. Use it once, before anything is created.", {
      title: S.str("Name of the app"), summary: S.str("One sentence: what it does for the user"),
      kind: S.str("simple = HTML, CSS and JavaScript in the preview (default); node = React with a small Node server, desktop app only", { enum: ["simple", "node"] }),
      steps: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 12, description: "3 to 6 short lines: what the user will see and be able to do" },
      data: { type: "array", items: { type: "string" }, maxItems: 12, description: "What is stored, one line per kind of record" },
    }, ["title", "summary", "steps"], async (a) => {
      if (!ctx.proposePlan) throw new Error("The user cannot be asked right now.");
      const r = await ctx.proposePlan(normalizePlan(a));
      if (!r) return { approved: false, note: "The user did not approve the plan. Change nothing. Ask in one sentence what should be different." };
      return { approved: true, edited: r.edited, plan: planText(r.plan), kind: r.plan.kind, note: "Build exactly this version, step by step. Start with create_app." };
    }, { readOnly: true, waitsForUser: true }),

    tool("create_app", "Creates a new app that keeps data (records, accounts, an API) from a working template and opens it. For a website without data use create_website. kind simple: index.html, style.css, app.js and data.js (SQLite database in the preview, no server). kind node: React with Vite, a small Node server and SQLite; on the desktop the user chooses an empty folder for it. Then change the files to what the plan says.", {
      name: S.str("App name"), kind: S.str("Template (default simple)", { enum: ["simple", "node"] }),
      files: { type: "object", description: "Optional { path: text } files that replace or extend the template", additionalProperties: { type: "string" } },
    }, ["name"], async (a) => {
      const T = await import("../../appdata/templates.js");
      const kind = a.kind === "node" ? "node" : "simple";
      const files = { ...(kind === "node" ? T.nodeApp : T.simpleApp)(a.name), ...(a.files || {}) };
      files[META_PATH] = (kind === "node" ? T.nodeApp : T.simpleApp)(a.name)[META_PATH];
      const plan = ctx.approvedPlan?.();
      if (plan) files[PLAN_PATH] = planText(plan);
      let note = kind === "node" ? "Run it with run_app (install, then start)." : "The preview shows it. OpenFini checks it when you are done.";
      if (kind === "node" && (await desktop())) {
        const { newFolderProject } = await import("../../ui/code/disk-folder.js");
        const doc = await newFolderProject(app);
        if (!doc) throw new Error("The user did not choose a folder. Nothing was created. Ask whether a simple app without a server is fine.");
        await doc.web.edits(() => {
          for (const [path, text] of Object.entries(files)) doc.web.create(path, text);
        });
        doc.web.setEntry("index.html");
        return { kind, folder: doc.web.disk.name, files: Object.keys(files), note };
      }
      if (kind === "node") note = "This browser version cannot run a server. The files are ready; the user needs the OpenFini desktop app to run them. Say so.";
      const doc = new Doc({ name: a.name, width: 1280, height: 800, studio: "code" });
      createdProjects.add(ensureWeb(doc, files));
      doc.history.clear();
      doc.saved = false;
      app.openDoc(doc);
      return { kind, files: Object.keys(files), note };
    }),

    tool("check_app", "Opens the app in a separate hidden preview with a copy of its data and reports errors of the page, failed requests, missing files and a blank page; for Node apps the errors in the server's output. OpenFini also does this by itself when you are done.", {}, [], async (a, c) => {
      current();
      if (!ctx.checkApp) throw new Error("The app cannot be checked right now.");
      const r = await ctx.checkApp(app.doc, c?.signal);
      const { reportText } = await import("../feedback.js");
      return r.problems.length ? reportText(r.problems) : { ok: !r.note, note: r.note || "No problems found." };
    }, { readOnly: true }),

    tool("run_app", "Runs a Node app (create_app kind node) on the user's computer, desktop app only: install (npm install without install scripts), start (npm run dev; returns the address), stop, or status with the last output. The user is asked before each program starts.", {
      action: S.str("What to do", { enum: ["install", "start", "stop", "status"] }),
    }, ["action"], async (a, c) => {
      const web = current();
      if (appMeta(web).kind !== "node") throw new Error("This app has no server: it runs in the preview.");
      const s = (await server()).serverFor(web);
      const tail = () => s.log.slice(-4000);
      if (a.action === "status") return { state: s.state, url: s.url || undefined, note: s.note || undefined, output: tail() };
      if (a.action === "stop") return await s.stop(), { state: "stopped" };
      const what = a.action === "install" ? "install" : "dev";
      const d = described.get(what) || (await s.describe(what));
      const seen = described.delete(what);
      const stop = () => s.stop();
      c?.signal?.addEventListener("abort", stop, { once: true });
      try {
        const r = await s.run(what, { ticket: d.ticket, approved: !!(seen && d.ask) });
        return r.url ? { running: true, url: r.url, note: "The user opens it with “Open in browser”. Errors of the page and the server are reported to you." } : r.waiting ? { running: false, note: "No address appeared after a minute.", output: tail() } : { exitCode: r.code, ended: r.reason, output: tail() };
      } finally {
        c?.signal?.removeEventListener("abort", stop);
      }
    }, {
      needsApproval: async (a) => {
        if (a.action !== "install" && a.action !== "start") return false;
        const what = a.action === "install" ? "install" : "dev";
        const d = await (await server()).serverFor(current()).describe(what);
        described.set(what, d);
        return d.ask && t("Run this program on your computer?\n{command}\nin {folder}", { command: d.command, folder: d.folder }) + (d.scripts?.length ? `\n${t("It runs what {files} says.", { files: d.scripts.join(", ") })}` : "");
      },
      alwaysAsk: true,
    }),
  ];
}
