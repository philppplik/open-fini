//! Speech beside the chat, with the stand-in engine of `tests.rs`.

use super::super::tests::{ask, launch as stand_in};
use super::*;

fn nano() -> &'static SpeechModel {
    &catalog().speech.models[0]
}
fn launch(role: &str) -> Launch {
    Launch {
        args: &catalog().speech.args,
        sound: Some("sound.gguf".into()),
        ..stand_in(role, &nano().id)
    }
}
/// A tone of `ms` milliseconds between two pauses.
fn tone(ms: usize, height: f64) -> Vec<i16> {
    let quiet = vec![0i16; 4800];
    let wave = (0..ms * 16).map(|i| ((i as f64 * 0.2).sin() * height) as i16);
    [quiet.clone(), wave.collect(), quiet].concat()
}

#[test]
fn silence_never_reaches_the_engine() {
    assert!(!audible(&[]));
    assert!(!audible(&vec![0; 32_000]), "digital silence");
    assert!(!audible(&vec![3000; 32_000]), "a constant offset");
    assert!(!audible(&tone(500, 150.0)), "the noise of a quiet room");
    assert!(!audible(&tone(40, 9000.0)), "a click");
    assert!(audible(&tone(150, 3000.0)), "a short word");
    let (speech, host) = (SpeechAi::default(), Host::default());
    let r = hear(&speech, &host, nano(), (&[0; 16_000], "de", ""), || {
        panic!("the engine must not start")
    });
    assert_eq!(r.unwrap(), "");
}

#[test]
fn speech_and_chat_run_side_by_side() {
    let (chat, speech, host) = (LocalAi::default(), SpeechAi::default(), Host::default());
    ask(&chat, &host, "ok", "chat", "").unwrap();
    let first = chat.current().unwrap();
    hear(&speech, &host, nano(), (&[], "de", ""), || Ok(launch("ok"))).unwrap();
    let mine = speech
        .0
        .current()
        .expect("made ready before the first word");
    let text = hear(
        &speech,
        &host,
        nano(),
        (&tone(300, 5000.0), "de", ""),
        || panic!("it runs already"),
    );
    assert_eq!(text.unwrap(), "de sound.gguf 28844");
    assert!(first.alive() && mine.alive() && host.list().len() == 2);
    assert!(first.key != mine.key && first.port != mine.port && mine.processor);
    speech.0.stop(&host);
    assert!(first.alive() && !mine.alive(), "each ends for itself");
    chat.stop(&host);
}

#[test]
fn only_known_languages_and_recordings() {
    let (speech, host) = (SpeechAi::default(), Host::default());
    let no = || -> NetResult<Launch> { panic!("not started") };
    let sound = tone(300, 5000.0);
    assert!(hear(&speech, &host, nano(), (&sound, "de\r\nX: y", ""), no).is_err());
    assert!(samples("AA==").is_err(), "half a value");
    assert!(samples(&"A".repeat(3_000_000)).is_err(), "too long");
    assert_eq!(samples("AQD//w==").unwrap(), [1, -1]);
}

#[test]
fn the_chat_leaves_room_for_speech_when_it_can() {
    let m = &catalog().models[1];
    let need = context_for(m, 1).unwrap_err();
    let plenty = need + (4 << 30);
    assert_eq!(context_beside(m, plenty, 0), context_for(m, plenty));
    assert_eq!(context_beside(m, need, 900_000_000).unwrap(), MIN_CONTEXT);
    let small = need + m.kv_bytes_per_token * 8192;
    assert!(
        context_beside(m, small + 900_000_000, 900_000_000).unwrap()
            <= context_for(m, small).unwrap()
    );
}

/// The real thing with files at hand: `OPENFINI_ENGINE=…/llama-server OPENFINI_SPEECH=<folder with both files>
/// OPENFINI_WAV=<16 kHz mono WAV> cargo test --lib real_speech -- --ignored --nocapture`
#[test]
#[ignore = "needs a llama.cpp server, the speech model and a recording"]
fn real_speech() {
    let path = |k: &str| PathBuf::from(std::env::var_os(k).unwrap_or_else(|| panic!("set {k}")));
    let (speech, host) = (SpeechAi::default(), Host::default());
    let start = || {
        Ok(Launch {
            title: "Test",
            program: path("OPENFINI_ENGINE"),
            lead: Vec::new(),
            args: &catalog().speech.args,
            env: environment(std::env::vars_os(), &Policy::default(), false, &[]),
            model: path("OPENFINI_SPEECH").join(&nano().files[0].file),
            sound: Some(path("OPENFINI_SPEECH").join(&nano().files[1].file)),
            id: nano().id.clone(),
            context: nano().context,
        })
    };
    let wav = fs::read(path("OPENFINI_WAV")).unwrap();
    let sound: Vec<i16> = wav[44..]
        .as_chunks()
        .0
        .iter()
        .map(|b| i16::from_le_bytes(*b))
        .collect();
    let t = Instant::now();
    hear(&speech, &host, nano(), (&[], "de", ""), start).unwrap();
    println!("ready after {:?}", t.elapsed());
    for _ in 0..3 {
        let t = Instant::now();
        let text = hear(&speech, &host, nano(), (&sound, "de", ""), start).unwrap();
        println!("{:?}: {text}", t.elapsed());
        assert!(!text.is_empty());
    }
    speech.0.stop(&host);
}
