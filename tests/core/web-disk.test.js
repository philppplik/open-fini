// Projects whose files live in a folder on disk (core/web-disk.js, core/disk-text.js, platform/disk-handle.js; ADR 0040),
// over a folder in memory that behaves like the browser's directory handle.
import test from "node:test";
import assert from "node:assert/strict";
import { DiskProject } from "../../app/src/core/web-disk.js";
import { decodeFile, encodeFile } from "../../app/src/core/disk-text.js";
import { handleDisk } from "../../app/src/platform/disk-handle.js";
import { memoryFolder } from "./memory-folder.js";

const enc = new TextEncoder();
const FILES = { "index.html": "<h1>Hi</h1>\n", "css/a.css": "a{}\r\nb{}\r\n", "img/x.png": new Uint8Array([137, 80, 0, 1]), ".gitignore": "*.log\n/tmp\n", "x.log": "x", "tmp/y": "y", "node_modules/m/i.js": "x", ".git/config": "x", "empty/": null };
async function open(files = FILES) {
  const mem = memoryFolder("site", files);
  const web = await DiskProject.open(handleDisk(mem.root));
  const seen = [];
  for (const k of ["text", "tree", "conflict", "diskerror", "load"]) web.on(k, (d) => seen.push({ ev: k, ...d }));
  return { mem, web, seen };
}

test("text codec: only what was edited changes", () => {
  const round = (bytes, edit = (s) => s, path = "a.txt") => {
    const d = decodeFile(path, bytes);
    return encodeFile(edit(d.text), d.enc);
  };
  for (const s of ["a\r\nb\r\n", "a\nb", "a\rb\r", "", "a\r\nb\nc\rd", "\r\n\r\n", "x\r\r\ny"]) assert.deepEqual(round(enc.encode(s)), enc.encode(s), JSON.stringify(s));
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 13, 10]);
  assert.deepEqual(round(bom), bom);
  assert.equal(decodeFile("a.txt", bom).text, "a\n");
  const u16 = new Uint8Array([0xff, 0xfe, 0x61, 0, 13, 0, 10, 0, 0xfc, 0]);
  assert.deepEqual(round(u16), u16);
  const be = new Uint8Array([0xfe, 0xff, 0, 0x61, 0, 10]);
  assert.deepEqual(round(be), be);
  const latin = Uint8Array.from({ length: 254 }, (_, i) => i + 1).filter((b) => b !== 13);
  assert.deepEqual(round(latin), latin);
  assert.throws(() => round(new Uint8Array([0xe4, 10]), () => "→"), (e) => e.code === "encoding" && e.char === "→");
  // mixed endings: untouched lines keep theirs, new ones get the common one
  assert.deepEqual(round(enc.encode("a\r\nb\r\nc\nd\r\n"), (s) => s.replace("b", "B\nX")), enc.encode("a\r\nB\r\nX\r\nc\nd\r\n"));
  assert.equal(decodeFile("a.png", enc.encode("text")), null);
  assert.equal(decodeFile("a.txt", new Uint8Array([1, 0, 2])), null);
  assert.equal(decodeFile("Makefile.local", enc.encode("a")).text, "a");
});

test("opening lists the folder and reads nothing", async () => {
  const { mem, web } = await open();
  assert.deepEqual([...web.files.keys()].sort(), [".gitignore", "css/a.css", "img/x.png", "index.html"]);
  assert.deepEqual(web.info.skipped, ["node_modules"]);
  assert.deepEqual([...web.extraFolders], ["empty"]);
  assert.equal(web.text("index.html"), null);
  assert.equal(web.isText("index.html"), false);
  await web.load(["index.html", "css/a.css", "img/x.png", "nope"]);
  assert.equal(web.text("css/a.css"), "a{}\nb{}\n");
  assert.deepEqual([...web.bytes("img/x.png")], [137, 80, 0, 1]);
  assert.deepEqual(web.dirtyPaths(), []);
  assert.equal(await web.peek(".gitignore"), "*.log\n/tmp\n");
  assert.equal(web.text(".gitignore"), null);
  assert.equal(mem.read("x.log"), "x");
});

