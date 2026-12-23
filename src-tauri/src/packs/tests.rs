//! Downloads against a small HTTP server in this process.

use super::*;
use std::net::TcpListener;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

fn data() -> Vec<u8> {
    (0..700_000u32)
        .flat_map(|i| (i ^ 0x5a5a).to_le_bytes())
        .collect()
}
fn hash(b: &[u8]) -> String {
    Sha256::digest(b)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

struct Server {
    url: String,
    /// `Range` of every request.
    asked: Arc<Mutex<Vec<Option<u64>>>>,
}

/// Serves `body`. `cut` ends the first answers after that many bytes; `ranges` false ignores `Range`.
fn serve(body: Vec<u8>, cut: Vec<usize>, ranges: bool) -> Server {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!(
        "http://127.0.0.1:{}/redirect",
        l.local_addr().unwrap().port()
    );
    let asked = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&asked);
    thread::spawn(move || {
        let mut cuts = cut.into_iter();
        for s in l.incoming() {
            let mut s = s.unwrap();
            let mut head = Vec::new();
            let mut b = [0u8; 1024];
            while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = s.read(&mut b).unwrap();
                if n == 0 {
                    break;
                }
                head.extend_from_slice(&b[..n]);
            }
            let head = String::from_utf8(head).unwrap();
            if head.starts_with("GET /redirect") {
                let _ = s.write_all(
                    b"HTTP/1.1 302 Found\r\nLocation: /file\r\nContent-Length: 0\r\n\r\n",
                );
                continue;
            }
            let from = head.lines().find_map(|l| {
                l.strip_prefix("Range: bytes=")?
                    .strip_suffix('-')?
                    .parse::<u64>()
                    .ok()
            });
            log.lock().unwrap().push(from);
            let start = from.filter(|_| ranges).unwrap_or(0) as usize;
            let rest = &body[start.min(body.len())..];
            let status = if start > 0 {
                format!(
                    "206 Partial Content\r\nContent-Range: bytes {start}-{}/{}",
                    body.len() - 1,
                    body.len()
                )
            } else {
                "200 OK".into()
            };
            let _ = s.write_all(
                format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\n\r\n",
                    rest.len()
                )
                .as_bytes(),
            );
            let n = cuts.next().unwrap_or(rest.len()).min(rest.len());
            let _ = s.write_all(&rest[..n]);
        }
    });
    Server { url, asked }
}

