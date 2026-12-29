// The catalog of "Private AI on this device" (src-tauri/local-models.json, docs/local-models.md).
//
//   node scripts/local-models.mjs --check
//       reads sizes, checksums, licenses and the header of every file at its source (metadata only, a few hundred KB)
//       and compares them with the catalog. Run it after every change of the catalog.
//   node scripts/local-models.mjs --run --engine <llama-server> --model <file.gguf> [--ctx 8192] [--graphics]
//       starts a llama.cpp server that is already on this computer with the start parameters of the catalog and proves
//       the key, streaming, tool calling and the answer to a request that is too long. Downloads nothing.
//       Uses the processor; --graphics uses the graphics chip.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

export const catalog = () => JSON.parse(readFileSync(new URL("../src-tauri/local-models.json", import.meta.url), "utf8"));

/** The metadata at the start of a GGUF file, up to the first value that is cut off. Arrays are kept. */
export function ggufHeader(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (v.getUint32(0, true) !== 0x46554747) throw new Error("not a GGUF file");
  let p = 8;
  const u64 = () => ((p += 8), Number(v.getBigUint64(p - 8, true)));
  const str = () => {
    const n = u64();
    if (p + n > buf.byteLength) throw new RangeError();
    return new TextDecoder().decode(buf.subarray(p, (p += n)));
  };
  const read = {
    0: () => v.getUint8(p++), 1: () => v.getInt8(p++), 7: () => !!v.getUint8(p++),
    2: () => ((p += 2), v.getUint16(p - 2, true)), 3: () => ((p += 2), v.getInt16(p - 2, true)),
    4: () => ((p += 4), v.getUint32(p - 4, true)), 5: () => ((p += 4), v.getInt32(p - 4, true)), 6: () => ((p += 4), v.getFloat32(p - 4, true)),
    8: str, 10: u64, 11: () => ((p += 8), Number(v.getBigInt64(p - 8, true))), 12: () => ((p += 8), v.getFloat64(p - 8, true)),
    9: () => {
      const type = read[4]();
      return Array.from({ length: u64() }, () => read[type]());
    },
  };
  u64(); // tensors
  const out = {};
  try {
    for (let n = u64(); n > 0; n--) {
      const key = str();
      out[key] = read[read[4]()]();
    }
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  return out;
}

/** Bytes the conversation memory (KV cache, 16 bit) needs: per token, and once for sliding-window layers. */
export function kvCost(meta) {
  const a = meta["general.architecture"];
  const g = (k) => meta[`${a}.${k}`];
  const layers = g("block_count") - (g("attention.shared_kv_layers") || 0);
  const heads = g("attention.head_count");
  const size = Math.floor(g("embedding_length") / heads);
  const at = (x, i) => (Array.isArray(x) ? x[i] : x);
  let perToken = 0;
  let fixed = 0;
  for (let i = 0; i < layers; i++) {
    if (at(g("attention.recurrent_layers"), i)) continue; // keeps a small state instead of a cache
    const swa = at(g("attention.sliding_window_pattern"), i);
    const kv = swa ? g("attention.key_length_swa") + g("attention.value_length_swa") : (g("attention.key_length") || size) + (g("attention.value_length") || size);
    const bytes = at(g("attention.head_count_kv"), i) * kv * 2;
    if (swa) fixed += bytes * (g("attention.sliding_window") + 512); // the window plus one batch
    else perToken += bytes;
  }
  return { perToken, fixed };
}

async function json(url) {
  const r = await fetch(url, { headers: { "User-Agent": "openfini-catalog-check" } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

async function check() {
  const c = catalog();
  let bad = 0;
  const same = (what, got, want) => {
    if (got === want) return;
    bad++;
    console.error(`  ✖ ${what}: the source says ${got}, the catalog ${want}`);
  };
  const rel = await json(`https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/${c.engine.version}`);
  console.log(`engine ${c.engine.name} ${c.engine.version} (${rel.published_at})`);
  for (const f of c.engine.files) {
    const a = rel.assets.find((x) => x.browser_download_url === f.url);
    same(`${f.os} ${f.arch} ${f.variant} size`, a?.size, f.size);
    same(`${f.os} ${f.arch} ${f.variant} checksum`, a?.digest, `sha256:${f.sha256}`);
  }
  for (const m of c.models) {
    console.log(`${m.id} (${m.source})`);
    const info = await json(`https://huggingface.co/api/models/${m.source}/revision/${m.version}`);
    const files = await json(`https://huggingface.co/api/models/${m.source}/tree/${m.version}?recursive=1`);
    const f = files.find((x) => x.path === m.file);
    same("version", info.sha, m.version);
    same("size", f?.size, m.size);
    same("checksum", f?.lfs?.oid, m.sha256);
    same("license", String(info.cardData?.license).toLowerCase(), m.license.toLowerCase());
    const head = await fetch(m.url, { headers: { Range: "bytes=0-399999", "User-Agent": "openfini-catalog-check" } });
    const kv = kvCost(ggufHeader(new Uint8Array(await head.arrayBuffer())));
    same("memory per token", kv.perToken, m.kvBytesPerToken);
    same("fixed memory", kv.fixed, m.kvFixedBytes);
  }
  for (const m of c.speech.models) {
    console.log(`${m.id} (${m.source})`);
    const info = await json(`https://huggingface.co/api/models/${m.source}/revision/${m.version}`);
    const files = await json(`https://huggingface.co/api/models/${m.source}/tree/${m.version}?recursive=1`);
    same("version", info.sha, m.version);
    same("license", String(info.cardData?.license).toLowerCase(), m.license.toLowerCase());
    for (const f of m.files) {
      const at = files.find((x) => x.path === f.file);
      same(`${f.file} size`, at?.size, f.size);
      same(`${f.file} checksum`, at?.lfs?.oid, f.sha256);
      same(`${f.file} address`, f.url, `https://huggingface.co/${m.source}/resolve/${m.version}/${f.file}`);
    }
  }
  console.log(bad ? `${bad} value(s) differ.` : "Every value matches its source.");
  return bad ? 1 : 0;
}

const freePort = () => new Promise((ok) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => ok(port));
  });
});

