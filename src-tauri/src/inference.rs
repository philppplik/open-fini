//! "Private AI on this device" (docs/local-models.md, ADR 0042): runs a downloaded model with the llama.cpp server and
//! answers the assistant's requests with it.
//!
//! - The engine runs under the process host (`proc.rs`): it ends with the app and is stopped at once if it ever listens
//!   on an address other computers can reach. It gets the reduced environment of every program.
//! - It listens on 127.0.0.1 with a new port and a new random key per start. Both stay in this process: the page sends
//!   the body of a request and gets the answer, never the key or the port.
//! - It starts with the first request, stops after ten idle minutes, and falls back to the processor when it does not
//!   come up (or ends by itself) on the graphics chip.
//! - Speech recognition has an engine of its own beside the chat (`inference/speech.rs`), with the same protection.
//! - Requests and answers are never logged. The last lines of the engine's own messages are kept in memory to explain
//!   why it did not start.

use std::ffi::OsString;
use std::fs;
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::device::{device, free_space, Device};
use crate::netio::{self, check_cancel, NetError, NetResult};
use crate::packs::{self, catalog, Engine, EngineFile, Hosts, Item, Model};
use crate::preview_server::random_token;
use crate::proc::{Event, Host, Meta, Origin, Output, Reason, Sink, Spec};
use crate::proc_policy::{environment, Policy};
use crate::webfetch::Target;

const IDLE_LIMIT: Duration = Duration::from_secs(10 * 60);
/// A large model on a slow drive takes its time.
const START_LIMIT: Duration = Duration::from_secs(5 * 60);
/// After this the graphics chip is given up and the processor takes over. The first start prepares it, 39 s were seen.
const GRAPHICS_LIMIT: Duration = Duration::from_secs(2 * 60);
/// Below this the instructions and tools of the assistant leave no room for a conversation.
const MIN_CONTEXT: u64 = 8192;
const MAX_CONTEXT: u64 = 32768;
/// Working memory of the engine besides the model and the conversation. A safety margin of ours, not a measured value.
const MARGIN: u64 = 600 << 20;
const FOLDER_NAME: &str = "OpenFini models";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}
fn fail<T>(code: impl Into<String>) -> NetResult<T> {
    Err(NetError::Msg(code.into()))
}

// ------------------------------------------------------------------ settings and files

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Config {
    /// Where new downloads go; None is the app's own folder.
    folder: Option<PathBuf>,
    /// Folders chosen earlier: models there are still found.
    earlier: Vec<PathBuf>,
    /// Use the graphics chip; None lets OpenFini decide (`Device::fast_graphics`).
    graphics: Option<bool>,
    /// OpenFini switched to the processor because the engine failed on the graphics chip.
    failed: bool,
}

impl Config {
    fn processor(&self, d: &Device) -> bool {
        self.failed || !self.graphics.unwrap_or_else(|| d.fast_graphics())
    }
}

struct Files {
    base: PathBuf,
}

