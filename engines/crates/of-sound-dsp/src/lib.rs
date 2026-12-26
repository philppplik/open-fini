//! Signal processing of OpenFini's sound engine (docs/adr/0044-sound-engine.md): no input or output, no `unsafe`, no
//! dependency but `libm`. Everything allocates when it is made and never afterwards.
//!
//! Files that begin with "Ported from" contain code of the ArtCraft projects FilmCraft and LoopCraft under the MIT
//! license; the full notice is in THIRD_PARTY_NOTICES.md.
#![forbid(unsafe_code)]

pub mod effects;
pub mod filter;
pub mod gain;
pub mod loudness;
pub mod math;
pub mod osc;
pub mod oversample;
pub mod params;
pub mod voices;

/// Frames the engine computes at once, whatever the device asks for.
pub const BLOCK: usize = 128;

/// One block of stereo sound.
pub type Block = [[f32; BLOCK]; 2];
pub const SILENCE: Block = [[0.0; BLOCK]; 2];

/// The highest absolute value of a block, or `None` when a sample is not a number or infinite. Compared as whole
/// numbers, which orders absolute values like the floats they are and lets the compiler use vectors.
pub fn peak(x: &[f32]) -> Option<f32> {
    let top = x.iter().fold(0u32, |m, v| m.max(v.to_bits() & 0x7fff_ffff));
    (top < 0x7f80_0000).then(|| f32::from_bits(top))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peak_finds_the_loudest_sample_and_bad_numbers() {
        assert_eq!(peak(&[0.1, -0.5, 0.25]), Some(0.5));
        assert_eq!(peak(&[0.1, f32::NAN]), None);
        assert_eq!(peak(&[f32::NEG_INFINITY]), None);
        assert_eq!(peak(&[]), Some(0.0));
    }
}
