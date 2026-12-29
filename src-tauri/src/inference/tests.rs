//! A stand-in for the engine: this test binary starts itself again and speaks the few parts of the server that are
//! used here. No real engine and no model is needed. `scripts/local-models.mjs --run` covers the real one.

use super::*;
use std::io::{Read, Write};

const ROLE: &str = "OPENFINI_TEST_ENGINE";
const HELPER: &str = "inference::tests::engine_role";

/// The stand-in. It gets the arguments of the catalog after `--`; roles change how it behaves.
#[test]
#[ignore = "started by the other tests"]
fn engine_role() {
    let Ok(role) = std::env::var(ROLE) else {
        return;
    };
    let args: Vec<String> = std::env::args().collect();
    let after = |n: &str| {
        args.iter()
            .position(|a| a == n)
            .map(|i| args[i + 1].clone())
            .unwrap_or_default()
    };
    let on_gpu = after("--device") != "none";
    if role == "gpu-breaks" && on_gpu {
        eprintln!("vk::Device: ErrorDeviceLost");
        std::process::exit(1);
    }
    if role == "memory" {
        eprintln!("ggml: failed to allocate buffer of size 1");
        std::process::exit(1);
    }
    let host = if role == "exposed" {
        "0.0.0.0"
    } else {
        "127.0.0.1"
    };
    assert_eq!(after("--host"), "127.0.0.1");
    let key = std::env::var("LLAMA_API_KEY").unwrap();
    assert!(
        !args.contains(&key),
        "the key must not be visible in the process list"
    );
    let l = TcpListener::bind((host, after("--port").parse::<u16>().unwrap())).unwrap();
    for s in l.incoming() {
        let mut s = s.unwrap();
        let mut raw = Vec::new();
        let mut b = [0u8; 4096];
        while !raw.windows(4).any(|w| w == b"\r\n\r\n") {
            let n = s.read(&mut b).unwrap();
            if n == 0 {
                break;
            }
            raw.extend_from_slice(&b[..n]);
        }
        let head = String::from_utf8_lossy(&raw).to_string();
        let reply = |status: &str, body: &str| {
            format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
        };
        if head.starts_with("GET /health") {
            let _ = s.write_all(reply("200 OK", "{}").as_bytes());
        } else if !head.contains(&format!("Bearer {key}")) {
            let _ = s.write_all(reply("401 Unauthorized", "{}").as_bytes());
        } else if role == "gpu-dies" && on_gpu {
            std::process::exit(3);
        } else if head.starts_with("POST /v1/audio/transcriptions") {
            let size = head.to_lowercase();
            let size = size.split("content-length: ").nth(1).unwrap_or("0");
            let size: usize = size.lines().next().unwrap().trim().parse().unwrap();
            // the start of the form can be in the same packet as the head
            let mut form =
                raw[raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4..].to_vec();
            while form.len() < size {
                let n = s.read(&mut b).unwrap();
                form.extend_from_slice(&b[..n]);
            }
            let text = String::from_utf8_lossy(&form);
            let lang = text.split("name=\"language\"\r\n\r\n").nth(1).unwrap();
            let at = form.windows(4).position(|w| w == b"RIFF").unwrap();
            let sound = u32::from_le_bytes(form[at + 4..at + 8].try_into().unwrap()) + 8;
            let said = format!("{} {} {sound}", &lang[..2], after("--mmproj"));
            let _ = s.write_all(reply("200 OK", &json!({ "text": said }).to_string()).as_bytes());
        } else if role == "slow" {
            thread::sleep(Duration::from_secs(20));
        } else {
            let on = if on_gpu { "gpu" } else { "cpu" };
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n");
            for part in [
                format!("data: {on}\n\n"),
                format!("data: {}\n\n", after("--alias")),
            ] {
                let _ = s.write_all(format!("{:x}\r\n{part}\r\n", part.len()).as_bytes());
                thread::sleep(Duration::from_millis(20));
            }
            let _ = s.write_all(b"0\r\n\r\n");
        }
        // take the rest of the request, else closing resets the connection
        let _ = s.shutdown(std::net::Shutdown::Write);
        let _ = s.set_read_timeout(Some(Duration::from_millis(100)));
        let _ = s.read(&mut b);
    }
}