impl Files {
    fn of(app: &AppHandle) -> NetResult<Self> {
        let base = app
            .path()
            .app_local_data_dir()
            .map_err(|e| NetError::Msg(e.to_string()))?;
        Ok(Files {
            // `native` is closed to the page (capabilities/default.json), so it cannot replace the engine
            base: base.join("native").join("local-ai"),
        })
    }
    fn config(&self) -> Config {
        fs::read(self.base.join("config.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }
    fn save(&self, c: &Config) -> NetResult<()> {
        let write = || -> std::io::Result<()> {
            fs::create_dir_all(&self.base)?;
            fs::write(self.base.join("config.json"), serde_json::to_vec(c)?)
        };
        write().map_err(|e| NetError::Msg(format!("The settings could not be saved: {e}")))
    }
    fn folder(&self, c: &Config) -> PathBuf {
        c.folder.clone().unwrap_or_else(|| self.base.join("models"))
    }
    /// Where a model is, else where it would be downloaded to (or its unfinished part is).
    fn model(&self, c: &Config, m: &Model) -> PathBuf {
        self.file(c, &m.file, m.size)
    }
    fn file(&self, c: &Config, name: &str, size: u64) -> PathBuf {
        let all: Vec<PathBuf> = [self.folder(c), self.base.join("models")]
            .into_iter()
            .chain(c.earlier.iter().cloned())
            .map(|d| d.join(name))
            .collect();
        all.iter()
            .find(|p| packs::present(p, size))
            .or_else(|| all.iter().find(|p| packs::partial(p) > 0))
            .unwrap_or(&all[0])
            .clone()
    }
    fn engine_dir(&self, e: &Engine, f: &EngineFile) -> PathBuf {
        self.base
            .join("engine")
            .join(format!("{}-{}", e.version, f.variant))
    }
    fn server(&self, e: &Engine, f: &EngineFile) -> Option<PathBuf> {
        let name = if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        };
        packs::find(&self.engine_dir(e, f), name)
    }
}

/// The engine build for this computer; None when llama.cpp offers none (Macs with an Intel processor).
fn engine_for<'a>(e: &'a Engine, d: &Device) -> Option<&'a EngineFile> {
    let mine = || e.files.iter().filter(|f| f.os == d.os && f.arch == d.arch);
    mine()
        .find(|f| f.variant == "metal" || (f.variant == "vulkan" && d.vulkan))
        .or_else(|| mine().find(|f| f.variant == "cpu"))
}

/// Tokens the engine may keep in mind with `free` bytes of memory; Err holds the bytes the smallest useful size needs.
fn context_for(m: &Model, free: u64) -> Result<u64, u64> {
    let fixed = m.size + m.kv_fixed_bytes + MARGIN;
    let need = fixed + m.kv_bytes_per_token * MIN_CONTEXT;
    if free < need {
        return Err(need);
    }
    let n = (free - fixed) / m.kv_bytes_per_token;
    Ok(n.min(MAX_CONTEXT).min(m.context_max) / 1024 * 1024)
}

/// The same, but leaves room for speech recognition when enough remains for a useful conversation.
fn context_beside(m: &Model, free: u64, reserve: u64) -> Result<u64, u64> {
    context_for(m, free.saturating_sub(reserve)).or_else(|_| context_for(m, free))
}

/// Memory the model can use: that of the graphics card when the whole model fits there, else the free main memory.
fn memory_for(m: &Model, d: &Device, processor: bool) -> u64 {
    let card = d
        .gpus
        .iter()
        .filter_map(|g| g.memory)
        .max()
        .map_or(0, |n| n / 10 * 9);
    if !processor && context_for(m, card).is_ok() {
        card.max(d.memory_free)
    } else {
        d.memory_free
    }
}

// ------------------------------------------------------------------ the running engine

const RUNNING: u8 = 0;
const STOPPED: u8 = 1;
const CRASHED: u8 = 2;

struct Run {
    id: u64,
    port: u16,
    key: String,
    model: String,
    context: u64,
    processor: bool,
    status: Arc<AtomicU8>,
    tail: Arc<Mutex<String>>,
    /// Requests that are being answered, and when the last one ended.
    active: Mutex<(usize, Instant)>,
}

impl Run {
    fn alive(&self) -> bool {
        self.status.load(Ordering::SeqCst) == RUNNING
    }
}

/// What to start. Tests put a stand-in here.
struct Launch {
    title: &'static str,
    program: PathBuf,
    /// Arguments before those of the catalog (tests only).
    lead: Vec<String>,
    /// Arguments with places for the values below.
    args: &'static [String],
    env: Vec<(OsString, OsString)>,
    model: PathBuf,
    /// The sound part of a speech model.
    sound: Option<PathBuf>,
    id: String,
    context: u64,
}

/// One request to the engine.
#[derive(Clone, Copy)]
struct Ask<'a> {
    path: &'a str,
    kind: &'a str,
    body: &'a [u8],
    job: &'a str,
}
impl<'a> Ask<'a> {
    fn chat(body: &'a str, job: &'a str) -> Self {
        Ask {
            path: "/v1/chat/completions",
            kind: "application/json",
            body: body.as_bytes(),
            job,
        }
    }
}

