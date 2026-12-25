use super::*;
use crate::{BLOCK, SILENCE, math, peak};
use std::f64::consts::TAU;

const RATE: f32 = 48000.0;

fn make(id: &str, params: &[(&str, f64)]) -> Box<dyn Effect> {
    let kind = find(id).unwrap();
    let mut v = Values::new(kind.params);
    for (name, value) in params {
        let i = v.index(name).unwrap_or_else(|| panic!("{id} has no {name}"));
        v.set(i, *value);
    }
    let mut e = kind.make(RATE);
    e.set(&v, 120.0);
    e.reset(Moment::START);
    e
}

/// Runs `f(sample number)` through an effect.
fn run(e: &mut dyn Effect, blocks: usize, f: impl Fn(usize) -> [f32; 2]) -> Vec<[f32; 2]> {
    let mut out = Vec::new();
    for b in 0..blocks {
        let mut io = SILENCE;
        for i in 0..BLOCK {
            [io[0][i], io[1][i]] = f(b * BLOCK + i);
        }
        e.process(&mut io, None);
        out.extend((0..BLOCK).map(|i| [io[0][i], io[1][i]]));
    }
    out
}
fn tone(hz: f64, gain: f64) -> impl Fn(usize) -> [f32; 2] {
    move |i| [(math::sin(TAU * hz * i as f64 / RATE as f64) * gain) as f32; 2]
}
/// Level of a steady part in dB (peak).
fn level(x: &[[f32; 2]]) -> f64 {
    20.0 * math::log10(x.iter().fold(0.0f32, |m, v| m.max(v[0].abs())) as f64)
}

#[test]
fn the_catalog_is_sound() {
    for k in KINDS {
        assert!(k.params.len() <= crate::params::MAX && k.main < k.params.len(), "{}", k.id);
        assert!((k.memory)(RATE) > 0);
        for (i, p) in k.params.iter().enumerate() {
            assert!(k.params[..i].iter().all(|q| q.id != p.id), "{} has {} twice", k.id, p.id);
            let mut v = Values::new(k.params);
            v.set(i, p.default as f64);
            assert_eq!(v.get(i), p.default, "{} {}: the default is out of range", k.id, p.id);
        }
    }
    assert_eq!(KINDS.len(), 10);
}

#[test]
fn every_effect_stays_finite_at_the_ends_of_every_control() {
    let mut noise = crate::osc::Noise::new(1);
    let input: Vec<f32> = (0..BLOCK * 60).map(|_| noise.next()).collect();
    for k in KINDS {
        for i in 0..k.params.len() {
            for extreme in [-1e9, 1e9] {
                let mut v = Values::new(k.params);
                let mut e = k.make(RATE);
                e.set(&v, 120.0);
                e.reset(Moment::START);
                for b in 0..60 {
                    if b == 5 {
                        v.set(i, extreme); // while it runs
                        e.set(&v, 20.0);
                    }
                    let mut io = SILENCE;
                    io[0].copy_from_slice(&input[b * BLOCK..(b + 1) * BLOCK]);
                    e.process(&mut io, None);
                    let top = io.iter().map(|x| peak(x)).try_fold(0.0f32, |a, b| Some(a.max(b?)));
                    assert!(top.is_some_and(|t| t < 40.0), "{} {} {extreme}: {top:?}", k.id, k.params[i].id);
                }
            }
        }
    }
}

#[test]
fn a_flat_equalizer_and_a_normal_width_change_nothing() {
    for id in ["eq", "width"] {
        let x = run(&mut *make(id, &[]), 20, tone(440.0, 0.5));
        assert!(x.iter().enumerate().all(|(i, v)| *v == tone(440.0, 0.5)(i)), "{id}");
    }
}

#[test]
fn equalizer_bands_have_their_gain() {
    for (params, hz, want) in [
        (&[("lowMid", 6.0), ("lowMidFreq", 400.0)][..], 400.0, 6.0),
        (&[("high", -6.0)], 18000.0, -6.0),
        (&[("lowCut", 100.0)], 100.0, -3.01),
    ] {
        let x = run(&mut *make("eq", params), 200, tone(hz, 0.25));
        assert!((level(&x[12800..]) + 12.04 - want).abs() < 0.1, "{params:?}: {}", level(&x[12800..]) + 12.04);
    }
}

