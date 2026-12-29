// Live pixel layers: tiles of a bitmap converge between in-memory peers (collab/pixel-sync.js). Pixel strokes used
// not to travel at all (only the layer structure was live).
import test from "node:test";
import assert from "node:assert/strict";
import { PixelSync, TILE, validatePixelOp, decodeTile, tileHashes } from "../../app/src/collab/pixel-sync.js";
import { deflateSync } from "../../app/vendor/fflate/fflate.js";

const img = (w, h, fill = 0) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(fill) });
const paint = (im, x, y, w, h, v) => {
  for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) im.data.fill(v, (r * im.width + c) * 4, (r * im.width + c) * 4 + 4);
};

/** A replica of one layer: the image plays the canvas. */
class Peer {
  constructor(site, w, h) {
    this.px = new PixelSync(site);
    this.img = img(w, h);
    this.px.baseline("L", this.img);
    this.out = [];
  }
  stroke(x, y, w, h, v) {
    paint(this.img, x, y, w, h, v);
    this.out.push(...JSON.parse(JSON.stringify(this.px.local("L", this.img))));
  }
  resize(w, h) {
    const next = img(w, h);
    for (let r = 0; r < Math.min(h, this.img.height); r++) next.data.set(this.img.data.subarray(r * this.img.width * 4, (r * this.img.width + Math.min(w, this.img.width)) * 4), r * w * 4);
    this.img = next;
    this.out.push(...JSON.parse(JSON.stringify(this.px.local("L", this.img))));
  }
  receive(raw) {
    const op = validatePixelOp(raw);
    const r = this.px.remote(op);
    if (!r.apply) return;
    if (r.resize) {
      const next = img(op.W, op.H);
      for (let row = 0; row < Math.min(op.H, this.img.height); row++) next.data.set(this.img.data.subarray(row * this.img.width * 4, (row * this.img.width + Math.min(op.W, this.img.width)) * 4), row * op.W * 4);
      this.img = next;
    }
    this.write(op);
  }
  write(op) {
    const tile = decodeTile(op);
    for (let row = 0; row < op.h; row++) this.img.data.set(tile.subarray(row * op.w * 4, (row + 1) * op.w * 4), ((op.y + row) * this.img.width + op.x) * 4);
    this.px.applied(op, tile);
  }
}

function exchange(peers, order = (x) => x) {
  const msgs = [];
  for (const p of peers) {
    for (const op of p.out) msgs.push({ p, op });
    p.out = [];
  }
  for (const { p, op } of order(msgs)) for (const q of peers) if (q !== p) q.receive(op);
}
const same = (a, b) => a.img.width === b.img.width && a.img.height === b.img.height && Buffer.compare(Buffer.from(a.img.data), Buffer.from(b.img.data)) === 0;

test("strokes in different tiles merge; only changed tiles are sent", () => {
  const a = new Peer("a", 300, 200);
  const b = new Peer("b", 300, 200);
  a.stroke(5, 5, 10, 10, 200);
  assert.equal(a.out.length, 1, "one tile");
  b.stroke(250, 150, 20, 20, 90);
  exchange([a, b]);
  assert.ok(same(a, b));
  assert.equal(a.img.data[(6 * 300 + 6) * 4], 200);
  assert.equal(a.img.data[(160 * 300 + 260) * 4], 90);
  // receiving does not make a peer send the tile back
  a.out.push(...a.px.local("L", a.img));
  assert.equal(a.out.length, 0);
});

test("the same tile goes to the later stroke on every replica, in any delivery order", () => {
  for (const reverse of [false, true]) {
    const a = new Peer("a", 256, 256);
    const b = new Peer("b", 256, 256);
    a.stroke(0, 0, 50, 50, 10);
    b.stroke(10, 10, 50, 50, 20);
    exchange([a, b], reverse ? (m) => [...m].reverse() : undefined);
    assert.ok(same(a, b), `reverse=${reverse}`);
  }
});

