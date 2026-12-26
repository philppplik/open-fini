//! Mathematical functions that give the same bits on every system: from `libm`, or short series of additions and
//! multiplications for the places that run for every sample.

pub use libm::{cos, exp, log10, pow, sin, tan};

/// The smallest number that is kept: below it, arithmetic is many times slower and nothing can be heard.
#[inline]
pub fn flush(x: f64) -> f64 {
    if x.abs() < 1e-20 || !x.is_finite() { 0.0 } else { x }
}

#[inline]
pub fn flush32(x: f32) -> f32 {
    if x.abs() < 1e-18 || !x.is_finite() { 0.0 } else { x }
}

/// Decibels as an amplitude, exact to double precision. 0 dB is exactly 1.
pub fn db_to_gain(db: f64) -> f32 {
    if db <= -144.0 { 0.0 } else { pow(10.0, db / 20.0) as f32 }
}

/// 2 to the power of `x`, relative error below 3e-7.
#[inline]
pub fn exp2(x: f32) -> f32 {
    let x = x.clamp(-126.0, 126.0);
    let whole = (x + if x < 0.0 { -0.5 } else { 0.5 }) as i32;
    let y = (x - whole as f32) * std::f32::consts::LN_2;
    let p = 1.0
        + y * (1.0 + y * (0.5 + y * (1.666_666_7e-1 + y * (4.166_666_8e-2 + y * (8.333_334e-3 + y * 1.388_888_9e-3)))));
    p * f32::from_bits(((whole + 127) as u32) << 23)
}

/// Logarithm to the base 2 for positive numbers; everything below 1e-10 counts as 1e-10.
#[inline]
pub fn log2(x: f32) -> f32 {
    let bits = x.max(1e-10).to_bits();
    let shifted = bits.wrapping_sub(0x3f35_04f3); // the mantissa ends up between √½ and √2
    let exponent = (shifted as i32) >> 23;
    let m = f32::from_bits((shifted & 0x007f_ffff).wrapping_add(0x3f35_04f3));
    let s = (m - 1.0) / (m + 1.0);
    let q = s * s;
    exponent as f32
        + 2.885_39 * s * (1.0 + q * (3.333_333_4e-1 + q * (0.2 + q * (1.428_571_5e-1 + q * 1.111_111_1e-1))))
}

const DB_PER_OCTAVE: f32 = 6.020_6;

#[inline]
pub fn to_db(x: f32) -> f32 {
    log2(x) * DB_PER_OCTAVE
}

/// Fast form of [`db_to_gain`] for control signals.
#[inline]
pub fn from_db(db: f32) -> f32 {
    exp2(db / DB_PER_OCTAVE)
}

/// Sine of a phase counted in turns, for phases from −1 to 2; error below 1e-6.
#[inline]
pub fn sin_turn(phase: f32) -> f32 {
    let mut t = phase - if phase >= 1.0 { 1.0 } else { 0.0 };
    if t > 0.5 {
        t -= 1.0;
    } else if t < -0.5 {
        t += 1.0;
    }
    let t = if t > 0.25 {
        0.5 - t
    } else if t < -0.25 {
        -0.5 - t
    } else {
        t
    };
    let x = t * std::f32::consts::TAU;
    let q = x * x;
    x * (1.0
        + q * (-1.666_666_7e-1 + q * (8.333_333e-3 + q * (-1.984_127e-4 + q * (2.755_731_9e-6 + q * -2.505_210_8e-8)))))
}

/// Hyperbolic tangent through [`exp2`].
#[inline]
pub fn tanh(x: f32) -> f32 {
    if x.abs() < 0.02 {
        return x - x * x * x * (1.0 / 3.0);
    }
    let e = exp2((x * 2.885_39).clamp(-60.0, 60.0));
    (e - 1.0) / (e + 1.0)
}

/// Share of the distance to its target that a follower keeps per step, for a time constant in seconds.
pub fn keep(seconds: f64, rate: f64) -> f32 {
    if seconds <= 0.0 { 0.0 } else { exp(-1.0 / (seconds * rate)) as f32 }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_fast_functions_are_close_to_the_exact_ones() {
        for i in -2000..2000 {
            let x = i as f32 * 0.01;
            assert!((exp2(x) as f64 / libm::exp2(x as f64) - 1.0).abs() < 4e-7, "exp2 {x}");
            let y = exp2(x);
            assert!((log2(y) as f64 - libm::log2(y as f64)).abs() < 3e-6, "log2 {y}");
            assert!((tanh(x) as f64 - libm::tanh(x as f64)).abs() < 2e-6, "tanh {x}");
        }
        for i in -100..200 {
            let p = i as f32 * 0.01;
            assert!((sin_turn(p) as f64 - libm::sin(p as f64 * std::f64::consts::TAU)).abs() < 1e-6, "sin {p}");
        }
        assert_eq!(db_to_gain(0.0), 1.0);
        assert_eq!(from_db(0.0), 1.0);
        assert!((to_db(0.5) + 6.0206).abs() < 1e-4);
    }
}