#[derive(Default)]
struct Inner {
    run: Mutex<Option<Arc<Run>>>,
    /// Held while the engine starts, so two chats do not start it twice.
    starting: Mutex<()>,
    /// The graphics chip failed since the app started.
    gpu_failed: AtomicBool,
}

#[derive(Clone, Default)]
pub struct LocalAi(Arc<Inner>);

/// Counts a request, so the engine is not stopped below it.
struct Busy(Arc<Run>);
impl Busy {
    fn new(r: Arc<Run>) -> Self {
        lock(&r.active).0 += 1;
        Busy(r)
    }
}
impl Drop for Busy {
    fn drop(&mut self) {
        let mut a = lock(&self.0.active);
        *a = (a.0.saturating_sub(1), Instant::now());
    }
}

fn arguments(e: &Engine, l: &Launch, port: u16, processor: bool) -> Vec<String> {
    let mut v = l.lead.clone();
    v.extend(l.args.iter().map(|a| {
        match a.as_str() {
            "{model}" => l.model.to_string_lossy().into_owned(),
            "{sound}" => {
                let at = l.sound.as_deref().unwrap_or(Path::new(""));
                at.to_string_lossy().into_owned()
            }
            "{id}" => l.id.clone(),
            "{threads}" => thread::available_parallelism()
                .map_or(4, |n| n.get().min(4))
                .to_string(),
            "{port}" => port.to_string(),
            "{ctx}" => l.context.to_string(),
            _ => a.clone(),
        }
    }));
    if processor {
        v.extend(e.cpu_args.iter().cloned());
    }
    v
}

fn free_port() -> NetResult<u16> {
    Ok(TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?
        .local_addr()?
        .port())
}

fn target(port: u16, path: &str) -> (Target, SocketAddr) {
    let t = Target {
        tls: false,
        host: "127.0.0.1".into(),
        port,
        path: path.into(),
    };
    (t, SocketAddr::from((Ipv4Addr::LOCALHOST, port)))
}

/// True when the engine has loaded the model and answers.
fn healthy(port: u16) -> bool {
    let (t, a) = target(port, "/health");
    let ok = AtomicBool::new(false);
    let r = crate::ollama::exchange(
        &t,
        &[a],
        "GET",
        &[],
        b"",
        Duration::from_secs(5),
        "",
        &|v: Value| {
            if v["type"] == "head" {
                ok.store(v["status"] == 200, Ordering::SeqCst);
            }
        },
    );
    r.is_ok() && ok.load(Ordering::SeqCst)
}

/// Starts the engine once and waits until it answers. Err holds the engine's last lines, or a cancel.
fn start(host: &Host, l: &Launch, processor: bool, job: &str) -> NetResult<Arc<Run>> {
    let port = free_port()?;
    let key = random_token();
    let mut env = l.env.clone();
    env.push(("LLAMA_API_KEY".into(), key.clone().into()));
    let status = Arc::new(AtomicU8::new(RUNNING));
    let tail = Arc::new(Mutex::new(String::new()));
    let (st, tl) = (Arc::clone(&status), Arc::clone(&tail));
    let sink: Sink = Arc::new(move |e| match e {
        Event::Data(_, d) => {
            let mut t = lock(&tl);
            t.push_str(&String::from_utf8_lossy(&d));
            if t.len() > 8192 {
                let cut = (t.len() - 4096..t.len())
                    .find(|i| t.is_char_boundary(*i))
                    .unwrap_or(0);
                t.drain(..cut);
            }
        }
        Event::Port(..) => {}
        Event::Exit { reason, .. } => st.store(
            if reason == Reason::Ended {
                CRASHED
            } else {
                STOPPED
            },
            Ordering::SeqCst,
        ),
    });
    let meta = Meta {
        origin: Origin::App,
        workspace: None,
        window: "main".into(),
        title: format!("{} ({})", l.title, l.id),
        loopback_only: true,
    };
    let spec = Spec {
        args: arguments(&catalog().engine, l, port, processor),
        cwd: l
            .program
            .parent()
            .map_or_else(std::env::temp_dir, Path::to_path_buf),
        program: l.program.clone(),
        env,
        timeout: None,
        output: Output::Cap(usize::MAX),
    };
    let id = host
        .spawn(meta, spec, String::new(), sink)
        .map_err(NetError::Msg)?;
    let run = Arc::new(Run {
        id,
        port,
        key,
        model: l.id.clone(),
        context: l.context,
        processor,
        status,
        tail,
        active: Mutex::new((0, Instant::now())),
    });
    let limit = if processor {
        START_LIMIT
    } else {
        GRAPHICS_LIMIT
    };
    let begun = Instant::now();
    loop {
        if !run.alive() {
            return fail(reason(&lock(&run.tail)));
        }
        if let Err(e) = check_cancel(job) {
            host.stop(id);
            return Err(e);
        }
        if healthy(port) {
            return Ok(run);
        }
        if begun.elapsed() > limit {
            host.stop(id);
            return fail("ENGINE_START:it did not answer in time");
        }
        thread::sleep(Duration::from_millis(150));
    }
}

