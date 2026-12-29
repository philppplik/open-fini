//! The engine for WebAssembly: a few functions with numbers and one buffer in each direction. One module instance is one
//! engine. The other side is `app/src/platform/sound/wasm.js`.
//!
//! This is the only place with `unsafe`: it turns numbers into memory that the caller filled. Every length is checked
//! against what was handed out here before.
#![allow(clippy::missing_safety_doc)]

use of_sound::plan::Error;
use of_sound::{BLOCK, Engine, SILENCE};
use std::cell::UnsafeCell;

/// Plans and chunks are smaller; more is a mistake or an attack.
const MAX_INPUT: usize = 512 << 20;

struct State {
    engine: Option<Engine>,
    /// Room the caller writes a plan or a chunk to.
    input: Vec<f64>,
    input_bytes: usize,
    message: String,
    out: [[f32; BLOCK]; 2],
    meters: Vec<f32>,
    problem: [u32; 2],
}

struct Global(UnsafeCell<State>);
// SAFETY: an instance of the module lives on one thread; it is built without threads and shared memory.
unsafe impl Sync for Global {}

static STATE: Global = Global(UnsafeCell::new(State {
    engine: None,
    input: Vec::new(),
    input_bytes: 0,
    message: String::new(),
    out: SILENCE,
    meters: Vec::new(),
    problem: [0; 2],
}));

fn with<T>(f: impl FnOnce(&mut State) -> T) -> T {
    // SAFETY: one thread (see `Global`), and no function here calls another that comes back to this one.
    f(unsafe { &mut *STATE.0.get() })
}

impl State {
    fn bytes(&self) -> &[u8] {
        // SAFETY: `input` holds at least `input_bytes` initialized bytes, and any bytes are valid `u8`.
        unsafe { std::slice::from_raw_parts(self.input.as_ptr().cast(), self.input_bytes) }
    }
    fn result(&mut self, result: Result<(), Error>) -> i32 {
        // room for the meters is taken here and not while playing
        let parts = self.engine.as_ref().map_or(0, Engine::size);
        self.meters.clear();
        self.meters.reserve(HEAD + 2 * parts);
        self.input = Vec::new();
        self.input_bytes = 0;
        match result {
            Ok(()) => 0,
            Err(e) => {
                self.message = e.message;
                e.code as i32
            }
        }
    }
}

const HEAD: usize = 8;

/// Room for `bytes` bytes of a plan or a chunk; 0 when it is too much.
#[unsafe(no_mangle)]
pub extern "C" fn of_input(bytes: usize) -> *mut f64 {
    with(|s| {
        if bytes > MAX_INPUT {
            return std::ptr::null_mut();
        }
        s.input = vec![0.0; bytes.div_ceil(8)];
        s.input_bytes = bytes;
        s.input.as_mut_ptr()
    })
}

/// Loads the plan that lies in the input. 0, or the code of the error with its text in [`of_message`].
#[unsafe(no_mangle)]
pub extern "C" fn of_load() -> i32 {
    with(|s| {
        let made = Engine::load(s.bytes());
        let result = made.map(|e| s.engine = Some(e));
        s.result(result)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn of_patch() -> i32 {
    with(|s| {
        let Some(mut e) = s.engine.take() else { return -1 };
        let result = e.patch(s.bytes());
        s.engine = Some(e);
        s.result(result)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn of_message() -> *const u8 {
    with(|s| s.message.as_ptr())
}
#[unsafe(no_mangle)]
pub extern "C" fn of_message_length() -> usize {
    with(|s| s.message.len())
}

/// Takes the chunk that lies in the input. 1 when a sound of the song wanted it.
#[unsafe(no_mangle)]
pub extern "C" fn of_put_chunk(source: u32, index: usize) -> i32 {
    with(|s| {
        let data = s.bytes().as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        s.input = Vec::new();
        s.input_bytes = 0;
        s.engine.as_mut().is_some_and(|e| e.put_chunk(source, index, data)) as i32
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn of_drop_chunk(source: u32, index: usize) {
    with(|s| s.engine.as_mut().and_then(|e| e.take_chunk(source, index)));
}

/// `from` and `to` are the loop; `to` = 0: none.
#[unsafe(no_mangle)]
pub extern "C" fn of_start(at: f64, from: f64, to: f64) {
    with(|s| {
        if let Some(e) = &mut s.engine {
            e.start(at as i64, (to > from).then_some((from as i64, to as i64)));
        }
    })
}
/// Another loop (`to` = 0: none) while the song goes on; `inside` = 1 moves a playhead that is outside into it.
#[unsafe(no_mangle)]
pub extern "C" fn of_loop(from: f64, to: f64, inside: u32) {
    with(|s| {
        if let Some(e) = &mut s.engine {
            e.set_loop((to > from).then_some((from as i64, to as i64)), inside == 1);
        }
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn of_stop() {
    with(|s| s.engine.iter_mut().for_each(Engine::stop))
}
/// Silence, as after loading: for exports that must begin fresh.
#[unsafe(no_mangle)]
pub extern "C" fn of_reset() {
    with(|s| {
        if let Some(e) = &mut s.engine {
            e.stop();
            e.reset();
        }
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn of_position() -> f64 {
    with(|s| s.engine.as_ref().map_or(0.0, |e| e.position() as f64))
}
#[unsafe(no_mangle)]
pub extern "C" fn of_latency() -> usize {
    with(|s| s.engine.as_ref().map_or(0, Engine::latency))
}
#[unsafe(no_mangle)]
pub extern "C" fn of_trigger(track: u32, note: u32, velocity: u32) -> u32 {
    with(|s| s.engine.as_mut().map_or(0, |e| e.trigger(track, note.min(127) as u8, velocity.min(127) as u8)))
}
#[unsafe(no_mangle)]
pub extern "C" fn of_release(live: u32) {
    with(|s| s.engine.iter_mut().for_each(|e| e.release(live)))
}

/// Computes 128 frames and returns where they lie: the left ones, then the right ones.
#[unsafe(no_mangle)]
pub extern "C" fn of_process() -> *const f32 {
    with(|s| {
        s.out = s.engine.as_mut().map_or(SILENCE, |e| *e.process());
        s.out.as_ptr().cast()
    })
}

/// Meters, peaks as amplitudes: number of strips, number of effects, momentary, short-term and integrated loudness
/// (LUFS), true peak, correlation, 0; then left and right peak of every strip; then the reduction of every effect.
#[unsafe(no_mangle)]
pub extern "C" fn of_meters() -> *const f32 {
    with(|s| {
        s.meters.clear();
        let Some(e) = &mut s.engine else { return std::ptr::null() };
        s.meters.extend([0.0; HEAD]);
        e.strips().for_each(|l| s.meters.extend(l.peak));
        let strips = (s.meters.len() - HEAD) / 2;
        s.meters.extend(e.reductions());
        let m = e.loudness();
        let effects = s.meters.len() - HEAD - 2 * strips;
        s.meters[..HEAD].copy_from_slice(&[
            strips as f32,
            effects as f32,
            m.momentary() as f32,
            m.short_term() as f32,
            m.integrated() as f32,
            m.true_peak(),
            m.correlation(),
            0.0,
        ]);
        s.meters.as_ptr()
    })
}

/// The next thing that went wrong: its number and the place of the part in the plan. 0: nothing.
#[unsafe(no_mangle)]
pub extern "C" fn of_problem() -> *const u32 {
    with(|s| match s.engine.as_mut().and_then(Engine::next_problem) {
        None => std::ptr::null(),
        Some((what, node)) => {
            s.problem = [what as u32, node];
            s.problem.as_ptr()
        }
    })
}
