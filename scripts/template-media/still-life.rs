// The "photographs" of the design templates: a small path tracer over distance fields, with the still lifes as code.
// Nothing here comes from a photo library, so the pictures can ship inside editable templates (app/assets/templates/media/).
//
//   rustc -O -C target-cpu=x86-64-v2 scripts/template-media/still-life.rs -o still-life
//   ./still-life <scene> <width> <height> <samples> <out.ppm>      writes out.ppm and out.mask.pgm (the object without its ground)
//   scenes: vase, shelf, bowl, stack, cactus, saguaro, orange
//
// Light: a sun (a cone of directions, optionally through a window), a wide soft light and an even sky. Materials: a matt
// ground with a glossy coat (GGX). The result is cleaned with an edge-aware filter guided by normals, colors and depth.
use std::f32::consts::PI;
use std::io::Write;
use std::ops::*;
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Clone, Copy, Debug, PartialEq)]
struct V(f32, f32, f32);
impl Add for V { type Output = V; fn add(self, o: V) -> V { V(self.0 + o.0, self.1 + o.1, self.2 + o.2) } }
impl Sub for V { type Output = V; fn sub(self, o: V) -> V { V(self.0 - o.0, self.1 - o.1, self.2 - o.2) } }
impl Mul for V { type Output = V; fn mul(self, o: V) -> V { V(self.0 * o.0, self.1 * o.1, self.2 * o.2) } }
impl Mul<f32> for V { type Output = V; fn mul(self, k: f32) -> V { V(self.0 * k, self.1 * k, self.2 * k) } }
impl Neg for V { type Output = V; fn neg(self) -> V { V(-self.0, -self.1, -self.2) } }
impl AddAssign for V { fn add_assign(&mut self, o: V) { *self = *self + o } }
fn dot(a: V, b: V) -> f32 { a.0 * b.0 + a.1 * b.1 + a.2 * b.2 }
fn cross(a: V, b: V) -> V { V(a.1 * b.2 - a.2 * b.1, a.2 * b.0 - a.0 * b.2, a.0 * b.1 - a.1 * b.0) }
fn len(a: V) -> f32 { dot(a, a).sqrt() }
fn norm(a: V) -> V { a * (1.0 / len(a).max(1e-12)) }
fn mix(a: f32, b: f32, t: f32) -> f32 { a + (b - a) * t }
fn mixv(a: V, b: V, t: f32) -> V { a * (1.0 - t) + b * t }
fn sat(x: f32) -> f32 { x.max(0.0).min(1.0) }
fn smooth(a: f32, b: f32, x: f32) -> f32 { let t = sat((x - a) / (b - a)); t * t * (3.0 - 2.0 * t) }
fn hyp(a: f32, b: f32) -> f32 { (a * a + b * b).sqrt() }
fn smin(a: f32, b: f32, k: f32) -> f32 { let h = (k - (a - b).abs()).max(0.0) / k; a.min(b) - h * h * k * 0.25 }
/// sRGB hex → linear
fn hex(h: u32) -> V {
    let f = |c: u32| { let c = (c & 255) as f32 / 255.0; if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) } };
    V(f(h >> 16), f(h >> 8), f(h))
}

// Sine, arc tangent and the exponential as short polynomials: the ones of the C library are many times slower here.
trait Fast { fn sn(self) -> f32; fn cs(self) -> f32; fn at2(self, x: f32) -> f32; fn ex(self) -> f32; fn acs(self) -> f32; }
impl Fast for f32 {
    fn sn(self) -> f32 {
        let k = (self * (0.5 / PI)).round();
        let x = self - k * 2.0 * PI;
        let x = if x > PI / 2.0 { PI - x } else if x < -PI / 2.0 { -PI - x } else { x };
        let q = x * x;
        x * (1.0 + q * (-0.16666667 + q * (0.0083333310 + q * (-0.00019840874 + q * 0.0000027525562))))
    }
    fn cs(self) -> f32 { (self + PI / 2.0).sn() }
    fn at2(self, x: f32) -> f32 {
        let (a, b) = (self.abs(), x.abs());
        let t = a.min(b) / a.max(b).max(1e-20);
        let q = t * t;
        let r = t * (0.99997726 + q * (-0.33262347 + q * (0.19354346 + q * (-0.11643287 + q * (0.05265332 - q * 0.01172120)))));
        let r = if a > b { PI / 2.0 - r } else { r };
        let r = if x < 0.0 { PI - r } else { r };
        if self < 0.0 { -r } else { r }
    }
    fn ex(self) -> f32 {
        if self < -40.0 { return 0.0 }
        let x = self * std::f32::consts::LOG2_E;
        let i = x.floor();
        let f = (x - i) * std::f32::consts::LN_2;
        f32::from_bits((((i as i32) + 127) as u32) << 23) * (1.0 + f * (1.0 + f * (0.5 + f * (0.16666667 + f * (0.041666667 + f * 0.0088)))))
    }
    fn acs(self) -> f32 { (1.0 - self * self).max(0.0).sqrt().at2(self) }
}

struct Rng(u64);
impl Rng {
    fn f(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let x = (((self.0 >> 18) ^ self.0) >> 27) as u32;
        let r = x.rotate_right((self.0 >> 59) as u32);
        (r >> 8) as f32 / 16777216.0
    }
}

fn h3(x: i32, y: i32, z: i32) -> f32 {
    let mut h = (x as u32).wrapping_mul(374761393) ^ (y as u32).wrapping_mul(668265263) ^ (z as u32).wrapping_mul(2147483647) ^ 0x9e3779b9;
    h = (h ^ (h >> 13)).wrapping_mul(1274126177);
    h = (h ^ (h >> 16)).wrapping_mul(2246822519);
    ((h ^ (h >> 15)) & 0xffffff) as f32 / 16777215.0
}
fn noise(p: V) -> f32 {
    let (x, y, z) = (p.0.floor(), p.1.floor(), p.2.floor());
    let (i, j, k) = (x as i32, y as i32, z as i32);
    let s = |t: f32| t * t * (3.0 - 2.0 * t);
    let (u, v, w) = (s(p.0 - x), s(p.1 - y), s(p.2 - z));
    let l = |a: i32, b: i32| mix(h3(i, j + a, k + b), h3(i + 1, j + a, k + b), u);
    mix(mix(l(0, 0), l(1, 0), v), mix(l(0, 1), l(1, 1), v), w)
}
fn fbm(p: V, n: i32) -> f32 {
    let (mut s, mut a, mut q) = (0.0, 0.5, p);
    for _ in 0..n { s += a * noise(q); q = V(q.1 * 2.03 + 7.1, q.2 * 2.03 + 3.7, q.0 * 2.03 + 1.3); a *= 0.5; }
    s
}