test("a resize wins over concurrent strokes on the old size, on every replica", () => {
  const a = new Peer("a", 256, 256);
  const b = new Peer("b", 256, 256);
  a.resize(300, 140);
  b.stroke(0, 0, 10, 10, 77);
  exchange([a, b], (m) => [...m].reverse());
  assert.equal(b.img.width, 300);
  assert.ok(same(a, b));
  assert.equal(TILE, 128);
  assert.equal(tileHashes(a.img).size, 6);
});

test("hostile pixel ops are refused", () => {
  const good = { o: "px", id: "L", W: 10, H: 10, s: [0, ""], x: 0, y: 0, w: 10, h: 10, d: "", c: [1, "a"] };
  assert.ok(validatePixelOp(good));
  for (const bad of [{ ...good, x: 5 }, { ...good, w: 11 }, { ...good, W: 1e6 }, { ...good, d: "<script>" }, { ...good, c: [1] }, { ...good, id: "__proto__" }, { ...good, s: null }]) assert.throws(() => validatePixelOp(bad));
  assert.throws(() => decodeTile({ ...good, d: Buffer.from("junk").toString("base64") }));
});

// ------------------------------------------------------------------ joining and coming back

const wire = (x) => JSON.parse(JSON.stringify(x));
/** Takes the picture of `from` and what the state in the snapshot says (ui/collab/live.js). `old`: a version without `px`. */
function take(p, from, { old = false, px = wire(from.px.toJSON()), ...opts } = {}) {
  const next = img(from.img.width, from.img.height);
  next.data.set(from.img.data);
  const stay = p.px.takeState(old ? undefined : px, new Map([["L", next]]), opts).get("L");
  if (stay !== true) {
    for (const [x, y] of stay || []) for (let r = y; r < Math.min(y + TILE, next.height); r++) next.data.set(p.img.data.subarray((r * next.width + x) * 4, (r * next.width + Math.min(x + TILE, next.width)) * 4), (r * next.width + x) * 4);
    p.img = next;
    p.px.baseline("L", p.img);
  }
  return p;
}
function join(site, from, opts) {
  const p = new Peer(site, 1, 1);
  p.px = new PixelSync(site);
  return take(p, from, { first: true, ...opts });
}
const at = (p, x, y) => p.img.data[(y * p.img.width + x) * 4];

test("who joins later can paint where others painted before", () => {
  const a = new Peer("a", 256, 256);
  for (let i = 1; i <= 5; i++) a.stroke(0, 0, 20, 20, i);
  a.out = [];
  const c = join("c", a);
  c.stroke(5, 5, 20, 20, 200);
  exchange([a, c]);
  assert.equal(a.img.data[(6 * 256 + 6) * 4], 200, "the stroke arrives");
  assert.ok(same(a, c));
});

for (const old of [false, true]) test(`who joins after a layer was resized can paint on it${old ? ", also when an older version told the state" : ""}`, () => {
  const a = new Peer("a", 256, 256);
  a.resize(300, 200);
  a.out = [];
  const c = join("c", a, { old });
  c.stroke(5, 5, 20, 20, 200);
  exchange([a, c]);
  assert.equal(a.img.data[(6 * 300 + 6) * 4], 200, "the stroke arrives");
  assert.ok(same(a, c));
});

test("coming back: what I painted without a connection and what the others painted are both there", () => {
  for (const old of [false, true]) {
    const a = new Peer("a", 256, 256);
    const b = new Peer("b", 256, 256);
    b.stroke(0, 0, 9, 9, 50);
    a.stroke(0, 0, 9, 9, 60);
    exchange([a, b]);
    a.stroke(200, 200, 9, 9, 70); // while b is away
    b.stroke(200, 0, 9, 9, 80);
    a.out = [];
    const mine = b.out;
    b.out = [];
    take(b, a, { old, ms: 5000 });
    for (const op of mine) {
      const v = validatePixelOp(op); // live.js ▸ replaySent
      if (b.px.remote(v, true).apply) b.write(v);
      a.receive(op);
    }
    assert.ok(same(a, b), old ? "from an older version" : "from this version");
    assert.deepEqual([at(b, 201, 201), at(b, 201, 1)], [70, 80]);
    b.stroke(200, 200, 9, 9, 90);
    exchange([a, b]);
    assert.equal(at(a, 201, 201), 90);
  }
});

