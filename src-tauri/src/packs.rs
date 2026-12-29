//! Large files OpenFini fetches after a click (docs/local-models.md, ADR 0042): the engine and the models of
//! `local-models.json`. The catalog is compiled into the app; the page only names an entry and can neither pass an
//! address nor a checksum.
//!
//! - https only, from the hosts of the catalog and their file servers; redirects are followed by hand and checked;
//! - the free space is checked first; a download continues where it stopped (`<file>.part`);
//! - the finished file must have the exact size and SHA-256 of the catalog. Anything else is deleted, never renamed
//!   to its final name and so never used.

use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::ToSocketAddrs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::netio::{self, check_cancel, Conn, NetError, NetResult, Trust};
use crate::webfetch::{is_public_ip, parse_head, parse_url, Target};

const USER_AGENT: &str = concat!("OpenFini/", env!("CARGO_PKG_VERSION"));
/// Space that must stay free on the drive besides the file itself.
const SPARE: u64 = 1 << 30;
const IDLE: Duration = Duration::from_secs(60);
/// Attempts without any progress before a broken connection is reported.
const ATTEMPTS: u32 = 5;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub name: String,
    pub purpose: String,
    pub source: String,
    pub version: String,
    pub file: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
    pub license: String,
    pub license_url: String,
    pub page: String,
    pub context_max: u64,
    pub kv_bytes_per_token: u64,
    pub kv_fixed_bytes: u64,
    pub languages: String,
    pub tools: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct EngineFile {
    pub os: String,
    pub arch: String,
    pub variant: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Engine {
    pub name: String,
    pub version: String,
    pub license: String,
    pub license_url: String,
    pub page: String,
    pub args: Vec<String>,
    pub cpu_args: Vec<String>,
    pub files: Vec<EngineFile>,
}

/// One of the files a speech model consists of.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PackFile {
    pub file: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

/// A model that turns speech into text. It runs in an engine of its own, beside the chat model.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechModel {
    pub id: String,
    pub name: String,
    pub maker: String,
    pub source: String,
    pub version: String,
    /// The model and its sound part, in this order.
    pub files: [PackFile; 2],
    pub license: String,
    pub license_url: String,
    pub page: String,
    /// Memory it was seen to use, with a margin.
    pub memory_bytes: u64,
    pub context: u64,
    /// Codes of the languages OpenFini offers and tested.
    pub languages: Vec<String>,
}

impl SpeechModel {
    pub fn size(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum()
    }
}

#[derive(Debug, Deserialize)]
pub struct Speech {
    pub args: Vec<String>,
    pub models: Vec<SpeechModel>,
}

#[derive(Debug, Deserialize)]
pub struct Catalog {
    pub engine: Engine,
    pub models: Vec<Model>,
    pub speech: Speech,
}

pub fn catalog() -> &'static Catalog {
    static C: OnceLock<Catalog> = OnceLock::new();
    C.get_or_init(|| {
        serde_json::from_str(include_str!("../local-models.json")).expect("a valid catalog")
    })
}

/// A file to fetch.
pub struct Item<'a> {
    pub url: &'a str,
    pub size: u64,
    pub sha256: &'a str,
}

/// Which servers may be asked.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Hosts {
    /// Hugging Face, GitHub and the servers they keep their files on.
    Catalog,
    #[cfg(test)]
    Loopback,
}

fn host_ok(t: &Target, hosts: Hosts) -> bool {
    #[cfg(test)]
    if hosts == Hosts::Loopback {
        return t.host == "127.0.0.1";
    }
    let _ = hosts;
    let host = t.host.to_ascii_lowercase();
    t.tls
        && t.port == 443
        && [
            "huggingface.co",
            "hf.co",
            "github.com",
            "githubusercontent.com",
        ]
        .iter()
        .any(|d| host == *d || host.strip_suffix(d).is_some_and(|h| h.ends_with('.')))
}

