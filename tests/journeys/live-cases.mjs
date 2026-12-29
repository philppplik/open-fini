// The comparisons of live work: what two or three people do at the same document, and what must be true afterwards on
// every side. Used by scripts/live-audit.mjs (every studio, every case) and by live-sync.journey.mjs (the short choice
// that runs in CI). A case returns a list of problems; an empty list means it works.
import { sleep } from "../../scripts/lib/cdp.mjs";
import { installDrivers } from "./live-drivers.mjs";

export const STUDIOS = ["vector", "pixel", "layout", "code", "document", "sheet", "slides", "board", "scene", "proto", "sound"];

/** The people of one studio, with short names for what they do. */
export class Work {
  constructor(room, studio) {
    this.room = room;
    this.studio = studio;
  }
  async person(name) {
    const j = await this.room.person(name);
    await j.eval(installDrivers);
    const w = this;
    return Object.assign(j, {
      do: (what, ...args) => j.eval((s, id, f, a) => ((window.live.current = window.live.doc(id) || window.openfini.doc), window.live.do(s, f, ...a)), w.studio, w.room.doc, what, args),
      text: (what) => j.eval((s, id, f) => ((window.live.current = window.live.doc(id) || window.openfini.doc), window.live.text(s, f)), w.studio, w.room.doc, what),
      look: (label) => j.do("look", label),
      undo: () => j.run("edit.undo"),
      redo: () => j.run("edit.redo"),
    });
  }
  /** Ada shares a new document, Ben opens it. */
  async start() {
    this.a = await this.person("Ada");
    this.b = await this.person("Ben");
    await this.room.host(this.a);
    await this.room.join(this.b);
    await this.fresh();
  }
  async fresh() {
    this.room.doc = null;
    await this.a.do("setup");
    await this.a.eval(() => window.jt.quiet());
    await this.room.share(this.a);
    await this.room.open(this.b);
  }
}

/** Collects what is not as expected: { people, checks } → problems. */
async function verify(w, checks, people = [w.a, w.b], timeout) {
  const problems = [];
  const diff = await w.room.settle(people, timeout);
  if (diff) problems.push(`differs: ${diff}`);
  for (const j of people) {
    for (const [what, fn] of Object.entries(checks)) if (!(await fn(j))) problems.push(`lost: ${what} (${j.name.split("-").pop()})`);
  }
  return problems;
}
const is = (label, key, value) => async (j) => (await j.look(label))?.[key] === value;
const has = (label) => async (j) => !!(await j.look(label));
const gone = (label) => async (j) => !(await j.look(label));

