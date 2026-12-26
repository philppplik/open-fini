// Runs tests/journeys/narrow-windows.journey.mjs: the real app in a headless Chromium-based browser at phone, tablet
// and small laptop widths.
//
//   npm run check:layout                    all studios
//   npm run check:layout -- proto scene     only checks whose name contains one of the words
//   CHROME_PATH=/usr/bin/chromium npm run check:layout
//
// The file has the format of the journeys (exports `journeys`), so a general journey runner can run it unchanged.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "./serve.mjs";
import { evaluate, launchBrowser, newPage, sleep } from "./lib/cdp.mjs";
import { journeys } from "../tests/journeys/narrow-windows.journey.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const words = process.argv.slice(2);
const list = journeys.filter((x) => !words.length || words.some((w) => x.name.includes(w)));

/** The part of a journey page these checks use. */
async function openPage(cdp, base, { studio, lang, view = { width: 1280, height: 800 }, prefs }) {
  const { s, close } = await newPage(cdp);
  const stored = JSON.stringify(JSON.stringify({ language: lang, theme: "light", ...prefs }));
  await s("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.getItem("openfini.prefs.v1") || localStorage.setItem("openfini.prefs.v1", ${stored}); } catch {}` });
  await s("Emulation.setDeviceMetricsOverride", { ...view, deviceScaleFactor: 1, mobile: false });
  await s("Page.navigate", { url: `${base}/?studio=${studio}&notour` });
  const call = (fn, args) => evaluate(s, `(${fn})(...${JSON.stringify(args)})`);
  const j = {
    s,
    close,
    eval: (fn, ...args) => call(fn, args),
    async until(fn, what, timeout = 30000, ...args) {
      for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (await call(fn, args).catch(() => false)) return;
      throw new Error(`timed out waiting for ${what}`);
    },
    ok(value, message) {
      if (!value) throw new Error(message);
    },
    equal(actual, expected, message) {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}: ${JSON.stringify(actual)}`);
    },
  };
  await j.until(() => !!window.openfini?.cv && !document.querySelector(".of-splash"), "the app to start", 60000);
  return j;
}

const server = createServer({ root: join(root, "app") });
await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
const browser = await launchBrowser();
let failed = 0;
try {
  for (const def of list) {
    let j = null;
    let error = null;
    try {
      j = await openPage(browser.cdp, `http://127.0.0.1:${server.address().port}`, def.options);
      await def.run(j);
    } catch (err) {
      error = err;
      failed++;
    }
    await j?.close().catch(() => {});
    console.log(`${error ? "FAIL" : "ok  "} ${def.name}${error ? `\n  ${error.message}` : ""}`);
  }
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}
console.log(`${list.length - failed} of ${list.length} layout checks passed`);
process.exit(failed || !list.length ? 1 : 0);
