import { test } from "node:test";
import assert from "node:assert/strict";
import { FileTree, FILE_LIMITS, validateFileOp } from "../../app/src/collab/file-tree.js";
import { checkShared, foldPath, runsPrograms } from "../../app/src/collab/shared-path.js";

const SHA = "A".repeat(43);
const pic = { mime: "image/png", size: 10, sha: SHA };
const two = (files = ["index.html", "src/a.js"]) => ["ada", "ben"].map((s) => FileTree.from(files.map((path) => ({ path })), [], s));
const send = (to, sender, ...ops) => ops.map((op) => to.apply(validateFileOp(JSON.parse(JSON.stringify(op))), sender));
const shown = (t) => [...t.paths().values()].sort();

test("hostile paths are refused", () => {
  for (const p of ["", "/etc/passwd", "../x", "a/../../x", "a/./b", "a//b", "C:/x", "c:x", "a\\b", "\\\\server\\x", "a.txt:stream", "a.", "a ", "a./b", " a", "CON", "con.txt", "a/NUL.js", "com1", "LPT¹.txt", ".git/hooks/pre-commit", ".GIT/config", "x/.Git/x", ".git.", "git~1/config", ".gi\u200bt/config", "a\u202egnp.exe", "a\u0000b", "a\nb", "x".repeat(513), `${"y".repeat(201)}/a`, ".env", "x/.env.local", "id_rsa", "k/server.pem", ".npmrc", "\ud800", null, 5, {}])
    assert.throws(() => checkShared(p), undefined, String(p));
  for (const p of ["index.html", "src/ä b.js", ".env.example", "a/b/c.d.e", ".gitignore", "console.js"]) assert.equal(checkShared(p), p);
  assert.equal(checkShared("u\u0308.txt"), "ü.txt", "one Unicode form");
  assert.equal(foldPath("Foo/Ü.JS"), foldPath("foo/ü.js"));
});

test("hostile ops are refused", () => {
  const ok = { o: "add", f: "a.js", p: "a.js", c: 1 };
  assert.deepEqual(validateFileOp(ok), ok);
  const list = [null, [], {}, { ...ok, o: "run" }, { ...ok, o: "constructor" }, { ...ok, x: 1 }, { ...ok, s: "ben" }, { ...ok, c: 0 }, { ...ok, c: 1.5 }, { ...ok, c: 2 ** 60 }, { ...ok, c: "9" }, { ...ok, p: "../a" }, { ...ok, f: "../a" }, { ...ok, f: "u\u0308" }, { ...ok, f: ".git/x~3.ben" }, { ...ok, f: 3 },
    { o: "bin", f: "a", p: "a", ...pic, size: FILE_LIMITS.fileBytes + 1, c: 1 }, { o: "bin", f: "a", p: "a", ...pic, size: -1, c: 1 }, { o: "bin", f: "a", p: "a", ...pic, sha: "x", c: 1 }, { o: "del", f: "a", c: 1 }, { o: "del", f: "a", seen: [], c: 1 }, { o: "del", f: "a", seen: { "a b": 1 }, c: 1 }, { o: "del", f: "a", seen: { ben: -1 }, c: 1 }, { o: "dir", p: "a", on: 1, c: 1 }];
  for (const op of list) assert.throws(() => validateFileOp(op), undefined, JSON.stringify(op));
});

test("a counter far ahead is refused and cannot win for good", () => {
  const [ada, ben] = two();
  assert.throws(() => send(ada, "ben", { o: "mv", f: "index.html", p: "taken.html", c: 2 ** 47 }), /far ahead/);
  send(ada, "ben", { o: "mv", f: "index.html", p: "taken.html", c: FILE_LIMITS.jump });
  const op = ada.move("index.html", "home.html");
  send(ben, "ben", { o: "mv", f: "index.html", p: "taken.html", c: FILE_LIMITS.jump });
  send(ben, "ada", op);
  assert.deepEqual(shown(ada), ["home.html", "src/a.js"]);
  assert.deepEqual(shown(ben), shown(ada));
});

test("create, rename and delete reach the other side in any order, and twice does nothing", () => {
  const [ada, ben] = two();
  const ops = [ada.add("new.js"), ada.move("src/a.js", "src/b.js"), ada.bin("pic.png", pic), ada.del("index.html"), ada.dir("empty", true)];
  send(ben, "ada", ...[...ops].reverse(), ...ops);
  assert.deepEqual(shown(ben), ["new.js", "pic.png", "src/b.js"]);
  assert.deepEqual(shown(ben), shown(ada));
  assert.equal(ben.dirs.get("empty").v, true);
  assert.deepEqual(shown(FileTree.fromJSON(JSON.parse(JSON.stringify(ben.toJSON())), "cleo")), shown(ada));
});

test("a file made again with an old name is another file", () => {
  const [ada, ben] = two();
  const del = ada.del("src/a.js");
  const add = ada.add("src/a.js");
  assert.notEqual(add.f, "src/a.js");
  send(ben, "ada", add, del);
  assert.deepEqual(shown(ben), ["index.html", "src/a.js"]);
  assert.equal(ben.channelFor("src/a.js"), add.f);
});

