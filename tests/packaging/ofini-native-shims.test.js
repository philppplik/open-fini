// The JavaScript platform of the standalone `ofini` program (cli/native/js) against the real thing in Node.js: paths,
// Intl for US English, URL, encodings, Buffer, structuredClone, timers and the line editor. The Rust side is replaced
// by a small stand-in here; the built program itself runs the command line tests in CI (_ofini-runner.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import nodePath from "node:path";

const written = [];
const ab = (b) => new Uint8Array(b).buffer;
globalThis.__ofini = {
  platform: "linux",
  cwd: () => "/home/me/work",
  now: () => performance.now(),
  utf8Encode: (s) => ab(new TextEncoder().encode(s)),
  utf8Decode: (b, fatal) => new TextDecoder("utf-8", { fatal, ignoreBOM: true }).decode(b),
  random: (n) => ab(crypto.getRandomValues(new Uint8Array(n))),
  write: (fd, b) => written.push(Buffer.from(b).toString("utf8")),
  isTTY: () => true,
  columns: () => 60,
  setRaw() {},
  stdinStart() {},
  env: () => ({}),
  argv: [],
  exe: "ofini",
};
const at = (name) => import(`../../cli/native/js/${name}.mjs`);
const [paths, intl, web, buffer, events, readline] = await Promise.all(["path", "intl", "web", "buffer", "events", "readline"].map(at));
delete globalThis.__ofini;

test("paths equal node:path on both families of systems", () => {
  const list = ["", ".", "..", "/", "a", "a/b", "a/b/", "/a/b.c", "/a/../..", "../x/./y", "a//b", ".hidden", "a.tar.gz", "b.", "/a/b/", "C:\\", "C:\\a\\b.txt", "c:/a/../b", "C:x", "\\\\srv\\share\\d\\f.x", "\\\\srv\\share\\", "a\\b\\..\\c", "D:\\Größe mit Leer\\ä.ofini", "\\a\\b", "a b/ü.ofini"];
  for (const [kind, mine] of [["posix", paths.posix], ["win32", paths.win32]]) {
    const ref = nodePath[kind];
    for (const a of list) {
      for (const f of ["normalize", "dirname", "basename", "extname", "isAbsolute"]) assert.equal(mine[f](a), ref[f](a), `${kind}.${f}(${JSON.stringify(a)})`);
      for (const b of list) {
        const root = kind === "win32" ? "C:\\work\\dir" : "/work/dir";
        assert.equal(mine.join(a, b), ref.join(a, b), `${kind}.join(${JSON.stringify([a, b])})`);
        assert.equal(mine.resolve(root, a, b), ref.resolve(root, a, b), `${kind}.resolve(${JSON.stringify([a, b])})`);
        const [x, y] = [ref.resolve(root, a), ref.resolve(root, b)];
        assert.equal(mine.relative(x, y), ref.relative(x, y), `${kind}.relative(${JSON.stringify([x, y])})`);
      }
    }
  }
  assert.equal(paths.basename("a.ofini", ".ofini"), "a");
});

test("numbers format as in Intl.NumberFormat for en-US", () => {
  const values = [0, 1, -1, 0.5, 1.005, 2.5, 1234.5, -9876543.215, 0.07, 0.125, 1e21, 1e-7, 999.96e3, 123456789, 0.1 + 0.2, NaN, -Infinity];
  const options = [undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, { maximumFractionDigits: 0 }, { minimumFractionDigits: 0, maximumFractionDigits: 6, useGrouping: false }, { style: "percent" }, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }, { style: "currency", currency: "USD" }, { style: "currency", currency: "EUR", maximumFractionDigits: 0, minimumFractionDigits: 0 }, { style: "currency", currency: "JPY" }, { style: "currency", currency: "CHF" }, { notation: "compact", maximumFractionDigits: 1 }];
  for (const o of options) for (const v of values) {
    if (o?.notation && Math.abs(v) >= 1e15) continue; // ICU has no unit there
    if (o?.currency === "CHF" && !Number.isFinite(v)) continue;
    assert.equal(new intl.NumberFormat("en-US", o).format(v), new Intl.NumberFormat("en-US", o).format(v), `${v} ${JSON.stringify(o)}`);
  }
});

