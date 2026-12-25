//! The primitives behind the JavaScript platform in cli/native/js: files, streams, the environment, compression,
//! hashing and randomness. File errors carry Node's `code`, which the commands print and test.

use std::cell::RefCell;
use std::collections::HashMap;
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::time::{Instant, UNIX_EPOCH};

use rquickjs::{
    Array, ArrayBuffer, Coerced, Ctx, Error, Exception, Function, Object, Result, TypedArray, Value,
};

use crate::{archive::Archive, http, setup, term};

/// Something from outside that wakes the event loop.
pub struct Event {
    pub kind: &'static str,
    pub id: u32,
    pub data: Vec<u8>,
}

pub fn exit(code: i32) -> ! {
    let _ = std::io::stdout().flush();
    term::set_raw(false);
    std::process::exit(code)
}

fn code_of(e: &std::io::Error) -> &'static str {
    #[cfg(windows)]
    if e.raw_os_error() == Some(32) {
        return "EBUSY";
    }
    match e.kind() {
        ErrorKind::NotFound => "ENOENT",
        ErrorKind::PermissionDenied => "EACCES",
        ErrorKind::AlreadyExists => "EEXIST",
        ErrorKind::IsADirectory => "EISDIR",
        ErrorKind::NotADirectory => "ENOTDIR",
        ErrorKind::DirectoryNotEmpty => "ENOTEMPTY",
        ErrorKind::StorageFull => "ENOSPC",
        ErrorKind::ReadOnlyFilesystem => "EROFS",
        ErrorKind::InvalidInput | ErrorKind::InvalidFilename => "EINVAL",
        _ => "EIO",
    }
}

fn throw(ctx: &Ctx<'_>, e: std::io::Error, what: &str, path: &str) -> Error {
    let code = code_of(&e);
    match Exception::from_message(ctx.clone(), &format!("{code}: {e}, {what} '{path}'")) {
        Ok(x) => {
            let _ = x.as_object().set("code", code);
            let _ = x.as_object().set("syscall", what);
            let _ = x.as_object().set("path", path);
            x.throw()
        }
        Err(e) => e,
    }
}

/// The bytes of a Uint8Array argument.
pub fn bytes_of<'a>(ctx: &Ctx<'_>, v: &'a Value<'_>) -> Result<&'a [u8]> {
    let t = TypedArray::<u8>::from_value(v.clone())?;
    let raw = t
        .as_raw()
        .ok_or_else(|| Exception::throw_type(ctx, "the buffer is detached"))?;
    // SAFETY: `v` keeps the buffer alive for 'a, and nothing runs JavaScript while the slice is in use.
    Ok(unsafe { raw.as_ref() })
}

fn buffer(ctx: Ctx<'_>, data: Vec<u8>) -> Result<ArrayBuffer<'_>> {
    ArrayBuffer::new(ctx, data)
}

fn kind_of(t: &fs::FileType) -> &'static str {
    if t.is_symlink() {
        "link"
    } else if t.is_dir() {
        "dir"
    } else {
        "file"
    }
}

fn options(flag: &str, mode: u32) -> fs::OpenOptions {
    let mut o = fs::OpenOptions::new();
    match flag {
        "r" => o.read(true),
        "wx" => o.write(true).create_new(true),
        "a" => o.append(true).create(true),
        _ => o.write(true).create(true).truncate(true),
    };
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, mode);
    #[cfg(not(unix))]
    let _ = mode;
    o
}

/// The path without the `\\?\` prefix that `canonicalize` adds on Windows.
pub fn plain(p: PathBuf) -> PathBuf {
    if cfg!(windows) {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    p
}

pub fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}

fn remove(path: &Path, recursive: bool) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() {
        return fs::remove_file(path);
    }
    if recursive {
        fs::remove_dir_all(path)
    } else {
        Err(ErrorKind::IsADirectory.into())
    }
}

fn write_stream(fd: i32, data: &[u8]) {
    let r = if fd == 2 {
        std::io::stderr().write_all(data)
    } else {
        let mut out = std::io::stdout().lock();
        out.write_all(data).and_then(|_| out.flush())
    };
    if r.is_err() {
        // the reader left (`ofini … | head`)
        term::set_raw(false);
        std::process::exit(0);
    }
}

