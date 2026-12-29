// The drawing of the update dialog, the same as in the Windows setup: one line that draws the studios and runs on into the
// OpenFini mark. How far the line has come is the progress. The paths are those of setup/src/drawing.rs (a test compares them).
// Loaded with the dialog only; nothing of it is in the start-up code.

/** The studios in the order of the line; the ground is y = 0. */
export const STUDIOS = [
  "M-22 0H28C46 0 40 -60 62 -60S78 0 96 0H108V-18H122V-36H136V-54H150V-36H164V-18H178V0H194V-62H222L238 -46V0H254V-24H266V0H272V-42H284V0H290V-58H302V0H318",
  "M222 -62V-46H238",
  "M340 -50L322 -32L340 -14",
  "M348 -8L360 -56",
  "M368 -50L386 -32L368 -14",
  "M318 0H396C402 0 402 -28 408 -28S414 12 420 12S426 -54 432 -54S438 10 444 10S450 -18 456 -18S460 0 466 0H478V-56H530V0H478",
  "M496 -40L516 -28L496 -16Z",
  "M530 0H548L572 12L596 0V-40L572 -52L548 -40V0",
  "M548 -40L572 -28L596 -40M572 -28V12",
];
/** The mark in 150 x 150 units. The outline starts at its lowest point, where the line arrives. */
export const MARK = "M89.1415 148.654C72.6311 151.824 55.5344 149.356 40.5956 141.644C25.6566 133.931 13.7421 121.423 6.76453 106.127C-0.212936 90.8312 -1.84911 73.6349 2.11902 57.2979C6.08724 40.9607 15.4296 26.4298 28.6464 16.0391C41.732 5.75148 57.8643 0.112781 74.4999 0.00195312V0H144C147.314 0 150 2.68629 150 6V15C150 18.3137 147.314 21 144 21H86.9999V67H110C113.314 67 116 69.6863 116 73V82C116 85.3137 113.314 88 110 88H86.9999V127.713C98.1852 125.167 108.29 119.127 115.83 110.439C123.774 101.287 128.412 89.7309 129.001 77.626C129.492 67.527 127.141 57.5343 122.272 48.7627C120.664 45.8654 121.265 42.133 123.967 40.2139L131.251 35.0391C133.952 33.1202 137.721 33.7438 139.418 36.5898C146.955 49.2307 150.63 63.8543 149.911 78.6426C149.094 95.4348 142.66 111.466 131.64 124.162C120.619 136.859 105.652 145.484 89.1415 148.654Z";
export const HOLE = "M65.9999 21.6895C57.1329 23.1865 48.7289 26.8805 41.5848 32.4971C32.0573 39.9874 25.3233 50.4623 22.4628 62.2393C19.6023 74.0161 20.7815 86.4123 25.8114 97.4385C30.8413 108.465 39.4301 117.482 50.1991 123.041C55.1968 125.621 60.5298 127.385 65.9999 128.309V21.6895Z";

const SIZE = [560, 132];
/** x, y and scale of the studios and of the mark. */
const AT_STUDIOS = [0, 112, 0.66];
const AT_MARK = [446, 2, 0.68];

/** An absolute path (M L H V C S Z) as strokes of points, moved and scaled. */
export function strokes(d, x = 0, y = 0, k = 1) {
  const out = [];
  let px = 0, py = 0, hx = 0, hy = 0, cur = null;
  const p = (a, b) => [x + a * k, y + b * k];
  for (const [, c, rest] of d.matchAll(/([MLHVCSZ])([^MLHVCSZ]*)/g)) {
    const n = (rest.match(/-?[\d.]+/g) || []).map(Number);
    if (c === "M") {
      [px, py] = n;
      out.push((cur = { from: p(px, py), steps: [] }));
      cur.first = [px, py];
      continue;
    }
    if (c === "C" || c === "S") {
      const w = c === "C" ? 6 : 4;
      for (let i = 0; i < n.length; i += w) {
        const a = c === "C" ? [n[i], n[i + 1]] : [2 * px - hx, 2 * py - hy];
        const [bx, by, ex, ey] = n.slice(i + w - 4, i + w);
        cur.steps.push([...p(...a), ...p(bx, by), ...p(ex, ey)]);
        [hx, hy, px, py] = [bx, by, ex, ey];
      }
      continue;
    }
    if (c === "H") px = n[0];
    else if (c === "V") py = n[0];
    else if (c === "L") [px, py] = n;
    else [px, py] = cur.first;
    const q = p(px, py), last = cur.steps.at(-1)?.slice(-2) ?? cur.from;
    if (Math.hypot(q[0] - last[0], q[1] - last[1]) > 1e-3) cur.steps.push(q);
    [hx, hy] = [px, py];
  }
  return out;
}
const path = (s) => `M${s.from.map(r2)}` + s.steps.map((q) => (q.length > 2 ? "C" : "L") + q.map(r2)).join("");
const r2 = (v) => Math.round(v * 100) / 100;


