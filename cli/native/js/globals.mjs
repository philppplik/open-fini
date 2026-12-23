// Puts the platform on the global object. Imported first, before any module of the app is evaluated.
import { N } from "./native.mjs";
import { Buffer } from "./buffer.mjs";
import { process } from "./process.mjs";
import { setTimeout, setInterval, clearTimeout, pump, dispatch } from "./events.mjs";
import * as web from "./web.mjs";
import { install } from "./intl.mjs";
import { WebAssembly } from "./wasm.mjs";

const g = globalThis;
const define = (name, value) => Object.defineProperty(g, name, { value, writable: true, configurable: true, enumerable: false });
for (const [k, v] of Object.entries({ ...web, Buffer, process, setTimeout, setInterval, clearTimeout, clearInterval: clearTimeout, setImmediate: (fn, ...a) => setTimeout(fn, 0, ...a), clearImmediate: clearTimeout, WebAssembly })) define(k, v);
define("performance", { now: () => N.now(), timeOrigin: Date.now() });
define("console", Object.fromEntries(["log", "info", "debug", "warn", "error", "trace"].map((k) => [k, (...a) => (k === "log" || k === "info" ? process.stdout : process.stderr).write(`${a.map((x) => (typeof x === "string" ? x : x instanceof Error ? x.stack || x.message : JSON.stringify(x))).join(" ")}\n`)])));
if (!g.queueMicrotask) define("queueMicrotask", (fn) => void Promise.resolve().then(fn));
install(g);
/** The installation of this program (src/setup.rs); cli/lib/setup.mjs uses it. */
define("__OFINI_SETUP__", (action, dryRun = false) => JSON.parse(N.setup(action, dryRun)));
N.onLoop(pump, dispatch, () => process.exitCode ?? 0);
delete g.__ofini;
