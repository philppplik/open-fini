// The Sound page: 64 boxes that are pads, a step grid, notes, speech and a song, one after the other. Scrolling moves the
// playhead over them. The beat can be heard after a click, made by the browser's own oscillators.
import { BASS, BEAT, INKS, NAMES, TUNE, VOICE, box } from "./cells.js";
import { canvas2d, clamp, ease, mix, motion, onView, scene, token } from "./scroll.js";

const FIELD = [1000, 560];

function field(canvas) {
  const c = canvas2d(canvas);
  /** z: arrangement 0..4 with everything between; t: the playhead, in steps 0..16 */
  c.draw = (z, t) => {
    const { g, w, h } = c;
    const k = Math.min(w / (FIELD[0] + 40), h / (FIELD[1] + 40));
    const line = token("--dim");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.el.width, c.el.height);
    const d = c.el.width / w;
    g.setTransform(d * k, 0, 0, d * k, (d * (w - FIELD[0] * k)) / 2, (d * (h - FIELD[1] * k)) / 2);
    const a = Math.min(NAMES.length - 2, Math.floor(z));
    const step = Math.floor(t) & 15;
    const fade = 1 - (t % 1);
    const talk = clamp(1 - Math.abs(z - 3)); // the speech is read slice by slice
    for (let i = 63; i >= 0; i--) {
      const c0 = i & 15;
      // each box leaves a little later than its neighbor on the left
      const u = ease(clamp((z - a) * 1.6 - (c0 / 15) * 0.6));
      const p = box(NAMES[a], i);
      const q = box(NAMES[a + 1], i);
      const [x, y, bw, bh, on, alpha] = p.map((v, n) => mix(v, q[n], u));
      if (alpha < 0.01) continue;
      const lit = talk > 0.5 ? Math.floor((t * 4) % 64) === i && VOICE[i] > 0 : c0 === step && on > 0.5;
      const up = lit ? fade * 5 : 0;
      g.globalAlpha = alpha;
      g.beginPath();
      g.roundRect(x - up, y - up, bw + up * 2, bh + up * 2, Math.min(10, bw / 3, bh / 3));
      if (on > 0.02) {
        g.globalAlpha = alpha * on * (lit ? 1 : 0.78);
        g.fillStyle = INKS[z < 0.5 ? (i * 7) % 4 : talk > 0.5 ? 3 : i >> 4];
        g.fill();
        g.globalAlpha = alpha;
      }
      if (on < 0.98) {
        g.globalAlpha = alpha * 0.4;
        g.strokeStyle = line;
        g.lineWidth = 2;
        g.stroke();
      }
    }
    const head = clamp((z - 0.4) * 2.5);
    if (head > 0) {
      g.globalAlpha = head;
      g.fillStyle = token("--text");
      g.fillRect(16 + (t % 16) * 60.6, 0, 3, FIELD[1]);
    }
    g.globalAlpha = 1;
  };
  /** The box under a point of the canvas, in one arrangement. */
  c.hit = (name, px, py) => {
    const { w, h } = c;
    const k = Math.min(w / (FIELD[0] + 40), h / (FIELD[1] + 40));
    const x = (px - (w - FIELD[0] * k) / 2) / k;
    const y = (py - (h - FIELD[1] * k) / 2) / k;
    return Array.from({ length: 64 }, (_, i) => i).find((i) => { const [bx, by, bw, bh] = box(name, i); return x >= bx - 5 && x <= bx + bw + 5 && y >= by - 10 && y <= by + bh + 10; });
  };
  return c;
}

