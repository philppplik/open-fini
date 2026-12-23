// The two templates of the app builder (vibe/tools/app-builder.js, docs/adr/0041-vibe-app-builder.md). Loaded on demand.
//   simpleApp(name) -> { path: text }   HTML, CSS and JavaScript with SQLite through data.js; runs in the preview
//   nodeApp(name)   -> { path: text }   React with Vite and one small Node server with SQLite (node:sqlite, no extra package)
// Both work right after they are created: the assistant changes a running app instead of inventing a set-up.
import { DATA_MODULE, META_PATH, metaText } from "./module.js";

const html = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "app";

const CSS = `:root {
  color-scheme: light dark;
  --bg: light-dark(#f6f7f9, #14161a);
  --card: light-dark(#ffffff, #1e2127);
  --text: light-dark(#17191d, #eceef2);
  --muted: light-dark(#5d6470, #a2a9b5);
  --line: light-dark(#dfe2e8, #343943);
  --accent: light-dark(#2f5bea, #8aa6ff);
  --on-accent: light-dark(#ffffff, #10131a);
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
main { max-width: 640px; margin: 0 auto; padding: 32px 16px; }
h1 { margin: 0 0 16px; font-size: 28px; line-height: 1.2; }
form { display: flex; gap: 8px; margin-bottom: 16px; }
input, button { font: inherit; min-height: 44px; padding: 8px 14px; border: 1px solid var(--line); border-radius: 10px; }
input { flex: 1; min-width: 0; background: var(--card); color: var(--text); }
button { background: var(--card); color: var(--text); cursor: pointer; }
button.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
ul { list-style: none; margin: 0; padding: 0; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
ul:empty { display: none; }
li { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 16px; }
li + li { border-top: 1px solid var(--line); }
li span { flex: 1; overflow-wrap: anywhere; }
.empty { color: var(--muted); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
`;

