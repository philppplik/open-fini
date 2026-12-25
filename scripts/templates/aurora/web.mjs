// Code and Vibe pieces of the Café Aurora templates: the landing page (site/) and the order app (app/) as plain files.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { map, mark } from "./brand.mjs";

const b64 = (buf) => Buffer.from(buf).toString("base64");
const read = (dir, name) => readFile(join(dir, name), "utf8");
const FONTS = [["domitian.woff2", "domitian-latin-400-normal.woff2"], ["domitian-italic.woff2", "domitian-latin-400-italic.woff2"], ["inter.woff2", "inter-latin-wght-normal.woff2"], ["Domitian-OFL.txt", "Domitian-OFL.txt"], ["Inter-OFL.txt", "Inter-OFL.txt"]];

/** The typefaces as files of the project: `fonts/…` → base64. */
async function fonts(root, only = () => true) {
  return Object.fromEntries(await Promise.all(FONTS.filter(([to]) => only(to)).map(async ([to, from]) => [`fonts/${to}`, b64(await readFile(join(root, "app/vendor/fonts", from)))])));
}

const addFiles = (files) => `for (const [path, data] of Object.entries(${JSON.stringify(files)})) { const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); openfini.doc.web.create(path, bytes); }`;

export async function site(t, { root, pictures }) {
  const dir = join(root, "scripts/templates/aurora/site");
  const files = { "index.html": await read(dir, "index.html"), "css/style.css": await read(dir, "css/style.css"), "js/main.js": await read(dir, "js/main.js"), "img/mark.svg": mark(), "img/map.svg": map("en") };
  const binary = { ...(await fonts(root)), ...Object.fromEntries(await Promise.all(["island", "harbor", "jetty", "fire"].map(async (n) => [`img/${n}.webp`, b64(await readFile(join(pictures, `${n}.webp`)))]))) };
  return {
    code: `await tool("create_website", { name: ${JSON.stringify(t("Landing page", "Startseite"))}, template: "blank", files: ${JSON.stringify(files)} });
      ${addFiles(binary)} await sleep(1500); await tool("set_code_layout", { layout: "bottom" }); await tool("set_viewport", { width: 1440, height: 900 }); await sleep(1500);`,
    extra: { "web/files/index.html": await read(dir, "index.de.html"), "web/files/img/map.svg": map("de") },
  };
}

export async function app(t, { root, pictures }) {
  const dir = join(root, "scripts/templates/aurora/app");
  const files = Object.fromEntries(await Promise.all(["index.html", "style.css", "app.js", "menu.js"].map(async (n) => [n, await read(dir, n)])));
  const binary = { ...(await fonts(root, (n) => !n.includes("italic"))), "img/harbor.webp": b64(await readFile(join(pictures, "harbor.webp"))) };
  return {
    code: `await tool("create_app", ${JSON.stringify({ name: t("Order app", "Bestell-App"), kind: "simple", files })});
      ${addFiles(binary)} await sleep(1500); await tool("set_code_layout", { layout: "bottom" }); await tool("set_viewport", { width: 390, height: 844 }); await sleep(1500);`,
    extra: { "web/files/index.html": await read(dir, "index.de.html"), "web/files/menu.js": await read(dir, "menu.de.js") },
  };
}

/** The running page in the preview of Code Studio. */
export const shootPreview = async (page, { evaluate, sleep }) => {
  await page.run(`openfini.run("code.previewMode"); await sleep(3500);`);
  const [x, y, width, height] = await evaluate(page.s, `(() => { const r = [...document.querySelectorAll("iframe")].map((f) => f.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return [r.x, r.y, r.width, r.height]; })()`);
  await sleep(200);
  return page.shot({ x, y, width, height });
};