export const CASES = {
  "create": async (w) => {
    await w.a.do("add", "a1");
    await w.room.settle();
    await w.b.do("add", "b1");
    return verify(w, { "what Ada made": has("a1"), "what Ben made": has("b1") });
  },
  "move, change, delete": async (w) => {
    await w.a.do("add", "a2");
    await w.a.do("add", "a3");
    await w.room.settle();
    const { m } = await w.b.look("a2");
    await w.b.do("change", "a2", "red");
    await w.b.do("move", "a2", 40);
    await w.a.do("del", "a3");
    return verify(w, { "the change": is("a2", "v", "red"), "the move": async (j) => (await j.look("a2"))?.m !== m, "the deletion": gone("a3") });
  },
  "two make something at once": async (w) => {
    await Promise.all([w.a.do("add", "a4"), w.b.do("add", "b4")]);
    return verify(w, { "what Ada made": has("a4"), "what Ben made": has("b4") });
  },
  "one moves, one changes the same object": async (w) => {
    await w.a.do("add", "a5");
    await w.room.settle();
    const { m } = await w.a.look("a5");
    await Promise.all([w.a.do("change", "a5", "blue"), w.b.do("move", "a5", 50)]);
    return verify(w, { "Ada's change": is("a5", "v", "blue"), "Ben's move": async (j) => (await j.look("a5"))?.m !== m });
  },
  "one deletes, one changes the same object": async (w) => {
    await w.a.do("add", "a6");
    await w.room.settle();
    await Promise.all([w.a.do("del", "a6"), w.b.do("change", "a6", "red")]);
    if (w.studio !== "code") return verify(w, {});
    // files are not deleted over an edit nobody saw: Ada is asked, and keeps the file
    await w.room.settle();
    const out = await verify(w, { "what Ben wrote": is("a6", "v", "red") });
    const asked = await w.a.eval(() => /while you deleted it/.test(document.querySelector("sl-dialog[open]")?.innerText || ""));
    if (!asked) return [...out, "nobody asked Ada"];
    await w.a.click("text=Keep the file", { within: "sl-dialog[open]" });
    return [...out, ...(await verify(w, { "what Ben wrote, after the answer": is("a6", "v", "red") }))];
  },
  "undo by one while the other works": async (w) => {
    await w.a.do("add", "a7");
    await w.room.settle();
    await w.a.do("change", "a7", "red");
    await w.room.settle();
    await w.b.do("add", "b7");
    await w.room.settle();
    await w.a.undo();
    const out = await verify(w, { "Ben's work after Ada's undo": has("b7"), "Ada's undo": is("a7", "v", "gray") });
    await w.b.do("change", "b7", "blue");
    await w.a.redo();
    return [...out, ...(await verify(w, { "Ada's redo": is("a7", "v", "red"), "Ben's change after the redo": is("b7", "v", "blue") }))];
  },
  "reorder": async (w) => {
    await w.a.do("add", "a8");
    await w.a.do("add", "a9");
    await w.room.settle();
    const before = (await w.a.look("a8")).i;
    if ((await w.b.do("front", "a8")) === "missing") return ["not possible: nothing to reorder"];
    await w.a.do("add", "a10");
    return verify(w, { "the new order": async (j) => (await j.look("a8"))?.i !== before, "what Ada made meanwhile": has("a10") });
  },
  "two write in the same paragraph": async (w) => {
    if ((await w.a.text("make")) === "missing") return ["not possible: no running text"];
    await w.room.settle();
    const caret = async (j, key) => {
      const p = await j.text("point");
      if (p === "missing") await j.text("select"), await j.key("Enter");
      else await j.click({ x: p.x, y: p.y }, { count: p.count });
      await sleep(250);
      await j.key(key);
    };
    await caret(w.a, "End");
    await caret(w.b, "Home");
    for (const [x, y] of ["12", "34", "56"]) {
      await Promise.all([w.a.type(` A${x}`), w.b.type(`B${y} `)]);
      await sleep(120);
    }
    await sleep(400);
    await Promise.all([w.a.key("Escape"), w.b.key("Escape")]);
    const words = (list) => async (j) => list.every((x) => (seen[j.name] || "").includes(x)) || (((seen[j.name] = await j.text("read")), list.every((x) => seen[j.name].includes(x))));
    const seen = {};
    const out = await verify(w, { "Ada's words": words(["A1", "A3", "A5"]), "Ben's words": words(["B2", "B4", "B6"]), "the old text": words(["The quick fox"]) });
    // Undo takes back my own words only, not what the other one wrote in the same text since
    await caret(w.a, "End");
    await w.a.type(" ZZ");
    await sleep(400);
    await w.a.key("Escape");
    await w.room.settle();
    await sleep(4500); // Ben has seen it
    await caret(w.b, "Home");
    await w.b.type("YY ");
    await sleep(400);
    await w.b.key("Escape");
    await w.room.settle();
    const all = (await words(["YY", "ZZ"])(w.a)) || (await words(["YY", "ZZ"])(w.a));
    if (!all) out.push("lost: words written one after the other");
    await w.a.undo();
    out.push(...(await verify(w, { "what Ben wrote, after Ada's undo": words(["YY", "The quick fox"]), "Ada's undo": async (j) => !(await j.text("read")).includes("ZZ") })));
    if (out.length) out.push(`text: ${(await w.a.text("read")).slice(0, 160)}`);
    return out;
  },
  "pages": async (w) => {
    const r = await Promise.all([w.a.do("page", "p2"), w.b.do("page", "p3")]);
    if (r.includes("missing")) return ["not possible: no pages"];
    return verify(w, { "Ada's page": async (j) => (await j.do("pages")).includes("p2"), "Ben's page": async (j) => (await j.do("pages")).includes("p3") });
  },
  "pictures": async (w) => {
    if ((await w.a.do("picture", "picA")) === "missing") return ["not possible: no pictures"];
    await w.b.do("picture", "picB");
    return verify(w, { "Ada's picture": (j) => j.do("hasPicture", "picA", 2), "Ben's picture": (j) => j.do("hasPicture", "picB", 2) }, undefined, 25000);
  },
  "comments": async (w) => {
    const add = (j, text) => j.eval((id, tx) => {
      const c = window.openfini.collab;
      const d = window.live.doc(id);
      return void c.addThread(d, { kind: "doc", quote: "" }, tx);
    }, w.room.doc, text);
    await add(w.a, "From Ada");
    await add(w.b, "From Ben");
    const read = (j) => j.eval((id) => window.openfini.collab.threads(window.live.doc(id)).map((x) => JSON.stringify(x)).join(), w.room.doc);
    return verify(w, { "Ada's comment": async (j) => (await read(j)).includes("From Ada"), "Ben's comment": async (j) => (await read(j)).includes("From Ben") });
  },
  "the connection drops, both go on": async (w) => {
    await w.a.do("add", "a11");
    await w.a.do("add", "a12");
    await w.room.settle();
    w.b.net.cut();
    await sleep(300);
    await w.b.do("change", "a11", "red");
    await w.b.do("add", "b11");
    await w.a.do("change", "a12", "blue");
    await w.a.do("add", "a13");
    await sleep(4000); // longer than the first try to connect again
    await w.b.do("add", "b12");
    w.b.net.mend();
    return verify(w, { "Ben's change without connection": is("a11", "v", "red"), "what Ben made without connection": has("b11"), "what Ben made later": has("b12"), "Ada's change meanwhile": is("a12", "v", "blue"), "what Ada made meanwhile": has("a13") }, undefined, 45000);
  },
  "both change the same without connection": async (w) => {
    await w.a.do("add", "a21");
    await w.a.do("add", "a22");
    await w.room.settle();
    const kept = (j) => j.eval(async (id) => (await window.openfini.collab.versions.list(id)).filter((v) => v.reason === "merge").length, w.room.doc);
    const before = await kept(w.b);
    w.b.net.cut();
    await sleep(300);
    await w.b.do("change", "a21", "red");
    await w.a.do("change", "a21", "blue");
    await w.b.do("change", "a22", "green");
    await w.a.do("del", "a22");
    await sleep(1500);
    w.b.net.mend();
    const out = await verify(w, {});
    // one color stays, and Ben is told and keeps the version that did not
    const color = (await w.a.look("a21"))?.v || "";
    // in code both words stay in the line, elsewhere one of them
    if (w.studio === "code" ? !(/red/.test(color) && /blue/.test(color)) : !["red", "blue"].includes(color)) out.push(`lost: the color of either (${color})`);
    if (!((await kept(w.b)) > before)) out.push("lost: no version was kept");
    if (!(await w.b.eval(() => window.openfini.collab.session.chatStore.main().some((m) => /only one could stay|changed the same line/.test(m.text || ""))))) out.push("nobody told Ben");
    return out;
  },
  "somebody joins late": async (w) => {
    if (!w.c) {
      w.c = await w.person("Cleo");
      await w.room.join(w.c);
    }
    await w.a.do("add", "a14");
    await w.room.open(w.c);
    await w.c.do("add", "c1");
    await w.b.do("add", "b14");
    return verify(w, { "Ada's work": has("a14"), "Ben's work": has("b14"), "Cleo's work": has("c1") }, [w.a, w.b, w.c]);
  },
  "strokes on pixels, by who joins late and after the connection drops": async (w) => {
    if (w.studio !== "pixel") return [];
    const dot = (x, y, want) => async (j) => (await j.do("dot", "px1", x, y)) === want;
    await w.a.do("picture", "px1");
    await w.a.until(() => window.live.do("pixel", "hasPicture", "px1"), "the picture", 20000);
    for (const c of ["#111111", "#222222", "#ff0000"]) {
      await w.a.do("paint", "px1", 20, 20, c, 400, 300); // the last ones give it a new size, tiles are changed often
      await sleep(200);
    }
    let out = await verify(w, { "Ada's strokes": dot(20, 20, "400 255,0,0") });
    if (!w.c) {
      w.c = await w.person("Cleo");
      await w.room.join(w.c);
    }
    await w.room.open(w.c);
    await w.c.do("paint", "px1", 20, 20, "#00ff00");
    out.push(...(await verify(w, { "Cleo's stroke on Ada's": dot(20, 20, "400 0,255,0") }, [w.a, w.b, w.c])));
    w.b.net.cut();
    await sleep(300);
    await w.b.do("paint", "px1", 300, 20, "#0000ff");
    await w.a.do("paint", "px1", 20, 200, "#ff00ff");
    await sleep(3000);
    w.b.net.mend();
    out.push(...(await verify(w, { "Ben's stroke without connection": dot(300, 20, "400 0,0,255"), "Ada's stroke meanwhile": dot(20, 200, "400 255,0,255") }, [w.a, w.b, w.c], 45000)));
    await w.b.do("paint", "px1", 20, 200, "#00ffff");
    out.push(...(await verify(w, { "Ben's next stroke": dot(20, 200, "400 0,255,255") }, [w.a, w.b, w.c])));
    return out;
  },
  "a counter that jumps wins nothing": async (w) => {
    const base = w.studio === "sheet" ? "office" : "tree";
    await w.a.do("add", "a41");
    await w.room.settle();
    // Ben's app sends a change with a counter near the end of the numbers, past its own code
    await w.b.eval(async (id, kind) => {
      const { session } = window.openfini.collab;
      const b = (await window.openfini.collab.live()).bindings.get(id);
      if (kind === "tree") await session.op({ doc: id, kind, ops: [{ o: "set", id: [...b.crdt.entries.keys()].find((k) => b.crdt.entry(k).props.get("name")?.v === '"a41"'), f: "name", v: "taken", c: 2 ** 47 }] });
      else {
        const [k, e] = Object.entries(b.sync.crdt.toJSON().map).at(-1);
        await session.op({ doc: id, kind, ops: [{ k, v: e.v, c: 2 ** 47, s: session.id }] });
      }
    }, w.room.doc, base);
    await sleep(800);
    const far = await w.a.eval(async (id, kind) => {
      const b = (await window.openfini.collab.live()).bindings.get(id);
      return (kind === "tree" ? b.crdt.lamport : b.sync.crdt.clock) > 1e6;
    }, w.room.doc, base);
    await w.a.do("change", "a41", "red");
    return [...(far ? ["Ada's counter jumped"] : []), ...(await verify(w, { "Ada's next change": is("a41", "v", "red") }))];
  },
  "the host leaves": async (w) => {
    await w.a.eval(() => window.openfini.collab.leave(true));
    await sleep(500);
    await w.b.do("add", "b15");
    await w.c.do("add", "c2");
    return verify(w, { "Ben's work": has("b15"), "Cleo's work": has("c2") }, [w.b, w.c]);
  },
};

/** A large document in a room of its own: { problems, ms: time to open, change: time until a change arrives }. */
export async function large(w, n) {
  if ((await w.a.do("setup"), await w.a.do("many", n)) === "missing") return { problems: ["not possible: no large document made"] };
  await w.a.do("add", "a1");
  await w.a.eval(() => window.jt.quiet());
  await w.room.share(w.a);
  const t0 = Date.now();
  await w.room.open(w.b);
  const ms = Date.now() - t0;
  const t1 = Date.now();
  await w.a.do("change", "a1", "red");
  await w.b.until((s) => window.live.drivers[s].look("a1")?.v === "red", "the change", 20000, w.studio).catch(() => {});
  const change = Date.now() - t1;
  await w.b.do("add", "b1");
  return { problems: await verify(w, { "Ada's change": is("a1", "v", "red"), "Ben's work": has("b1") }, undefined, 30000), ms, change };
}
