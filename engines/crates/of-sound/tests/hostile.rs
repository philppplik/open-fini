//! Damaged and malicious plans: an error, never a crash and never endless memory.
mod common;
use common::*;
use of_sound::Engine;
use of_sound::plan::{Code, Plan};

fn fixtures() -> Vec<Vec<u8>> {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/sound/model/fixtures/");
    ["empty", "beat", "song", "audio", "speech"]
        .iter()
        .map(|n| std::fs::read(format!("{dir}{n}.ofsp")).unwrap())
        .collect()
}

#[test]
fn a_changed_byte_is_noticed() {
    for bytes in fixtures() {
        for at in (0..bytes.len()).step_by(bytes.len() / 97) {
            let mut b = bytes.clone();
            b[at] ^= 0x40;
            assert!(Plan::read(&b).is_err());
            assert!(Plan::read(&bytes[..at]).is_err());
        }
    }
}

#[test]
fn whatever_passes_the_checksum_cannot_crash() {
    let mut seed = 0x1234_5678_9abc_def1u64;
    let mut random = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let (mut read, mut refused) = (0, 0);
    let all = fixtures();
    for _ in 0..6000 {
        let mut b = all[random() as usize % all.len()].clone();
        for _ in 0..1 + random() % 4 {
            let at = 16 + random() as usize % (b.len() - 24);
            match random() % 4 {
                0 => b[at] = random() as u8,
                1 => b[at & !3..][..4].copy_from_slice(&u32::MAX.to_le_bytes()),
                2 => b[at & !7..][..8].copy_from_slice(&f64::NAN.to_le_bytes()),
                _ => b[at & !7..][..8].copy_from_slice(&((random() % 1000) as f64 * 1e6).to_le_bytes()),
            }
        }
        seal(&mut b);
        match Engine::load(&b) {
            Err(e) => {
                assert!(!e.message.is_empty());
                refused += 1;
            }
            Ok(mut e) => {
                read += 1;
                e.start((random() % 400_000) as i64, None);
                assert!(run(&mut e, 12).iter().all(|x| x.is_finite()));
                _ = e.patch(&all[0]);
                run(&mut e, 2);
            }
        }
    }
    assert!(read > 500 && refused > 500, "{read} {refused}");
}

#[test]
fn a_plan_cannot_ask_for_endless_memory() {
    // thousands of reverbs at the highest rate
    let mut s = Song::new();
    s.rate = 192_000;
    let mut last = s.node("in", SUM, &[]);
    for i in 0..19_000 {
        let n = s.node(&format!("f{i}"), fx("reverb"), &[]);
        s.connect(last, n);
        last = n;
    }
    assert_eq!(Engine::load(&s.bytes()).err().unwrap().code, Code::Limit);
    // a file that claims to be a day long is fine, thousands of them are not
    let mut s = Song::new();
    s.node("in", SUM, &[]);
    (0..100_000).for_each(|_| s.sources.push([0, 48000, 2, u32::MAX]));
    assert_eq!(Engine::load(&s.bytes()).err().unwrap().code, Code::Limit);
    // a way back in the graph
    let mut s = Song::new();
    let (a, b) = (s.node("a", SUM, &[]), s.node("b", SUM, &[]));
    s.connect(b, a);
    assert_eq!(Engine::load(&s.bytes()).err().unwrap().code, Code::Damaged);
}

#[test]
fn a_refused_patch_changes_nothing() {
    let all = fixtures();
    let (mut a, mut b) = (Engine::load(&all[2]).unwrap(), Engine::load(&all[2]).unwrap());
    a.start(0, None);
    b.start(0, None);
    for i in 0..200 {
        assert!(b.patch(&all[1][..99]).is_err());
        assert!(a.process() == b.process(), "{i}");
    }
}
