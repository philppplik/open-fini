// The example of the website's AI page: one Proto design that four requests change, one after the other. Nothing is
// faked: the changes go through OpenFini's MCP server and the `ofini` command, and the terminal text on the page is what
// the command printed (site/data/agents.json). No other AI program takes part; the calls are written down here.
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { markSvg } from "./site-cafe.mjs";

const TEXT = {
  en: { date: "Opening on 1 May, 9 am", rows: [["Filter coffee", "3.20 €"], ["Cinnamon bun", "2.80 €"], ["Harbor breakfast", "9.50 €"]], button: "How to find us" },
  de: { date: "Eröffnung am 1. Mai, 9 Uhr", rows: [["Filterkaffee", "3,20 €"], ["Zimtschnecke", "2,80 €"], ["Hafenfrühstück", "9,50 €"]], button: "So finden Sie uns" },
};
/** The translation of the last request, as a small model on a computer without a connection wrote it: Qwen3.5 0.8B, the
 *  smallest one OpenFini 1.4 offers, in llama.cpp, temperature 0, answer as a JSON list. Mistakes included. */
const LOCAL = {
  en: ["Am 1. Mai um 09:00 Uhr", "Kaffeefilter", "3,20 €", "Kuchen mit Zimt", "2,80 €", "Frühstück am Hafen", "9,50 €", "Wie man uns findet"],
  de: ["Opening at 9:00 on May 1st", "Filter Coffee", "3.20 €", "Zimtischnecke", "2.80 €", "Hafenfrühstück", "9.50 €", "Find us here"],
};

const page = (t) => `<style>*{box-sizing:border-box;margin:0}.p{width:390px;height:680px;background:#ffffff;display:flex;flex-direction:column;padding:56px 28px 32px;gap:20px}
.h{display:flex;flex-direction:column;gap:6px;align-items:center}.logo{width:190px;height:180px}h1{font:400 48px/1.1 Domitian;color:#1c1d22;text-align:center}.d{font:600 18px/1.4 Inter;color:#55565e;text-align:center}
.m{display:flex;flex-direction:column}.r{display:flex;justify-content:space-between;padding:18px 0;border-top:1px solid #c9cad2}.r span{font:500 19px/1.3 Inter;color:#1c1d22}.r b{font:600 19px/1.3 Inter;color:#1c1d22}
.b{background:#1c1d22;color:#ffffff;border-radius:28px;padding:17px;text-align:center;font:600 18px/1.2 Inter}</style>
<div class="p"><div class="h"><div class="logo">${markSvg().replace('width="1000" height="1000"', 'width="190" height="190"').replaceAll("url(#a)", "#5fcfb4").replaceAll("#f8ecda", "#e0b98a")}</div><h1>Café Aurora</h1><p class="d">${t.date}</p></div>
<div class="m">${t.rows.map(([a, b]) => `<div class="r"><span>${a}</span><b>${b}</b></div>`).join("")}</div><div class="b">${t.button}</div></div>`;

/** @returns {Promise<{ frames: string[], log: Record<string, string> }>} one SVG per state, and what the terminal said */
export async function agents(root, lang) {
  const cli = join(root, "cli", "ofini.mjs");
  const dir = await mkdtemp(join(tmpdir(), "ofini-agents-"));
  const t = TEXT[lang];
  const ofini = (...args) => new Promise((done) => execFile(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" }, (e, out, err) => done((out || err).trimEnd())));
  /** Calls tools of `ofini mcp --file cafe.ofini --write`, the way an agent does. */
  const call = async (name, args) => {
    const p = spawn(process.execPath, [cli, "mcp", "--file", "cafe.ofini", "--write"], { cwd: dir, stdio: ["pipe", "pipe", "ignore"] });
    const waiting = new Map();
    createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
    let id = 0;
    const send = (method, params) => new Promise((r) => { waiting.set(++id, r); p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
    try {
      await send("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "site-stories", version: "1" } });
      const r = await send("tools/call", { name, arguments: args });
      if (r.error || r.result.isError) throw new Error(`site-agents: ${name}: ${JSON.stringify(r).slice(0, 400)}`);
    } finally { p.stdin.end(); p.kill(); }
  };
  const frames = [];
  const keep = async () => {
    await ofini("proto", "render", "cafe.ofini", "--out", "state.svg", "--force");
    frames.push(await readFile(join(dir, "state.svg"), "utf8"));
  };
  const ids = async (...texts) => {
    const lines = (await ofini("proto", "tree", "cafe.ofini")).split("\n");
    return texts.map((x) => { const l = lines.find((y) => y.includes(` “${x}”`)); if (!l) throw new Error(`site-agents: no layer ${x}`); return l.trim().split(" ")[0]; });
  };
  try {
    await ofini("new", "proto", "cafe.ofini", "--template", "phone", "--title", "Café Aurora");
    await keep();
    await ofini("new", "proto", "cafe.ofini", "--template", "blank", "--title", "Café Aurora", "--force");
    await call("proto_write_html", { html: page(t), width: 390, x: 0, y: 0 });
    await keep();
    const words = ["Café Aurora", ...t.rows.flat()];
    const [sheet, box, label, ...light] = await ids("P", "B", t.button, ...words);
    await call("proto_update", { updates: [{ id: sheet, set: { fill: "#141a3a" } }, { id: box, set: { fill: "#f2785c" } }, { id: label, set: { color: "#141a3a" } }, ...light.map((id) => ({ id, set: { color: "#f8ecda" } }))] });
    await keep();
    const lint = await ofini("proto", "lint", "cafe.ofini");
    const fix = await ofini("proto", "lint", "--fix", "--in-place", "cafe.ofini");
    await keep();
    const from = [t.date, ...t.rows.flat(), t.button];
    const into = LOCAL[lang];
    const at = await ids(...from);
    await call("proto_update", { updates: at.map((id, i) => ({ id, set: { text: into[i] } })) });
    await keep();
    return { frames, log: { lint, fix } };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