/// Why the engine did not start: out of memory, or its last line.
fn reason(tail: &str) -> String {
    let low = tail.to_lowercase();
    if [
        "out of memory",
        "failed to allocate",
        "unable to allocate",
        "outofdevicememory",
    ]
    .iter()
    .any(|s| low.contains(s))
    {
        return "ENGINE_MEMORY".into();
    }
    let last = tail.lines().rev().find(|l| !l.trim().is_empty());
    format!(
        "ENGINE_START:{}",
        last.unwrap_or("it ended without a message")
            .trim()
            .chars()
            .take(240)
            .collect::<String>()
    )
}

impl LocalAi {
    fn current(&self) -> Option<Arc<Run>> {
        lock(&self.0.run).clone().filter(|r| r.alive())
    }

    /// Stops the engine and waits until its files are free.
    fn stop(&self, host: &Host) {
        if let Some(r) = lock(&self.0.run).take() {
            host.stop(r.id);
            let t = Instant::now();
            while r.alive() && t.elapsed() < Duration::from_secs(5) {
                thread::sleep(Duration::from_millis(30));
            }
        }
    }

    /// The engine with `id` loaded: the running one, or a new one. `launch` is asked only when one has to start.
    fn ensure(
        &self,
        host: &Host,
        id: &str,
        processor: bool,
        job: &str,
        launch: impl FnOnce() -> NetResult<Launch>,
    ) -> NetResult<Busy> {
        let _one = lock(&self.0.starting);
        if let Some(r) = self.current() {
            if r.model == id && (r.processor || !self.processor(processor)) {
                return Ok(Busy::new(r));
            }
            if lock(&r.active).0 > 0 {
                return fail("ENGINE_BUSY");
            }
        }
        self.stop(host);
        let l = launch()?;
        let run = if self.processor(processor) {
            start(host, &l, true, job)?
        } else {
            match start(host, &l, false, job) {
                Ok(r) => r,
                Err(NetError::Cancelled) => return Err(NetError::Cancelled),
                Err(_) => {
                    // a graphics driver that does not work must not keep anyone from using the model
                    let r = start(host, &l, true, job)?;
                    self.0.gpu_failed.store(true, Ordering::SeqCst);
                    r
                }
            }
        };
        *lock(&self.0.run) = Some(Arc::clone(&run));
        self.watch(host.clone(), Arc::downgrade(&run), IDLE_LIMIT);
        Ok(Busy::new(run))
    }

    fn processor(&self, wanted: bool) -> bool {
        wanted || self.0.gpu_failed.load(Ordering::SeqCst)
    }

    /// Stops an engine nobody used for `limit`.
    fn watch(&self, host: Host, run: std::sync::Weak<Run>, limit: Duration) {
        let me = self.clone();
        thread::spawn(move || loop {
            thread::sleep((limit / 20).max(Duration::from_millis(20)));
            let Some(r) = run.upgrade().filter(|r| r.alive()) else {
                return;
            };
            let _one = lock(&me.0.starting);
            let (n, last) = *lock(&r.active);
            if n == 0 && last.elapsed() > limit {
                host.stop(r.id);
                return;
            }
        });
    }