// ------------------------------------------------------------------ turned shapes

/// A shape turned on the wheel: the outline (radius, height) from the foot up and back down inside, as a table of distances.
struct Lathe { w: usize, h: usize, cell: f32, y0: f32, d: Vec<f32>, r: f32, top: f32 }
impl Lathe {
    /// `pts`: control points of the outer wall, foot to lip; `wall`: thickness; 0 makes a solid body
    fn new(pts: &[(f32, f32)], wall: f32) -> Lathe {
        let at = |i: i32| pts[i.max(0).min(pts.len() as i32 - 1) as usize];
        let mut out: Vec<(f32, f32)> = vec![];
        for i in 0..pts.len() as i32 - 1 {
            let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
            for s in 0..14 {
                let t = s as f32 / 14.0;
                let f = |a: f32, b: f32, c: f32, d: f32| 0.5 * (2.0 * b + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t + (3.0 * b - a - 3.0 * c + d) * t * t * t);
                out.push((f(a.0, b.0, c.0, d.0).max(0.0), f(a.1, b.1, c.1, d.1)));
            }
        }
        out.push(*pts.last().unwrap());
        let mut poly = vec![(0.0, out[0].1)];
        poly.extend(&out);
        if wall > 0.0 {
            let n = out.len();
            for i in (0..n).rev() {
                let (a, b) = (out[i.saturating_sub(1)], out[(i + 1).min(n - 1)]);
                let l = hyp(b.0 - a.0, b.1 - a.1).max(1e-6);
                let q = (out[i].0 - (b.1 - a.1) / l * wall, out[i].1 + (b.0 - a.0) / l * wall);
                if q.1 > out[0].1 + wall && q.1 < out[n - 1].1 - wall * 0.2 && q.0 > 0.0 { poly.push(q) }
            }
            poly.push((0.0, out[0].1 + wall));
        } else { poly.push((0.0, out.last().unwrap().1)) }
        let r = out.iter().fold(0.0f32, |m, p| m.max(p.0));
        let (lo, hi) = (out[0].1, out.iter().fold(0.0f32, |m, p| m.max(p.1)));
        let cell = (hi - lo).max(r) / 420.0;
        let pad = 14.0 * cell;
        let (w, h) = (((r + pad) / cell) as usize + 2, ((hi - lo + 2.0 * pad) / cell) as usize + 2);
        let y0 = lo - pad;
        let mut d = vec![0.0; w * h];
        for j in 0..h { for i in 0..w {
            let p = (i as f32 * cell, y0 + j as f32 * cell);
            let (mut best, mut inside) = (1e9f32, false);
            for k in 0..poly.len() {
                let (a, b) = (poly[k], poly[(k + 1) % poly.len()]);
                if ((a.1 > p.1) != (b.1 > p.1)) && p.0 < (b.0 - a.0) * (p.1 - a.1) / (b.1 - a.1) + a.0 { inside = !inside }
                if k == poly.len() - 1 { continue } // the axis is no surface
                let (e, q) = ((b.0 - a.0, b.1 - a.1), (p.0 - a.0, p.1 - a.1));
                let t = sat((e.0 * q.0 + e.1 * q.1) / (e.0 * e.0 + e.1 * e.1).max(1e-12));
                best = best.min(hyp(q.0 - e.0 * t, q.1 - e.1 * t));
            }
            d[j * w + i] = if inside { -best } else { best };
        } }
        Lathe { w, h, cell, y0, d, r, top: hi }
    }
    fn at(&self, p: V) -> f32 {
        let (x, y) = (hyp(p.0, p.2), p.1);
        let (mx, my) = ((self.w - 2) as f32 * self.cell, self.y0 + (self.h - 2) as f32 * self.cell);
        let (cx, cy) = (x.min(mx), y.max(self.y0).min(my));
        let out = hyp(x - cx, y - cy);
        let (fx, fy) = (cx / self.cell, (cy - self.y0) / self.cell);
        let (i, j) = ((fx as usize).min(self.w - 2), (fy as usize).min(self.h - 2));
        let (u, v) = (fx - i as f32, fy - j as f32);
        let g = |i: usize, j: usize| self.d[j * self.w + i];
        let q = mix(mix(g(i, j), g(i + 1, j), u), mix(g(i, j + 1), g(i + 1, j + 1), u), v);
        if out > 0.0 { hyp(out, q.max(0.0)).max(out) } else { q }
    }
}
fn capsule(p: V, a: V, b: V, r: f32) -> f32 { let (pa, ba) = (p - a, b - a); let h = sat(dot(pa, ba) / dot(ba, ba)); len(pa - ba * h) - r }
fn boxd(p: V, b: V, r: f32) -> f32 {
    let q = V(p.0.abs() - b.0 + r, p.1.abs() - b.1 + r, p.2.abs() - b.2 + r);
    len(V(q.0.max(0.0), q.1.max(0.0), q.2.max(0.0))) + q.0.max(q.1).max(q.2).min(0.0) - r
}

// ------------------------------------------------------------------ scenes

#[derive(Clone, Copy)]
struct Mat { c: V, rough: f32, f0: f32 }
#[derive(Clone, Copy)]
struct Light { dir: V, spread: f32, e: V, window: bool }
struct Cam { eye: V, at: V, fov: f32, lens: f32, focus: f32, shift: (f32, f32) }
struct Pot { l: Lathe, at: V, mat: u32, turn: f32 }
struct Scene { name: String, pots: Vec<Pot>, cam: Cam, lights: Vec<Light>, sky: V, ground: V, exposure: f32, win: [f32; 6] }