/** The beat, scheduled a little ahead of the clock. `level()` says how many voices take part. */
function player(level) {
  let ac = null;
  let out = null;
  let timer = 0;
  let next = 0;
  let n = 0;
  let t0 = 0;
  const S = 60 / 96 / 4; // one step at 96 beats per minute
  const env = (at, peak, len) => {
    const a = ac.createGain();
    a.gain.setValueAtTime(peak, at);
    a.gain.exponentialRampToValueAtTime(0.001, at + len);
    a.connect(out);
    return a;
  };
  const tone = (type, from, to, at, peak, len) => {
    const osc = ac.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, at + len * 0.6);
    osc.connect(env(at, peak, len));
    osc.start(at);
    osc.stop(at + len);
  };
  let noise = null;
  const hiss = (at, cut, peak, len) => {
    const s = ac.createBufferSource();
    s.buffer = noise;
    const f = ac.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = cut;
    s.connect(f).connect(env(at, peak, len));
    s.start(at);
    s.stop(at + len);
  };
  const pitch = (deg, base) => base * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16][deg] / 12);
  const step = (c, at) => {
    const v = level();
    if (BEAT[0][c]) tone("sine", 130, 45, at, 0.8, 0.28);
    if (BEAT[1][c]) hiss(at, 1400, 0.35, 0.16);
    if (v > 0 && BEAT[2][c]) hiss(at, 7000, 0.12, 0.05);
    if (v > 1 && BASS[c] !== null) tone("triangle", pitch(BASS[c], 65.4), pitch(BASS[c], 65.4), at, 0.4, 0.34);
    if (v > 1 && TUNE[c] !== null) tone("triangle", pitch(TUNE[c], 261.6), pitch(TUNE[c], 261.6), at, 0.2, 0.42);
  };
  return {
    get on() { return Boolean(timer); },
    time: () => Math.max(0, (ac.currentTime - t0) / S),
    async start() {
      if (!ac) {
        ac = new AudioContext();
        out = ac.createDynamicsCompressor();
        const vol = ac.createGain();
        vol.gain.value = 0.5;
        out.connect(vol).connect(ac.destination);
        noise = ac.createBuffer(1, ac.sampleRate / 2, ac.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      await ac.resume();
      n = 0;
      t0 = next = ac.currentTime + 0.08;
      timer = setInterval(() => {
        while (next < ac.currentTime + 0.15) {
          step(n++ & 15, next);
          next += S;
        }
      }, 40);
    },
    stop() {
      clearInterval(timer);
      timer = 0;
      ac?.suspend();
    },
  };
}

const el = document.querySelector("[data-cells]");
if (el && motion) {
  const c = field(el.querySelector("canvas"));
  const btn = el.querySelector(".cells__play");
  let z = 0;
  let at = 0;
  let hand = 0; // the playhead's place by scrolling
  const beat = player(() => at);
  const draw = () => c.draw(z, beat.on ? beat.time() % 16 : hand);
  c.changed = draw;
  scene(el, { smooth: 0.014, draw(p, zz, i, x, y) {
    z = zz;
    at = i;
    hand = (((y / 44) % 16) + 16) % 16;
    if (!beat.on) draw();
  } });
  const loop = () => {
    if (!beat.on) return draw();
    draw();
    requestAnimationFrame(loop);
  };
  const set = async (on) => {
    if (on) await beat.start();
    else beat.stop();
    btn.querySelector("span").textContent = on ? btn.dataset.stop : btn.dataset.play;
    btn.classList.toggle("is-on", on);
    loop();
  };
  // in the grid a click switches a box on or off, and the beat follows
  c.el.addEventListener("click", (e) => {
    if (Math.abs(z - 1) > 0.25) return;
    const i = c.hit("steps", e.offsetX, e.offsetY);
    if (i === undefined) return;
    BEAT[i >> 4][i & 15] ^= 1;
    draw();
  });
  btn.addEventListener("click", () => set(!beat.on));
  document.addEventListener("visibilitychange", () => document.hidden && beat.on && set(false));
  new IntersectionObserver(([e]) => { if (!e.isIntersecting && beat.on) set(false); }).observe(el);
}

// the first screen: the playhead crosses the grid twice, then rests
const first = document.querySelector(".cells--open canvas");
if (first && motion) {
  const c = field(first);
  let z = 0;
  let t = 0;
  c.changed = () => c.draw(z, t);
  onView(first, () => {
    let t0 = 0;
    const run = (ms) => {
      t0 ||= ms;
      const s = (ms - t0) / 1000;
      z = clamp((s - 0.9) / 1.1);
      t = Math.min(31.99, s * 6.4) % 16;
      if (s > 5) t = 0;
      c.draw(z, t);
      if (s <= 5) requestAnimationFrame(run);
    };
    requestAnimationFrame(run);
  });
}
