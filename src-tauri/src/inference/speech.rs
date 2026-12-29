//! Speech recognition on this device (docs/local-models.md): the same engine program as for the chat, started a second
//! time with a small model of two files. Both can work at the same time.
//!
//! - The page sends one utterance as 16-bit sound (mono, 16,000 values per second) and gets its text. Port, key and the
//!   address of the engine stay here; sound and text are never logged or stored.
//! - Sound without speech never reaches the engine: the model invents a sentence for silence (`audible`).
//! - It always uses the processor, so it does not compete with the chat model for the graphics chip.
//! - The text is what a person said and nothing more. What it may do is decided by the page
//!   (app/src/vibe/voice-risk.js), with the same confirmations as for any other recognizer.

use super::*;
use crate::packs::SpeechModel;
use crate::wire::b64_decode;

const RATE: u32 = 16_000;
/// Longest utterance. The recorder of the page ends after 30 seconds.
const MAX_SECONDS: usize = 60;
/// 30 milliseconds, the length over which loudness is measured.
const FRAME: usize = 480;
/// Loudness of speech (root mean square of 16-bit values), half of what the recorder of the page asks for.
const LOUD: f64 = 197.0;
/// The shortest words last longer than this many loud frames.
const FRAMES: usize = 3;

/// The second engine, beside the one for the chat.
#[derive(Clone, Default)]
pub struct SpeechAi(pub(super) LocalAi);

pub(super) fn model(id: &str) -> Option<&'static SpeechModel> {
    catalog().speech.models.iter().find(|m| m.id == id)
}

pub(super) fn files(files: &Files, c: &Config, m: &SpeechModel) -> Vec<PathBuf> {
    m.files
        .iter()
        .map(|f| files.file(c, &f.file, f.size))
        .collect()
}

fn installed(f: &Files, c: &Config, m: &SpeechModel) -> bool {
    files(f, c, m)
        .iter()
        .zip(&m.files)
        .all(|(at, f)| packs::present(at, f.size))
}

/// Memory the chat model should leave for speech: nothing when speech is not set up or has its memory already.
pub(super) fn reserve(f: &Files, c: &Config, speech: &SpeechAi) -> u64 {
    if speech.0.current().is_some() {
        return 0;
    }
    let here = catalog()
        .speech
        .models
        .iter()
        .filter(|m| installed(f, c, m));
    here.map(|m| m.memory_bytes).max().unwrap_or(0)
}

pub(super) fn state_of(f: &Files, c: &Config, speech: &SpeechAi) -> Value {
    let models: Vec<Value> = catalog()
        .speech
        .models
        .iter()
        .map(|m| {
            let at = files(f, c, m);
            let mut v = serde_json::to_value(m).unwrap_or_default();
            v["size"] = m.size().into();
            v["installed"] = installed(f, c, m).into();
            v["partial"] = at
                .iter()
                .zip(&m.files)
                .map(|(p, f)| {
                    if packs::present(p, f.size) {
                        f.size
                    } else {
                        packs::partial(p)
                    }
                })
                .sum::<u64>()
                .into();
            v["busy"] = at.iter().any(|p| packs::busy(p)).into();
            v
        })
        .collect();
    json!({ "models": models, "running": speech.0.current().map(|r| r.model.clone()) })
}

/// True when some of the sound is loud enough to be speech. A constant offset of a cheap microphone does not count.
fn audible(sound: &[i16]) -> bool {
    let loud = |f: &&[i16; FRAME]| {
        let n = f.len() as f64;
        let mean = f.iter().map(|v| f64::from(*v)).sum::<f64>() / n;
        let power = f
            .iter()
            .map(|v| (f64::from(*v) - mean).powi(2))
            .sum::<f64>();
        (power / n).sqrt() >= LOUD
    };
    sound.as_chunks().0.iter().filter(loud).take(FRAMES).count() == FRAMES
}

fn samples(pcm: &str) -> NetResult<Vec<i16>> {
    let limit = RATE as usize * 2 * MAX_SECONDS;
    if pcm.len() > limit / 3 * 4 + 4 {
        return fail("This recording is too long.");
    }
    let bytes = b64_decode(pcm).map_err(NetError::Msg)?;
    if bytes.len() % 2 != 0 {
        return fail("This is not a recording.");
    }
    Ok(bytes
        .as_chunks()
        .0
        .iter()
        .map(|b| i16::from_le_bytes(*b))
        .collect())
}

