//! `ofini` and `openfini` for the terminal, without Node.js: the JavaScript of cli/ (bundled by
//! scripts/ofini-bin.mjs) on an embedded QuickJS. See docs/adr/0038-installed-cli.md.
//!
//! The program answers to two names. As `ofini` it is the command line. As `openfini` it is that and the door to the
//! app: without arguments it opens the app, with files it opens them there, with a command it runs the command
//! (route.rs).

mod archive;
mod host;
mod http;
mod route;
mod setup;
mod term;
mod wasm;

use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::time::Duration;

use rquickjs::loader::{ImportAttributes, Loader, Resolver};
use rquickjs::{
    promise::PromiseState, CatchResultExt, Context, Ctx, Error, Function, Module, Object,
    Persistent, Runtime, Value,
};

/// Deep documents recurse deeply; Node.js has about 1 MB of stack with smaller frames.
const STACK: usize = 64 * 1024 * 1024;

struct Bundle(archive::Archive);

struct Names;

impl Resolver for Names {
    fn resolve<'js>(
        &mut self,
        _ctx: &Ctx<'js>,
        _base: &str,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<String> {
        // the bundle is flat: every module sits next to the others
        Ok(name.rsplit('/').next().unwrap_or(name).to_string())
    }
}

impl Loader for Bundle {
    fn load<'js>(
        &mut self,
        ctx: &Ctx<'js>,
        name: &str,
        _attributes: Option<ImportAttributes<'js>>,
    ) -> rquickjs::Result<Module<'js>> {
        let source = self.0.read(name).ok_or_else(|| Error::new_loading(name))?;
        Module::declare(ctx.clone(), name, source)
    }
}

fn main() {
    let args: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    if route::called_as_openfini() {
        match route::route(&args, |p| std::path::Path::new(p).exists()) {
            route::Route::App => std::process::exit(route::open_app(&args)),
            route::Route::Missing(file) => {
                eprintln!("error: {file}: no such file.");
                std::process::exit(3);
            }
            route::Route::Cli => {}
        }
    }
    if let Some(files) = route::files_to_open(&args) {
        if let Some(file) = files.iter().find(|p| !route::is_there(p)) {
            eprintln!("error: {file}: no such file.");
            std::process::exit(3);
        }
        std::process::exit(route::open_app(files));
    }
    term::init();
    let code = std::thread::Builder::new()
        .stack_size(STACK)
        .spawn(move || run(args))
        .expect("no thread for the command line")
        .join()
        .unwrap_or(5);
    host::exit(code);
}

fn run(args: Vec<String>) -> i32 {
    let bundle = archive::Archive::open();
    if bundle.is_empty() {
        eprintln!("This build of ofini has no command bundle. Build it with: npm run ofini:bin");
        return 5;
    }
    let rt = Runtime::new().expect("out of memory");
    rt.set_max_stack_size(STACK - 4 * 1024 * 1024);
    // reference counting frees almost everything; look for cycles only when a lot was allocated
    rt.set_gc_threshold(64 * 1024 * 1024);
    rt.set_loader(Names, Bundle(bundle));
    let context = Context::full(&rt).expect("out of memory");
    let (tx, rx) = channel();
    let code = context.with(|ctx| match start(&ctx, args, tx, &rx).catch(&ctx) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("error: internal error: {e}");
            5
        }
    });
    // everything is about to end: skip tearing down the heap
    host::exit(code)
}

fn start<'js>(
    ctx: &Ctx<'js>,
    args: Vec<String>,
    tx: std::sync::mpsc::Sender<host::Event>,
    rx: &Receiver<host::Event>,
) -> rquickjs::Result<i32> {
    let n = host::install(ctx, args, tx)?;
    wasm::install(ctx, &n)?;
    // the event loop's callbacks (js/events.mjs)
    let hooks = std::rc::Rc::new(std::cell::RefCell::new(None));
    let slot = hooks.clone();
    n.set(
        "onLoop",
        Function::new(
            ctx.clone(),
            move |ctx: Ctx<'js>,
                  pump: Function<'js>,
                  dispatch: Function<'js>,
                  code: Function<'js>| {
                *slot.borrow_mut() = Some((
                    Persistent::save(&ctx, pump),
                    Persistent::save(&ctx, dispatch),
                    Persistent::save(&ctx, code),
                ));
            },
        )?,
    )?;
    ctx.globals().set("__ofini", n)?;
    let entry = Module::import(ctx, "entry.js")?;
    jobs(ctx);
    let taken = hooks.borrow_mut().take();
    let Some((pump, dispatch, code)) = taken else {
        // the platform itself did not load
        entry.result::<Value>().transpose()?;
        return Ok(5);
    };
    let (pump, dispatch, code) = (
        pump.restore(ctx)?,
        dispatch.restore(ctx)?,
        code.restore(ctx)?,
    );
    loop {
        jobs(ctx);
        if entry.state() == PromiseState::Rejected {
            entry.result::<Object>().transpose()?;
        }
        let Some(wait) = pump.call::<_, Option<f64>>(())? else {
            break;
        };
        jobs(ctx);
        let event = if wait < 0.0 {
            rx.recv().ok()
        } else {
            match rx.recv_timeout(Duration::from_millis(wait as u64)) {
                Ok(e) => Some(e),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            }
        };
        if let Some(e) = event {
            let data = rquickjs::TypedArray::<u8>::new(ctx.clone(), e.data)?;
            dispatch.call::<_, ()>((e.kind, e.id, data))?;
        }
    }
    if entry.state() == PromiseState::Pending {
        eprintln!("error: internal error: the command never finished");
        return Ok(5);
    }
    code.call(())
}

/// Runs promise reactions until none is left. A reaction that throws has rejected its own promise already.
fn jobs(ctx: &Ctx<'_>) {
    while ctx.drain_jobs().is_err() {}
}