fn msg<T>(text: impl Into<String>) -> NetResult<T> {
    Err(NetError::Msg(text.into()))
}

/// Codes the page turns into sentences (app/src/ai/local.js).
const LOST: &str = "CONNECTION_LOST";
const CHECKSUM: &str = "CHECKSUM";

struct Body {
    status: u16,
    /// First byte of a partial answer.
    from: Option<u64>,
    rest: Vec<u8>,
    conn: Conn,
}

fn connect(t: &Target, hosts: Hosts) -> NetResult<Conn> {
    let addrs: Vec<_> = (t.host.as_str(), t.port)
        .to_socket_addrs()
        .map_err(|_| NetError::Msg(LOST.into()))?
        .collect();
    let public = hosts == Hosts::Catalog;
    if public && addrs.iter().any(|a| !is_public_ip(&a.ip())) {
        return msg(format!("“{}” is not a public address.", t.host));
    }
    let tcp = addrs
        .iter()
        .find_map(|a| netio::connect_ip(a.ip(), a.port()).ok())
        .ok_or(NetError::Msg(LOST.into()))?;
    tcp.set_read_timeout(Some(Duration::from_secs(20)))?;
    let conn = if t.tls {
        netio::tls(tcp, &t.host, &Trust::Verify)?
    } else {
        Conn::Plain(tcp)
    };
    conn.tcp()
        .set_read_timeout(Some(Duration::from_millis(500)))?;
    Ok(conn)
}

/// One read that notices a cancel; Ok(0) is the end.
fn read_some(conn: &mut Conn, buf: &mut [u8], job: &str) -> NetResult<usize> {
    let start = Instant::now();
    loop {
        check_cancel(job)?;
        match conn.read(buf) {
            Ok(n) => return Ok(n),
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                if start.elapsed() > IDLE {
                    return msg(LOST);
                }
            }
            Err(_) => return msg(LOST),
        }
    }
}

/// Asks for `url` from byte `from` on and follows redirects.
fn open(url: &str, from: u64, hosts: Hosts, job: &str) -> NetResult<Body> {
    let mut url = url.to_string();
    for _ in 0..6 {
        let t = parse_url(&url).map_err(NetError::Msg)?;
        if !host_ok(&t, hosts) {
            return msg(format!(
                "The download leads to “{}”, which is not allowed.",
                t.host
            ));
        }
        let mut conn = connect(&t, hosts)?;
        let range = if from > 0 {
            format!("Range: bytes={from}-\r\n")
        } else {
            String::new()
        };
        conn.write_all(
            format!(
                "GET {} HTTP/1.1\r\nHost: {}\r\nUser-Agent: {USER_AGENT}\r\nAccept: */*\r\nAccept-Encoding: identity\r\n{range}Connection: close\r\n\r\n",
                t.path, t.host
            )
            .as_bytes(),
        )?;
        conn.flush()?;
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        let (status, headers, start) = loop {
            let n = read_some(&mut conn, &mut chunk, job)?;
            if n == 0 || buf.len() > 64 * 1024 {
                return msg(LOST);
            }
            buf.extend_from_slice(&chunk[..n]);
            if let Some(h) = parse_head(&buf) {
                break h;
            }
        };
        let header = |k: &str| {
            headers
                .iter()
                .find(|(n, _)| n == k)
                .map(|(_, v)| v.as_str())
        };
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let to = header("location").unwrap_or_default();
            url = if to.starts_with('/') {
                let scheme = if t.tls { "https" } else { "http" };
                format!("{scheme}://{}:{}{to}", t.host, t.port)
            } else {
                to.to_string()
            };
            continue;
        }
        if header("transfer-encoding").is_some() {
            return msg("The server sent an invalid response.");
        }
        // "bytes 100-199/200"
        let from = header("content-range")
            .and_then(|v| v.strip_prefix("bytes ")?.split('-').next()?.parse().ok());
        return Ok(Body {
            status,
            from,
            rest: buf.split_off(start),
            conn,
        });
    }
    msg("The server redirects too often.")
}