    /// Sends one request to the engine. When it ends by itself before the answer began, it is started once more.
    fn ask(
        &self,
        host: &Host,
        id: &str,
        processor: bool,
        ask: Ask,
        launch: impl Fn() -> NetResult<Launch>,
        send: &dyn Fn(Value),
    ) -> NetResult<()> {
        for attempt in 0..2 {
            if self.current().is_none_or(|r| r.model != id) {
                send(json!({ "type": "starting" }));
            }
            let busy = self.ensure(host, id, processor, ask.job, &launch)?;
            let run = &busy.0;
            let (t, a) = target(run.port, ask.path);
            let headers = [
                ("Authorization".to_string(), format!("Bearer {}", run.key)),
                ("Content-Type".to_string(), ask.kind.to_string()),
            ];
            let begun = AtomicBool::new(false);
            let r = crate::ollama::exchange(
                &t,
                &[a],
                "POST",
                &headers,
                ask.body,
                Duration::from_secs(900), // reading a long document on a slow processor takes minutes
                ask.job,
                &|v| {
                    begun.store(true, Ordering::SeqCst);
                    send(v);
                },
            );
            let Err(e) = r else { return Ok(()) };
            if matches!(e, NetError::Cancelled) {
                return Err(e);
            }
            // the exit is reported a moment after the connection broke
            let t = Instant::now();
            while run.alive() && t.elapsed() < Duration::from_secs(3) {
                thread::sleep(Duration::from_millis(30));
            }
            if run.alive() {
                return Err(e);
            }
            if run.status.load(Ordering::SeqCst) == CRASHED && !run.processor {
                self.0.gpu_failed.store(true, Ordering::SeqCst);
            }
            if begun.load(Ordering::SeqCst) || attempt == 1 {
                return fail("ENGINE_ENDED");
            }
        }
        Ok(())
    }
}

// ------------------------------------------------------------------ commands

fn model(id: &str) -> NetResult<&'static Model> {
    catalog()
        .models
        .iter()
        .find(|m| m.id == id)
        .ok_or(NetError::Msg("This model is not in the catalog.".into()))
}

fn state_of(app: &AppHandle, ai: &LocalAi, speech: &SpeechAi) -> NetResult<Value> {
    let files = Files::of(app)?;
    let c = files.config();
    let d = device();
    let e = &catalog().engine;
    let build = engine_for(e, &d);
    let running = ai.current();
    let processor = ai.processor(c.processor(&d));
    let beside = speech::reserve(&files, &c, speech);
    let models: Vec<Value> = catalog()
        .models
        .iter()
        .map(|m| {
            let at = files.model(&c, m);
            let mut v = serde_json::to_value(m).unwrap_or_default();
            v["installed"] = packs::present(&at, m.size).into();
            v["partial"] = packs::partial(&at).into();
            v["busy"] = packs::busy(&at).into();
            v["context"] = match &running {
                Some(r) if r.model == m.id => r.context.into(),
                _ => context_beside(m, memory_for(m, &d, processor), beside)
                    .ok()
                    .into(),
            };
            v
        })
        .collect();
    let folder = files.folder(&c);
    Ok(json!({
        "device": d,
        "engine": build.map(|f| json!({
            "name": e.name, "version": e.version, "license": e.license, "licenseUrl": e.license_url, "page": e.page,
            "variant": f.variant, "size": f.size, "url": f.url, "installed": files.server(e, f).is_some(),
        })),
        "models": models,
        "speech": speech::state_of(&files, &c, speech),
        "folder": folder,
        "ownFolder": c.folder.is_none(),
        "diskFree": free_space(&folder),
        "processor": processor,
        // the person switched the graphics chip on: the speed test after a download compares both
        "compare": c.graphics == Some(true) && !processor,
        "failed": c.failed || ai.0.gpu_failed.load(Ordering::SeqCst),
        "running": running.map(|r| json!({ "model": r.model, "context": r.context, "processor": r.processor })),
    }))
}

/// Device, catalog, what is installed and what runs.
#[tauri::command]
pub async fn local_ai_state(
    app: AppHandle,
    ai: State<'_, LocalAi>,
    speech: State<'_, SpeechAi>,
) -> Result<Value, String> {
    let (ai, speech) = (ai.inner().clone(), speech.inner().clone());
    netio::blocking(move || state_of(&app, &ai, &speech)).await
}