test("dates format as in Intl.DateTimeFormat for en-US", () => {
  const days = [Date.UTC(2026, 11, 21, 0, 5, 9), Date.UTC(1999, 0, 1, 12, 0, 0), Date.UTC(2024, 1, 29, 23, 59, 59)].map((t) => new Date(t));
  const options = [{}, { year: "numeric", month: "long", day: "numeric" }, { year: "2-digit", month: "numeric", day: "numeric" }, { year: "numeric", month: "2-digit", day: "2-digit" }, { hour: "2-digit", minute: "2-digit" }, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }, { month: "short", day: "numeric" }, { month: "long", year: "numeric" }, { weekday: "long" }, { dateStyle: "full" }, { dateStyle: "long" }, { dateStyle: "medium" }, { dateStyle: "short" }, { dateStyle: "short", timeStyle: "short" }];
  for (const o of options) for (const d of days) {
    const u = { ...o, timeZone: "UTC" };
    // ICU versions differ in the space before AM and PM
    const plain = (s) => s.replace(/\u202f/g, " ");
    assert.equal(plain(new intl.DateTimeFormat("en-US", u).format(d)), plain(new Intl.DateTimeFormat("en-US", u).format(d)), JSON.stringify(o));
  }
});

test("collation sorts like Intl.Collator", () => {
  const words = ["b", "A", "a", "B", "ä", "Ä", "z", "é", "e", "f", "10", "9", "2", "file10", "file2", "File 3", "_x", "-x", "x-y", "xy", "x y", "", "Straße", "strasse", "ñ", "n", "o", "#1", "(a)", "Z", "résumé", "resume", "Resume"];
  for (const o of [undefined, { numeric: true }, { sensitivity: "base" }, { numeric: true, sensitivity: "base" }]) {
    const [mine, ref] = [new intl.Collator("en", o).compare, new Intl.Collator("en", o).compare];
    for (const a of words) for (const b of words) assert.equal(Math.sign(mine(a, b)), Math.sign(ref(a, b)), `${a} / ${b} ${JSON.stringify(o)}`);
  }
  const text = "a\u0301👩‍👩‍👧🇩🇪x\r\n";
  assert.deepEqual([...new intl.Segmenter("en").segment(text)].map((s) => s.segment), [...new Intl.Segmenter("en").segment(text)].map((s) => s.segment));
});

test("URL and URLSearchParams parse and print like the platform's", () => {
  const cases = [["https://Example.com:443/a/../b c?x=ä&y=1#frag ment"], ["http://127.0.0.1:8080/mcp"], ["http://[::1]:99/x"], ["../up?q", "https://a.b/c/d/e"], ["//cdn.x/y.js", "https://a.b/"], ["#h", "https://a.b/c?d"], ["?z=1", "https://a.b/c?d#e"], ["/root", "https://u:p@a.b:8/c"], ["mailto:x@y.z"], ["data:text/plain,hi there"], ["file:///C:/a b/ü.txt"], ["https:\\\\a.b\\c"], ["x/y", "https://a.b"], ["app://host/p"]];
  for (const [u, b] of cases) {
    const [mine, ref] = [new web.URL(u, b), new URL(u, b)];
    for (const k of ["href", "protocol", "hostname", "port", "host", "pathname", "search", "hash", "origin"]) assert.equal(mine[k], ref[k], `${u} ${b ?? ""} ${k}`);
  }
  for (const bad of [["nope"], ["http://"], ["/x"], ["https://a b/"], ["http://a:99999/"]]) assert.throws(() => new web.URL(...bad), TypeError, String(bad));
  const [m, r] = [web, globalThis].map((g) => {
    const q = new g.URLSearchParams("a=1&b=x+y&a=%C3%A4&c");
    q.append("n", "a&b=c ~*'");
    q.set("a", "ß");
    return [q.toString(), q.getAll("a"), q.get("zz"), [...q]];
  });
  assert.deepEqual(m, r);
  const u = new web.URL("https://a.b/?x=1");
  u.searchParams.set("y", "2");
  assert.equal(u.href, "https://a.b/?x=1&y=2");
});