pub fn part(dest: &Path) -> PathBuf {
    let mut p = dest.as_os_str().to_owned();
    p.push(".part");
    p.into()
}

/// Bytes of an unfinished download.
pub fn partial(dest: &Path) -> u64 {
    fs::metadata(part(dest)).map_or(0, |m| m.len())
}

/// Present with the right size (its checksum was compared before it got this name).
pub fn present(path: &Path, size: u64) -> bool {
    fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == size)
}

/// `DISK_FULL:<bytes needed>:<bytes free>`
fn disk_full(need: u64, free: u64) -> NetError {
    NetError::Msg(format!("DISK_FULL:{need}:{free}"))
}

fn write_error(e: std::io::Error, dest: &Path, left: u64) -> NetError {
    if e.kind() == std::io::ErrorKind::StorageFull {
        return disk_full(left, crate::device::free_space(dest).unwrap_or(0));
    }
    NetError::Msg(format!("The file could not be written: {e}"))
}

/// One download per file at a time.
struct Claim(PathBuf);
static ACTIVE: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
impl Claim {
    fn take(p: PathBuf) -> NetResult<Self> {
        let mut g = ACTIVE.lock().unwrap_or_else(PoisonError::into_inner);
        if !g.get_or_insert_with(HashSet::new).insert(p.clone()) {
            return msg("This file is already being downloaded.");
        }
        Ok(Claim(p))
    }
}
impl Drop for Claim {
    fn drop(&mut self) {
        if let Some(s) = ACTIVE
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_mut()
        {
            s.remove(&self.0);
        }
    }
}

/// True while `dest` is being downloaded.
pub fn busy(dest: &Path) -> bool {
    ACTIVE
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_ref()
        .is_some_and(|s| s.contains(dest))
}