test("saving writes only edited files and keeps their form", async () => {
  const { mem, web } = await open();
  await web.load(["css/a.css", "index.html"]);
  web.setText("css/a.css", "a{}\nc{}\n", "editor", "user");
  assert.deepEqual(web.dirtyPaths(), ["css/a.css"]);
  assert.equal(mem.read("css/a.css"), "a{}\r\nb{}\r\n");
  const before = mem.writes;
  assert.deepEqual((await web.save()).saved, ["css/a.css"]);
  assert.equal(mem.writes, before + 1);
  assert.equal(mem.read("css/a.css"), "a{}\r\nc{}\r\n");
  assert.deepEqual(web.dirtyPaths(), []);
  await web.sync();
  assert.equal(web.text("css/a.css"), "a{}\nc{}\n");
});

test("changes from outside: clean files follow, unsaved edits become a conflict", async () => {
  const { mem, web, seen } = await open();
  await web.load(["index.html", "css/a.css"]);
  web.setText("css/a.css", "mine", "editor", "user");
  mem.write("index.html", "new");
  mem.write("css/a.css", "theirs");
  mem.write("more/n.js", "1");
  mem.remove("img/x.png");
  await web.sync();
  assert.equal(web.text("index.html"), "new");
  assert.equal(seen.find((e) => e.ev === "text" && e.path === "index.html").by, "disk");
  assert.ok(web.has("more/n.js") && !web.has("img/x.png"));
  assert.equal(web.text("css/a.css"), "mine");
  assert.deepEqual([web.conflicts.get("css/a.css").kind, web.conflicts.get("css/a.css").text], ["changed", "theirs"]);
  // saving does not decide the question
  assert.deepEqual((await web.save()).conflicts, ["css/a.css"]);
  assert.equal(mem.read("css/a.css"), "theirs");
  await web.resolve("css/a.css", "mine");
  assert.equal(mem.read("css/a.css"), "mine");
  assert.equal(web.conflicts.size, 0);
  // and the other answer
  web.setText("css/a.css", "mine 2", "editor", "user");
  mem.write("css/a.css", "theirs 2");
  await web.sync();
  await web.resolve("css/a.css", "theirs");
  assert.equal(web.text("css/a.css"), "theirs 2");
  assert.deepEqual(web.dirtyPaths(), []);
  assert.equal(mem.read("css/a.css"), "theirs 2");
});

test("a change nobody noticed yet is not overwritten", async () => {
  const { mem, web } = await open();
  await web.load(["index.html"]);
  web.setText("index.html", "mine", "editor", "user");
  mem.write("index.html", "theirs");
  assert.deepEqual((await web.save()).conflicts, ["index.html"]);
  assert.equal(mem.read("index.html"), "theirs");
  // changed back outside: the conflict is over
  mem.write("index.html", FILES["index.html"]);
  await web.sync();
  assert.equal(web.conflicts.size, 0);
  assert.deepEqual((await web.save()).saved, ["index.html"]);
});

test("a deleted file with unsaved edits stays and can be written again", async () => {
  const { mem, web } = await open();
  await web.load(["index.html"]);
  web.setText("index.html", "mine", "editor", "user");
  mem.remove("index.html");
  await web.sync();
  assert.equal(web.conflicts.get("index.html").kind, "deleted");
  await web.resolve("index.html", "mine");
  assert.equal(mem.read("index.html"), "mine");
});

test("creating, renaming and deleting happen on disk in order", async () => {
  const { mem, web } = await open();
  await web.load(["index.html"]);
  web.create("a/b.css", "b{}");
  web.rename("a/b.css", "a/c.css");
  web.rename("a", "z");
  web.put("z/d.bin", new Uint8Array([0, 1]));
  web.setText("index.html", "typed", "editor", "user");
  web.rename("index.html", "home.html");
  web.duplicate("z/c.css");
  web.mkdir("new");
  web.remove("css");
  await web.settle();
  assert.equal(mem.read("z/c.css"), "b{}");
  assert.equal(mem.read("z/c-copy.css"), "b{}");
  assert.equal(mem.read("a/b.css"), null);
  assert.equal(mem.read("home.html"), FILES["index.html"]); // the edit itself is still unsaved
  assert.deepEqual(web.dirtyPaths(), ["home.html"]);
  assert.equal(mem.read("css/a.css"), null);
  assert.ok(mem.has("new"));
  await web.sync();
  assert.deepEqual(web.dirtyPaths(), ["home.html"]);
  assert.deepEqual([...web.files.keys()].sort(), [".gitignore", "home.html", "img/x.png", "z/c-copy.css", "z/c.css", "z/d.bin"]);
});