/// A cactus body: `u` along the axis, ribs around it and tufts of spines on the ribs
fn ribs(ang: f32, rad: f32, along: f32, n: f32, r: f32, depth: f32, step: f32) -> (f32, f32, f32) {
    let k = ang * n / (2.0 * PI);
    let cell = k - k.round(); // -0.5 … 0.5, 0 on the crest
    let crest = (1.0 - { let x = (2.0 * cell).abs(); x * x.sqrt() }) * depth;
    let a = along / step + if (k.round() as i32) & 1 == 0 { 0.0 } else { 0.5 };
    let t = (a - a.round()) * step;
    (rad - (r - depth + crest), cell * 2.0 * PI / n * rad, t)
}
/// spines around an areole; q: x sideways, y along the rib, z outwards
fn spines(q: V, l: f32, seed: f32) -> f32 {
    let mut d = len(V(q.0, q.1, q.2 * 1.6)) - l * 0.17;
    if d > l * 1.6 { return d - l * 0.4 }
    for i in 0..7 {
        let a = i as f32 * 0.898 + seed * 6.0;
        let out = if i == 6 { V(0.1, -0.15, 1.0) } else { V(a.cs(), a.sn(), 0.55 + 0.25 * (a * 3.0).sn()) };
        d = d.min(capsule(q, V(0.0, 0.0, 0.0), norm(out) * l, l * 0.022));
    }
    d
}

impl Scene {
    fn new(name: &str) -> Scene {
        let mut s = Scene { name: name.into(), pots: vec![], cam: Cam { eye: V(0.0, 1.5, 9.0), at: V(0.0, 1.5, 0.0), fov: 26.0, lens: 0.0, focus: 9.0, shift: (0.0, 0.0) }, lights: vec![], sky: V(0.5, 0.55, 0.62), ground: V(0.5, 0.5, 0.5), exposure: 1.0, win: [0.0; 6] };
        let pot = |p: &[(f32, f32)], wall: f32, at: V, mat: u32| Pot { l: Lathe::new(p, wall), at, mat, turn: 0.0 };
        match name {
            "vase" => {
                s.pots.push(pot(&[(0.42, 0.0), (0.5, 0.03), (0.78, 0.45), (0.86, 0.85), (0.66, 1.28), (0.36, 1.6), (0.33, 1.82), (0.5, 2.1), (0.54, 2.36), (0.36, 2.66), (0.2, 2.9), (0.2, 3.2), (0.27, 3.42), (0.285, 3.45)], 0.05, V(0.12, 0.0, 0.0), 10));
                s.cam = Cam { eye: V(0.0, 2.1, 12.5), at: V(0.0, 2.1, 0.0), fov: 28.5, lens: 0.05, focus: 12.4, shift: (0.0, 0.0) };
                s.lights = vec![Light { dir: norm(V(-1.0, 0.50, 0.86)), spread: 0.011, e: V(3.5, 2.95, 2.25), window: true }, Light { dir: norm(V(-0.8, 0.7, 1.2)), spread: 0.55, e: V(0.42, 0.43, 0.46), window: false }];
                s.win = [-6.0, 3.1, 3.5, 1.3, 6.9, 0.2]; // plane x, sill, height, z from … to, bar
                s.sky = V(0.17, 0.19, 0.24);
            }
            "shelf" => {
                let y = 0.0;
                let all: [(&[(f32, f32)], f32, f32, f32, u32); 8] = [
                    (&[(0.30, 0.0), (0.36, 0.03), (0.40, 0.5), (0.42, 1.1), (0.43, 1.5), (0.44, 1.52)], 0.045, -5.1, 0.05, 11),
                    (&[(0.32, 0.0), (0.38, 0.04), (0.74, 0.42), (0.72, 0.86), (0.30, 1.2), (0.17, 1.45), (0.17, 1.95), (0.25, 2.12)], 0.04, -3.75, -0.1, 10),
                    (&[(0.28, 0.0), (0.33, 0.03), (0.56, 0.26), (0.68, 0.55), (0.72, 0.62)], 0.04, -2.2, 0.2, 12),
                    (&[(0.40, 0.0), (0.46, 0.03), (0.52, 0.7), (0.46, 1.3), (0.24, 1.72), (0.20, 2.3), (0.22, 2.62), (0.27, 2.8)], 0.045, -0.85, -0.15, 13),
                    (&[(0.30, 0.0), (0.38, 0.03), (0.60, 0.34), (0.60, 0.62), (0.42, 0.92), (0.32, 1.0), (0.34, 1.1)], 0.04, 0.5, 0.15, 14),
                    (&[(0.44, 0.0), (0.52, 0.03), (0.86, 0.55), (0.92, 1.05), (0.70, 1.6), (0.38, 1.86), (0.34, 2.0), (0.42, 2.12)], 0.05, 2.0, -0.15, 15),
                    (&[(0.22, 0.0), (0.27, 0.03), (0.30, 0.4), (0.33, 0.78), (0.34, 0.8)], 0.035, 3.4, 0.25, 10),
                    (&[(0.34, 0.0), (0.40, 0.03), (0.50, 0.9), (0.36, 1.7), (0.17, 2.1), (0.15, 2.5), (0.30, 2.72)], 0.04, 4.75, 0.0, 11),
                ];
                for (i, (p, w, x, z, m)) in all.iter().enumerate() { let mut q = pot(p, *w, V(*x, y, *z), *m); q.turn = i as f32 * 1.7; s.pots.push(q); }
                s.cam = Cam { eye: V(0.0, 1.75, 21.0), at: V(0.0, 1.38, 0.0), fov: 11.7, lens: 0.05, focus: 21.0, shift: (0.0, 0.0) };
                s.lights = vec![Light { dir: norm(V(-1.0, 0.42, 0.75)), spread: 0.035, e: V(2.15, 1.86, 1.48), window: false }, Light { dir: norm(V(0.5, 0.9, 1.0)), spread: 0.6, e: V(0.36, 0.38, 0.42), window: false }];
                s.sky = V(0.3, 0.33, 0.38);
            }
            "bowl" => {
                s.pots.push(pot(&[(0.45, 0.0), (0.55, 0.02), (1.05, 0.28), (1.45, 0.72), (1.62, 1.08), (1.65, 1.12)], 0.07, V(-0.15, 0.0, 0.1), 16));
                s.pots.push(pot(&[(0.30, 0.0), (0.36, 0.02), (0.62, 0.2), (0.80, 0.42), (0.82, 0.44)], 0.045, V(1.62, 0.0, -1.75), 10));
                s.cam = Cam { eye: V(0.5, 8.6, 5.4), at: V(0.05, 0.2, -0.25), fov: 31.5, lens: 0.10, focus: 9.4, shift: (0.0, 0.0) };
                s.lights = vec![Light { dir: norm(V(-1.0, 0.62, -0.55)), spread: 0.05, e: V(2.7, 2.35, 1.9), window: false }, Light { dir: norm(V(-0.6, 1.0, -0.9)), spread: 0.45, e: V(0.7, 0.74, 0.8), window: false }];
                s.sky = V(0.28, 0.3, 0.34);
            }
            "stack" => {
                let b: &[(f32, f32)] = &[(0.38, 0.0), (0.44, 0.02), (0.78, 0.22), (1.0, 0.5), (1.03, 0.54)];
                for i in 0..6 { let f = i as f32; let mut p = pot(b, 0.05, V([0.0, 0.05, -0.04, 0.03, -0.06, 0.04][i], f * 0.24, 0.0), [15, 10, 12, 14, 10, 13][i]); p.turn = f; s.pots.push(p); }
                s.cam = Cam { eye: V(0.0, 1.9, 10.0), at: V(0.0, 1.12, 0.0), fov: 20.0, lens: 0.05, focus: 9.4, shift: (0.0, 0.0) };
                s.lights = vec![Light { dir: norm(V(1.0, 0.55, 0.6)), spread: 0.02, e: V(3.1, 2.65, 2.05), window: false }, Light { dir: norm(V(-0.5, 0.8, 1.0)), spread: 0.6, e: V(0.35, 0.37, 0.42), window: false }];
                s.sky = V(0.2, 0.22, 0.27);
            }
            "cactus" => {
                s.pots.push(pot(&[(0.72, 0.0), (0.78, 0.03), (0.92, 0.6), (1.0, 1.02), (1.1, 1.06), (1.12, 1.3), (1.1, 1.34)], 0.09, V(0.0, 0.0, 0.0), 17));
                s.cam = Cam { eye: V(0.0, 2.9, 12.0), at: V(0.0, 1.66, 0.0), fov: 23.5, lens: 0.05, focus: 10.9, shift: (0.0, 0.0) };
                s.lights = vec![Light { dir: norm(V(-1.0, 0.62, 0.38)), spread: 0.09, e: V(3.6, 3.4, 3.1), window: false }, Light { dir: norm(V(1.0, 0.35, -0.55)), spread: 0.12, e: V(0.95, 1.0, 1.1), window: false }];
                s.sky = V(0.035, 0.038, 0.045);
            }
            "saguaro" => {
                s.cam = Cam { eye: V(0.0, 2.6, 22.0), at: V(0.0, 2.72, 0.0), fov: 16.6, lens: 0.0, focus: 20.0, shift: (0.0, 0.0) };
                s.lights = vec![Light { dir: norm(V(-1.0, 0.75, 0.75)), spread: 0.03, e: V(3.2, 2.9, 2.4), window: false }];
                s.sky = V(0.5, 0.55, 0.62);
            }
            "orange" => {
                s.cam = Cam { eye: V(0.0, 14.0, 0.001), at: V(0.0, 0.0, 0.0), fov: 9.4, lens: 0.0, focus: 14.0, shift: (0.0, 0.0) };
                s.lights = vec![Light { dir: norm(V(-0.7, 1.0, -0.6)), spread: 0.12, e: V(1.5, 1.45, 1.35), window: false }];
                s.sky = V(0.72, 0.74, 0.78);
            }
            _ => panic!("unknown scene"),
        }
        s
    }

