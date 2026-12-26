//! What the engine offers, as JSON: effects, drums and the controls of all of them. The app reads it
//! (`app/src/platform/sound/catalog.js`), so names and ranges are written down once, here.

use of_sound_dsp::effects;
use of_sound_dsp::params::{Kind, Param};
use of_sound_dsp::voices::{drums, synth};
use std::fmt::Write;

fn control(p: &Param) -> String {
    let mut s = format!("{{\"id\":\"{}\"", p.id);
    // the name of a number that f32 cannot hold exactly is its shortest form, 0.35 and not 0.3499999940395355
    let _ = match p.kind {
        Kind::Range { min, max, unit, log } => write!(
            s,
            ",\"type\":\"range\",\"min\":{min},\"max\":{max},\"default\":{},\"unit\":\"{unit}\",\"log\":{log}}}",
            p.default
        ),
        Kind::Choice(names) => {
            let list: Vec<String> = names.iter().map(|n| format!("\"{n}\"")).collect();
            write!(
                s,
                ",\"type\":\"choice\",\"options\":[{}],\"default\":\"{}\"}}",
                list.join(","),
                names[p.default as usize]
            )
        }
        Kind::Toggle => write!(s, ",\"type\":\"toggle\",\"default\":{}}}", p.default >= 0.5),
    };
    s
}

fn group(id: &str, main: usize, params: &[Param]) -> String {
    let list: Vec<String> = params.iter().map(control).collect();
    format!("{{\"id\":\"{id}\",\"main\":\"{}\",\"params\":[\n    {}\n  ]}}", params[main].id, list.join(",\n    "))
}

pub fn json() -> String {
    let fx: Vec<String> = effects::KINDS.iter().map(|k| group(k.id, k.main, k.params)).collect();
    let voices: Vec<String> = drums::names().map(|n| format!("\"{n}\"")).collect();
    format!(
        "{{\n\"effects\":[\n  {}\n],\n\"drumVoices\":[{}],\n\"drum\":{},\n\"synth\":{}\n}}\n",
        fx.join(",\n  "),
        voices.join(","),
        group("drum", drums::MAIN, drums::PARAMS),
        group("synth", synth::MAIN, synth::PARAMS)
    )
}