/// Fetches the engine (when it is missing) and a model for chat or speech. Progress arrives as `openfini://net-progress` events with the
/// text `engine` or `model`; `net_cancel` stops it and keeps what is there.
#[tauri::command]
pub async fn local_ai_download(app: AppHandle, id: String, job: String) -> Result<(), String> {
    netio::blocking(move || {
        let files = Files::of(&app)?;
        let c = files.config();
        let items: Vec<(Item, PathBuf)> = match speech::model(&id) {
            Some(m) => m
                .files
                .iter()
                .map(|f| {
                    let item = Item {
                        url: &f.url,
                        size: f.size,
                        sha256: &f.sha256,
                    };
                    (item, files.file(&c, &f.file, f.size))
                })
                .collect(),
            None => {
                let m = model(&id)?;
                let item = Item {
                    url: &m.url,
                    size: m.size,
                    sha256: &m.sha256,
                };
                vec![(item, files.model(&c, m))]
            }
        };
        let e = &catalog().engine;
        let build = engine_for(e, &device()).ok_or(NetError::Msg("NO_ENGINE".into()))?;
        // a model of two files shows one progress: `before` of `all` bytes are there already
        let get = |what: &str, item: &Item, to: &Path, before: u64, all: u64| {
            let mut last = None::<Instant>;
            packs::fetch(item, to, Hosts::Catalog, &job, free_space, |done| {
                if done == item.size || last.is_none_or(|t| t.elapsed().as_millis() > 250) {
                    last = Some(Instant::now());
                    netio::progress(
                        &app,
                        &job,
                        what.into(),
                        (before + done) as usize,
                        all as usize,
                    );
                }
            })
        };
        if files.server(e, build).is_none() {
            let dir = files.engine_dir(e, build);
            let name = build.url.rsplit('/').next().unwrap_or("engine");
            let archive = files.base.join("engine").join(name);
            let item = Item {
                url: &build.url,
                size: build.size,
                sha256: &build.sha256,
            };
            get("engine", &item, &archive, 0, item.size)?;
            let r = packs::unpack(&archive, &dir);
            let _ = fs::remove_file(&archive);
            r.map_err(NetError::Msg)?;
            // earlier versions are not used any more
            for old in fs::read_dir(files.base.join("engine"))
                .into_iter()
                .flatten()
                .flatten()
            {
                if old.path() != dir && old.path().is_dir() {
                    let _ = fs::remove_dir_all(old.path());
                }
            }
        }
        let all = items.iter().map(|(i, _)| i.size).sum();
        let mut before = 0;
        for (item, to) in &items {
            get("model", item, to, before, all)?;
            before += item.size;
        }
        Ok(())
    })
    .await
}

/// Deletes a model with its unfinished part, or the engine (`engine`).
#[tauri::command]
pub async fn local_ai_delete(
    app: AppHandle,
    ai: State<'_, LocalAi>,
    speech: State<'_, SpeechAi>,
    host: State<'_, Host>,
    id: String,
) -> Result<(), String> {
    let (ai, speech) = (ai.inner().clone(), speech.inner().clone());
    let host = host.inner().clone();
    netio::blocking(move || {
        let files = Files::of(&app)?;
        let gone = |r: std::io::Result<()>| match r {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                fail(format!("The file could not be deleted: {e}"))
            }
            _ => Ok(()),
        };
        if id == "engine" {
            ai.stop(&host);
            speech.0.stop(&host);
            return gone(fs::remove_dir_all(files.base.join("engine")));
        }
        let c = files.config();
        let all = match speech::model(&id) {
            Some(m) => speech::files(&files, &c, m),
            None => vec![files.model(&c, model(&id)?)],
        };
        if all.iter().any(|at| packs::busy(at)) {
            return fail("This file is being downloaded.");
        }
        for slot in [&ai, &speech.0] {
            if slot.current().is_some_and(|r| r.model == id) {
                slot.stop(&host);
            }
        }
        for at in &all {
            gone(fs::remove_file(packs::part(at)))?;
            gone(fs::remove_file(at))?;
        }
        Ok(())
    })
    .await
}