test("coming back after I changed the size: my size stays", () => {
  const a = new Peer("a", 256, 256);
  const b = new Peer("b", 256, 256);
  a.stroke(0, 0, 9, 9, 1);
  exchange([a, b]);
  b.resize(300, 100);
  take(b, a, { ms: 1000 });
  assert.equal(b.img.width, 300);
  exchange([b, a]);
  assert.ok(same(a, b));
});

test("a hostile state: what is invalid is left out, and nobody is locked out", () => {
  const a = new Peer("a", 256, 256);
  a.stroke(0, 0, 9, 9, 1);
  const good = wire(a.px.toJSON());
  const b = new Peer("b", 256, 256);
  // a counter far ahead on coming back: not taken over, my strokes still arrive
  for (const l of [2 ** 47, 2 ** 60, -1, 1.5, "9", null]) {
    take(b, a, { px: { ...good, l } });
    assert.ok(b.px.lamport < 1000, String(l));
  }
  b.stroke(200, 200, 9, 9, 5);
  assert.ok(a.px.accept(b.out));
  exchange([a, b]);
  assert.equal(at(a, 201, 201), 5);
  // single entries: another layer, a tile outside, a clock above the counter, a site that is not listed, a wrong size
  const sizes = new Map([["L", { width: 256, height: 256 }]]);
  const read = (layers, sites = ["x"]) => {
    const p = new PixelSync("p");
    p.takeState({ l: 10, sites, layers }, sizes, { first: true });
    return [...p.layers].map(([id, l]) => [id, [...l.clocks]]);
  };
  assert.deepEqual(read([["__proto__", 256, 256, 1, 0, [0, 1, 0]], ["other", 256, 256, 1, 0, [0, 1, 0]], null, ["L", 256, 256, 1, 0, [0, 1, 0, 4, 1, 0, -1, 1, 0, 1, 11, 0, 1, 1, 7, 1, -2, 0, 2, 3, 0, 3]]]), [["L", [["0,0", [1, "x"]], ["0,128", [3, "x"]]]]]);
  assert.deepEqual(read([["L", 999, 256, 1, 0, [0, 1, 0]]]), [["L", []]]);
  assert.deepEqual(read([["L", 256, 256, 1, 0, [0, 1, 0]]], [{}]), [["L", []]]);
});

test("an edit that jumps is refused; an old room, or one told by an older version, is not", () => {
  const a = new Peer("a", 256, 256);
  a.px.lamport = 5_000_000;
  a.stroke(0, 0, 9, 9, 1);
  assert.ok(!new PixelSync("n").accept(a.out));
  for (const old of [false, true]) {
    const c = join("c", a, { old });
    assert.ok(c.px.accept(a.out));
    c.stroke(1, 1, 9, 9, 7);
    assert.ok(a.px.accept(c.out));
    exchange([c, a]);
    assert.equal(at(a, 5, 5), 7);
    assert.ok(!c.px.accept([{ s: [0, ""], c: [2 ** 47, "z"] }]));
    a.stroke(0, 0, 9, 9, 1);
  }
});

test("the clocks of a picture with 16384 changed tiles stay small", () => {
  const p = new PixelSync("s".repeat(22));
  p.layers.set("L", { W: 16384, H: 16384, s: [1, p.site], hashes: new Map(), clocks: new Map() });
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) p.layers.get("L").clocks.set(`${x * TILE},${y * TILE}`, [1_000_000 + ((x * 7919 + y * 104729) % 500_000), p.site]);
  p.lamport = 2_000_000;
  const json = Buffer.from(JSON.stringify(p.toJSON()));
  const packed = deflateSync(json, { level: 6 }).length;
  assert.ok(json.length < 300_000 && packed < 150_000, `${json.length} ${packed}`);
  if (process.env.SHOW) console.log("bytes", json.length, packed);
});
