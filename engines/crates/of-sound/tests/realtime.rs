//! The audio callback takes and gives back no memory, whatever happens around it.
mod common;
use common::*;
use of_sound::Engine;
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Counting;
static CALLS: AtomicUsize = AtomicUsize::new(0);
// SAFETY: passes everything on to the system's allocator.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        CALLS.fetch_add(1, Ordering::Relaxed);
        unsafe { System.alloc(l) }
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        CALLS.fetch_add(1, Ordering::Relaxed);
        unsafe { System.dealloc(p, l) }
    }
}
#[global_allocator]
static COUNTING: Counting = Counting;

#[test]
fn playing_takes_no_memory() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/sound/model/fixtures/");
    let mut engines: Vec<Engine> = ["beat", "song", "audio", "speech"]
        .iter()
        .map(|n| Engine::load(&std::fs::read(format!("{dir}{n}.ofsp")).unwrap()).unwrap())
        .collect();
    // every effect, with curves, a loop and pads
    let mut s = Song::new();
    let i = s.node("i", DRUMS, &[]);
    let j = s.node("j", SYNTH, &[("mono", V::B(true)), ("glide", V::N(0.1))]);
    let mut last = i;
    for k in of_sound_dsp::effects::KINDS {
        let n = s.node(k.id, fx(k.id), &[("mix", V::N(0.5))]);
        s.connect(last, n);
        s.curve(false, n, k.params[k.main].id, &[(0, 0.0, 0), (9000, 1.0, 0)]);
        last = n;
    }
    let m = s.node("master", STRIP, &[]);
    s.connect(last, m);
    s.connect(j, m);
    s.notes = (0..60).map(|n| (if n % 2 == 0 { i } else { j }, n * 500, 700, 36 + (n % 30) as u16, 90)).collect();
    engines.push(s.engine());

    let mut sum = 0.0;
    let track = of_sound::plan::fnv(b"i");
    let before = CALLS.load(Ordering::Relaxed);
    for e in &mut engines {
        for (at, turn) in [(0, None), (100_000, Some((90_000, 100_300))), (500, None)] {
            e.start(at, turn);
            for n in 0..120 {
                if n == 40 {
                    let live = e.trigger(track, 38, 80);
                    e.release(live);
                }
                sum += e.process()[0][5];
            }
            sum += e.strips().map(|l| l.peak[0]).sum::<f32>() + e.loudness().short_term() as f32;
            while e.next_problem().is_some() {}
            if at == 100_000 {
                e.stop();
            }
        }
    }
    let after = CALLS.load(Ordering::Relaxed);
    assert_eq!(after, before, "{sum}");
}