export function simpleApp(name) {
  return {
    "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${html(name)}</title>
    <link rel="stylesheet" href="style.css">
    <script type="module" src="app.js"></script>
  </head>
  <body>
    <main>
      <h1>${html(name)}</h1>
      <form id="add">
        <label class="sr" for="text">New entry</label>
        <input id="text" placeholder="New entry" autocomplete="off" required>
        <button class="primary">Add</button>
      </form>
      <ul id="list"></ul>
      <p class="empty" id="empty" hidden>Nothing here yet. Add your first entry above.</p>
    </main>
  </body>
</html>
`,
    "style.css": CSS,
    "app.js": `import { db } from "./data.js";

const list = document.querySelector("#list");
const form = document.querySelector("#add");
const text = document.querySelector("#text");

await db.run("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");

async function render() {
  const rows = await db.all("SELECT id, text FROM entries ORDER BY id DESC");
  list.replaceChildren(...rows.map((row) => {
    const li = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = row.text;
    const remove = document.createElement("button");
    remove.textContent = "Delete";
    remove.setAttribute("aria-label", "Delete " + row.text);
    remove.addEventListener("click", async () => {
      await db.run("DELETE FROM entries WHERE id = ?", [row.id]);
      await render();
    });
    li.append(label, remove);
    return li;
  }));
  document.querySelector("#empty").hidden = rows.length > 0;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await db.run("INSERT INTO entries (text) VALUES (?)", [text.value.trim()]);
  form.reset();
  text.focus();
  await render();
});

await render();
`,
    "data.js": DATA_MODULE,
    [META_PATH]: metaText(name, "simple"),
  };
}

export function nodeApp(name) {
  return {
    "package.json": `${JSON.stringify({
      name: slug(name),
      private: true,
      version: "0.1.0",
      type: "module",
      engines: { node: ">=22.13" },
      scripts: { dev: "node server.mjs --dev", build: "vite build", start: "node server.mjs" },
      dependencies: { react: "19.3.1", "react-dom": "19.3.1" },
      devDependencies: { "@vitejs/plugin-react": "6.4.0", vite: "8.4.5" },
    }, null, 2)}\n`,
    "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${html(name)}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`,
    "vite.config.js": `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({ plugins: [react()] });
`,
    "src/main.jsx": `import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import "./style.css";

// While developing, errors of the page also appear in the server's output.
if (import.meta.hot) {
  const report = (text) => import.meta.hot.send("app:error", String(text).slice(0, 2000));
  addEventListener("error", (e) => report(e.error?.stack || e.message));
  addEventListener("unhandledrejection", (e) => report(e.reason?.stack || e.reason));
}

createRoot(document.getElementById("root")).render(<App />);
`,
    "src/App.jsx": `import { useEffect, useState } from "react";

async function api(path, options) {
  const res = await fetch("/api" + path, { headers: { "content-type": "application/json" }, ...options });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "The server answered " + res.status);
  return res.json();
}

export function App() {
  const [entries, setEntries] = useState(null);
  const [text, setText] = useState("");
  const load = async () => setEntries(await api("/entries"));
  useEffect(() => {
    load();
  }, []);

  async function add(event) {
    event.preventDefault();
    await api("/entries", { method: "POST", body: JSON.stringify({ text }) });
    setText("");
    await load();
  }
  async function remove(id) {
    await api("/entries/" + id, { method: "DELETE" });
    await load();
  }

  return (
    <main>
      <h1>{${JSON.stringify(name)}}</h1>
      <form onSubmit={add}>
        <label className="sr" htmlFor="text">New entry</label>
        <input id="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="New entry" autoComplete="off" required />
        <button className="primary">Add</button>
      </form>
      <ul>
        {entries?.map((entry) => (
          <li key={entry.id}>
            <span>{entry.text}</span>
            <button onClick={() => remove(entry.id)} aria-label={"Delete " + entry.text}>Delete</button>
          </li>
        ))}
      </ul>
      {entries?.length === 0 && <p className="empty">Nothing here yet. Add your first entry above.</p>}
    </main>
  );
}
`,
    "src/style.css": CSS,
    "db.mjs": `// The app's database: one file, no account. Back it up by copying data/app.db while the server is stopped.
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

mkdirSync("data", { recursive: true });
export const db = new DatabaseSync("data/app.db");
db.exec("PRAGMA foreign_keys = ON");
db.exec("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");
`,
    "api.mjs": `// The routes of the server. Each one gets { params, body } and returns what is sent as JSON.
// Check every value here: the page can be changed by whoever uses it.
import { db } from "./db.mjs";

export class Bad extends Error {}

export const routes = {
  "GET /entries": () => db.prepare("SELECT id, text FROM entries ORDER BY id DESC").all(),
  "POST /entries": ({ body }) => {
    const text = String(body.text ?? "").trim();
    if (!text || text.length > 500) throw new Bad("Enter a text of up to 500 characters.");
    const { lastInsertRowid } = db.prepare("INSERT INTO entries (text) VALUES (?)").run(text);
    return { id: Number(lastInsertRowid), text };
  },
  "DELETE /entries/:id": ({ params }) => ({ deleted: db.prepare("DELETE FROM entries WHERE id = ?").run(Number(params.id)).changes }),
};
`,
    "server.mjs": `// One small server for the page and its API.  npm run dev: with live reload.  npm run build && npm start: the finished app.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { Bad, routes } from "./api.mjs";

const dev = process.argv.includes("--dev");
const host = process.env.HOST || "127.0.0.1"; // only this computer; change it on purpose
let port = Number(process.env.PORT) || 5173;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2", ".ico": "image/x-icon" };

const send = (res, status, data) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
};

function match(method, path) {
  for (const [key, run] of Object.entries(routes)) {
    const [m, pattern] = key.split(" ");
    const a = pattern.split("/");
    const b = path.split("/");
    if (m !== method || a.length !== b.length) continue;
    const params = {};
    if (a.every((part, i) => (part.startsWith(":") ? ((params[part.slice(1)] = decodeURIComponent(b[i])), true) : part === b[i]))) return { run, params };
  }
  return null;
}

async function readBody(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 1_000_000) throw new Bad("The request is too large.");
    parts.push(part);
  }
  try {
    return parts.length ? JSON.parse(Buffer.concat(parts).toString("utf8")) : {};
  } catch {
    throw new Bad("The request is not valid JSON.");
  }
}

async function api(req, res, path) {
  try {
    // other websites open in the same browser must not use this API
    const { origin } = req.headers;
    if (origin && new URL(origin).host !== req.headers.host) return send(res, 403, { error: "Not allowed from another website." });
    const hit = match(req.method, path);
    if (!hit) return send(res, 404, { error: "Unknown route: " + req.method + " " + path });
    send(res, 200, (await hit.run({ params: hit.params, body: await readBody(req) })) ?? { ok: true });
  } catch (err) {
    if (err instanceof Bad) return send(res, 400, { error: err.message });
    console.error(err);
    send(res, 500, { error: "The server had a problem." });
  }
}

const root = join(process.cwd(), "dist");
async function file(res, path) {
  const full = normalize(join(root, path === "/" ? "index.html" : decodeURIComponent(path)));
  const data = full.startsWith(root + sep) ? await readFile(full).catch(() => null) : null;
  if (!data) return res.writeHead(404).end("Not found");
  res.writeHead(200, { "content-type": TYPES[extname(full)] || "application/octet-stream" });
  res.end(data);
}

let vite = null;
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (pathname.startsWith("/api/")) return api(req, res, pathname.slice(4));
  if (vite) return vite.middlewares(req, res);
  file(res, pathname).catch(() => res.writeHead(400).end());
});

if (dev) {
  const { createServer: createVite } = await import("vite");
  vite = await createVite({ appType: "spa", server: { middlewareMode: true, hmr: { server } } });
  vite.ws.on("app:error", (text) => console.error("[page] Error: " + String(text)));
}

server.on("error", (err) => {
  if (err.code !== "EADDRINUSE" || process.env.PORT) throw err;
  server.listen(++port, host);
});
server.on("listening", () => console.log("Ready: http://" + host + ":" + port));
server.listen(port, host);
`,
    ".gitignore": "node_modules\ndist\ndata\n.env\n",
    "README.md": `# ${name}\n\nReact with Vite, a small Node.js server and SQLite. Needs Node.js 22.13 or newer.\n\n    npm install\n    npm run dev\n\nThe data is in \`data/app.db\`. For the finished app: \`npm run build\`, then \`npm start\`.\n`,
    [META_PATH]: metaText(name, "node"),
  };
}