    /// distance and material
    fn map(&self, p: V) -> (f32, u32) {
        let mut d = (1e9f32, 0u32);
        let mut put = |x: f32, m: u32| if x < d.0 { d = (x, m) };
        match self.name.as_str() {
            "saguaro" => put(p.1 + 0.4, 1),
            "orange" => put(p.1 + 0.3, 1),
            "cactus" => { put(p.1, 1); put(p.2 + 7.0, 2) }
            "bowl" => put(p.1, 3),
            "shelf" => { put(boxd(p - V(0.0, -0.2, 0.0), V(40.0, 0.2, 1.25), 0.02), 1); put(p.2 + 1.25, 2) }
            _ => { put(p.1, 1); let q = p.2 + 1.7; put(if q < 0.1 { q - 0.012 * fbm(V(p.0 * 1.3, p.1 * 1.3, 0.0), 3) } else { q - 0.012 }, 2) }
        }
        for o in &self.pots {
            let q = p - o.at;
            let far = hyp((hyp(q.0, q.2) - o.l.r).max(0.0), (q.1 - o.l.top).max(-q.1).max(0.0));
            if far > 0.25 { put(far - 0.02, o.mat); continue }
            let mut x = o.l.at(q);
            if x < 0.06 {
                // the hand of the potter: throwing rings and a slightly uneven wall
                let a = q.0.at2(q.2) + o.turn;
                let ring = ((q.1 * 34.0 + a * 0.6 + 1.5 * noise(V(q.1 * 3.0, o.turn, 0.0))).sn()) * 0.0035;
                let uneven = 0.012 * (noise(V(a.cs() * 1.4 + o.turn, q.1 * 1.6, a.sn() * 1.4)) - 0.5);
                x = (x - if o.mat == 17 { uneven * 0.3 } else { ring + uneven }) * 0.9;
            }
            put(x, o.mat);
        }
        match self.name.as_str() {
            "cactus" => {
                // the ball, slightly flattened, sits in the pot
                let c = V(0.0, 1.95, 0.0);
                let q = V(p.0 - c.0, (p.1 - c.1) / 0.93, p.2 - c.2);
                let r = len(q);
                if r > 1.95 { put(r - 1.75, 20) } else {
                    let th = (q.1 / r.max(1e-4)).max(-1.0).min(1.0).acs(); // 0 at the top
                    let ang = q.0.at2(q.2) + 0.16;
                    let deep = 0.2 * smooth(0.0, 0.55, th);
                    let across = hyp(q.0, q.2);
                    let (d0, side, along) = ribs(ang, across, th * 1.32, 13.0, across, deep, 0.27);
                    let _ = d0;
                    let k = ang * 13.0 / (2.0 * PI);
                    let cell = k - k.round();
                    let crest = (1.0 - { let x = (2.0 * cell).abs(); x * x.sqrt() }) * deep;
                    let body = 1.32 - 0.17 * (-(th * th) * 14.0).ex() - deep + crest;
                    put((r - body) * 0.62, 20);
                    if th > 0.1 && th < 2.2 {
                        // this tuft and the next one along the rib, whose spines reach over here
                        let row = ((th * 1.32 - along) / 0.135).round();
                        for (t, r0) in [(along, row), (along - 0.27f32.copysign(along), row + 2.0f32.copysign(along))] {
                            put(spines(V(side, t, r - body - 0.005), 0.2 * smooth(0.02, 0.5, th).max(0.45), h3(k.round() as i32 + 13, r0 as i32, 1)) * 0.75, 21);
                        }
                    }
                    if across < 0.24 && q.1 > 0.8 { put(len(V(q.0 * 1.0, (q.1 - 1.12) * 1.8, q.2)) - 0.17 - 0.03 * noise(q * 40.0), 22) }
                }
                if hyp(p.0, p.2) < 1.03 && p.1 < 1.35 && p.1 > 0.95 {
                    let g = 1.17 + 0.05 * fbm(p * 5.0, 3); // gravel
                    put((p.1 - g).max(hyp(p.0, p.2) - 1.0).max(1.05 - p.1) * 0.7, 23) }
            }
            "saguaro" => {
                let mut part = |across: f32, ang: (f32, f32), along: f32, end: f32, r: f32, n: f32| {
                    // `end`: how far beyond the round end
                    let rough = hyp(across, end.max(0.0)) - r;
                    if rough > 0.3 { put(rough - 0.12, 20); return }
                    let (d0, side, t) = ribs({ ang.0.at2(ang.1) }, hyp(across, end.max(0.0)), along, n, r, r * 0.2 * (1.0 - smooth(0.0, r, end.max(0.0)) * 0.7), 0.17);
                    if d0 < 0.3 { let v = spines(V(side, t, d0 - 0.002), 0.062, h3(n as i32, (along * 6.0) as i32, 4)); put(v * 0.7, 21) }
                    put(d0 * 0.7, 20);
                };
                let r = 0.62 + 0.05 * (p.1 * 1.1).sn();
                if p.1 > -0.5 { part(hyp(p.0, p.2), (p.0, p.2), p.1, p.1 - 5.0, r, 17.0) }
                for (sx, y0, reach, top, rr) in [(1.0f32, 1.7f32, 1.28f32, 4.1f32, 0.36f32), (-1.0, 2.35, 1.16, 3.75, 0.33)] {
                    let bend = 0.5f32;
                    let q = V(p.0 * sx, p.1 - y0, p.2);
                    // out of the trunk, round the corner, up
                    if q.0 < reach - bend { if q.0 > 0.3 { part(hyp(q.1, q.2), (q.1, q.2), q.0, 0.0, rr, 12.0) } }
                    else if q.1 < bend {
                        let c = V(q.0 - (reach - bend), q.1 - bend, 0.0);
                        let l = hyp(c.0, c.1);
                        part(hyp(l - bend, q.2), (bend - l, q.2), (c.0.at2(-c.1)) * bend + reach - bend, 0.0, rr, 12.0);
                    } else { part(hyp(q.0 - reach, q.2), (reach - q.0, q.2), q.1 + 0.8, q.1 + y0 - top, rr, 12.0) }
                }
            }
            "orange" if p.1 > 0.2 => put(p.1 - 0.08, 30),
            "orange" => {
                let (r, a) = (hyp(p.0, p.2), p.2.at2(p.0));
                let wob = 1.0 + 0.012 * (a * 3.0 + 1.0).sn() + 0.008 * (a * 5.0).sn();
                put(hyp((r / wob - 1.0).max(0.0), (p.1 + 0.12).abs() - 0.06).max(r / wob - 1.0) - 0.0, 30);
                // eleven segments with round corners, a little higher than the pith
                let k = (a + 0.1 + 0.06 * (a * 2.0).sn()) * 11.0 / (2.0 * PI);
                let c = (k - k.floor() - 0.5) * 2.0 * PI / 11.0;
                let (x, z) = (r * c.cs(), r * c.sn().abs());
                let t = (PI / 11.0f32).tan();
                let side = (z - x * t) * (PI / 11.0f32).cs() + 0.022;
                let e = 0.045;
                let (u, v) = ((side + e).max(0.0), (r - 0.875 * wob + e).max(0.0));
                let flat = hyp(u, v) - e + (side + e).max(r - 0.875 * wob + e).min(0.0);
                let bump = 0.024 * noise(V(r * 5.0, z.copysign(c) * 26.0 + k.floor() * 9.0, 2.0)) + 0.01 * noise(V(r * 14.0, z.copysign(c) * 60.0, 5.0));
                put(flat.max(p.1 - 0.005 - bump + 0.05 * smooth(-0.05, 0.0, flat)).max(-p.1 - 0.1) * 0.6, 31);
            }
            _ => {}
        }
        d
    }

