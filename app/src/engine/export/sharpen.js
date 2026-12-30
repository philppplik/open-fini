// Sharpening for output: an unsharp mask on the brightness, applied after the picture has its final size. Pure, no DOM.
//
//   SHARPEN                       { screen, matte, glossy }: { radius, amount, threshold }
//   sharpenImage(img, kind)       changes img.data (RGBA) in place and returns img; an unknown kind changes nothing
//
// Only brightness is sharpened, so edges get no colored seams; transparency stays as it is, and pixels that can be seen
// through do not leak into their neighbors (the blur is weighted by alpha).

export const SHARPEN = {
  screen: { radius: 1, amount: 0.5, threshold: 2 },
  glossy: { radius: 1, amount: 0.9, threshold: 2 },
  matte: { radius: 2, amount: 1.1, threshold: 2 },
};

/** Binomial weights: 1 2 1 (radius 1), 1 4 6 4 1 (radius 2). */
const KERNEL = { 1: [1, 2, 1], 2: [1, 4, 6, 4, 1] };

export function sharpenImage(img, kind) {
  const o = SHARPEN[kind];
  if (!o) return img;
  const { width: w, height: h, data: d } = img;
  const k = KERNEL[o.radius];
  const r = o.radius;
  const size = 2 * r + 1;
  // blurred rows of the picture (sums of light x alpha, and of alpha) for the rows around y: memory for 5 rows, not for the picture
  const light = Array.from({ length: size }, () => new Float32Array(w));
  const alpha = Array.from({ length: size }, () => new Float32Array(w));
  const lumaOf = (i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const L = new Float32Array(w);
  const A = new Float32Array(w);
  const readRow = (y, slot) => {
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      A[x] = d[i + 3] / 255;
      L[x] = lumaOf(i) * A[x];
    }
    const outL = light[slot];
    const outA = alpha[slot];
    for (let x = 0; x < w; x++) {
      let l = 0;
      let a = 0;
      for (let j = -r; j <= r; j++) {
        const q = x + j < 0 ? 0 : x + j >= w ? w - 1 : x + j;
        l += L[q] * k[j + r];
        a += A[q] * k[j + r];
      }
      outL[x] = l;
      outA[x] = a;
    }
  };
  const slotOf = (y) => ((y % size) + size) % size;
  const clampY = (y) => (y < 0 ? 0 : y >= h ? h - 1 : y);
  let read = -1;
  const need = (y) => {
    while (read < y) readRow(++read, slotOf(read));
  };
  for (let y = 0; y < h; y++) {
    need(Math.min(h - 1, y + r)); // rows below y are still untouched when they are read
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      if (!d[i + 3]) continue;
      let l = 0;
      let a = 0;
      for (let j = -r; j <= r; j++) {
        const s = slotOf(clampY(y + j));
        l += light[s][x] * k[j + r];
        a += alpha[s][x] * k[j + r];
      }
      const diff = lumaOf(i) - l / a;
      if (Math.abs(diff) < o.threshold) continue;
      const add = diff * o.amount;
      d[i] = clamp(d[i] + add);
      d[i + 1] = clamp(d[i + 1] + add);
      d[i + 2] = clamp(d[i + 2] + add);
    }
  }
  return img;
}

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