thread_local! {
    static FDS: RefCell<HashMap<i32, fs::File>> = RefCell::new(HashMap::new());
}

pub fn install<'js>(
    ctx: &Ctx<'js>,
    args: Vec<String>,
    events: Sender<Event>,
) -> Result<Object<'js>> {
    let n = Object::new(ctx.clone())?;
    macro_rules! def {
        ($name:literal, $f:expr) => {
            n.set($name, Function::new(ctx.clone(), $f)?)?
        };
    }
    n.set("argv", args)?;
    n.set("pid", std::process::id())?;
    n.set(
        "platform",
        match std::env::consts::OS {
            "windows" => "win32",
            "macos" => "darwin",
            other => other,
        },
    )?;
    n.set(
        "arch",
        match std::env::consts::ARCH {
            "x86_64" => "x64",
            "aarch64" => "arm64",
            other => other,
        },
    )?;
    let exe = std::env::current_exe().unwrap_or_default();
    n.set("exe", exe.to_string_lossy().into_owned())?;
    // SAFETY: returns a static, NUL-terminated string.
    let version = unsafe { std::ffi::CStr::from_ptr(rquickjs::qjs::JS_GetVersion()) };
    n.set("quickjs", version.to_string_lossy().into_owned())?;

    def!("env", |ctx: Ctx<'js>| -> Result<Object<'js>> {
        let o = Object::new(ctx)?;
        for (k, v) in std::env::vars_os() {
            // Windows names are case-insensitive; the commands read them in upper case
            let mut k = k.to_string_lossy().into_owned();
            if cfg!(windows) {
                k = k.to_uppercase();
            }
            o.set(k, v.to_string_lossy().into_owned())?;
        }
        Ok(o)
    });
    def!("cwd", || std::env::current_dir()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned());
    def!("homedir", || home().to_string_lossy().into_owned());
    def!("tmpdir", || std::env::temp_dir()
        .to_string_lossy()
        .trim_end_matches(['\\', '/'])
        .to_string());
    def!("exit", |code: Coerced<i32>| -> () { exit(code.0) });
    let start = Instant::now();
    def!("now", move || start.elapsed().as_secs_f64() * 1000.0);

    // ---- files

    def!("readFile", |ctx: Ctx<'js>, p: String| {
        let data = fs::read(&p).map_err(|e| throw(&ctx, e, "open", &p))?;
        buffer(ctx, data)
    });
    def!("readStdin", |ctx: Ctx<'js>| {
        let mut data = Vec::new();
        std::io::stdin()
            .read_to_end(&mut data)
            .map_err(|e| throw(&ctx, e, "read", "stdin"))?;
        buffer(ctx, data)
    });
    def!("writeFile", |ctx: Ctx<'js>,
                       p: String,
                       data: Value<'js>,
                       flag: String,
                       mode: u32|
     -> Result<()> {
        let data = bytes_of(&ctx, &data)?;
        options(&flag, mode)
            .open(&p)
            .and_then(|mut f| f.write_all(data))
            .map_err(|e| throw(&ctx, e, "open", &p))
    });
    def!("fdOpen", |ctx: Ctx<'js>,
                    p: String,
                    flag: String,
                    mode: u32|
     -> Result<i32> {
        let f = options(&flag, mode)
            .open(&p)
            .map_err(|e| throw(&ctx, e, "open", &p))?;
        Ok(FDS.with(|fds| {
            let mut fds = fds.borrow_mut();
            let id = fds.keys().max().copied().unwrap_or(2) + 1;
            fds.insert(id, f);
            id
        }))
    });
    def!("fdWrite", |ctx: Ctx<'js>,
                     fd: i32,
                     data: Value<'js>|
     -> Result<()> {
        let data = bytes_of(&ctx, &data)?;
        if fd == 1 || fd == 2 {
            write_stream(fd, data);
            return Ok(());
        }
        FDS.with(|fds| match fds.borrow_mut().get_mut(&fd) {
            Some(f) => f
                .write_all(data)
                .map_err(|e| throw(&ctx, e, "write", &fd.to_string())),
            None => Err(throw(
                &ctx,
                ErrorKind::InvalidInput.into(),
                "write",
                &fd.to_string(),
            )),
        })
    });
    def!("fdClose", |fd: i32| {
        FDS.with(|fds| {
            fds.borrow_mut().remove(&fd);
        })
    });
    def!("stat", |ctx: Ctx<'js>,
                  p: String,
                  follow: bool|
     -> Result<Array<'js>> {
        let m = if follow {
            fs::metadata(&p)
        } else {
            fs::symlink_metadata(&p)
        }
        .map_err(|e| throw(&ctx, e, "stat", &p))?;
        let ms = m
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0.0, |d| d.as_secs_f64() * 1000.0);
        #[cfg(unix)]
        let mode = std::os::unix::fs::MetadataExt::mode(&m);
        #[cfg(not(unix))]
        let mode = 0o100666u32;
        let a = Array::new(ctx)?;
        a.set(0, kind_of(&m.file_type()))?;
        a.set(1, m.len() as f64)?;
        a.set(2, ms)?;
        a.set(3, mode)?;
        Ok(a)
    });
    def!("readdir", |ctx: Ctx<'js>,
                     p: String|
     -> Result<Vec<Vec<String>>> {
        let list = fs::read_dir(&p).map_err(|e| throw(&ctx, e, "scandir", &p))?;
        Ok(list
            .flatten()
            .map(|e| {
                let kind = e.file_type().map_or("file", |t| kind_of(&t));
                vec![e.file_name().to_string_lossy().into_owned(), kind.into()]
            })
            .collect())
    });
    def!("mkdir", |ctx: Ctx<'js>,
                   p: String,
                   all: bool|
     -> Result<()> {
        if all {
            fs::create_dir_all(&p)
        } else {
            fs::create_dir(&p)
        }
        .map_err(|e| throw(&ctx, e, "mkdir", &p))
    });
    def!("rename", |ctx: Ctx<'js>,
                    a: String,
                    b: String|
     -> Result<()> {
        fs::rename(&a, &b).map_err(|e| throw(&ctx, e, "rename", &a))
    });
    def!("rm", |ctx: Ctx<'js>,
                p: String,
                recursive: bool,
                force: bool|
     -> Result<()> {
        match remove(Path::new(&p), recursive) {
            Err(e) if force && e.kind() == ErrorKind::NotFound => Ok(()),
            r => r.map_err(|e| throw(&ctx, e, "rm", &p)),
        }
    });
    def!("copy", |ctx: Ctx<'js>,
                  a: String,
                  b: String|
     -> Result<()> {
        fs::copy(&a, &b)
            .map(|_| ())
            .map_err(|e| throw(&ctx, e, "copyfile", &a))
    });
    def!("realpath", |ctx: Ctx<'js>, p: String| -> Result<String> {
        fs::canonicalize(&p)
            .map(|r| plain(r).to_string_lossy().into_owned())
            .map_err(|e| throw(&ctx, e, "realpath", &p))
    });

    // ---- streams

    def!("write", |ctx: Ctx<'js>,
                   fd: i32,
                   data: Value<'js>|
     -> Result<()> {
        write_stream(fd, bytes_of(&ctx, &data)?);
        Ok(())
    });
    def!("isTTY", term::is_tty);
    def!("alive", term::alive);
    def!("columns", || term::columns().unwrap_or(80));
    def!("setRaw", term::set_raw);
    let tx = events.clone();
    def!("stdinStart", move || {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 64 * 1024];
            let mut input = std::io::stdin();
            loop {
                match input.read(&mut buf) {
                    Ok(n) if n > 0 => {
                        let data = buf[..n].to_vec();
                        if tx
                            .send(Event {
                                kind: "stdin",
                                id: 0,
                                data,
                            })
                            .is_err()
                        {
                            return;
                        }
                    }
                    Err(e) if e.kind() == ErrorKind::Interrupted => {}
                    _ => break,
                }
            }
            let _ = tx.send(Event {
                kind: "stdin-end",
                id: 0,
                data: Vec::new(),
            });
        });
    });
    let tx = events;
    def!("fetch", move |ctx: Ctx<'js>,
                        id: u32,
                        port: u16,
                        // method, host, path
                        target: Vec<String>,
                        headers: Vec<String>,
                        body: Value<'js>|
          -> Result<()> {
        let [method, host, path] = <[String; 3]>::try_from(target)
            .map_err(|_| Exception::throw_type(&ctx, "bad request"))?;
        let req = http::Request {
            method,
            host,
            port,
            path,
            headers,
            body: bytes_of(&ctx, &body)?.to_vec(),
        };
        let tx = tx.clone();
        std::thread::spawn(move || {
            http::run(req, |r| {
                let (kind, data) = match r {
                    http::Reply::Head(h) => ("http-head", h.into_bytes()),
                    http::Reply::Data(d) => ("http-data", d),
                    http::Reply::End => ("http-end", Vec::new()),
                    http::Reply::Error(e) => ("http-error", e.as_bytes().to_vec()),
                };
                let _ = tx.send(Event { kind, id, data });
            })
        });
        Ok(())
    });

    // ---- data

    def!("utf8Encode", |ctx: Ctx<'js>, s: rquickjs::String<'js>| {
        // a lone surrogate becomes U+FFFD, as in TextEncoder
        let data = match s.to_string() {
            Ok(s) => s.into_bytes(),
            Err(_) => s.to_string_lossy()?.into_bytes(),
        };
        buffer(ctx, data)
    });
    def!("utf8Decode", |ctx: Ctx<'js>,
                        data: Value<'js>,
                        fatal: bool| {
        let data = bytes_of(&ctx, &data)?;
        let s = if fatal {
            std::str::from_utf8(data)
                .map(std::borrow::Cow::Borrowed)
                .map_err(|_| {
                    Exception::throw_type(&ctx, "The encoded data was not valid for encoding utf-8")
                })?
        } else {
            String::from_utf8_lossy(data)
        };
        rquickjs::String::from_str(ctx.clone(), &s)
    });
    def!("random", |ctx: Ctx<'js>, n: usize| {
        let mut data = vec![0u8; n];
        getrandom::fill(&mut data)
            .map_err(|_| Exception::throw_message(&ctx, "no randomness available"))?;
        buffer(ctx, data)
    });
    def!("sha256", |ctx: Ctx<'js>, data: Value<'js>| {
        use sha2::Digest;
        let d = sha2::Sha256::digest(bytes_of(&ctx, &data)?).to_vec();
        buffer(ctx, d)
    });
    def!("deflate", |ctx: Ctx<'js>,
                     data: Value<'js>,
                     level: u32,
                     raw: bool| {
        let c = flate2::Compression::new(level.min(9));
        let data = bytes_of(&ctx, &data)?;
        let out = if raw {
            let mut e = flate2::write::DeflateEncoder::new(Vec::new(), c);
            e.write_all(data).and_then(|_| e.finish())
        } else {
            let mut e = flate2::write::ZlibEncoder::new(Vec::new(), c);
            e.write_all(data).and_then(|_| e.finish())
        }
        .map_err(|e| throw(&ctx, e, "deflate", ""))?;
        buffer(ctx, out)
    });
    def!("inflate", |ctx: Ctx<'js>, data: Value<'js>, raw: bool| {
        let data = bytes_of(&ctx, &data)?;
        let mut out = Vec::new();
        if raw {
            flate2::read::DeflateDecoder::new(data).read_to_end(&mut out)
        } else {
            flate2::read::ZlibDecoder::new(data).read_to_end(&mut out)
        }
        .map_err(|e| throw(&ctx, e, "inflate", ""))?;
        buffer(ctx, out)
    });
    def!("asset", |ctx: Ctx<'js>, name: String| {
        match Archive::open().read(&name) {
            Some(d) => TypedArray::<u8>::new(ctx, d),
            None => Err(Exception::throw_message(
                &ctx,
                &format!("{name} is missing"),
            )),
        }
    });

    // ---- the installation (`ofini setup`), as JSON

    def!("setup", |action: String, dry_run: bool| {
        setup::run(&action, dry_run).to_string()
    });
    Ok(n)
}