    fn mat(&self, m: u32, p: V, n: V) -> Mat {
        let g = |c: u32, k: f32| hex(c) * k;
        let speck = |c: V, dark: V, amount: f32| { let s = noise(p * 62.0) * noise(p * 97.0 + V(3.0, 1.0, 7.0)); mixv(c, dark, sat((s - amount) * 9.0)) };
        match (self.name.as_str(), m) {
            ("vase", 1) => Mat { c: g(0xb4532f, 0.92 + 0.2 * fbm(p * 3.0, 4)), rough: 0.8, f0: 0.02 },
            ("vase", 2) => Mat { c: g(0xc9663d, 0.86 + 0.3 * fbm(p * 0.9, 5)), rough: 0.9, f0: 0.02 },
            ("shelf", 1) => Mat { c: g(0xe5dccb, 0.95 + 0.1 * fbm(p * 2.0, 3)), rough: 0.7, f0: 0.02 },
            ("shelf", 2) => Mat { c: g(0xd9ccb6, 0.92 + 0.16 * fbm(p * 0.8, 4)), rough: 0.9, f0: 0.02 },
            ("bowl", 3) => {
                // linen: a weave with uneven threads
                let q = V(p.0 * 0.92 + p.2 * 0.39, 0.0, p.2 * 0.92 - p.0 * 0.39);
                let t = 0.5 + 0.25 * (q.0 * 190.0 + 1.2 * noise(V(q.2 * 7.0, 1.0, q.0 * 2.0))).sn() + 0.25 * (q.2 * 190.0 + 1.2 * noise(V(q.0 * 7.0, 4.0, q.2 * 2.0))).sn();
                Mat { c: g(0x33424a, 0.62 + 0.6 * t * (0.7 + 0.6 * noise(V(q.0 * 2.0, 0.0, q.2 * 22.0)))), rough: 0.95, f0: 0.02 }
            }
            ("stack", 1) => Mat { c: g(0x5f7a72, 0.95), rough: 0.8, f0: 0.02 },
            ("stack", 2) => Mat { c: g(0x6d8a80, 0.9 + 0.2 * fbm(p * 0.9, 4)), rough: 0.9, f0: 0.02 },
            ("cactus", 1) => Mat { c: g(0x3a3a3e, 0.8 + 0.3 * fbm(p * 2.0, 4)), rough: 0.6, f0: 0.03 },
            ("cactus", 2) => Mat { c: g(0x2c2c31, 1.0), rough: 0.9, f0: 0.02 },
            (_, 10) => Mat { c: speck(hex(0xeee6d6), hex(0x5a4632), 0.50), rough: 0.42, f0: 0.035 },
            (_, 11) => Mat { c: speck(mixv(hex(0xa84b2c), hex(0xc8764c), fbm(p * 4.0, 3)), hex(0x3c1e14), 0.56), rough: 0.75, f0: 0.02 },
            (_, 12) => Mat { c: mixv(hex(0x22413f), hex(0x5d8a80), smooth(0.3, 0.75, fbm(V(p.0 * 2.5, p.1 * 1.2, p.2 * 2.5), 4))), rough: 0.2, f0: 0.05 },
            (_, 13) => Mat { c: mixv(hex(0x23201f), hex(0x4a3b33), sat(fbm(p * 5.0, 3) * 1.6 - 0.5)), rough: 0.38, f0: 0.045 },
            (_, 14) => Mat { c: speck(mixv(hex(0xd8a04a), hex(0xb9762a), fbm(p * 3.0, 3)), hex(0x4a2a10), 0.55), rough: 0.3, f0: 0.045 },
            (_, 15) => {
                // dipped: glaze above, bare clay below
                let y = (p.1 % 100.0) + 0.05 * noise(V(p.0 * 3.0, 0.0, p.2 * 3.0));
                if self.name == "shelf" && y < 0.72 { Mat { c: speck(hex(0xc39a73), hex(0x5a3c26), 0.5), rough: 0.85, f0: 0.02 } } else { Mat { c: speck(mixv(hex(0x7f98a3), hex(0xa9bcc0), fbm(p * 3.0, 3)), hex(0x3b4a52), 0.5), rough: 0.28, f0: 0.045 } }
            }
            (_, 16) => {
                // inside: a glaze that ran to the middle; outside bare
                let q = p - V(-0.15, 0.0, 0.1);
                let r = hyp(q.0, q.2) / 1.6;
                let a = q.0.at2(q.2);
                if n.1 < 0.12 && r > 0.4 && q.1 < 1.0 { return Mat { c: speck(hex(0xb98d68), hex(0x54371f), 0.5), rough: 0.85, f0: 0.02 } }
                let run = fbm(V(a.cs() * 3.4, r * 1.8, a.sn() * 3.4), 4);
                let fine = noise(V(a.cs() * 30.0, r * 7.0, a.sn() * 30.0));
                let t = r + (run - 0.45) * 0.55 + (fine - 0.5) * 0.10;
                let mut c = mixv(hex(0x12343b), hex(0x2f7f82), smooth(0.12, 0.45, t));
                c = mixv(c, hex(0xb9d3c4), smooth(0.45, 0.66, t) * 0.9);
                c = mixv(c, hex(0xe9dfc8), smooth(0.62, 0.8, t));
                c = mixv(c, hex(0x9a5a2c), smooth(0.93, 1.01, r + 0.03 * fine));
                Mat { c, rough: 0.12, f0: 0.05 }
            }
            (_, 17) => Mat { c: g(0xb8734f, 0.8 + 0.4 * fbm(p * 4.0, 4)), rough: 0.8, f0: 0.02 },
            (_, 20) => {
                let v = fbm(p * 7.0, 3);
                Mat { c: mixv(hex(0x3e6a3c), hex(0x86a562), sat(v * 1.3 - 0.15)), rough: 0.5, f0: 0.035 }
            }
            (_, 21) => Mat { c: hex(0xf0e2b8), rough: 0.6, f0: 0.03 },
            (_, 22) => Mat { c: hex(0xeee2c8) * (0.7 + 0.5 * noise(p * 60.0)), rough: 0.9, f0: 0.02 },
            (_, 23) => Mat { c: mixv(hex(0x9a8e80), hex(0xd8cdbb), noise(p * 24.0)), rough: 0.9, f0: 0.02 },
            (_, 30) => { let r = hyp(p.0, p.2); let q = noise(V(p.0 * 30.0, 0.0, p.2 * 30.0)) * 0.012; Mat { c: mixv(hex(0xfdeccb), hex(0xf58a10), smooth(0.945, 0.972, r + q)), rough: 0.5, f0: 0.03 } }
            (_, 31) => {
                let (r, a) = (hyp(p.0, p.2), p.2.at2(p.0));
                let k = (a + 0.1 + 0.06 * (a * 2.0).sn()) * 11.0 / (2.0 * PI);
                let c = (k - k.floor() - 0.5) * 2.0 * PI / 11.0;
                let z = r * c.sn();
                let f = noise(V(r * 5.0, z * 26.0 + k.floor() * 9.0, 2.0)) * 0.6 + noise(V(r * 11.0, z * 55.0 + k.floor() * 5.0, 3.0)) * 0.4;
                Mat { c: mixv(hex(0xf2690a), hex(0xffc04a), smooth(0.25, 0.85, f)), rough: 0.18, f0: 0.04 }
            }
            _ => Mat { c: hex(0xffffff) * 0.8, rough: 0.9, f0: 0.02 },
        }
    }

