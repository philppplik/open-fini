// The voice page: sentences run along a sound wave, and when a word crosses the line in the middle the drawn page
// changes. Nothing listens here. Time on the wave is measured in steps: sentence i ends just before step i rests.
import { canvas2d, clamp, ease, motion, onView, ramp, scene, token } from "./scroll.js";

const LINE = 0.36; // where on the wave "now" is
const vowel = /[aeiouyäöüé]/i;

/** @param {HTMLElement} root .say @param {string[]} say one sentence per step, "" for silence */
function talk(root, say) {
  const c = canvas2d(root.querySelector(".say__wave"));
  const doc = root.querySelector(".say__doc");
  const part = (n) => doc.querySelector(`[data-p="${n}"]`);
  const parts = { logo: part("logo"), head: part("head"), blue: part("blue"), photo: part("photo"), frame: part("frame"), word: doc.querySelector(".say__b") };
  const ask = root.querySelector(".say__ask");
  let now = 0;
  const loud = (t) => { // 0..1: how loud it is at time t
    const i = Math.ceil(t);
    const s = say[i];
    if (!s) return 0;
    const len = 0.62 * clamp(s.length / 24, 0.3, 1);
    const at = (t - (i - 0.16 - len)) / len;
    if (at < 0 || at > 1) return 0;
    const k = at * s.length;
    const ch = s[Math.floor(k)] ?? " ";
    return (/[\s,.]/.test(ch) ? 0.08 : vowel.test(ch) ? 1 : 0.5) * (0.55 + 0.45 * Math.sin(k * 2.7) ** 2) * Math.min(1, at * 9, (1 - at) * 9);
  };
  function wave() {
    const { g, w, h } = c;
    const per = Math.max(420, w * 0.95); // pixels per step
    const x0 = w * LINE;
    const mid = h * 0.36;
    const on = token("--link");
    const dim = token("--dim");
    g.clearRect(0, 0, w, h);
    for (let x = 0; x < w; x += 6) {
      const px = Math.round((now * per) / 6) * 6 - x0 + x; // bars stay with the sound, not with the screen
      const a = loud(px / per);
      const half = 1.5 + a * mid * 0.92;
      g.fillStyle = x <= x0 ? on : dim;
      g.globalAlpha = x <= x0 ? 1 : 0.4;
      g.fillRect(x, mid - half, 3, half * 2);
    }
    g.globalAlpha = 1;
    const size = w < 560 ? 21 : 30;
    g.font = `400 ${size}px ${getComputedStyle(doc.querySelector(".say__h")).fontFamily}`;
    g.textBaseline = "alphabetic";
    say.forEach((s, i) => {
      if (!s) return;
      const len = 0.62 * clamp(s.length / 24, 0.3, 1);
      const from = x0 + (i - 0.16 - len - now) * per;
      const width = g.measureText(s).width;
      const fit = Math.max(1, (len * per) / width); // words sit under their sound
      if (from > w || from + len * per < 0) return;
      let x = from;
      for (const word of s.split(" ")) {
        const ww = g.measureText(`${word} `).width * fit;
        g.fillStyle = x <= x0 ? token("--text") : token("--dim");
        g.globalAlpha = x <= x0 ? 1 : 0.55;
        g.fillText(word, x, h * 0.93);
        x += ww;
      }
      g.globalAlpha = 1;
    });
    g.fillStyle = token("--text");
    g.fillRect(x0 - 1, 0, 2, h * 0.76);
  }
  function show(t) {
    now = t;
    const p = (i) => ease(ramp(t, i - 0.36, i - 0.1)); // how far sentence i has changed things
    const no = p(2);
    parts.head.setAttribute("transform", `translate(60 296) scale(${1 + 0.36 * p(1) * (1 - no)})`);
    parts.logo.setAttribute("transform", `translate(56 34) scale(${1 + 0.75 * no})`);
    parts.blue.setAttribute("opacity", p(3));
    parts.word.setAttribute("fill", p(3) > 0.5 ? "#ffffff" : "#141a3a");
    parts.photo.setAttribute("transform", `translate(${-125 * p(4)} 0)`);
    const q = say.length > 5 ? p(5) * (1 - p(6)) : 0;
    parts.frame.setAttribute("opacity", q);
    if (ask) ask.style.opacity = q;
    wave();
  }
  c.changed = () => show(now);
  document.fonts?.ready.then(() => show(now));
  return show;
}

const el = document.querySelector("[data-say]");
if (el && motion) {
  const show = talk(el.querySelector(".say"), JSON.parse(el.dataset.say));
  show(0);
  scene(el, { smooth: 0.014, draw: (p, z, i, x) => show(x) });
}

// the first screen plays three sentences once and then stays as it is
const first = document.querySelector("[data-say-open]");
if (first && motion) {
  const say = ["", ...JSON.parse(first.dataset.sayOpen)];
  const show = talk(first, say);
  show(0.2);
  onView(first, () => {
    let t0 = 0;
    const run = (ms) => {
      t0 ||= ms;
      const t = Math.min(3, 0.2 + (ms - t0) / 2100);
      show(t);
      if (t < 3) requestAnimationFrame(run);
    };
    setTimeout(() => requestAnimationFrame(run), 350);
  });
}