/// Lets the person choose a folder for new downloads in a native dialog (`reset`: back to the app's own folder).
#[tauri::command]
pub async fn local_ai_folder(app: AppHandle, reset: bool) -> Result<(), String> {
    netio::blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        let files = Files::of(&app)?;
        let mut c = files.config();
        let next = if reset {
            None
        } else {
            match app.dialog().file().blocking_pick_folder() {
                Some(f) => {
                    let f = f.into_path().map_err(|e| NetError::Msg(e.to_string()))?;
                    Some(f.join(FOLDER_NAME))
                }
                None => return Ok(()),
            }
        };
        if let Some(old) = c.folder.take() {
            if !c.earlier.contains(&old) {
                c.earlier.push(old);
            }
        }
        c.folder = next;
        files.save(&c)
    })
    .await
}

/// Only the processor, or the graphics chip as well. Also stores the result of the comparison.
#[tauri::command]
pub async fn local_ai_processor(
    app: AppHandle,
    ai: State<'_, LocalAi>,
    host: State<'_, Host>,
    on: bool,
) -> Result<(), String> {
    let (ai, host) = (ai.inner().clone(), host.inner().clone());
    netio::blocking(move || {
        let files = Files::of(&app)?;
        let mut c = files.config();
        c.graphics = Some(!on);
        c.failed = false;
        files.save(&c)?;
        ai.0.gpu_failed.store(false, Ordering::SeqCst);
        ai.stop(&host);
        Ok(())
    })
    .await
}

/// Frees the memory of the engine now.
#[tauri::command]
pub async fn local_ai_stop(ai: State<'_, LocalAi>, host: State<'_, Host>) -> Result<(), String> {
    let (ai, host) = (ai.inner().clone(), host.inner().clone());
    netio::blocking(move || {
        ai.stop(&host);
        Ok(())
    })
    .await
}

/// One chat request to a downloaded model, answered like `ollama_fetch`: `starting`, `head`, `chunk`, `end`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn local_ai_chat(
    app: AppHandle,
    ai: State<'_, LocalAi>,
    speech: State<'_, SpeechAi>,
    host: State<'_, Host>,
    model_id: String,
    body: String,
    job: String,
    on_event: Channel<Value>,
) -> Result<(), String> {
    let (ai, speech) = (ai.inner().clone(), speech.inner().clone());
    let host = host.inner().clone();
    netio::blocking(move || {
        let m = model(&model_id)?;
        let files = Files::of(&app)?;
        let c = files.config();
        let processor = c.processor(&device());
        let launch = || {
            let e = &catalog().engine;
            let d = device();
            let build = engine_for(e, &d).ok_or(NetError::Msg("NO_ENGINE".into()))?;
            let program = files
                .server(e, build)
                .ok_or(NetError::Msg("NOT_INSTALLED".into()))?;
            let at = files.model(&c, m);
            if !packs::present(&at, m.size) {
                return fail("NOT_INSTALLED");
            }
            let free = memory_for(m, &d, processor || ai.processor(false));
            let context = context_beside(m, free, speech::reserve(&files, &c, &speech))
                .map_err(|need| NetError::Msg(format!("LOW_MEMORY:{need}:{free}")))?;
            Ok(Launch {
                title: "Private AI",
                program,
                lead: Vec::new(),
                args: &e.args,
                env: environment(std::env::vars_os(), &Policy::default(), false, &[]),
                model: at,
                sound: None,
                id: m.id.clone(),
                context,
            })
        };
        let r = ai.ask(
            &host,
            &m.id,
            processor,
            Ask::chat(&body, &job),
            launch,
            &|v| {
                let _ = on_event.send(v);
            },
        );
        if !c.failed && !processor && ai.processor(false) {
            // remembered, so the next start does not try the same again
            let _ = files.save(&Config { failed: true, ..c });
        }
        r
    })
    .await
}

pub mod speech;
use speech::SpeechAi;

#[cfg(test)]
#[path = "inference/tests.rs"]
mod tests;