/** The whole way: every stroke with its length and points, in the order in which it is drawn. */
export function way() {
  // the line runs under the mark, turns back and arrives at its lowest point in the direction in which the outline goes on
  const [ax, ay] = [89.1415, 148.654].map((v, i) => (AT_MARK[i] + v * AT_MARK[2] - AT_STUDIOS[i]) / AT_STUDIOS[2]);
  const all = [...STUDIOS, `M596 0H${ax - 6}C${ax + 40} 0 ${ax + 38} ${ay - 7.4} ${ax} ${ay}`].flatMap((d) => strokes(d, ...AT_STUDIOS)).map((s) => ({ ...s, part: "line" }));
  all.push(...[MARK, HOLE].flatMap((d) => strokes(d, ...AT_MARK)).map((s) => ({ ...s, part: "mark" })));
  let total = 0;
  for (const s of all) {
    s.d = path(s);
    s.points = [[0, ...s.from]];
    let len = 0;
    let a = s.from;
    for (const q of s.steps) {
      const n = q.length > 2 ? 24 : 1;
      let l = a;
      for (let i = 1; i <= n; i++) {
        const k = i / n;
        const u = 1 - k;
        const v = q.length > 2 ? [0, 1].map((j) => u ** 3 * a[j] + 3 * u * u * k * q[j] + 3 * u * k * k * q[2 + j] + k ** 3 * q[4 + j]) : q;
        len += Math.hypot(v[0] - l[0], v[1] - l[1]);
        s.points.push([len, ...v]);
        l = v;
      }
      a = q.slice(-2);
    }
    s.start = total;
    s.length = len;
    total += len;
  }
  return { strokes: all, total };
}

/** Where the pen is after `far` units of the whole way. */
export function penAt({ strokes: all }, far) {
  const s = all.findLast((x) => x.start < far) || all[0];
  const here = Math.min(s.length, Math.max(0, far - s.start));
  const i = Math.max(1, s.points.findIndex((q) => q[0] >= here - 1e-6));
  const [a, b] = [s.points[i - 1], s.points[i]];
  const k = (here - a[0]) / (b[0] - a[0] || 1);
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/**
 * The drawing as an element. `set(p, state, label)`: p is 0 to 1; state is "rest" (finished and quiet), "run", "error" (it
 * stopped here) or "done"; the label is the text at the pen. It only draws: what it means is said by text beside it.
 */
export function lineDrawing() {
  const all = way();
  const line = all.strokes.filter((s) => s.part === "line").map((s) => s.d).join("");
  const mark = all.strokes.filter((s) => s.part === "mark").map((s) => `${s.d}Z`).join("");
  const el = document.createElement("div");
  el.className = "of-line";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<svg viewBox="0 0 ${SIZE.join(" ")}" style="display:block;width:100%;height:auto;overflow:visible" fill="none" stroke-linejoin="round" stroke-linecap="round">
<g data-of="base" stroke="var(--of-text-dim)"><path d="${line}" stroke-width="1.2" opacity=".45"/><path d="${mark}" stroke-dasharray="3.2 4" opacity=".7"/></g>
<path data-of="fill" d="${mark}" fill="var(--of-accent)" fill-rule="evenodd"/>
<g data-of="way" stroke="var(--of-accent)" stroke-width="2.2">${all.strokes.map((s) => `<path d="${s.d}"/>`).join("")}</g>
<path data-of="studios" d="${line}"/><path data-of="mark" d="${mark}" fill="var(--of-text)" fill-rule="evenodd"/>
<circle data-of="pen" r="4"/><path data-of="cross" d="M10 -22l11 11m0 -11l-11 11" stroke="var(--of-danger)" stroke-width="2.6"/>
<g data-of="tag"><rect width="42" height="20" rx="5" fill="var(--of-accent-strong)"/><text x="21" y="14" text-anchor="middle" font-size="11.5" font-weight="650" fill="#fff"></text></g></svg>`;
  const $ = Object.fromEntries([...el.querySelectorAll("[data-of]")].map((x) => [x.dataset.of, x]));
  const paths = [...$.way.children];
  const show = (x, on) => (x.style.display = on ? "" : "none");
  const markFrom = all.strokes.find((s) => s.part === "mark").start;
  return {
    el,
    set(p, state = "run", label = "") {
      const whole = state === "rest" || state === "done";
      for (const k of ["base", "fill", "way", "pen"]) show($[k], !whole);
      show($.studios, whole);
      show($.mark, whole);
      show($.cross, state === "error");
      show($.tag, state === "run" && !!label);
      el.dataset.state = state;
      if (whole) {
        $.studios.setAttribute("stroke", state === "done" ? "var(--of-accent)" : "var(--of-text-dim)");
        $.studios.setAttribute("stroke-width", state === "done" ? "2.2" : "1.5");
        $.studios.setAttribute("opacity", state === "done" ? "1" : ".55");
        return;
      }
      const far = Math.max(0, Math.min(1, p)) * all.total;
      all.strokes.forEach((s, i) => {
        const here = Math.min(s.length, far - s.start);
        show(paths[i], here > 0);
        paths[i].setAttribute("stroke-dasharray", here < s.length ? `${r2(Math.max(0, here))} 99999` : "none");
      });
      $.fill.setAttribute("opacity", r2(0.16 * Math.max(0, (far - markFrom) / (all.total - markFrom))));
      const [x, y] = penAt(all, far);
      const at = `translate(${r2(x)} ${r2(y)})`;
      $.pen.setAttribute("transform", at);
      $.pen.setAttribute("fill", state === "error" ? "var(--of-danger)" : "var(--of-accent)");
      $.cross.setAttribute("transform", at);
      $.tag.setAttribute("transform", `translate(${r2(Math.max(0, Math.min(SIZE[0] - 42, x + 10)))} ${r2(Math.max(0, y - 28))})`);
      $.tag.lastChild.textContent = label;
    },
  };
}