async function run({ engine, model, ctx, graphics }) {
  const { args, cpuArgs } = catalog().engine;
  const { localBody } = await import("../app/src/ai/local.js"); // the same request as the app sends (no thinking)
  const port = await freePort();
  const key = randomBytes(16).toString("hex");
  const fill = { "{model}": model, "{id}": "local", "{port}": String(port), "{ctx}": String(ctx) };
  const child = spawn(engine, [...args.map((a) => fill[a] ?? a), ...(graphics ? [] : cpuArgs)], { env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: process.env.HOME, LLAMA_API_KEY: key }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (log = (log + d).slice(-4000)));
  const base = `http://127.0.0.1:${port}`;
  const post = (body, k = key) => fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json", ...(k ? { Authorization: `Bearer ${k}` } : {}) }, body: localBody(JSON.stringify({ model: "local", ...body })) });
  let failed = 0;
  const report = (name, ok, more = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "✔" : "✖"} ${name}${more ? `: ${more}` : ""}`);
  };
  try {
    const t0 = Date.now();
    for (;;) {
      if (child.exitCode !== null) throw new Error(`the engine ended with code ${child.exitCode}\n${log}`);
      if (Date.now() - t0 > 180000) throw new Error(`the engine did not become ready\n${log}`);
      if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    report("starts", true, `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    const hello = { messages: [{ role: "user", content: "Say hello in one short sentence." }], max_tokens: 64 };
    report("refuses a request without the key", (await post(hello, "")).status === 401);
    report("refuses a wrong key", (await post(hello, "wrong")).status === 401);
    report("has no web page", (await fetch(`${base}/`, { headers: { Authorization: `Bearer ${key}` } })).status === 404);
    const foreign = await fetch(`${base}/v1/models`, { headers: { Authorization: `Bearer ${key}`, Origin: "https://example.com" } });
    report("gives other websites no access", foreign.headers.get("access-control-allow-origin") !== "https://example.com" && foreign.headers.get("access-control-allow-origin") !== "*", String(foreign.headers.get("access-control-allow-origin")));

    const { createOpenAIProvider } = await import("../app/src/ai/providers/openai.js");
    const p = createOpenAIProvider({ baseUrl: `${base}/v1`, apiKey: key, name: "local", fetch: (url, init) => fetch(url, { ...init, body: localBody(init.body) }) });
    const talk = async (req) => {
      const out = { text: "", calls: [], parts: 0 };
      for await (const ev of p.stream({ model: "local", maxTokens: 256, ...req })) {
        if (ev.type === "text") (out.text += ev.delta), out.parts++;
        if (ev.type === "tool_call" || ev.type === "tool_use") out.calls.push(ev);
        if (ev.type === "done") (out.stop = ev.stopReason), (out.message = ev.message);
      }
      return out;
    };
    const a = await talk({ messages: [{ role: "user", content: "Count from 1 to 10." }] });
    report("streams an answer in pieces", a.parts > 1, JSON.stringify(a.text.slice(0, 80)));
    const tool = { name: "rename_layer", description: "Renames a layer of the design.", inputSchema: { type: "object", properties: { layer: { type: "string" }, name: { type: "string" } }, required: ["layer", "name"] } };
    const b = await talk({ tools: [tool], messages: [{ role: "user", content: "Rename the layer “Rectangle 1” to “Header”. Use the tool." }] });
    const call = (b.message?.content || []).find?.((x) => x.type === "tool_use");
    report("calls a tool", call?.name === "rename_layer" && !!call.input?.name, JSON.stringify(call?.input ?? b.text.slice(0, 120)));
    const long = await post({ messages: [{ role: "user", content: "word ".repeat(ctx * 2) }], max_tokens: 8 });
    report("names a request that is too long", long.status === 400, (await long.text()).slice(0, 200));
    const speed = await (await post({ messages: [{ role: "user", content: "Write three sentences about colors." }], max_tokens: 96 })).json();
    report("reports its speed", speed.timings?.predicted_per_second > 0, `${speed.timings?.predicted_per_second?.toFixed(1)} tokens/s, ${speed.timings?.predicted_n} tokens`);
  } finally {
    child.kill();
  }
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const { values: o } = parseArgs({ options: { check: { type: "boolean" }, run: { type: "boolean" }, engine: { type: "string" }, model: { type: "string" }, ctx: { type: "string", default: "8192" }, graphics: { type: "boolean" } } });
  if (o.check) process.exitCode = await check();
  else if (o.run && o.engine && o.model) process.exitCode = await run({ ...o, ctx: Number(o.ctx) });
  else console.log("node scripts/local-models.mjs --check | --run --engine <llama-server> --model <file.gguf> [--ctx 8192] [--graphics]");
}
