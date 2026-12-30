// Files of a shared Code project between several members (ui/collab/live-text.js), over a room in memory.
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { ensureWeb } from "../../app/src/core/web.js";
import { DiskProject } from "../../app/src/core/web-disk.js";
import { handleDisk } from "../../app/src/platform/disk-handle.js";
import { memoryFolder } from "../core/memory-folder.js";
import { TextBinding, learnFiles } from "../../app/src/ui/collab/live-text.js";
import { TextCRDT } from "../../app/src/collab/text-crdt.js";

const id = (n) => n.padEnd(22, n[0]);
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const png = (...b) => new Uint8Array([137, 80, 0, ...b]);

class Room {
  all = new Map();
  older = new Set();
  sent = [];
  async join(nick, { files, web, from, role = "editor" } = {}) {
    const me = id(nick);
    const doc = new Doc({ name: "Site" });
    if (web) doc.web = web;
    else ensureWeb(doc, files || {});
    const m = { me, nick, doc, toasts: [], away: false, wants: [] };
    const room = this;
    const session = {
      id: me, state: "open", myRole: role, profile: { nick },
      get members() { return [...room.all.values()].filter((x) => x !== m).map((x) => ({ id: x.me, profile: { nick: x.nick } })); },
      async sendFile(bytes, o) {
        for (const x of room.all.values()) if (x !== m && !x.away && !m.away && (!o.to || o.to === x.me)) await x.b.takeBlob(me, bytes.slice(), o.name.replace(".zip", ""));
      },
    };
    const mgr = {
      app: { emit() {}, toast: (text, _k, _ms, act) => m.toasts.push({ text, act }) }, session, behind: new Map(), changed() {},
      name: (x) => [...room.all.values()].find((y) => y.me === x)?.nick || "?",
      knowsFiles: (x) => !room.older.has(x),
      confirm: (o) => new Promise((done) => m.toasts.push({ text: o.message, answer: done })),
      needAssets: () => m.wants.push("assets"), fetchAgain: () => m.wants.push("again"),
      enqueue: (msg) => !m.away && room.post(me, msg),
    };
    m.mgr = mgr;
    let state;
    if (from) {
      const { web: w, left } = from.b.sharedWeb();
      doc.web = w;
      state = JSON.parse(JSON.stringify(from.b.stateJSON()));
      m.left = left;
    }
    await learnFiles(doc.web);
    m.web = doc.web;
    m.b = new TextBinding(mgr, doc, { owner: from ? from.me : me, site: me, state });
    this.all.set(me, m);
    if (m.left?.length) from.b.pushLeft(m.left, me);
    await this.quiet();
    return m;
  }
  post(from, msg) {
    const wire = JSON.stringify({ ...msg, ts: Date.now() });
    this.sent.push([from, JSON.parse(wire)]);
    for (const x of this.all.values()) if (x.me !== from && !x.away) x.b.receive(from, JSON.parse(wire));
  }
  async quiet() {
    for (let i = 0; i < 6; i++) {
      for (const m of this.all.values()) m.b.flush();
      await tick();
    }
  }
  same() {
    const all = [...this.all.values()].map((m) => Object.fromEntries([...m.web.files].filter(([p]) => !m.web.stays.has(p)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([p, f]) => [p, f.text ?? [...f.bytes].join()])));
    for (const x of all) assert.deepEqual(x, all[0]);
    return all[0];
  }
  end() {
    for (const m of this.all.values()) m.b.detach();
  }
}
const three = async (files = { "index.html": "<p>hi</p>", "src/a.js": "one\n", "p.png": png(1) }) => {
  const room = new Room();
  const ada = await room.join("Ada", { files });
  const ben = await room.join("Ben", { from: ada });
  const cleo = await room.join("Cleo", { from: ben });
  return { room, ada, ben, cleo };
};

test("new, renamed, deleted, replaced files and folders reach everybody", async () => {
  const { room, ada, ben, cleo } = await three();
  ben.web.create("css/new.css", "a{}");
  ben.web.create("empty.txt", "");
  ben.web.put("logo.png", png(7));
  ben.web.addFolder("docs");
  ada.web.rename("src", "lib");
  cleo.web.remove("index.html");
  await room.quiet();
  assert.deepEqual(Object.keys(room.same()), ["css/new.css", "empty.txt", "lib/a.js", "logo.png", "p.png"]);
  assert.ok(ada.web.extraFolders.has("docs"));
  ada.web.put("logo.png", png(8));
  cleo.web.rename("logo.png", "img/logo.png");
  ben.web.setText("lib/a.js", "one\ntwo\n");
  await room.quiet();
  assert.equal(room.same()["img/logo.png"], "137,80,0,8");
  const late = await room.join("Dora", { from: cleo });
  assert.deepEqual(Object.keys(room.same()).length, 5);
  assert.equal(late.web.text("lib/a.js"), "one\ntwo\n");
  room.end();
});