test("a file made outside is never replaced by a new one", async () => {
  const { mem, web, seen } = await open();
  mem.write("new.css", "theirs");
  web.create("new.css", "mine");
  await assert.rejects(web.settle(), /exists on disk/);
  assert.equal(mem.read("new.css"), "theirs");
  assert.equal(web.conflicts.get("new.css").text, "theirs");
  assert.ok(seen.some((e) => e.ev === "diskerror"));
  // deleting a file that changed in the meantime
  await web.load(["index.html"]);
  mem.write("index.html", "changed outside");
  web.remove("index.html");
  await assert.rejects(web.settle());
  assert.equal(mem.read("index.html"), "changed outside");
  assert.ok(web.has("index.html"));
});

test("edits(): tool changes are written, files with unsaved edits stay unsaved", async () => {
  const { mem, web } = await open();
  await web.load(["index.html", "css/a.css"]);
  web.setText("index.html", "typing", "editor", "user");
  const r = await web.edits(async () => {
    web.setText("index.html", "typing + tool", "editor");
    web.setText("css/a.css", "tool{}\n");
    web.create("n.js", "1");
    return 7;
  });
  assert.deepEqual([r.result, r.kept], [7, ["index.html"]]);
  assert.equal(mem.read("index.html"), FILES["index.html"]);
  assert.equal(mem.read("css/a.css"), "tool{}\r\n");
  assert.equal(mem.read("n.js"), "1");
});

test("a session keeps only unsaved files and finds them again", async () => {
  const { mem, web } = await open();
  await web.load(["index.html", "css/a.css"]);
  web.setText("index.html", "mine", "editor", "user");
  web.setText("css/a.css", "mine too", "editor", "user");
  web.session = true;
  const m = JSON.parse(JSON.stringify(web.manifest()));
  const texts = Object.fromEntries(Object.entries(web.entries()).map(([k, b]) => [k.slice(10), new TextDecoder().decode(b)]));
  assert.deepEqual(Object.keys(texts).sort(), ["css/a.css", "index.html"]);
  mem.write("css/a.css", "outside while closed");
  const next = await DiskProject.open(handleDisk(mem.root), { entry: m.entry, settings: m.settings });
  await next.restore(texts, m.settings.disk.versions);
  assert.deepEqual(next.dirtyPaths().sort(), ["css/a.css", "index.html"]);
  assert.deepEqual([...next.conflicts.keys()], ["css/a.css"]);
  assert.deepEqual((await next.save()).saved, ["index.html"]);
  assert.equal(mem.read("css/a.css"), "outside while closed");
  // a copy has everything
  next.session = false;
  await next.prepare();
  assert.deepEqual(Object.keys(next.entries()).length, 4);
  assert.equal(next.manifest().settings.disk, undefined);
});

test("reading goes on demand for the preview", async () => {
  const { web, seen } = await open();
  const done = new Promise((r) => web.on("load", r));
  assert.equal(web.live.readText("css/a.css"), null);
  await done;
  assert.equal(web.live.readText("css/a.css"), "a{}\nb{}\n");
  assert.deepEqual(seen.filter((e) => e.ev === "load").map((e) => e.paths), [["css/a.css"]]);
});

test("copies that leave the folder have no files with keys", async () => {
  const { web } = await open({ "index.html": "x", ".env": "KEY=1", ".env.example": "KEY=", "server.key": "k" });
  await web.prepare();
  assert.deepEqual(web.manifest().files.map((f) => f.path).sort(), [".env.example", "index.html"]);
  assert.ok(!Object.keys(web.entries()).some((n) => /\.env$|server\.key$/.test(n)));
  assert.deepEqual([...web.secrets].sort(), [".env", "server.key"]);
  assert.deepEqual(web.publicSource.list().sort(), [".env.example", "index.html"]);
});

