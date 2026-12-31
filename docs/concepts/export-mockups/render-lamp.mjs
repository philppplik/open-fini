// Draws lamp.png for the World mock-up: a tiny path tracer over distance functions. node render-lamp.mjs [samples]
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
const W = 960, H = 720, N = +process.argv[2] || 40;
const len = Math.hypot, max = Math.max, min = Math.min, abs = Math.abs;
const cyl = (x, y, z, r, h, b) => { const dx = len(x, z) - r + b, dy = abs(y) - h + b; return min(max(dx, dy), 0) + len(max(dx, 0), max(dy, 0)) - b; };
const cap = (x, y, z, a, b, r) => { const pa = [x - a[0], y - a[1], z - a[2]], ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const t = max(0, min(1, (pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) / (ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2))); return len(pa[0] - ba[0] * t, pa[1] - ba[1] * t, pa[2] - ba[2] * t) - r; };
let M = 0;
function map(x, y, z) {
  let d = y, m = 0; const u = (v, k) => { if (v < d) { d = v; m = k; } };
  u(cyl(x + 0.2, y - 0.07, z, 0.62, 0.07, 0.05), 1);
  u(cap(x, y, z, [-0.2, 0.1, 0], [-0.55, 1.35, 0], 0.035), 2); u(len(x + 0.55, y - 1.35, z) - 0.075, 1);
  u(cap(x, y, z, [-0.55, 1.35, 0], [0.42, 2.02, 0], 0.035), 2); u(len(x - 0.42, y - 2.02, z) - 0.07, 1);
  { const c = 0.94, s = 0.34, px = x - 0.62, py = y - 1.86; const lx = c * px - s * py, ly = s * px + c * py; const r = len(lx, ly, z); u(max(abs(r - 0.52) - 0.018, -ly - 0.12), 1); u(len(lx, ly - 0.08, z) - 0.17, 3); }
  { const q = len(x - 1.25, z - 0.55); const R = 0.3 + 0.08 * Math.sin(y * 4.2 + 0.4); u(max(abs(q - R) - 0.022, abs(y - 0.4) - 0.4) * 0.7, 4); }
  u(cyl(x + 1.35, y - 0.06, z - 0.55, 0.0 + 0.42, 0.06, 0.02), 5); u(cyl(x + 1.33, y - 0.175, z - 0.52, 0.36, 0.05, 0.02), 4);
  M = m; return d;
}
const col = [[0.80, 0.77, 0.84], [0.93, 0.36, 0.27], [0.85, 0.68, 0.36], [1, 1, 1], [0.42, 0.36, 0.86], [0.95, 0.90, 0.82]];
function hit(o, d) { let t = 0.002; for (let i = 0; i < 110; i++) { const v = map(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t); if (v < 0.0008) return t; t += v; if (t > 14) return -1; } return -1; }
const norm = (v) => { const l = len(...v); return v.map((a) => a / l); };
const key = norm([-0.55, 0.9, 0.6]);
const sky = (d) => { const k = d[0] * key[0] + d[1] * key[1] + d[2] * key[2]; const s = k > 0.84 ? 5 : 0; const h = 0.5 + 0.5 * d[1]; return [0.2 + 0.26 * h + s, 0.18 + 0.28 * h + s * 0.93, 0.3 + 0.3 * h + s * 0.84]; };
const eye = [0.35, 1.75, 6.1], tgt = [0, 0.98, 0];
const f = norm(tgt.map((v, i) => v - eye[i])), r = norm([-f[2], 0, f[0]]), up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
const px = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const s = [0, 0, 0];
  for (let n = 0; n < N; n++) {
    const a = ((x + Math.random()) / W - 0.5) * 0.66 * (W / H), b = (0.5 - (y + Math.random()) / H) * 0.66;
    let o = eye, d = norm([0, 1, 2].map((i) => f[i] + r[i] * a + up[i] * b)), T = [1, 1, 1];
    for (let k = 0; k < 4; k++) {
      const t = hit(o, d); if (t < 0) { const e = k ? sky(d) : [0.42, 0.38, 0.55]; for (let i = 0; i < 3; i++) s[i] += T[i] * e[i]; break; }
      const p = o.map((v, i) => v + d[i] * t); map(...p); const m = M;
      if (!k && m === 0 && Math.random() < min(1, max(0, (len(p[0], p[2]) - 2.2) / 5))) { s[0] += 0.42; s[1] += 0.38; s[2] += 0.55; break; }
      if (m === 3) { s[0] += T[0] * 5; s[1] += T[1] * 3.9; s[2] += T[2] * 2.4; break; }
      const e = 0.0006, c = map(...p), g = norm([map(p[0] + e, p[1], p[2]) - c, map(p[0], p[1] + e, p[2]) - c, map(p[0], p[1], p[2] + e) - c]);
      const gloss = m !== 0 && Math.random() < (m === 2 ? 0.75 : 0.07 + 0.5 * (1 + d[0] * g[0] + d[1] * g[1] + d[2] * g[2]) ** 5);
      const z = 1 - 2 * Math.random(), q = Math.random() * 6.2832, w = Math.sqrt(1 - z * z), rnd = [w * Math.cos(q), w * Math.sin(q), z];
      if (gloss) { const dn = d[0] * g[0] + d[1] * g[1] + d[2] * g[2]; d = norm(d.map((v, i) => v - 2 * dn * g[i] + rnd[i] * 0.09)); if (m === 2) T = T.map((v, i) => v * col[2][i]); }
      else { d = norm(g.map((v, i) => v + rnd[i])); T = T.map((v, i) => v * col[m][i]); }
      o = p.map((v, i) => v + g[i] * 0.003);
    }
  }
  const at = y * (W * 3 + 1) + 1 + x * 3;
  for (let i = 0; i < 3; i++) { const v = (s[i] / N) * 0.86; const a = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14); px[at + i] = 255 * min(1, max(0, a)) ** (1 / 2.2); }
}
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const chunk = (t, b) => { const o = Buffer.alloc(b.length + 12); o.writeUInt32BE(b.length); o.write(t, 4); b.copy(o, 8); let c = ~0; for (let i = 4; i < b.length + 8; i++) c = crcT[(c ^ o[i]) & 255] ^ (c >>> 8); o.writeUInt32BE(~c >>> 0, b.length + 8); return o; };
const ih = Buffer.alloc(13); ih.writeUInt32BE(W); ih.writeUInt32BE(H, 4); ih.set([8, 2, 0, 0, 0], 8);
writeFileSync(new URL("./lamp.png", import.meta.url), Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ih), chunk("IDAT", deflateSync(px, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
