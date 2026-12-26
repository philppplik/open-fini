//! Controls of effects and voices: names, ranges and defaults. The app shows them from the catalog the engine prints
//! (`catalog` in the crate of-sound), so they are written down once.

#[derive(Clone, Copy, Debug)]
pub enum Kind {
    Range { min: f32, max: f32, unit: &'static str, log: bool },
    Choice(&'static [&'static str]),
    Toggle,
}

#[derive(Clone, Copy, Debug)]
pub struct Param {
    pub id: &'static str,
    /// Used when a song does not name the control. Some effects derive it from their main control instead.
    pub default: f32,
    pub kind: Kind,
}

pub const fn range(id: &'static str, min: f32, max: f32, default: f32, unit: &'static str) -> Param {
    Param { id, default, kind: Kind::Range { min, max, unit, log: false } }
}
pub const fn log(id: &'static str, min: f32, max: f32, default: f32, unit: &'static str) -> Param {
    Param { id, default, kind: Kind::Range { min, max, unit, log: true } }
}
pub const fn choice(id: &'static str, names: &'static [&'static str], default: usize) -> Param {
    Param { id, default: default as f32, kind: Kind::Choice(names) }
}
pub const fn toggle(id: &'static str, on: bool) -> Param {
    Param { id, default: if on { 1.0 } else { 0.0 }, kind: Kind::Toggle }
}

/// Most controls one effect or voice can have.
pub const MAX: usize = 32;

/// The values of one effect or voice, always inside their ranges.
#[derive(Clone, Copy, Debug)]
pub struct Values {
    defs: &'static [Param],
    v: [f32; MAX],
    given: u32,
}

impl Values {
    pub fn new(defs: &'static [Param]) -> Self {
        let mut v = [0.0; MAX];
        for (v, d) in v.iter_mut().zip(defs) {
            *v = d.default;
        }
        Values { defs, v, given: 0 }
    }

    pub fn index(&self, id: &str) -> Option<usize> {
        self.defs.iter().position(|d| d.id == id)
    }

    /// Sets a number; toggles and choices round it. Numbers that are none are ignored.
    pub fn set(&mut self, i: usize, value: f64) {
        let Some(def) = self.defs.get(i) else { return };
        if !value.is_finite() || i >= MAX {
            return;
        }
        self.v[i] = match def.kind {
            Kind::Range { min, max, .. } => value.clamp(min as f64, max as f64) as f32,
            Kind::Choice(names) => value.round().clamp(0.0, names.len() as f64 - 1.0) as f32,
            Kind::Toggle => {
                if value >= 0.5 {
                    1.0
                } else {
                    0.0
                }
            }
        };
        self.given |= 1 << i;
    }

    /// Sets a choice by name; an unknown name changes nothing.
    pub fn set_text(&mut self, i: usize, value: &str) {
        if let Some(Param { kind: Kind::Choice(names), .. }) = self.defs.get(i)
            && let Some(n) = names.iter().position(|x| *x == value)
        {
            self.set(i, n as f64);
        }
    }

    #[inline]
    pub fn get(&self, i: usize) -> f32 {
        self.v[i]
    }
    pub fn on(&self, i: usize) -> bool {
        self.v[i] >= 0.5
    }
    pub fn pick(&self, i: usize) -> usize {
        self.v[i] as usize
    }
    /// The value when the song names it, otherwise `other`.
    pub fn or(&self, i: usize, other: f32) -> f32 {
        if self.given & (1 << i) != 0 { self.v[i] } else { other }
    }
}

/// Numbers the controls of a module: `params! { MIX: range(…), … }` makes the constants and the list `PARAMS`.
macro_rules! params {
    ($($name:ident: $param:expr),* $(,)?) => {
        #[allow(clippy::upper_case_acronyms, non_camel_case_types, dead_code)]
        enum Number { $($name),* }
        $(pub const $name: usize = Number::$name as usize;)*
        pub static PARAMS: &[$crate::params::Param] = &[$($param),*];
    };
}
pub(crate) use params;