test("new folders are made on disk, and new files keep Windows line ends", async () => {
  const { mem, web } = await open();
  web.addFolder("pages/drafts");
  assert.throws(() => web.addFolder("index.html"), /is a file/);
  web.create("w.txt", "a\r\nb\r\n");
  await web.settle();
  assert.ok(mem.has("pages/drafts"));
  assert.equal(web.text("w.txt"), "a\nb\n");
  assert.equal(mem.read("w.txt"), "a\r\nb\r\n");
});

// ------------------------------------------------------------------ what others change in a room waits for save()

async function shared(trash = true) {
  const mem = memoryFolder("site", { "a.js": "a", "b.js": "b", "css/c.css": "c", "p.png": new Uint8Array([1, 0, 2]) });
  const web = await DiskProject.open(Object.assign(handleDisk(mem.root), { trash }));
  await web.load(web.paths);
  return { mem, web };
}
const has = (mem, p) => {
  try {
    return mem.read(p) ?? null;
  } catch {
    return null;
  }
};

test("changes of others reach the folder only with a save", async () => {
  const { mem, web } = await shared();
  const before = mem.writes;
  web.hold("Ben", () => {
    web.create("new.js", "n", { by: "collab" });
    web.create("logo.png", new Uint8Array([9, 0]));
    web.rename("a.js", "lib/a.js");
    web.remove("b.js");
    web.mkdir("empty");
  });
  await web.sync();
  await web.settle();
  assert.equal(mem.writes, before);
  assert.deepEqual([...web.files.keys()].sort(), ["css/c.css", "lib/a.js", "logo.png", "new.js", "p.png"]);
  assert.ok(!web.clean && has(mem, "a.js") === "a" && has(mem, "b.js") === "b" && !has(mem, "new.js"));
  assert.deepEqual([...web.guests.keys()].sort(), ["lib/a.js", "logo.png", "new.js"]);
  const r = await web.save();
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.guests.map((g) => g.path).sort(), ["b.js", "lib/a.js", "logo.png", "new.js"]);
  assert.ok(web.clean);
  assert.ok(!has(mem, "a.js") && !has(mem, "b.js") && has(mem, "lib/a.js") === "a" && has(mem, "new.js") === "n");
  await web.sync();
  assert.deepEqual([...web.files.keys()].sort(), ["css/c.css", "lib/a.js", "logo.png", "new.js", "p.png"]);
  assert.ok(web.clean);
});

test("others: two files swap names, one takes the place of a deleted one, and a rename back is nothing", async () => {
  const { mem, web } = await shared();
  web.hold("Ben", () => (web.rename("a.js", "t"), web.rename("b.js", "a.js"), web.rename("t", "b.js"), web.remove("css/c.css"), web.create("css/c.css", "c2")));
  assert.deepEqual((await web.save()).errors, []);
  assert.deepEqual([has(mem, "a.js"), has(mem, "b.js"), has(mem, "css/c.css")], ["b", "a", "c2"]);
  web.hold("Ben", () => (web.rename("a.js", "x.js"), web.rename("x.js", "a.js"), web.remove("b.js"), web.create("b.js", "a")));
  assert.ok(web.clean);
});

test("my own rename where changes of others wait keeps the order", async () => {
  const { mem, web } = await shared();
  web.hold("Ben", () => (web.create("css/new.css", "n"), web.remove("css/c.css")));
  web.rename("css", "styles");
  web.remove("a.js");
  assert.deepEqual((await web.save()).errors, []);
  await web.settle();
  assert.ok(has(mem, "styles/new.css") === "n" && !has(mem, "css/c.css") && !has(mem, "css/new.css") && !has(mem, "a.js"));
});

test("without a recycle bin a file deleted by others stays, and the person is told", async () => {
  const { mem, web } = await shared(false);
  web.hold("Ben", () => web.remove("b.js"));
  const r = await web.save();
  assert.match(r.errors[0].message, /deleted by Ben.*no recycle bin/);
  await web.sync();
  assert.ok(has(mem, "b.js") === "b" && web.has("b.js") && web.keptHere.has("b.js") && web.clean);
});

test("a file changed on disk is not lost to a deletion or a new file of others", async () => {
  const { mem, web } = await shared();
  web.hold("Ben", () => (web.remove("b.js"), web.create("n.js", "ben")));
  mem.write("b.js", "changed outside");
  mem.write("n.js", "mine on disk");
  await web.save();
  await web.sync();
  assert.equal(has(mem, "b.js"), "changed outside");
  assert.equal(has(mem, "n.js"), "mine on disk");
  assert.ok(web.has("b.js") && web.conflicts.has("n.js"));
});