/// Downloads `item` to `dest`, or continues. `progress` gets the bytes that are there.
pub fn fetch(
    item: &Item,
    dest: &Path,
    hosts: Hosts,
    job: &str,
    free: impl Fn(&Path) -> Option<u64>,
    mut progress: impl FnMut(u64),
) -> NetResult<()> {
    if present(dest, item.size) {
        return Ok(());
    }
    let _claim = Claim::take(dest.to_path_buf())?;
    let dir = dest
        .parent()
        .ok_or(NetError::Msg("No folder was given.".into()))?;
    fs::create_dir_all(dir).map_err(|e| write_error(e, dest, item.size))?;
    let part = part(dest);
    if partial(dest) > item.size {
        let _ = fs::remove_file(&part);
    }
    let left = item.size - partial(dest);
    if let Some(have) = free(dir) {
        if have < left + SPARE {
            return Err(disk_full(left + SPARE, have));
        }
    }

    // continue the checksum over what is already there
    let mut sha = Sha256::new();
    let mut done = 0u64;
    let mut chunk = vec![0u8; 256 * 1024];
    if let Ok(mut f) = File::open(&part) {
        loop {
            check_cancel(job)?;
            match f.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    sha.update(&chunk[..n]);
                    done += n as u64;
                }
                Err(e) => return Err(write_error(e, dest, left)),
            }
        }
    }
    // not `append`: on Windows such a file cannot be emptied when the server starts over
    let mut out = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&part)
        .and_then(|mut f| f.seek(SeekFrom::Start(done)).map(|_| f))
        .map_err(|e| write_error(e, dest, left))?;
    progress(done);

    let mut failures = 0;
    while done < item.size {
        let before = done;
        let r = (|| -> NetResult<()> {
            let mut b = open(item.url, done, hosts, job)?;
            match (b.status, b.from) {
                (206, Some(from)) if from == done => {}
                (200, _) => {
                    // the server starts over, so this side does too
                    if done > 0 {
                        out.set_len(0)
                            .and_then(|()| out.seek(SeekFrom::Start(0)))
                            .map_err(|e| write_error(e, dest, item.size))?;
                        sha = Sha256::new();
                        done = 0;
                    }
                }
                (s, _) if s == 429 || s >= 500 => return msg(LOST),
                (s, _) => return msg(format!("The server answered with HTTP {s}.")),
            }
            let mut data = std::mem::take(&mut b.rest);
            loop {
                if done + data.len() as u64 > item.size {
                    return msg(CHECKSUM); // longer than the catalog says: not the file we want
                }
                out.write_all(&data)
                    .map_err(|e| write_error(e, dest, item.size - done))?;
                sha.update(&data);
                done += data.len() as u64;
                progress(done);
                if done == item.size {
                    return Ok(());
                }
                let n = read_some(&mut b.conn, &mut chunk, job)?;
                if n == 0 {
                    return msg(LOST);
                }
                data.clear();
                data.extend_from_slice(&chunk[..n]);
            }
        })();
        match r {
            Ok(()) => {}
            Err(NetError::Msg(m)) if m == CHECKSUM => {
                drop(out);
                let _ = fs::remove_file(&part);
                return msg(CHECKSUM);
            }
            Err(NetError::Msg(m)) if m == LOST => {
                failures = if done > before { 1 } else { failures + 1 };
                if failures >= ATTEMPTS {
                    return msg(LOST);
                }
                let wait = Instant::now();
                while wait.elapsed() < Duration::from_millis(400) * failures {
                    check_cancel(job)?;
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
            Err(e) => return Err(e),
        }
    }
    out.sync_all().map_err(|e| write_error(e, dest, 0))?;
    drop(out);
    let got: String = sha.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != item.sha256 {
        let _ = fs::remove_file(&part);
        return msg(CHECKSUM);
    }
    fs::rename(&part, dest).map_err(|e| write_error(e, dest, 0))
}

/// Unpacks a checked archive into `dir` (all or nothing). Entries that point outside are refused.
pub fn unpack(archive: &Path, dir: &Path) -> Result<(), String> {
    let mut tmp = dir.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let r = extract(archive, &tmp).and_then(|()| {
        let _ = fs::remove_dir_all(dir);
        fs::rename(&tmp, dir).map_err(|e| e.to_string())
    });
    if r.is_err() {
        let _ = fs::remove_dir_all(&tmp);
    }
    r
}

#[cfg(windows)]
fn extract(archive: &Path, dir: &Path) -> Result<(), String> {
    let file = File::open(archive).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    for i in 0..zip.len() {
        let mut e = zip.by_index(i).map_err(|e| e.to_string())?;
        let rel = e
            .enclosed_name()
            .ok_or("The archive contains a file outside its folder.")?;
        let to = dir.join(rel);
        if e.is_dir() {
            fs::create_dir_all(&to).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = to.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let mut out = File::create(&to).map_err(|e| e.to_string())?;
        std::io::copy(&mut e, &mut out).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(unix)]
fn extract(archive: &Path, dir: &Path) -> Result<(), String> {
    let file = File::open(archive).map_err(|e| e.to_string())?;
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(file));
    for e in tar.entries().map_err(|e| e.to_string())? {
        let mut e = e.map_err(|e| e.to_string())?;
        // false for an entry that points outside `dir`
        if !e.unpack_in(dir).map_err(|e| e.to_string())? {
            return Err("The archive contains a file outside its folder.".into());
        }
    }
    Ok(())
}

/// Finds a file by name below `dir` (archives put everything into a folder of their own).
pub fn find(dir: &Path, name: &str) -> Option<PathBuf> {
    let direct = dir.join(name);
    if direct.is_file() {
        return Some(direct);
    }
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .find_map(|e| find(&e.path(), name))
}

#[cfg(test)]
#[path = "packs/tests.rs"]
mod tests;