/// The form the engine expects: the language, no chance in the answer, and the sound as a WAV file.
fn form(sound: &[i16], lang: &str, boundary: &str) -> Vec<u8> {
    let size = (sound.len() * 2) as u32;
    let mut out = Vec::with_capacity(size as usize + 600);
    for (k, v) in [
        ("language", lang),
        ("temperature", "0"),
        ("response_format", "json"),
    ] {
        out.extend(
            format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n")
                .bytes(),
        );
    }
    out.extend(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n").bytes());
    out.extend(b"RIFF");
    out.extend((36 + size).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes()); // plain values
    out.extend(1u16.to_le_bytes()); // one channel
    out.extend(RATE.to_le_bytes());
    out.extend((RATE * 2).to_le_bytes());
    out.extend(2u16.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend(size.to_le_bytes());
    out.extend(sound.iter().flat_map(|v| v.to_le_bytes()));
    out.extend(format!("\r\n--{boundary}--\r\n").bytes());
    out
}

/// The text of one utterance; empty when nobody spoke. No sound at all only starts the engine, so the first sentence
/// does not have to wait for it.
fn hear(
    speech: &SpeechAi,
    host: &Host,
    m: &SpeechModel,
    (sound, lang, job): (&[i16], &str, &str),
    launch: impl Fn() -> NetResult<Launch>,
) -> NetResult<String> {
    if !m.languages.iter().any(|l| l == lang) {
        return fail("This language is not available for speech on this device.");
    }
    if sound.is_empty() {
        speech.0.ensure(host, &m.id, true, job, launch)?;
        return Ok(String::new());
    }
    if !audible(sound) {
        return Ok(String::new());
    }
    let boundary = random_token();
    let answer = Mutex::new((0, Vec::new()));
    speech.0.ask(
        host,
        &m.id,
        true,
        Ask {
            path: "/v1/audio/transcriptions",
            kind: &format!("multipart/form-data; boundary={boundary}"),
            body: &form(sound, lang, &boundary),
            job,
        },
        launch,
        &|v| {
            let mut a = lock(&answer);
            match v["type"].as_str() {
                Some("head") => a.0 = v["status"].as_i64().unwrap_or(0),
                Some("chunk") => {
                    let data = v["data"].as_str().and_then(|d| b64_decode(d).ok());
                    a.1.extend(data.unwrap_or_default());
                }
                _ => {}
            }
        },
    )?;
    let (status, body) = answer.into_inner().unwrap_or_else(PoisonError::into_inner);
    let text = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|v| Some(v["text"].as_str()?.trim().to_string()));
    match text {
        Some(t) if status == 200 => Ok(t),
        _ => fail("SPEECH_FAILED"),
    }
}

/// Turns one utterance into text. `pcm` is base64 of 16-bit values (little endian, mono, 16,000 per second); without any
/// sound the engine is only made ready.
#[tauri::command]
pub async fn local_ai_hear(
    app: AppHandle,
    speech: State<'_, SpeechAi>,
    host: State<'_, Host>,
    model_id: String,
    lang: String,
    pcm: String,
    job: String,
) -> Result<String, String> {
    let (speech, host) = (speech.inner().clone(), host.inner().clone());
    netio::blocking(move || {
        let m =
            model(&model_id).ok_or(NetError::Msg("This model is not in the catalog.".into()))?;
        let f = Files::of(&app)?;
        let c = f.config();
        let launch = || {
            let e = &catalog().engine;
            let d = device();
            let build = engine_for(e, &d).ok_or(NetError::Msg("NO_ENGINE".into()))?;
            let program = f
                .server(e, build)
                .ok_or(NetError::Msg("NOT_INSTALLED".into()))?;
            if !installed(&f, &c, m) {
                return fail("NOT_INSTALLED");
            }
            if d.memory_free < m.memory_bytes {
                return fail(format!("LOW_MEMORY:{}:{}", m.memory_bytes, d.memory_free));
            }
            let mut at = files(&f, &c, m).into_iter();
            Ok(Launch {
                title: "Private speech",
                program,
                lead: Vec::new(),
                args: &catalog().speech.args,
                env: environment(std::env::vars_os(), &Policy::default(), false, &[]),
                model: at.next().unwrap_or_default(),
                sound: at.next(),
                id: m.id.clone(),
                context: m.context,
            })
        };
        hear(&speech, &host, m, (&samples(&pcm)?, &lang, &job), launch)
    })
    .await
}

#[cfg(test)]
#[path = "speech_tests.rs"]
mod tests;