test("no way around the question: put, copy, undo of a deletion and auto save", async () => {
  const { mem, web } = await shared();
  const told = [];
  web.beforeGuests = async (files) => void told.push(...files.map((f) => f.path));
  const guest = (text) => (web.byGuest("a.js", "Ben"), web.setText("a.js", text, "collab", "collab"));
  guest("theirs");
  await web.save(["a.js"], { own: true });
  assert.ok(has(mem, "a.js") === "a" && !told.length);
  const copy = web.duplicate("a.js");
  await web.settle();
  assert.ok(!has(mem, copy.path) && web.guests.has(copy.path), "a copy has their text too");
  web.remove("a.js");
  await web.settle();
  web.create("a.js", "theirs");
  await web.settle();
  assert.ok(has(mem, "a.js") !== "theirs" && web.guests.has("a.js"), "back by an undo");
  assert.deepEqual((await web.save()).errors, []);
  assert.deepEqual([...new Set(told)].sort(), [copy.path, "a.js"].sort());
  assert.ok(web.clean && !web.guests.size);
  told.length = 0;
  guest("more");
  web.put("a.js", new TextEncoder().encode("whole file by a tool"));
  await web.settle();
  assert.deepEqual(told, ["a.js"], "a direct write asks first");
});

test("a guest who writes on while the file is saved keeps the mark", async () => {
  const { web } = await shared();
  web.byGuest("a.js", "Ben");
  web.setText("a.js", "one", "collab", "collab");
  const write = web.disk.write;
  web.disk.write = async (...a) => {
    const r = await write.call(web.disk, ...a);
    if (web.text("a.js") === "one") web.setText("a.js", "one two", "collab", "collab");
    return r;
  };
  await web.save();
  assert.ok(web.isDirty("a.js") && web.guests.has("a.js"));
});

test("a failing question writes nothing", async () => {
  const { mem, web } = await shared();
  web.beforeGuests = async () => {
    throw new Error("no");
  };
  web.hold("Ben", () => (web.remove("b.js"), web.rename("a.js", "c.js"), web.create("n.js", "n")));
  await assert.rejects(web.save());
  assert.ok(has(mem, "a.js") === "a" && has(mem, "b.js") === "b" && !has(mem, "n.js") && web.guests.size === 2 && web.gone.size === 1);
});

test("after a restart changes of others still wait, with their names", async () => {
  const { mem, web } = await shared();
  web.hold("Ben", () => {
    web.create("new.js", "n");
    web.rename("a.js", "t");
    web.rename("b.js", "a.js");
    web.rename("t", "b.js");
    web.remove("css/c.css");
    web.mkdir("empty");
  });
  web.byGuest("a.js", "Cleo");
  web.setText("a.js", "b by Cleo", "collab", "collab");
  web.session = true;
  const m = JSON.parse(JSON.stringify(web.manifest()));
  const texts = Object.fromEntries(Object.entries(web.entries()).map(([p, b]) => [p.replace("web/files/", ""), new TextDecoder().decode(b)]));
  const next = await DiskProject.open(Object.assign(handleDisk(mem.root), { trash: true }));
  await next.restore(texts, m.settings.disk.versions, m.settings.disk.room);
  assert.deepEqual([...next.guests].map(([p, w]) => [p, ...w]).sort(), [["a.js", "Ben", "Cleo"], ["b.js", "Ben"], ["new.js", "Ben"]]);
  assert.equal(next.gone.get("css/c.css").who, "Ben");
  assert.equal(next.conflicts.size, 0);
  const writes = mem.writes;
  await next.save(next.dirtyPaths(), { own: true });
  assert.equal(mem.writes, writes);
  const told = [];
  next.beforeGuests = async (files) => void told.push(...files.map((f) => f.path));
  assert.deepEqual((await next.save()).errors, []);
  assert.deepEqual(told.sort(), ["a.js", "b.js", "css/c.css", "new.js"]);
  assert.deepEqual([has(mem, "a.js"), has(mem, "b.js"), has(mem, "new.js"), has(mem, "css/c.css")], ["b by Cleo", "a", "n", null]);
  assert.ok(next.clean);
});