test("a file added to a folder that moves or goes at the same moment survives", () => {
  for (const act of [(t) => [t.move("src/a.js", "lib/a.js")], (t) => [t.del("src/a.js")]]) {
    const [ada, ben] = two();
    const mine = act(ada);
    const theirs = ben.add("src/new.js");
    send(ben, "ada", ...mine);
    send(ada, "ben", theirs);
    assert.ok(shown(ada).includes("src/new.js"));
    assert.deepEqual(shown(ada), shown(ben));
  }
});

test("names one system takes for the same: both files stay, on every side with the same names", () => {
  const [ada, ben] = two([]);
  const cleo = FileTree.from([], [], "cleo");
  const a = ada.bin("Foo.png", pic);
  const b = ben.bin("foo.png", { ...pic, sha: "B".repeat(43) });
  send(ada, "ben", b);
  send(ben, "ada", a);
  send(cleo, "ben", b);
  send(cleo, "ada", a);
  assert.deepEqual(shown(ada), shown(ben));
  assert.deepEqual(shown(ada), shown(cleo));
  assert.equal(new Set(shown(ada).map(foldPath)).size, 2);
  assert.deepEqual(ada.renames("Ada"), [], "the earlier one keeps its name");
  const [mv] = ben.renames("Ben/../x");
  send(ada, "ben", mv);
  assert.deepEqual(shown(ada), ["Foo.png", "foo (Benx).png"]);
  // a file and a folder of the same name
  const [x, y] = two([]);
  const f = x.add("docs");
  const g = y.add("Docs/readme.md");
  send(x, "ben", g);
  send(y, "ada", f);
  assert.deepEqual(shown(x), ["Docs/readme.md", "docs (2)"]);
  assert.deepEqual(shown(y), shown(x));
});

test("a deletion does not win over an edit it did not see, in any order", () => {
  const text = { ben: 5, "": 9 };
  const know = { ben: 4, "": 9 };
  const list = [{ path: "a.js" }];
  const ada = FileTree.from(list, [], "ada", () => know);
  const ben = FileTree.from(list, [], "ben", () => text);
  const del = ada.del("a.js");
  assert.deepEqual(shown(ada), []);
  send(ben, "ada", del);
  assert.deepEqual(shown(ben), ["a.js"]);
  know.ben = 5; // the edit arrives
  assert.ok(ada.contested("a.js"));
  assert.deepEqual(shown(ada), ["a.js"]);
  send(ben, "ada", ada.del("a.js")); // "delete anyway"
  assert.deepEqual([shown(ada), shown(ben)], [[], []]);
  send(ada, "ben", ben.revive("a.js"));
  assert.deepEqual([shown(ada), shown(ben)], [["a.js"], ["a.js"]]);
  assert.deepEqual(shown(FileTree.fromJSON(JSON.parse(JSON.stringify(ada.toJSON())), "x")), ["a.js"]);
  // a binary file: new content the deletion did not know
  const [x, y] = two([]);
  const pic1 = x.bin("p.png", pic);
  send(y, "ada", pic1);
  const gone = y.del(pic1.f);
  const newer = x.bin("p.png", { ...pic, sha: "C".repeat(43) }, pic1.f);
  send(x, "ben", gone);
  send(y, "ada", newer);
  assert.deepEqual([shown(x), shown(y)], [["p.png"], ["p.png"]]);
});

test("somebody who was away for long, or joins an old room, takes over its clock and is not refused", () => {
  const [ada, ben] = two();
  const away = ben.move("index.html", "home.html"); // written offline with a low clock
  ada.clock = 5_000_000; // the room went on for months
  const far = ada.add("late.js");
  assert.throws(() => send(ben, "ada", far), /far ahead/, "an op alone is refused");
  const back = FileTree.fromJSON(JSON.parse(JSON.stringify(ada.toJSON())), "ben");
  send(back, "ben", away); // my edit on top of the state
  send(ada, "ben", away, back.add("mine.js"));
  assert.deepEqual(shown(ada), ["home.html", "late.js", "mine.js", "src/a.js"]);
  assert.deepEqual(shown(back), shown(ada));
});

test("limits: number of files, and a hostile list for people who join", () => {
  const [ada] = two([]);
  for (let i = 1; i <= FILE_LIMITS.files; i++) send(ada, "ben", { o: "add", f: `f${i}`, p: `f${i}`, c: i });
  assert.throws(() => send(ada, "ben", { o: "add", f: "more", p: "more", c: 1 }), /too many/);
  const good = two()[0].toJSON();
  for (const bad of [null, {}, { ...good, v: 2 }, { ...good, c: 2 ** 60 }, { ...good, f: [["../x", ["../x", 0, ""], [true, 0, ""], null]] }, { ...good, f: [["a", ["a", 5, ""], [true, 0, ""], null]] }, { ...good, f: [["a", [".git/config", 0, ""], [true, 0, ""], null]] }, { ...good, d: [["../x", true, 0, ""]] }]) assert.throws(() => FileTree.fromJSON(bad, "x"), undefined, JSON.stringify(bad));
});

test("files that decide what runs", () => {
  for (const p of ["package.json", "app/package.json", "build.sh", "x.PS1", ".vscode/tasks.json", ".husky/pre-commit", "Makefile", "vite.config.ts", ".eslintrc.js", "scripts/a.js", "Cargo.toml", ".github/workflows/x.yml", ".latexmkrc", "node_modules/x/index.js"]) assert.ok(runsPrograms(p), p);
  for (const p of ["index.html", "src/a.js", "style.css", "img/logo.png", "README.md"]) assert.ok(!runsPrograms(p), p);
});