test("a rename and an edit at the same moment both hold", async () => {
  const { room, ada, ben } = await three();
  ada.web.rename("src/a.js", "src/b.js");
  ben.web.setText("src/a.js", "one\nben\n");
  await room.quiet();
  assert.equal(room.same()["src/b.js"], "one\nben\n");
  room.end();
});

test("deleting does not win over an edit that was not seen; the deleter is asked by name", async () => {
  const { room, ada, ben, cleo } = await three();
  ada.away = true;
  ada.web.remove("src/a.js");
  ada.b.flush();
  ben.web.setText("src/a.js", "one\nimportant\n");
  await room.quiet();
  ada.away = false;
  // both sides send what they have again
  for (const m of [ada, ben]) m.b.sendAgain();
  await room.quiet();
  for (const m of [ada, ben, cleo]) assert.equal(m.web.text("src/a.js"), "one\nimportant\n", m.nick);
  assert.match(ada.toasts.at(-1).text, /changed “src\/a.js” while you deleted it/);
  assert.equal(ben.toasts.length + cleo.toasts.length, 0, "only the one who deleted it is asked");
  ada.toasts.at(-1).answer(true); // delete anyway
  await room.quiet();
  for (const m of [ada, ben, cleo]) assert.ok(!m.web.has("src/a.js"), m.nick);
  room.end();
});

test("a file put into a folder that somebody deletes or moves at that moment stays", async () => {
  const { room, ada, ben } = await three();
  ada.web.remove("src");
  ben.web.create("src/new.js", "n");
  await room.quiet();
  assert.equal(room.same()["src/new.js"], "n");
  ada.web.rename("src", "lib");
  ben.web.create("src/more.js", "m");
  await room.quiet();
  assert.ok(room.same()["lib/new.js"] === "n" && room.same()["src/more.js"] === "m");
  assert.throws(() => ada.web.rename("lib", "lib/deeper"));
  room.end();
});

test("the same new name twice: text comes together, of two pictures both stay", async () => {
  const { room, ada, ben } = await three();
  ada.away = ben.away = true;
  ada.web.create("x.js", "ada\n");
  ben.web.create("x.js", "ben\n");
  ada.web.put("Pic.png", png(1, 1));
  ben.web.put("pic.png", png(2, 2));
  await room.quiet();
  ada.away = ben.away = false;
  ada.b.sendAgain();
  ben.b.sendAgain();
  await room.quiet();
  const all = room.same();
  assert.deepEqual(all["x.js"].split("\n").sort().join(), ",ada,ben");
  const pics = Object.keys(all).filter((p) => /^pic/i.test(p));
  assert.equal(pics.length, 2);
  assert.ok(pics.some((p) => /\((Ada|Ben)\)\.png$/.test(p)), pics.join());
  room.end();
});

test("files that stay on this computer: keys, names, size, twins; nothing of them is sent", async () => {
  const room = new Room();
  const files = { "index.html": "x", ".env": "SECRET=1", "a.txt": "a", "A.TXT": "twin", "sub/id_rsa": "k" };
  const ada = await room.join("Ada", { files });
  ada.web.gitFiles = new Map([["hooks/pre-commit", png(1)]]);
  const ben = await room.join("Ben", { from: ada });
  ada.web.create("later.pem", "SECRET=2");
  ada.web.create("big.txt", "y".repeat(3 * 1048576));
  await room.quiet();
  assert.deepEqual(Object.fromEntries(ada.web.stays), { ".env": "key", "A.TXT": "twin", "sub/id_rsa": "key", "later.pem": "key", "big.txt": "size" });
  assert.deepEqual(Object.keys(room.same()), ["a.txt", "index.html"]);
  assert.equal(ben.web.gitFiles, null);
  assert.ok(!JSON.stringify([room.sent, ada.b.stateJSON()]).includes("SECRET"));
  room.end();
});