    fn normal(&self, p: V, t: f32, m: u32) -> V {
        let e = if (10..18).contains(&m) { 0.0045 } else { 0.0007f32.max(t * 0.00006) }; // turned shapes come from a table: look across its cells
        let k = [V(1.0, -1.0, -1.0), V(-1.0, -1.0, 1.0), V(-1.0, 1.0, -1.0), V(1.0, 1.0, 1.0)];
        let mut n = V(0.0, 0.0, 0.0);
        for q in k { n += q * self.map(p + q * e).0 }
        norm(n)
    }
    fn trace(&self, o: V, d: V, far: f32) -> Option<(f32, u32)> {
        let mut t = 0.0;
        for _ in 0..420 {
            let (x, m) = self.map(o + d * t);
            if x < 0.0004 + t * 0.00003 { return Some((t, m)) }
            t += x;
            if t > far { return None }
        }
        let (x, m) = self.map(o + d * t);
        if x < 0.002 { Some((t, m)) } else { None }
    }
    /// does the sun come through the window at this place?
    fn window(&self, p: V, d: V) -> bool {
        let w = &self.win;
        let t = (w[0] - p.0) / d.0;
        if t <= 0.0 { return true }
        let (y, z) = (p.1 + d.1 * t - w[1], p.2 + d.2 * t);
        if y < 0.0 || y > w[2] || z < w[3] || z > w[4] { return false }
        let (py, pz) = (w[2] / 2.0, (w[4] - w[3]) / 3.0);
        let bar = |v: f32, s: f32| { let c = v / s; (c - c.round()).abs() * s > w[5] / 2.0 || c.round() < 0.5 };
        bar(y, py) && bar(z - w[3], pz)
    }