pub(super) fn launch(role: &str, id: &str) -> Launch {
    let mut env: Vec<(OsString, OsString)> =
        std::env::vars_os().filter(|(k, _)| k != ROLE).collect();
    env.push((ROLE.into(), role.into()));
    Launch {
        title: "Test",
        args: &catalog().engine.args,
        sound: None,
        program: std::env::current_exe().unwrap(),
        lead: [HELPER, "--exact", "--ignored", "--nocapture", "--"]
            .map(String::from)
            .to_vec(),
        env,
        model: "model.gguf".into(),
        id: id.into(),
        context: 4096,
    }
}

/// Asks the stand-in; returns the text of the answer.
pub(super) fn ask(ai: &LocalAi, host: &Host, role: &str, id: &str, job: &str) -> NetResult<String> {
    let out = Mutex::new(Vec::new());
    ai.ask(
        host,
        id,
        false,
        Ask::chat("{}", job),
        || Ok(launch(role, id)),
        &|v| {
            if v["type"] == "chunk" {
                lock(&out).extend(crate::wire::b64_decode(v["data"].as_str().unwrap()).unwrap());
            }
        },
    )?;
    let v = lock(&out).clone();
    Ok(String::from_utf8(v).unwrap())
}

#[test]
fn starts_once_streams_and_switches_the_model() {
    let (ai, host) = (LocalAi::default(), Host::default());
    assert_eq!(
        ask(&ai, &host, "ok", "a", "").unwrap(),
        "data: gpu\n\ndata: a\n\n"
    );
    let first = ai.current().unwrap();
    ask(&ai, &host, "ok", "a", "").unwrap();
    assert_eq!(
        ai.current().unwrap().id,
        first.id,
        "the running engine is used again"
    );
    assert!(ask(&ai, &host, "ok", "b", "").unwrap().contains("data: b"));
    let second = ai.current().unwrap();
    assert!(!first.alive() && second.key != first.key);
    assert_eq!(host.list().len(), 1);
    // a wrong key gets nothing
    let (t, a) = target(second.port, "/v1/chat/completions");
    let code = Mutex::new(0);
    crate::ollama::exchange(
        &t,
        &[a],
        "POST",
        &[],
        b"{}",
        Duration::from_secs(5),
        "",
        &|v| {
            if v["type"] == "head" {
                *lock(&code) = v["status"].as_i64().unwrap();
            }
        },
    )
    .unwrap();
    assert_eq!(*lock(&code), 401);
    ai.stop(&host);
    assert!(!second.alive() && ai.current().is_none());
}

#[test]
fn falls_back_to_the_processor() {
    // it does not come up
    let (ai, host) = (LocalAi::default(), Host::default());
    assert!(ask(&ai, &host, "gpu-breaks", "a", "")
        .unwrap()
        .contains("cpu"));
    assert!(ai.processor(false), "remembered");
    ai.stop(&host);
    // it ends while it works
    let ai = LocalAi::default();
    assert!(ask(&ai, &host, "gpu-dies", "a", "")
        .unwrap()
        .contains("cpu"));
    assert!(ai.processor(false));
    ai.stop(&host);
}

#[test]
fn says_why_it_did_not_start() {
    let (ai, host) = (LocalAi::default(), Host::default());
    let e = ask(&ai, &host, "memory", "a", "").unwrap_err();
    assert_eq!(e.to_string(), "ENGINE_MEMORY");
    assert_eq!(reason("one\nbad file\n\n"), "ENGINE_START:bad file");
}

#[test]
fn cancel_and_busy() {
    let (ai, host) = (LocalAi::default(), Host::default());
    let (a2, h2) = (ai.clone(), host.clone());
    let t = thread::spawn(move || ask(&a2, &h2, "slow", "a", "inference-cancel").unwrap_err());
    let begun = Instant::now();
    while ai.current().is_none_or(|r| lock(&r.active).0 == 0) {
        assert!(begun.elapsed() < Duration::from_secs(20));
        thread::sleep(Duration::from_millis(20));
    }
    let e = ask(&ai, &host, "ok", "b", "").unwrap_err();
    assert_eq!(e.to_string(), "ENGINE_BUSY", "another model waits");
    netio::net_cancel("inference-cancel".into());
    assert_eq!(t.join().unwrap().to_string(), "CANCELLED");
    assert!(ai.current().is_some(), "a canceled answer keeps the engine");
    ai.stop(&host);
}

#[test]
fn an_idle_engine_stops_but_not_below_a_request() {
    let (ai, host) = (LocalAi::default(), Host::default());
    let busy = ai
        .ensure(&host, "a", false, "", || Ok(launch("ok", "a")))
        .ok()
        .unwrap();
    let run = Arc::clone(&busy.0);
    ai.watch(
        host.clone(),
        Arc::downgrade(&run),
        Duration::from_millis(100),
    );
    thread::sleep(Duration::from_millis(500));
    assert!(run.alive());
    drop(busy);
    let t = Instant::now();
    while run.alive() && t.elapsed() < Duration::from_secs(5) {
        thread::sleep(Duration::from_millis(20));
    }
    assert!(!run.alive());
}