test("text and bytes convert like in Node.js", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (const enc of ["base64", "base64url", "hex", "latin1"]) {
    for (const n of [0, 1, 2, 3, 255, 256]) {
      const s = Buffer.from(bytes.subarray(0, n)).toString(enc);
      assert.equal(buffer.Buffer.from(bytes.subarray(0, n)).toString(enc), s, enc);
      assert.deepEqual([...buffer.Buffer.from(s, enc)], [...bytes.subarray(0, n)], enc);
    }
  }
  assert.equal(web.btoa("\x00ÿab"), btoa("\x00ÿab"));
  assert.equal(web.atob(" YWI= "), "ab");
  assert.throws(() => web.atob("a"));
  const text = "ä€😀 end";
  const utf8 = new TextEncoder().encode(text);
  const dec = new web.TextDecoder();
  let out = "";
  for (const b of utf8) out += dec.decode(Uint8Array.of(b), { stream: true });
  assert.equal(out + dec.decode(), text);
  assert.equal(new web.TextDecoder().decode(Uint8Array.of(0xef, 0xbb, 0xbf, 65)), "A");
  assert.equal(new web.TextDecoder("utf-16le").decode(Uint8Array.of(0xff, 0xfe, 65, 0, 0x3d, 0xd8, 0, 0xde)), "A😀");
  assert.equal(new web.TextDecoder("latin1").decode(Uint8Array.of(0x80, 0xe4)), "€ä");
  assert.throws(() => new web.TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.of(0xff)), TypeError);
});

test("structuredClone copies graphs and rejects functions", () => {
  const src = { d: new Date(5), m: new Map([["k", new Set([1])]]), b: new Uint8Array([1, 2]), n: null, u: undefined, list: [1, , 3] };
  src.self = src;
  const c = web.structuredClone(src);
  assert.deepEqual(c, structuredClone(src));
  assert.notEqual(c.b.buffer, src.b.buffer);
  assert.equal(c.self, c);
  assert.throws(() => web.structuredClone({ f() {} }), { name: "DataCloneError" });
});

test("timers run in order and only referenced ones keep the program alive", async () => {
  const seen = [];
  events.setTimeout(() => seen.push("b"), 5);
  events.setTimeout(() => seen.push("a"), 1);
  events.clearTimeout(events.setTimeout(() => seen.push("never"), 1));
  events.setTimeout(() => seen.push("unref"), 60_000).unref();
  for (let w = events.pump(); w !== null; w = events.pump()) await new Promise((r) => setTimeout(r, w));
  assert.deepEqual(seen, ["a", "b"]);
});

test("lines split across chunks, and the editor has history, completion and the usual keys", () => {
  const lines = [];
  let closed = false;
  readline.createInterface({}).on("line", (l) => lines.push(l)).on("close", () => (closed = true));
  const feed = (s) => events.dispatch("stdin", 0, new TextEncoder().encode(s));
  feed('{"a":');
  feed("1}\r\nsecond\nlast");
  events.dispatch("stdin-end", 0);
  assert.deepEqual([lines, closed], [['{"a":1}', "second", "last"], true]);

  const typed = [];
  const rl = readline.createInterface({ terminal: true, output: { write: () => true }, completer: (l) => [["validate", "version"].filter((x) => x.startsWith(l)), l] });
  rl.on("line", (l) => typed.push(l));
  feed("helo\x1b[Dl\r"); // left, insert
  feed("x\x1b[A\x1b[H>\r"); // up, home
  feed("one two\x17three\r"); // Ctrl+W
  feed("va\t\x7f\r"); // completes to "validate ", deletes the space
  feed("v\t"); // ambiguous: shared part only
  assert.equal(rl.line, "ve".slice(0, 1));
  feed("\x15ä😀\x7f\r");
  assert.deepEqual(typed, ["hello", ">hello", "one three", "validate", "ä"]);
});