    fn light(&self, o: V, d: V, r: &mut Rng, first: &mut (V, V, f32, f32)) -> V {
        let (mut o, mut d) = (o, d);
        let (mut sum, mut thr) = (V(0.0, 0.0, 0.0), V(1.0, 1.0, 1.0));
        for bounce in 0..5 {
            let hit = self.trace(o, d, 60.0);
            let Some((t, m)) = hit else { sum += thr * self.sky; break };
            let p = o + d * t;
            let n = self.normal(p, t, m);
            let n = if dot(n, d) > 0.0 { n - d * (2.0 * dot(n, d)) } else { n };
            let mt = self.mat(m, p, n);
            if bounce == 0 { *first = (n, mt.c, t, if m >= 10 { 1.0 } else { 0.0 }) }
            let q = p + n * if (10..18).contains(&m) { 0.008 } else { 0.003 };
            let v = -d;
            let nv = dot(n, v).max(1e-3);
            let a = (mt.rough * mt.rough).max(0.004);
            for l in &self.lights {
                let (u1, u2) = (r.f(), r.f() * 2.0 * PI);
                let (tx, ty) = basis(l.dir);
                let rad = u1.sqrt() * l.spread;
                let w = norm(l.dir + tx * (rad * u2.cs()) + ty * (rad * u2.sn()));
                let nl = dot(n, w);
                if nl <= 0.0 || (l.window && !self.window(q, w)) || self.trace(q, w, 40.0).is_some() { continue }
                let h = norm(w + v);
                let (nh, vh) = (dot(n, h), dot(v, h));
                let f = mt.f0 + (1.0 - mt.f0) * (1.0 - vh).max(0.0).powi(5);
                let den = nh * nh * (a * a - 1.0) + 1.0;
                let dd = a * a / (PI * den * den);
                let g = 0.5 / (nl * (nv * nv * (1.0 - a * a) + a * a).sqrt() + nv * (nl * nl * (1.0 - a * a) + a * a).sqrt()).max(1e-5);
                let c = mt.c * ((1.0 - f) * nl) + V(1.0, 1.0, 1.0) * ((f * dd * g * PI * nl).min(12.0));
                let mut e = thr * c * l.e;
                if bounce > 0 { let k = e.0.max(e.1).max(e.2); if k > 3.0 { e = e * (3.0 / k) } }
                sum += e;
            }
            let f = mt.f0 + (1.0 - mt.f0) * (1.0 - nv).powi(5) * (1.0 - mt.rough);
            let (tx, ty) = basis(n);
            let (u1, u2) = (r.f(), r.f() * 2.0 * PI);
            let ps = (f * 1.0).max(0.1);
            if r.f() < ps {
                let ct = ((1.0 - u1) / (1.0 + (a * a - 1.0) * u1)).sqrt();
                let st = (1.0 - ct * ct).max(0.0).sqrt();
                let h = norm(tx * (st * u2.cs()) + ty * (st * u2.sn()) + n * ct);
                d = d - h * (2.0 * dot(d, h));
                if dot(d, n) <= 0.0 { break }
                thr = thr * (f / ps);
            } else {
                let s = u1.sqrt();
                d = norm(tx * (s * u2.cs()) + ty * (s * u2.sn()) + n * (1.0 - u1).sqrt());
                thr = thr * mt.c * ((1.0 - f) / (1.0 - ps));
            }
            o = q;
            if bounce > 1 { let k = thr.0.max(thr.1).max(thr.2).min(0.95); if r.f() > k { break } thr = thr * (1.0 / k) }
        }
        sum
    }
}
fn basis(n: V) -> (V, V) { let t = norm(cross(if n.0.abs() > 0.8 { V(0.0, 1.0, 0.0) } else { V(1.0, 0.0, 0.0) }, n)); (t, cross(n, t)) }

/// linear light → 0…255: a soft shoulder, a little toe, sRGB
fn tone(c: V) -> [u8; 3] {
    let f = |x: f32| {
        let x = x.max(0.0);
        let y = if x < 0.55 { x } else { 0.55 + 0.45 * (1.0 - (-(x - 0.55) / 0.45).ex()) };
        let s = if y <= 0.0031308 { y * 12.92 } else { 1.055 * y.powf(1.0 / 2.4) - 0.055 };
        (sat(s) * 255.0 + 0.5) as u8
    };
    [f(c.0), f(c.1), f(c.2)]
}