#[test]
fn the_compressor_follows_its_curve_and_its_key() {
    let set =
        &[("threshold", -20.0), ("ratio", 4.0), ("knee", 0.0), ("makeup", 0.0), ("attack", 0.1), ("release", 2000.0)];
    let x = run(&mut *make("compressor", set), 400, tone(1000.0, 1.0));
    assert!((level(&x[40000..]) + 15.0).abs() < 0.2, "{}", level(&x[40000..]));
    let mut e = make("compressor", set);
    let loud = [[1.0; BLOCK]; 2];
    let mut io = [[0.1; BLOCK]; 2];
    for _ in 0..50 {
        io = [[0.1; BLOCK]; 2];
        e.process(&mut io, Some(&loud));
    }
    assert!((20.0 * math::log10(io[0][127] as f64) + 35.0).abs() < 0.1);
    assert!((e.reduction() + 15.0).abs() < 0.1);
}

#[test]
fn the_limiter_keeps_true_peaks_under_the_ceiling() {
    let mut noise = crate::osc::Noise::new(3);
    let jumpy: Vec<f32> = (0..BLOCK * 400).map(|i| noise.next() * if i / 3000 % 2 == 0 { 3.0 } else { 0.1 }).collect();
    let mut e = make("limiter", &[("ceiling", -1.0), ("gain", 6.0)]);
    let x = run(&mut *e, 400, |i| [jumpy[i], -jumpy[i]]);
    let mut meter = crate::loudness::Meter::new(RATE as f64);
    for c in x.as_chunks::<BLOCK>().0 {
        let block = [std::array::from_fn(|i| c[i][0]), std::array::from_fn(|i| c[i][1])];
        meter.process(&block, BLOCK);
    }
    let top = 20.0 * math::log10(meter.true_peak() as f64);
    assert!(top < -0.5, "{top}"); // white noise is the worst case: up to 0.5 dB between the values we look at
    // quiet sound only comes later
    let mut e = make("limiter", &[]);
    let late = e.latency();
    let x = run(&mut *e, 50, tone(500.0, 0.5));
    assert!((late..x.len()).all(|i| x[i] == tone(500.0, 0.5)(i - late)));
}

#[test]
fn the_gate_closes_and_opens() {
    let x = run(&mut *make("gate", &[("threshold", -30.0)]), 600, tone(1000.0, 0.003));
    assert!(level(&x[60000..]) < -105.0, "{}", level(&x[60000..]));
    let x = run(&mut *make("gate", &[("threshold", -30.0)]), 100, tone(1000.0, 0.5));
    assert!((level(&x[6000..]) + 6.02).abs() < 0.05);
}

#[test]
fn an_echo_stands_on_its_sample() {
    let hit = |i: usize| if i == 0 { [1.0, 0.0] } else { [0.0; 2] };
    let set = &[("mix", 1.0), ("time", 10.0), ("sync", 0.0), ("feedback", 0.5), ("tone", 18000.0)];
    let x = run(&mut *make("delay", set), 20, hit);
    assert_eq!(x.iter().position(|v| v[0].abs() > 0.5), Some(480));
    assert!(x[960][0] > 0.3 && x[960][1] == 0.0);
    // an eighth at 120 BPM
    let x = run(&mut *make("delay", &[("mix", 1.0), ("pingPong", 1.0)]), 300, hit);
    assert_eq!(x.iter().position(|v| v[0].abs() > 0.2), Some(12000));
    assert!(x[24000][1].abs() > 0.05 && x[24000][0].abs() < 1e-6);
}

#[test]
fn the_reverb_fades_in_its_decay_time() {
    let hit = |i: usize| if i < 64 { [1.0; 2] } else { [0.0; 2] };
    let set = &[("mix", 1.0), ("decay", 1.0), ("damp", 0.0), ("lowCut", 20.0)];
    let x = run(&mut *make("reverb", set), 600, hit);
    let energy = |from: usize| 10.0 * math::log10(x[from..from + 4800].iter().map(|v| (v[0] * v[0]) as f64).sum());
    let fall = energy(9600) - energy(9600 + 24000);
    assert!((fall - 30.0).abs() < 2.0, "{fall}");
}

#[test]
fn saturation_adds_overtones_without_mirror_tones() {
    let x = run(&mut *make("saturation", &[("drive", 0.6)]), 400, tone(9000.0, 0.5));
    let part = |hz: f64| {
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in x[3200..51200].iter().enumerate() {
            let w = TAU * hz * i as f64 / 48000.0;
            re += v[0] as f64 * math::cos(w);
            im += v[0] as f64 * math::sin(w);
        }
        20.0 * math::log10((re * re + im * im).sqrt() / 24000.0 + 1e-9)
    };
    // the third overtone (27 kHz) would fold back to 21 kHz
    assert!(part(9000.0) > -12.0 && part(21000.0) < -45.0, "{} {}", part(9000.0), part(21000.0));
}