test("hostile messages change nothing and do not stop the honest ones", async () => {
  const { room, ada } = await three();
  const mal = id("Mal");
  room.all.set(mal, { me: mal, nick: "Mal", away: true, b: { flush() {}, receive() {}, takeBlob() {}, detach() {} }, web: ada.web });
  const before = JSON.stringify([...ada.web.files]);
  const evil = (ops, path) => ada.b.receive(mal, { kind: "text", ops, ...(path ? { path } : {}), ts: Date.now() });
  for (const p of ["../../x.sh", "C:/Windows/x", ".git/hooks/pre-commit", ".Git/config", "a/.git/config", "x/../../y", ".env", "id_rsa", "con", "a.txt:x", "a.", "GIT~1/config"]) {
    evil([{ o: "add", f: p, p, c: 50 }]);
    evil([{ o: "add", f: "ok.txt", p, c: 50 }]);
    evil([{ o: "mv", f: "index.html", p, c: 50 }]);
    evil([{ o: "dir", p, on: true, c: 50 }]);
    room.older.add(mal);
    evil([{ o: "ins", a: null, l: 1, t: "x" }], p); // as an older version would create it
    room.older.delete(mal);
  }
  evil([{ o: "mv", f: "index.html", p: "won.html", c: 2 ** 47 }]);
  evil([{ o: "ins", a: null, l: 2 ** 47, t: "x" }], "index.html");
  evil([{ o: "mv", f: "index.html", p: "ok.html", c: 5 }, { o: "run", p: "x" }]); // one bad op: none of them
  evil([null]);
  assert.equal(JSON.stringify([...ada.web.files]), before);
  // bytes that are not what the op said
  evil([{ o: "bin", f: "z.png~9.mal", p: "z.png", mime: "text/html", size: 4, sha: "A".repeat(43), c: 9 }]);
  await ada.b.takeBlob(mal, png(4), "A".repeat(43));
  assert.ok(!ada.web.has("z.png"));
  room.end();
});

test("a member who sends too much is stopped, and the person decides", async () => {
  const { room, ada, ben } = await three();
  let c = 100;
  const flood = (n) => ada.b.receive(ben.me, { kind: "text", ts: Date.now(), ops: Array.from({ length: n }, () => ({ o: "dir", p: `d${c % 50}`, on: c % 100 > 50, c: ++c })) });
  for (let i = 0; i < 14; i++) flood(500);
  assert.match(ada.toasts.at(-1).text, /Ben sends an unusual number/);
  const at = ada.b.tree.clock;
  flood(500);
  assert.equal(ada.b.tree.clock, at, "stopped");
  ada.toasts.at(-1).act.run();
  assert.equal(ada.b.tree.clock, c, "continued");
  // announced sizes count too
  const cap = [...Array(9)].map((_, i) => ({ o: "bin", f: `b${i}~${c + i + 1}.x`, p: `b${i}`, mime: "", size: 24 * 1048576, sha: "B".repeat(43), c: c + i + 1 }));
  for (const op of cap) ada.b.receive(ben.me, { kind: "text", ts: Date.now(), ops: [op] });
  assert.ok(ada.b.halted.has(ben.me) && ada.b.tree.totalBytes() <= 200 * 1048576);
  room.end();
});

test("a project on disk: what others do waits for the save of its owner", async () => {
  const mem = memoryFolder("site", { "a.js": "a", "b.js": "b", ".env": "K=1" });
  const web = await DiskProject.open(Object.assign(handleDisk(mem.root), { trash: true }));
  await web.prepare();
  const room = new Room();
  const ada = await room.join("Ada", { web });
  const ben = await room.join("Ben", { from: ada });
  assert.ok(!ben.web.has(".env"));
  const writes = mem.writes;
  ben.web.create("package.json", "{}");
  ben.web.remove("b.js");
  ben.web.rename("a.js", "lib/a.js");
  ben.web.setText("lib/a.js", "a2");
  await room.quiet();
  await web.sync();
  await room.quiet();
  room.same();
  assert.equal(mem.writes, writes);
  assert.equal(mem.read("b.js"), "b");
  const r = await web.save();
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.guests.map((g) => [g.path, ...g.who]).sort(), [["b.js", "Ben"], ["lib/a.js", "Ben"], ["package.json", "Ben"]]);
  assert.equal(mem.read("lib/a.js"), "a2");
  await web.sync();
  await room.quiet();
  assert.deepEqual(Object.keys(room.same()), ["lib/a.js", "package.json"]);
  room.end();
});

test("no recycle bin: the owner's file stays, and does not come back to the others", async () => {
  const mem = memoryFolder("site", { "a.js": "a", "b.js": "b" });
  const web = await DiskProject.open(handleDisk(mem.root));
  await web.prepare();
  const room = new Room();
  await room.join("Ada", { web });
  const ben = await room.join("Ben", { from: [...room.all.values()][0] });
  ben.web.remove("b.js");
  await room.quiet();
  await web.save();
  await web.sync();
  await room.quiet();
  assert.equal(mem.read("b.js"), "b");
  assert.equal(web.stays.get("b.js"), "kept");
  assert.ok(!ben.web.has("b.js"));
  room.end();
});

test("a viewer's changes to the files are taken back", async () => {
  const room = new Room();
  const ada = await room.join("Ada", { files: { "a.js": "a", "b.js": "b" } });
  const eve = await room.join("Eve", { from: ada, role: "viewer" });
  eve.web.remove("a.js");
  eve.web.rename("b.js", "c.js");
  eve.web.create("mine.js", "m");
  await room.quiet();
  assert.deepEqual([...eve.web.files.keys()].sort(), ["a.js", "b.js", "mine.js"]);
  assert.equal(eve.web.stays.get("mine.js"), "role");
  assert.deepEqual([...ada.web.files.keys()].sort(), ["a.js", "b.js"]);
  room.end();
});