type Aov = (V, V, f32, f32);
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (w, h, spp): (usize, usize, usize) = (a[2].parse().unwrap(), a[3].parse().unwrap(), a[4].parse().unwrap());
    let sc = Scene::new(&a[1]);
    let c = &sc.cam;
    let f = norm(c.at - c.eye);
    let right = if f.1 < -0.999 { V(1.0, 0.0, 0.0) } else { norm(cross(f, V(0.0, 1.0, 0.0))) };
    let up = cross(right, f);
    let k = (c.fov.to_radians() / 2.0).tan() * 2.0; // the angle belongs to the height
    let next = AtomicUsize::new(0);
    let mut img = vec![V(0.0, 0.0, 0.0); w * h];
    let mut aov: Vec<Aov> = vec![(V(0.0, 0.0, 0.0), V(0.0, 0.0, 0.0), 0.0, 0.0); w * h];
    let threads = std::env::var("THREADS").ok().and_then(|x| x.parse().ok()).unwrap_or(8);
    let (ip, ap) = (img.as_mut_ptr() as usize, aov.as_mut_ptr() as usize);
    std::thread::scope(|s| for _ in 0..threads { s.spawn(|| loop {
        let y = next.fetch_add(1, Ordering::Relaxed);
        if y >= h { break }
        let mut r = Rng((y as u64 + 1).wrapping_mul(0x9e3779b97f4a7c15));
        for x in 0..w {
            let mut good = 0.0f32;
            let (mut sum, mut av) = (V(0.0, 0.0, 0.0), (V(0.0, 0.0, 0.0), V(0.0, 0.0, 0.0), 0.0, 0.0));
            for i in 0..spp {
                let g = (spp as f32).sqrt().floor().max(1.0);
                let (jx, jy) = (((i as f32 % g) + r.f()) / g, (((i as f32 / g).floor() % g) + r.f()) / g);
                let px = ((x as f32 + jx) / w as f32 - 0.5 + c.shift.0) * k * w as f32 / h as f32;
                let py = (0.5 - (y as f32 + jy) / h as f32 + c.shift.1) * k;
                let dir = norm(f + right * px + up * py);
                let (lr, la) = (r.f().sqrt() * c.lens, r.f() * 2.0 * PI);
                let off = right * (lr * la.cs()) + up * (lr * la.sn());
                let focus = c.eye + dir * (c.focus / dot(dir, f));
                let mut one: Aov = (-dir, V(1.0, 1.0, 1.0), 60.0, 0.0);
                let l = sc.light(c.eye + off, norm(focus - c.eye - off), &mut r, &mut one);
                if !(l.0 + l.1 + l.2).is_finite() { continue }
                let l = V(l.0.min(8.0), l.1.min(8.0), l.2.min(8.0));
                good += 1.0;
                sum += l;
                av.0 += one.0; av.1 += one.1; av.2 += one.2; av.3 += one.3;
            }
            let q = 1.0 / good.max(1.0);
            unsafe {
                *(ip as *mut V).add(y * w + x) = sum * q;
                *(ap as *mut Aov).add(y * w + x) = (av.0 * q, av.1 * q, av.2 * q, av.3 * q);
            }
        }
    }); });

    // clean: filter the light without the color of the things, so that glazes and weaves stay sharp
    let floor = V(0.02, 0.02, 0.02);
    let div = |a: V, b: V| V(a.0 / b.0, a.1 / b.1, a.2 / b.2);
    let mut cur: Vec<V> = (0..w * h).map(|i| div(img[i], aov[i].1 + floor)).collect();
    drop(img);
    let passes = if spp >= 400 { 3 } else { 4 };
    for pass in 0..passes {
        let step = 1i32 << pass;
        let mut out = cur.clone();
        let op = out.as_mut_ptr() as usize;
        let next = AtomicUsize::new(0);
        let (cr, ar) = (&cur, &aov);
        let sigma = 2.2 / (spp as f32).sqrt() / (1 << pass) as f32;
        std::thread::scope(|s| for _ in 0..threads { s.spawn(|| loop {
            let y = next.fetch_add(1, Ordering::Relaxed);
            if y >= h { break }
            for x in 0..w {
                let i = y * w + x;
                let lum = |v: V| 0.3 * v.0 + 0.6 * v.1 + 0.1 * v.2;
                // brightness of the neighborhood, so that a single bright dot does not protect itself
                let mut m = 0.0; let mut mc = 0.0;
                for dy in -1..=1i32 { for dx in -1..=1i32 { let (xx, yy) = (x as i32 + dx, y as i32 + dy); if xx >= 0 && yy >= 0 && (xx as usize) < w && (yy as usize) < h { m += lum(cr[yy as usize * w + xx as usize]); mc += 1.0 } } }
                let l0 = m / mc;
                let (mut sum, mut ws) = (V(0.0, 0.0, 0.0), 0.0);
                for dy in -2..=2i32 { for dx in -2..=2i32 {
                    let (xx, yy) = (x as i32 + dx * step, y as i32 + dy * step);
                    if xx < 0 || yy < 0 || xx as usize >= w || yy as usize >= h { continue }
                    let j = yy as usize * w + xx as usize;
                    let b = [0.375, 0.25, 0.0625];
                    let nd = len(ar[i].0 - ar[j].0);
                    let zd = (ar[i].2 - ar[j].2).abs() / (0.02 * step as f32);
                    let ld = (lum(cr[j]) - l0).abs() / (sigma * (l0 + 0.05).sqrt() * 2.0 + 1e-4);
                    let ld = ld.min(4.0);
                    let g = b[dx.unsigned_abs() as usize] * b[dy.unsigned_abs() as usize] * (-nd * nd * 90.0 - zd * zd * 0.5 - ld * ld * 0.35).ex();
                    sum += cr[j] * g; ws += g;
                } }
                unsafe { *(op as *mut V).add(i) = sum * (1.0 / ws.max(1e-6)) }
            }
        }); });
        cur = out;
    }
    let mut o = format!("P6\n{w} {h}\n255\n").into_bytes();
    let mut m = format!("P5\n{w} {h}\n255\n").into_bytes();
    for i in 0..w * h {
        o.extend(tone(cur[i] * (aov[i].1 + floor) * sc.exposure));
        m.push((sat(aov[i].3) * 255.0 + 0.5) as u8);
    }
    let _ = sc.ground;
    std::fs::File::create(&a[5]).unwrap().write_all(&o).unwrap();
    std::fs::File::create(a[5].replace(".ppm", ".mask.pgm")).unwrap().write_all(&m).unwrap();
}
