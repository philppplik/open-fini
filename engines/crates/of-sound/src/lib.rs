//! OpenFini's sound engine (docs/adr/0044-sound-engine.md): plays and renders a sound plan.
//!
//! ```text
//! let mut engine = Engine::load(&plan_bytes)?;     // OFSP, app/src/engine/sound/plan-bin.js
//! engine.start(0, None);
//! loop { let [left, right] = engine.process(); }   // 128 frames each
//! ```
//!
//! One crate for the browser (engines/wasm/of-sound-wasm), the desktop app and the command line. It knows no document,
//! no file and no device.
#![forbid(unsafe_code)]

pub mod bank;
pub mod catalog;
pub mod curve;
pub mod engine;
pub mod instrument;
pub mod plan;
pub mod player;

pub use engine::{Engine, Problem};
pub use of_sound_dsp::{BLOCK, Block, SILENCE};

/// Renders frames `from` to `to` of the song: what `play` would sound like, without the delay of the effects.
/// `block` is called with each finished piece, left and right.
pub fn render(engine: &mut Engine, from: i64, to: i64, mut block: impl FnMut(&[f32], &[f32])) {
    engine.stop();
    engine.reset();
    engine.start(from, None);
    let mut skip = engine.latency();
    let mut left = (to - from).max(0) as usize;
    while left > 0 {
        let [l, r] = engine.process();
        if skip >= BLOCK {
            skip -= BLOCK;
            continue;
        }
        let n = (BLOCK - skip).min(left);
        block(&l[skip..skip + n], &r[skip..skip + n]);
        left -= n;
        skip = 0;
    }
}