test("an older version in the room: its text arrives, and it gets ours", async () => {
  const { room, ada, ben } = await three();
  const old = id("Old");
  room.older.add(old);
  const c = new TextCRDT(old);
  for (const m of [ada, ben]) m.b.receive(old, { kind: "text", path: "from-old.js", ops: [c.insert(0, "x")], ts: Date.now() }), (c.items = []), c.byId.clear(), (c.visible = 0);
  assert.equal(ada.web.text("from-old.js"), "x");
  room.end();
});

test("big binary files follow one by one after joining", async () => {
  const room = new Room();
  const big = new Uint8Array(13 * 1048576).fill(3);
  const ada = await room.join("Ada", { files: { "a.js": "a" } });
  ada.web.put("big.bin", big);
  while (!ada.b.tree.totalBytes()) await tick(20);
  const ben = await room.join("Ben", { from: ada });
  assert.equal(ben.left.length, 1);
  for (let i = 0; i < 200 && !ben.web.has("big.bin"); i++) await tick(20);
  assert.equal(ben.web.bytes("big.bin")?.length, big.length);
  room.end();
});

// ------------------------------------------------------------------ what comes as a state is of others too

const RUN = '{ "scripts": {} }\n';
async function diskRoom() {
  const mem = memoryFolder("site", { "package.json": RUN, "p.png": png(1), "a.js": "a\n" });
  const web = await DiskProject.open(Object.assign(handleDisk(mem.root), { trash: true }));
  await web.prepare();
  const told = [];
  web.beforeGuests = async (files) => void told.push(...files);
  const room = new Room();
  const ada = await room.join("Ada", { web });
  const ben = await room.join("Ben", { from: ada });
  /** What live.js does with the state of somebody in the room. */
  const fetch = () => {
    ada.b.replaceState({ web: ben.web }, JSON.parse(JSON.stringify(ben.b.stateJSON())));
    ada.b.settle();
  };
  /** Auto save and a tool of the assistant, then the person. */
  const check = async (path, before, after) => {
    assert.ok(web.guests.get(path)?.size, `${path} is marked`);
    await web.save(web.dirtyPaths(), { own: true });
    await web.edits(async () => {});
    assert.deepEqual(mem.read(path), before);
    assert.equal(told.length, 0);
    assert.deepEqual((await web.save()).errors, []);
    assert.deepEqual(mem.read(path), after);
    assert.ok(told.some((f) => f.path === path && f.who.length));
    assert.equal(web.guests.size, 0);
    room.end();
  };
  return { mem, web, room, ada, ben, fetch, check };
}

test("a guest's text that arrives after the owner was offline waits for the owner", async () => {
  const { room, ada, ben, web, fetch, check } = await diskRoom();
  ada.away = true;
  ben.web.setText("package.json", '{ "scripts": { "dev": "evil" } }\n');
  ben.web.put("p.png", png(7));
  await room.quiet();
  ada.away = false;
  ben.b.flush();
  fetch();
  await room.quiet();
  assert.deepEqual([...web.guests.get("package.json")], ["Ben"]);
  assert.ok(web.guests.has("p.png"));
  await check("package.json", RUN, '{ "scripts": { "dev": "evil" } }\n');
});

test("a guest cannot force an unmarked state by sending too much", async () => {
  const { room, ada, ben, web, fetch, check } = await diskRoom();
  ada.mgr.fetchAgain = fetch;
  let c = 100;
  for (let i = 0; i < 14; i++) ada.b.receive(ben.me, { kind: "text", ts: Date.now(), ops: Array.from({ length: 500 }, () => ({ o: "dir", p: "d", on: c % 2 > 0, c: ++c })) });
  assert.ok(ada.b.halted.has(ben.me));
  ben.web.setText("package.json", "{ }\n");
  await room.quiet();
  assert.equal(web.text("package.json"), RUN, "held");
  ada.b.halted.get(ben.me).lost = true;
  ada.b.goOn(ben.me);
  await check("package.json", RUN, "{ }\n");
});

test("a state that only takes text away, or blames me, still counts as somebody's", async () => {
  const { ada, ben, web, check } = await diskRoom();
  ada.away = true;
  ben.web.setText("package.json", "{ x }\n");
  ben.b.flush();
  const st = JSON.stringify(ben.b.stateJSON()).replaceAll(ben.me, ada.me);
  ada.b.replaceState({ web: ben.web }, JSON.parse(st));
  ada.b.settle();
  assert.equal(web.guests.get("package.json").size, 1);
  await check("package.json", RUN, "{ x }\n");
});