#[test]
fn never_reachable_from_the_network() {
    let (ai, host) = (LocalAi::default(), Host::default());
    let run = match ai.ensure(&host, "a", true, "", || Ok(launch("exposed", "a"))) {
        Ok(b) => Arc::clone(&b.0),
        Err(_) => return, // stopped before it was ready
    };
    let t = Instant::now();
    while run.alive() && t.elapsed() < Duration::from_secs(10) {
        thread::sleep(Duration::from_millis(50));
    }
    assert!(!run.alive(), "the process host ends it");
}

#[test]
fn context_follows_the_memory() {
    let m = &catalog().models[1];
    let gb = |n: u64| n << 30;
    let need = context_for(m, gb(1)).unwrap_err();
    assert!(need > m.size);
    assert_eq!(context_for(m, need).unwrap(), MIN_CONTEXT);
    assert_eq!(context_for(m, gb(64)).unwrap(), MAX_CONTEXT);
    let coder = catalog()
        .models
        .iter()
        .find(|m| m.purpose == "code")
        .unwrap();
    let n = context_for(coder, gb(6)).unwrap();
    assert!(
        (MIN_CONTEXT..MAX_CONTEXT).contains(&n) && n.is_multiple_of(1024),
        "{n}"
    );
    // a card that holds the whole model counts, a smaller one does not
    let mut d = Device {
        memory_free: gb(5),
        gpus: vec![crate::device::Gpu {
            name: "Card".into(),
            memory: Some(gb(12)),
        }],
        ..Device::default()
    };
    assert!(memory_for(m, &d, false) > gb(10));
    assert_eq!(memory_for(m, &d, true), gb(5));
    d.gpus[0].memory = Some(gb(2));
    assert_eq!(memory_for(m, &d, false), gb(5));
}

#[test]
fn engine_builds() {
    let e = &catalog().engine;
    let pick = |os, arch, vulkan| {
        let d = Device {
            os,
            arch,
            vulkan,
            ..Device::default()
        };
        engine_for(e, &d).map(|f| f.variant.as_str())
    };
    assert_eq!(pick("windows", "x86_64", true), Some("vulkan"));
    assert_eq!(pick("windows", "aarch64", false), Some("cpu"));
    assert_eq!(pick("macos", "aarch64", false), Some("metal"));
    assert_eq!(pick("linux", "x86_64", true), Some("vulkan"));
    assert_eq!(pick("macos", "x86_64", false), None);
}

/// The real thing, for a person with an engine and a model at hand:
/// `OPENFINI_ENGINE=…/llama-server OPENFINI_MODEL=….gguf cargo test --lib real_engine -- --ignored --nocapture`
#[test]
#[ignore = "needs a llama.cpp server and a model"]
fn real_engine() {
    let path = |k: &str| PathBuf::from(std::env::var_os(k).unwrap_or_else(|| panic!("set {k}")));
    let (ai, host) = (LocalAi::default(), Host::default());
    let start = || {
        Ok(Launch {
            title: "Test",
            args: &catalog().engine.args,
            sound: None,
            program: path("OPENFINI_ENGINE"),
            lead: Vec::new(),
            env: environment(std::env::vars_os(), &Policy::default(), false, &[]),
            model: path("OPENFINI_MODEL"),
            id: "real".into(),
            context: MIN_CONTEXT,
        })
    };
    let body = r#"{"model":"real","stream":true,"max_tokens":32,"messages":[{"role":"user","content":"Name three colors."}]}"#;
    let out = Mutex::new(Vec::new());
    let begun = Instant::now();
    ai.ask(&host, "real", false, Ask::chat(body, ""), start, &|v| {
        if v["type"] == "chunk" {
            lock(&out).extend(crate::wire::b64_decode(v["data"].as_str().unwrap()).unwrap());
        }
    })
    .unwrap();
    let text = String::from_utf8(lock(&out).clone()).unwrap();
    assert!(
        text.contains("\"content\":") && text.contains("[DONE]"),
        "{text}"
    );
    let run = ai.current().unwrap();
    println!(
        "answered after {:?}, processor: {}",
        begun.elapsed(),
        run.processor
    );
    ai.stop(&host);
    assert!(!run.alive() && host.list().is_empty());
}
