//! The native engine gives the same bits as the WebAssembly module, which wrote tests/sound/engine/hashes.json.
mod common;
use of_sound::Engine;
use of_sound::plan::{Plan, fnv};

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/sound/engine/");

/// The same recordings as `noise` in tests/sound/engine/all.mjs.
fn noise(i: usize) -> f32 {
    (((i * 7919 % 2003) as f64 - 1000.0) / 4000.0 + (((i % 200) as f64 - 100.0) / 100.0) * 0.25) as f32
}

fn hash(channels: &[Vec<f32>; 2]) -> String {
    let (mut a, mut b) = (0x811c_9dc5u32, 1u32);
    for w in channels.iter().flatten().map(|x| x.to_bits()) {
        a = (a ^ w).wrapping_mul(0x0100_0193);
        b = b.rotate_left(5).wrapping_mul(0x9e37_79b1).wrapping_add(w);
    }
    format!("{a:08x}{b:08x}")
}

#[test]
fn native_and_webassembly_are_equal_bit_for_bit() {
    let list = std::fs::read_to_string(format!("{DIR}hashes.json")).unwrap();
    let mut cases = 0;
    for line in list.lines().filter(|l| l.contains(':')) {
        let mut words = line.split('"').skip(1).step_by(2);
        let (name, expected) = (words.next().unwrap(), words.next().unwrap());
        let bytes = std::fs::read(format!("{DIR}{name}.ofsp")).unwrap();
        let plan = Plan::read(&bytes).unwrap();
        let mut e = Engine::load(&bytes).unwrap();
        for s in &plan.sources {
            let sides = s.channels.min(2) as usize;
            for i in 0..of_sound::bank::Sound::chunk_count(s.frames) {
                let first = i * of_sound::bank::CHUNK;
                let n = of_sound::bank::CHUNK.min(s.frames as usize - first);
                let one: Vec<f32> = (first..first + n).map(noise).collect();
                e.put_chunk(fnv(s.id.as_bytes()), i, one.repeat(sides).into());
            }
        }
        let out = common::export(&mut e, 0, plan.length.min(240_000));
        assert_eq!(hash(&out), expected, "{name}");
        assert!(common::top(&out[0]) > 0.02, "{name}");
        cases += 1;
    }
    assert_eq!(cases, 5);
}