struct Dir(PathBuf);
impl Dir {
    fn new() -> Self {
        static N: AtomicU32 = AtomicU32::new(0);
        let p = std::env::temp_dir().join(format!(
            "of-packs-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&p).unwrap();
        Dir(p)
    }
    fn file(&self) -> PathBuf {
        self.0.join("models").join("m.gguf")
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn get(s: &Server, body: &[u8], sha: &str, to: &Path, job: &str) -> Result<(), String> {
    let item = Item {
        url: &s.url,
        size: body.len() as u64,
        sha256: sha,
    };
    fetch(&item, to, Hosts::Loopback, job, |_| Some(u64::MAX), |_| {}).map_err(|e| e.to_string())
}

#[test]
fn a_broken_connection_continues_where_it_stopped() {
    let (d, body) = (Dir::new(), data());
    let s = serve(body.clone(), vec![1_000_000, 500_000], true);
    get(&s, &body, &hash(&body), &d.file(), "").unwrap();
    assert_eq!(fs::read(d.file()).unwrap(), body);
    let asked = s.asked.lock().unwrap().clone();
    assert_eq!(asked, [None, Some(1_000_000), Some(1_500_000)]);
    assert_eq!(partial(&d.file()), 0);
}

#[test]
fn an_unfinished_file_continues_after_a_restart() {
    let (d, body) = (Dir::new(), data());
    fs::create_dir_all(d.file().parent().unwrap()).unwrap();
    fs::write(part(&d.file()), &body[..123_456]).unwrap();
    let s = serve(body.clone(), vec![], true);
    get(&s, &body, &hash(&body), &d.file(), "").unwrap();
    assert_eq!(fs::read(d.file()).unwrap(), body);
    assert_eq!(*s.asked.lock().unwrap(), [Some(123_456)]);
}

#[test]
fn a_server_without_ranges_starts_over() {
    let (d, body) = (Dir::new(), data());
    fs::create_dir_all(d.file().parent().unwrap()).unwrap();
    fs::write(part(&d.file()), b"something else").unwrap();
    let s = serve(body.clone(), vec![], false);
    get(&s, &body, &hash(&body), &d.file(), "").unwrap();
    assert_eq!(fs::read(d.file()).unwrap(), body);
}

#[test]
fn a_wrong_checksum_deletes_the_file() {
    let (d, body) = (Dir::new(), data());
    let mut other = body.clone();
    other[4242] ^= 1;
    let s = serve(other, vec![], true);
    let e = get(&s, &body, &hash(&body), &d.file(), "").unwrap_err();
    assert_eq!(e, CHECKSUM);
    assert!(!d.file().exists() && partial(&d.file()) == 0);
    // a file that is too long is refused before it is complete
    let mut long = body.clone();
    long.push(0);
    let s = serve(long, vec![], true);
    assert_eq!(
        get(&s, &body, &hash(&body), &d.file(), "").unwrap_err(),
        CHECKSUM
    );
    assert!(!d.file().exists() && !part(&d.file()).exists());
}

#[test]
fn a_full_disk_is_noticed_before_the_download() {
    let (d, body) = (Dir::new(), data());
    let s = serve(body.clone(), vec![], true);
    let sha = hash(&body);
    let item = Item {
        url: &s.url,
        size: body.len() as u64,
        sha256: &sha,
    };
    let e = fetch(
        &item,
        &d.file(),
        Hosts::Loopback,
        "",
        |_| Some(1000),
        |_| {},
    )
    .unwrap_err();
    assert_eq!(
        e.to_string(),
        format!("DISK_FULL:{}:1000", body.len() as u64 + SPARE)
    );
    assert!(s.asked.lock().unwrap().is_empty(), "nothing was requested");
    let full = std::io::Error::from(std::io::ErrorKind::StorageFull);
    assert!(write_error(full, &d.0, 5)
        .to_string()
        .starts_with("DISK_FULL:5:"));
}

#[test]
fn cancel_keeps_what_is_there() {
    let (d, body) = (Dir::new(), data());
    let s = serve(body.clone(), vec![], true);
    let sha = hash(&body);
    let item = Item {
        url: &s.url,
        size: body.len() as u64,
        sha256: &sha,
    };
    let mut seen = 0;
    let e = fetch(
        &item,
        &d.file(),
        Hosts::Loopback,
        "packs-cancel",
        |_| None,
        |n| {
            if n > 100_000 && seen == 0 {
                seen = n;
                netio::net_cancel("packs-cancel".into());
            }
        },
    )
    .unwrap_err();
    assert_eq!(e.to_string(), "CANCELLED");
    assert!(partial(&d.file()) >= seen && !d.file().exists());
    assert!(!busy(&d.file()));
    get(&s, &body, &sha, &d.file(), "").unwrap();
}

#[test]
fn only_the_catalog_hosts_over_https() {
    let ok = |u: &str| host_ok(&parse_url(u).unwrap(), Hosts::Catalog);
    assert!(ok("https://huggingface.co/a"));
    assert!(ok("https://us.aws.cdn.hf.co/a"));
    assert!(ok("https://release-assets.githubusercontent.com/a"));
    assert!(!ok("http://huggingface.co/a"));
    assert!(!ok("https://huggingface.co:8443/a"));
    assert!(!ok("https://evilhuggingface.co/a"));
    assert!(!ok("https://huggingface.co.evil.example/a"));
    assert!(!ok("https://127.0.0.1/a"));
}

#[test]
fn the_catalog_is_complete() {
    let c = catalog();
    let hex = |s: &str| s.len() == 64 && s.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'));
    for m in &c.models {
        assert!(
            hex(&m.sha256) && m.size > 0 && m.kv_bytes_per_token > 0,
            "{}",
            m.id
        );
        assert!(host_ok(&parse_url(&m.url).unwrap(), Hosts::Catalog));
        assert!(m.url.contains(&m.version) && m.url.ends_with(&m.file));
        assert!(!m.file.contains(['/', '\\']));
        assert!(["Apache-2.0", "MIT"].contains(&m.license.as_str()));
    }
    for f in &c.engine.files {
        assert!(hex(&f.sha256) && f.url.contains(&c.engine.version));
        assert!(host_ok(&parse_url(&f.url).unwrap(), Hosts::Catalog));
        assert_eq!(f.url.ends_with(".zip"), f.os == "windows");
    }
}
