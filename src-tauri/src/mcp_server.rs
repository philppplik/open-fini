//! MCP server of the Proto Studio: the Streamable HTTP transport (MCP 2025-11-25) on the loopback interface.
//!
//! Off by default; the page starts it from *Settings ▸ Artificial intelligence ▸ MCP server* with the SHA-256
//! hashes of the tokens it generated (256 bits each, one per connection). This side only terminates HTTP and enforces the transport rules; every
//! JSON-RPC message is forwarded to the main window (event `openfini://mcp`) and answered through `mcp_server_reply`,
//! so the protocol logic exists once, in `app/src/engine/mcp/server.js`. Rules (docs/mcp-server.md):
//!
//! * binds 127.0.0.1 and, when the system has IPv6, `[::1]` on the same port (clients that resolve `localhost` to
//!   `::1` first connect at once); nothing else, one path (`/mcp`); a peer that is not a loopback address is closed;
//! * DNS rebinding: the `Host` header must be `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`;
//! * browsers: a request with an `Origin` header is refused unless the origin is the app itself;
//! * every request needs `Authorization: Bearer <token>`: its hash is compared with every known one in constant time and
//!   gives the connection, whose id goes to the page with the message; a token never appears in a response or a log;
//! * sessions: `Mcp-Session-Id` from the page's answer to `initialize`; unknown sessions, and those of
//!   another connection, get 404; a connection the page takes off the list ends at once;
//! * limits: 16 KiB of headers, 4 MiB bodies (Content-Length required), 64 connections, 30 s per answer;
//! * the endpoint file (`<app data>/mcp-endpoint.json`: URL, process id, and the shared token of versions
//!   before 1.4.0 as long as that connection exists) for `ofini mcp` is written with
//!   user-only permissions (0600 on Unix; the per-user profile folder on Windows) and removed on stop and exit;
//! * the commands answer the main window only (capabilities/mcp-server.json and a label check).

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const MAIN_WINDOW: &str = "main";
const EVENT: &str = "openfini://mcp";
const PATH: &str = "/mcp";
const MAX_HEAD: usize = 16 * 1024;
pub const MAX_BODY: usize = 4 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 64;
const MAX_STREAMS: usize = 4;
const REPLY_TIMEOUT: Duration = Duration::from_secs(30);
/// A whole request header, and a whole body, must arrive within this time.
const HEAD_TIMEOUT: Duration = Duration::from_secs(10);
const BODY_TIMEOUT: Duration = Duration::from_secs(60);
pub const PROTOCOLS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];
const ENDPOINT_FILE: &str = "mcp-endpoint.json";

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

// ------------------------------------------------------------------ pure checks (unit tested)

/// A parsed request head.
#[derive(Debug, Default)]
pub struct Head {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
}

impl Head {
    /// The first header of that name (case-insensitive), trimmed.
    pub fn get(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
    fn count(&self, name: &str) -> usize {
        self.headers
            .iter()
            .filter(|(k, _)| k.eq_ignore_ascii_case(name))
            .count()
    }
}

/// Parses the request line and headers (`buf` ends with the blank line). None for malformed input.
pub fn parse_head(buf: &[u8]) -> Option<Head> {
    let text = std::str::from_utf8(buf).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let method = first.next()?.to_string();
    let target = first.next()?.to_string();
    if !first.next()?.starts_with("HTTP/1.") {
        return None;
    }
    let mut headers = Vec::new();
    for l in lines {
        if l.is_empty() {
            continue;
        }
        let (k, v) = l.split_once(':')?;
        if k.is_empty() || k.contains(' ') {
            return None;
        }
        headers.push((k.to_string(), v.trim().to_string()));
    }
    let path = target.split(['?', '#']).next().unwrap_or("").to_string();
    Some(Head {
        method,
        path,
        headers,
    })
}

/// DNS-rebinding protection: the Host header must name this computer and this port.
pub fn host_ok(host: Option<&str>, port: u16) -> bool {
    let Some(host) = host else { return false };
    let host = host.to_ascii_lowercase();
    [
        format!("127.0.0.1:{port}"),
        format!("localhost:{port}"),
        format!("[::1]:{port}"),
    ]
    .contains(&host)
}

/// Defense in depth: only loopback peers (`127.0.0.0/8`, `::1`, or IPv4-mapped loopback) may talk to the server.
pub fn loopback_peer(addr: &SocketAddr) -> bool {
    match addr.ip() {
        IpAddr::V4(v4) => v4.is_loopback(),
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback())
        }
    }
}

/// Binds the loopback listeners: 127.0.0.1 on `port` (0: a free port) and, best effort, `[::1]` on the same port.
/// IPv6 is optional: no IPv6 stack, or the port taken there by another program, leaves the IPv4 listener alone.
pub fn bind_loopback(port: u16) -> std::io::Result<(TcpListener, Option<TcpListener>, u16)> {
    let v4 = TcpListener::bind(("127.0.0.1", port))?;
    let port = v4.local_addr()?.port();
    let v6 = TcpListener::bind((Ipv6Addr::LOCALHOST, port)).ok();
    Ok((v4, v6, port))
}

/// Requests from web pages carry an Origin; only the app's own origins may call (MCP security best practice).
pub fn origin_ok(origin: Option<&str>) -> bool {
    match origin {
        None => true,
        Some(o) => matches!(
            o.to_ascii_lowercase().as_str(),
            "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost"
        ),
    }
}

/// Constant-time comparison (the length is not secret: tokens have a fixed length).
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// A connection: the id the page gave it and the SHA-256 of its token (lower-case hex).
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Client {
    id: String,
    hash: String,
}

impl Client {
    fn valid(&self) -> bool {
        (1..=64).contains(&self.id.len())
            && self.id.bytes().all(|b| b.is_ascii_alphanumeric())
            && self.hash.len() == 64
            && self
                .hash
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    }
}

pub fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The connection of `Authorization: Bearer <token>`. Every hash is compared, each in constant time.
pub fn client_of<'a>(auth: Option<&str>, clients: &'a [Client]) -> Option<&'a Client> {
    let (scheme, value) = auth?.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") || !valid_token(value.trim()) {
        return None;
    }
    let hash = hash_token(value.trim());
    clients.iter().fold(None, |hit, c| {
        if ct_eq(c.hash.as_bytes(), hash.as_bytes()) {
            Some(c)
        } else {
            hit
        }
    })
}

/// Tokens the page may set: 32 to 128 characters of base64url or hex.
pub fn valid_token(token: &str) -> bool {
    (32..=128).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Session ids: visible ASCII only (MCP spec), at most 128 characters.
pub fn valid_session(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

/// The transport checks of one request, in order: path, Host, Origin, token, method, headers, size.
/// Ok(content length) or Err((status, reason)).
pub fn check(head: &Head, port: u16, clients: &[Client]) -> Result<usize, (u16, &'static str)> {
    if head.path != PATH {
        return Err((404, "Not found"));
    }
    if head.count("host") != 1 || !host_ok(head.get("host"), port) {
        return Err((403, "Forbidden host"));
    }
    if head.count("origin") > 1 || !origin_ok(head.get("origin")) {
        return Err((403, "Forbidden origin"));
    }
    if client_of(head.get("authorization"), clients).is_none() {
        return Err((401, "Unauthorized"));
    }
    if !matches!(head.method.as_str(), "POST" | "GET" | "DELETE") {
        return Err((405, "Method not allowed"));
    }
    if let Some(v) = head.get("mcp-protocol-version") {
        if !PROTOCOLS.contains(&v) {
            return Err((400, "Unsupported MCP-Protocol-Version"));
        }
    }
    if let Some(s) = head.get("mcp-session-id") {
        if !valid_session(s) {
            return Err((400, "Bad Mcp-Session-Id"));
        }
    }
    if head.get("transfer-encoding").is_some() {
        return Err((411, "Content-Length required"));
    }
    if head.method == "POST" {
        let ct = head.get("content-type").unwrap_or("").to_ascii_lowercase();
        if !ct.starts_with("application/json") {
            return Err((415, "Content-Type must be application/json"));
        }
        if head.count("content-length") != 1 {
            return Err((411, "Content-Length required"));
        }
        let len: usize = head
            .get("content-length")
            .and_then(|v| v.parse().ok())
            .ok_or((400, "Bad Content-Length"))?;
        if len > MAX_BODY {
            return Err((413, "Request larger than 4 MiB"));
        }
        if len == 0 {
            return Err((400, "Empty body"));
        }
        return Ok(len);
    }
    if head.method == "GET"
        && !head
            .get("accept")
            .unwrap_or("")
            .to_ascii_lowercase()
            .contains("text/event-stream")
    {
        return Err((405, "GET needs Accept: text/event-stream"));
    }
    Ok(0)
}

/// One server-sent event carrying a JSON-RPC message (multi-line data is split as the SSE format requires).
pub fn sse_event(body: &str) -> String {
    let mut s = String::from("event: message\n");
    for line in body.split('\n') {
        s.push_str("data: ");
        s.push_str(line.trim_end_matches('\r'));
        s.push('\n');
    }
    s.push('\n');
    s
}

// ------------------------------------------------------------------ server

struct Reply {
    status: u16,
    body: String,
    session: Option<String>,
}

struct Srv {
    app: AppHandle,
    clients: Mutex<Vec<Client>>,
    port: u16,
    ipv6: bool,
    stop: AtomicBool,
    next: AtomicU64,
    conns: AtomicUsize,
    pending: Mutex<HashMap<u64, Sender<Reply>>>,
    sessions: Mutex<HashMap<String, Client>>,
    streams: Mutex<HashMap<String, Vec<Arc<EventStream>>>>,
}

/// An open event stream of a client. `turn` keeps two messages apart; closing does not wait for it.
struct EventStream {
    io: TcpStream,
    turn: Mutex<()>,
}

impl EventStream {
    fn send(&self, ev: &str) -> bool {
        let _turn = lock(&self.turn);
        (&self.io).write_all(ev.as_bytes()).is_ok()
    }
}

/// Sends to the streams of one session (or of all). A slow client holds up nobody else: the list is not locked meanwhile.
fn send_event(
    streams: &Mutex<HashMap<String, Vec<Arc<EventStream>>>>,
    session: Option<&str>,
    ev: &str,
) -> usize {
    let list: Vec<Arc<EventStream>> = lock(streams)
        .iter()
        .filter(|(id, _)| session.is_none_or(|x| x == *id))
        .flat_map(|(_, l)| l.iter().cloned())
        .collect();
    let (good, bad): (Vec<_>, Vec<_>) = list.into_iter().partition(|s| s.send(ev));
    if !bad.is_empty() {
        for l in lock(streams).values_mut() {
            l.retain(|s| !bad.iter().any(|b| Arc::ptr_eq(b, s)));
        }
    }
    good.len()
}

/// Reads the next bytes, at the latest until `end`: a client that sends one byte now and then does not hold a connection.
fn read_by(stream: &mut TcpStream, chunk: &mut [u8], end: Instant) -> Option<usize> {
    let left = end.checked_duration_since(Instant::now())?;
    if left.is_zero() {
        return None;
    }
    stream
        .set_read_timeout(Some(left.min(Duration::from_secs(10))))
        .ok()?;
    stream.read(chunk).ok().filter(|n| *n > 0)
}

/// Managed state: the running server, if any.
#[derive(Default)]
pub struct McpServer(Mutex<Option<Arc<Srv>>>);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    port: u16,
    url: String,
    sessions: usize,
    endpoint_file: String,
    /// whether `[::1]` is bound as well
    ipv6: bool,
}

fn status(s: &Srv) -> Status {
    Status {
        port: s.port,
        url: format!("http://127.0.0.1:{}{PATH}", s.port),
        sessions: lock(&s.sessions).len(),
        ipv6: s.ipv6,
        endpoint_file: endpoint_file(&s.app)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
    }
}

fn reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        411 => "Length Required",
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Error",
    }
}

fn respond(stream: &mut TcpStream, code: u16, ctype: &str, body: &[u8], extra: &str) {
    let auth = if code == 401 {
        "WWW-Authenticate: Bearer realm=\"OpenFini\"\r\n"
    } else {
        ""
    };
    let head = format!(
        "HTTP/1.1 {code} {}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n{auth}{extra}Connection: close\r\n\r\n",
        reason(code),
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn plain(stream: &mut TcpStream, code: u16, text: &str) {
    respond(
        stream,
        code,
        "text/plain; charset=utf-8",
        text.as_bytes(),
        "",
    );
}

#[derive(Serialize, Clone)]
struct Request {
    kind: &'static str,
    id: u64,
    client: String,
    session: Option<String>,
    body: String,
}

fn handle(srv: &Arc<Srv>, mut stream: TcpStream) {
    if !stream.peer_addr().is_ok_and(|a| loopback_peer(&a)) {
        let _ = stream.shutdown(Shutdown::Both);
        return;
    }
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let by = Instant::now() + HEAD_TIMEOUT;
    let end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        if buf.len() > MAX_HEAD {
            return plain(&mut stream, 400, "Headers too large");
        }
        match read_by(&mut stream, &mut chunk, by) {
            None => return,
            Some(n) => buf.extend_from_slice(&chunk[..n]),
        }
    };
    let Some(head) = parse_head(&buf[..end]) else {
        return plain(&mut stream, 400, "Bad request");
    };
    let clients = lock(&srv.clients).clone();
    let len = match check(&head, srv.port, &clients) {
        Ok(n) => n,
        Err((code, why)) => return plain(&mut stream, code, why),
    };
    let Some(client) = client_of(head.get("authorization"), &clients) else {
        return plain(&mut stream, 401, "Unauthorized");
    };
    let session = head.get("mcp-session-id").map(str::to_string);
    if let Some(s) = &session {
        if lock(&srv.sessions).get(s) != Some(client) {
            return plain(&mut stream, 404, "Unknown session");
        }
    }
    match head.method.as_str() {
        "DELETE" => {
            let Some(s) = session else {
                return plain(&mut stream, 400, "Mcp-Session-Id required");
            };
            drop_session(srv, &s);
            let _ = srv.app.emit_to(
                MAIN_WINDOW,
                EVENT,
                Request {
                    kind: "close",
                    id: 0,
                    client: client.id.clone(),
                    session: Some(s),
                    body: String::new(),
                },
            );
            plain(&mut stream, 200, "")
        }
        "GET" => {
            let Some(s) = session else {
                return plain(&mut stream, 400, "Mcp-Session-Id required");
            };
            let mut map = lock(&srv.streams);
            if !lock(&srv.sessions).contains_key(&s) {
                return plain(&mut stream, 404, "Unknown session"); // ended meanwhile
            }
            let list = map.entry(s).or_default();
            if list.len() >= MAX_STREAMS {
                return plain(&mut stream, 503, "Too many streams");
            }
            let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: keep-alive\r\n\r\n: openfini\n\n";
            if stream.write_all(head.as_bytes()).is_err() {
                return;
            }
            let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
            list.push(Arc::new(EventStream {
                io: stream,
                turn: Mutex::new(()),
            }));
        }
        _ => {
            let mut body = buf[end..].to_vec();
            let by = Instant::now() + BODY_TIMEOUT;
            while body.len() < len {
                match read_by(&mut stream, &mut chunk, by) {
                    None => return,
                    Some(n) => body.extend_from_slice(&chunk[..n]),
                }
            }
            body.truncate(len);
            let Ok(body) = String::from_utf8(body) else {
                return plain(&mut stream, 400, "The body is not UTF-8");
            };
            let id = srv.next.fetch_add(1, Ordering::Relaxed);
            let (tx, rx) = channel();
            lock(&srv.pending).insert(id, tx);
            let sent = srv.app.emit_to(
                MAIN_WINDOW,
                EVENT,
                Request {
                    kind: "request",
                    id,
                    client: client.id.clone(),
                    session,
                    body,
                },
            );
            let reply = if sent.is_ok() {
                rx.recv_timeout(REPLY_TIMEOUT).ok()
            } else {
                None
            };
            lock(&srv.pending).remove(&id);
            let Some(r) = reply else {
                return plain(&mut stream, 504, "OpenFini did not answer in time");
            };
            let mut extra = String::new();
            {
                let known = lock(&srv.clients); // held, so that no session outlives its connection
                if !known.contains(client) {
                    drop(known);
                    return plain(&mut stream, 401, "Unauthorized"); // forgotten while it waited
                }
                if let Some(s) = r.session.filter(|s| valid_session(s)) {
                    lock(&srv.sessions).insert(s.clone(), client.clone());
                    extra = format!("Mcp-Session-Id: {s}\r\n");
                }
            }
            if r.status == 202 || r.body.is_empty() {
                respond(&mut stream, 202, "text/plain", b"", &extra);
            } else {
                respond(
                    &mut stream,
                    r.status,
                    "application/json",
                    r.body.as_bytes(),
                    &extra,
                );
            }
        }
    }
}

fn drop_session(srv: &Srv, session: &str) {
    lock(&srv.sessions).remove(session);
    if let Some(list) = lock(&srv.streams).remove(session) {
        for s in list {
            let _ = s.io.shutdown(Shutdown::Both);
        }
    }
}

/// Replaces the known connections; sessions of one that is gone or has a new token end.
fn set_clients(srv: &Srv, clients: Vec<Client>) {
    let mut known = lock(&srv.clients);
    *known = clients;
    let gone: Vec<String> = lock(&srv.sessions)
        .iter()
        .filter(|(_, c)| !known.contains(c))
        .map(|(s, _)| s.clone())
        .collect();
    drop(known);
    for s in gone {
        drop_session(srv, &s);
    }
}

fn accept_loop(srv: Arc<Srv>, listener: TcpListener) {
    for conn in listener.incoming() {
        if srv.stop.load(Ordering::Relaxed) {
            break;
        }
        let Ok(mut stream) = conn else { continue };
        if srv.conns.load(Ordering::Relaxed) >= MAX_CONNECTIONS {
            plain(&mut stream, 503, "Busy");
            continue;
        }
        srv.conns.fetch_add(1, Ordering::Relaxed);
        let s = Arc::clone(&srv);
        let spawned = thread::Builder::new()
            .name("mcp-conn".into())
            .spawn(move || {
                handle(&s, stream);
                s.conns.fetch_sub(1, Ordering::Relaxed);
            });
        if spawned.is_err() {
            srv.conns.fetch_sub(1, Ordering::Relaxed);
        }
    }
}

fn endpoint_file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join(ENDPOINT_FILE))
}

/// Writes the endpoint file for `ofini mcp`, readable by this user only.
fn write_endpoint(app: &AppHandle, port: u16, shared: Option<&str>) -> Result<(), String> {
    let path = endpoint_file(app).ok_or("No app data folder.")?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut body = serde_json::json!({
        "url": format!("http://127.0.0.1:{port}{PATH}"),
        "pid": std::process::id(),
    });
    if let Some(token) = shared {
        body["token"] = token.into();
    }
    let body = body.to_string();
    let _ = fs::remove_file(&path); // a new file gets the permissions below, whatever the old one had
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&path).map_err(|e| e.to_string())?;
    f.write_all(body.as_bytes()).map_err(|e| e.to_string())
}

fn stop_server(app: &AppHandle, srv: &Srv) {
    srv.stop.store(true, Ordering::Relaxed);
    let _ = TcpStream::connect(("127.0.0.1", srv.port));
    if srv.ipv6 {
        let _ = TcpStream::connect((Ipv6Addr::LOCALHOST, srv.port));
    }
    lock(&srv.pending).clear(); // waiting requests answer 504
    let all: Vec<String> = lock(&srv.sessions).keys().cloned().collect();
    for s in all {
        drop_session(srv, &s);
    }
    if let Some(p) = endpoint_file(app) {
        let _ = fs::remove_file(p);
    }
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err("The MCP server can only be controlled from the main window.".into())
    }
}

/// Starts the server, or gives the running one a new list of connections (it restarts when the port changed).
/// `shared`: the token of the time before each connection had its own, for the endpoint file.
#[tauri::command]
pub fn mcp_server_start(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, McpServer>,
    clients: Vec<Client>,
    shared: Option<String>,
    port: Option<u16>,
) -> Result<Status, String> {
    main_only(&window)?;
    if !clients.iter().all(Client::valid) || !shared.as_deref().is_none_or(valid_token) {
        return Err("A connection of the MCP server is not valid.".into());
    }
    let want = port.filter(|p| *p >= 1024);
    let mut slot = lock(&state.0);
    if let Some(s) = slot.as_ref() {
        if want.is_none_or(|p| p == s.port) {
            set_clients(s, clients);
            write_endpoint(&app, s.port, shared.as_deref())?;
            return Ok(status(s));
        }
        stop_server(&app, s);
        *slot = None;
    }
    let (listener, listener6, port) = bind_loopback(want.unwrap_or(0)).map_err(|e| {
        format!(
            "The MCP server could not open port {}: {e}",
            want.unwrap_or(0)
        )
    })?;
    let srv = Arc::new(Srv {
        app: app.clone(),
        clients: Mutex::new(clients),
        port,
        ipv6: listener6.is_some(),
        stop: AtomicBool::new(false),
        next: AtomicU64::new(1),
        conns: AtomicUsize::new(0),
        pending: Mutex::new(HashMap::new()),
        sessions: Mutex::new(HashMap::new()),
        streams: Mutex::new(HashMap::new()),
    });
    write_endpoint(&app, port, shared.as_deref())?;
    let s = Arc::clone(&srv);
    thread::Builder::new()
        .name("mcp-server".into())
        .spawn(move || accept_loop(s, listener))
        .map_err(|e| e.to_string())?;
    if let Some(l6) = listener6 {
        let s = Arc::clone(&srv);
        let _ = thread::Builder::new()
            .name("mcp-server-v6".into())
            .spawn(move || accept_loop(s, l6));
    }
    let st = status(&srv);
    *slot = Some(srv);
    Ok(st)
}

/// Stops the server, drops every session and removes the endpoint file.
#[tauri::command]
pub fn mcp_server_stop(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, McpServer>,
) -> Result<(), String> {
    main_only(&window)?;
    if let Some(s) = lock(&state.0).take() {
        stop_server(&app, &s);
    }
    Ok(())
}

#[tauri::command]
pub fn mcp_server_status(
    window: WebviewWindow,
    state: tauri::State<'_, McpServer>,
) -> Result<Option<Status>, String> {
    main_only(&window)?;
    Ok(lock(&state.0).as_ref().map(|s| status(s)))
}

/// The page's answer to a forwarded request. `session` is set on the answer to `initialize`.
#[tauri::command]
pub fn mcp_server_reply(
    window: WebviewWindow,
    state: tauri::State<'_, McpServer>,
    id: u64,
    status: u16,
    body: String,
    session: Option<String>,
) -> Result<(), String> {
    main_only(&window)?;
    let slot = lock(&state.0);
    let s = slot.as_ref().ok_or("The MCP server is not running.")?;
    let status = if (200..600).contains(&status) {
        status
    } else {
        500
    };
    if let Some(tx) = lock(&s.pending).remove(&id) {
        let _ = tx.send(Reply {
            status,
            body,
            session,
        });
    }
    Ok(())
}

/// Sends a JSON-RPC notification on the open event streams of one session (or of every session).
#[tauri::command(async)] // not on the main thread: a client may be slow to read
pub fn mcp_server_notify(
    window: WebviewWindow,
    state: tauri::State<'_, McpServer>,
    session: Option<String>,
    body: String,
) -> Result<usize, String> {
    main_only(&window)?;
    let s = lock(&state.0)
        .clone()
        .ok_or("The MCP server is not running.")?;
    Ok(send_event(
        &s.streams,
        session.as_deref(),
        &sse_event(&body),
    ))
}

/// Ends a session (the user revoked its client): its streams close and later requests get 404.
#[tauri::command]
pub fn mcp_server_close_session(
    window: WebviewWindow,
    state: tauri::State<'_, McpServer>,
    session: String,
) -> Result<(), String> {
    main_only(&window)?;
    if let Some(s) = lock(&state.0).as_ref() {
        drop_session(s, &session);
    }
    Ok(())
}

/// Called when the app exits: removes the endpoint file.
pub fn shutdown(app: &AppHandle) {
    if let Some(s) = lock(&app.state::<McpServer>().0).take() {
        stop_server(app, &s);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    const OTHER: &str = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

    fn client(id: &str, token: &str) -> Client {
        Client {
            id: id.into(),
            hash: hash_token(token),
        }
    }
    fn known() -> Vec<Client> {
        vec![client("a", TOKEN), client("b", OTHER)]
    }
    fn who(auth: &str) -> Option<String> {
        client_of(Some(auth), &known()).map(|c| c.id.clone())
    }

    fn req(extra: &str) -> Head {
        parse_head(format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:4000\r\nAuthorization: Bearer {TOKEN}\r\nContent-Type: application/json\r\n{extra}\r\n").as_bytes()).unwrap()
    }
    fn with(lines: &[&str]) -> Head {
        let mut s = String::new();
        for l in lines {
            s.push_str(l);
            s.push_str("\r\n");
        }
        s.push_str("\r\n");
        parse_head(s.as_bytes()).unwrap()
    }

    #[test]
    fn accepts_a_good_request() {
        assert_eq!(
            check(&req("Content-Length: 12\r\n"), 4000, &known()),
            Ok(12)
        );
        let get = with(&[
            "GET /mcp HTTP/1.1",
            "Host: localhost:4000",
            &format!("Authorization: bearer {TOKEN}"),
            "Accept: text/event-stream",
            "Mcp-Session-Id: abc",
        ]);
        assert_eq!(check(&get, 4000, &known()), Ok(0));
    }

    #[test]
    fn host_checks_stop_dns_rebinding() {
        assert!(host_ok(Some("127.0.0.1:4000"), 4000));
        assert!(host_ok(Some("LOCALHOST:4000"), 4000));
        assert!(host_ok(Some("[::1]:4000"), 4000));
        for bad in [
            None,
            Some("evil.example:4000"),
            Some("127.0.0.1"),
            Some("127.0.0.1:4001"),
            Some("localhost.evil.example:4000"),
            Some("127.0.0.1.nip.io:4000"),
            Some("0.0.0.0:4000"),
            Some(""),
        ] {
            assert!(!host_ok(bad, 4000), "{bad:?}");
        }
        let h = with(&[
            "POST /mcp HTTP/1.1",
            "Host: attacker.example:4000",
            &format!("Authorization: Bearer {TOKEN}"),
            "Content-Type: application/json",
            "Content-Length: 2",
        ]);
        assert_eq!(check(&h, 4000, &known()), Err((403, "Forbidden host")));
        let two = with(&[
            "POST /mcp HTTP/1.1",
            "Host: 127.0.0.1:4000",
            "Host: evil.example",
            &format!("Authorization: Bearer {TOKEN}"),
            "Content-Type: application/json",
            "Content-Length: 2",
        ]);
        assert_eq!(check(&two, 4000, &known()).unwrap_err().0, 403);
    }

    #[test]
    fn ipv6_loopback_host_is_strict() {
        // the bracketed IPv6 loopback with this port only: no other spelling, port or address
        assert!(host_ok(Some("[::1]:4000"), 4000));
        for bad in [
            "[::1]",
            "::1:4000",
            "[::1]:4001",
            "[0:0:0:0:0:0:0:1]:4000",
            "[::ffff:127.0.0.1]:4000",
            "[::]:4000",
            "[::1]:4000.evil.example",
            "[fe80::1]:4000",
        ] {
            assert!(!host_ok(Some(bad), 4000), "{bad}");
        }
        let v6 = with(&[
            "POST /mcp HTTP/1.1",
            "Host: [::1]:4000",
            &format!("Authorization: Bearer {TOKEN}"),
            "Content-Type: application/json",
            "Content-Length: 2",
        ]);
        assert_eq!(check(&v6, 4000, &known()), Ok(2));
        // the token and Origin rules are the same over IPv6
        let no_token = with(&[
            "POST /mcp HTTP/1.1",
            "Host: [::1]:4000",
            "Content-Type: application/json",
            "Content-Length: 2",
        ]);
        assert_eq!(check(&no_token, 4000, &known()).unwrap_err().0, 401);
        let page = with(&[
            "POST /mcp HTTP/1.1",
            "Host: [::1]:4000",
            "Origin: http://[::1]:4000",
            &format!("Authorization: Bearer {TOKEN}"),
            "Content-Type: application/json",
            "Content-Length: 2",
        ]);
        assert_eq!(check(&page, 4000, &known()).unwrap_err().0, 403);
        assert!(!origin_ok(Some("http://[::1]:4000")));
    }

    #[test]
    fn only_loopback_peers() {
        for ok in [
            "127.0.0.1:5000",
            "127.8.9.10:5000",
            "[::1]:5000",
            "[::ffff:127.0.0.1]:5000",
        ] {
            assert!(loopback_peer(&ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "192.168.1.2:5000",
            "0.0.0.0:5000",
            "[::]:5000",
            "[fe80::1]:5000",
            "[::ffff:10.0.0.1]:5000",
            "[2001:db8::1]:5000",
        ] {
            assert!(!loopback_peer(&bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn binds_ipv4_and_ipv6_loopback_on_one_port() {
        let (v4, v6, port) = bind_loopback(0).expect("127.0.0.1 is always there");
        assert_ne!(port, 0);
        assert_eq!(
            v4.local_addr().unwrap(),
            SocketAddr::from(([127, 0, 0, 1], port))
        );
        assert!(TcpStream::connect(("127.0.0.1", port)).is_ok());
        if let Some(v6) = &v6 {
            let a = v6.local_addr().unwrap();
            assert_eq!(a.ip(), IpAddr::V6(Ipv6Addr::LOCALHOST));
            assert_eq!(a.port(), port);
            assert!(TcpStream::connect((Ipv6Addr::LOCALHOST, port)).is_ok());
        }
        // never a wildcard address
        assert!(!v4.local_addr().unwrap().ip().is_unspecified());
    }

    #[test]
    fn origin_checks_stop_web_pages() {
        assert!(origin_ok(None));
        assert!(origin_ok(Some("tauri://localhost")));
        assert!(origin_ok(Some("http://tauri.localhost")));
        for bad in [
            "https://evil.example",
            "http://127.0.0.1:4000",
            "http://localhost:4000",
            "null",
            "file://",
        ] {
            assert!(!origin_ok(Some(bad)), "{bad}");
        }
        assert_eq!(
            check(
                &req("Content-Length: 2\r\nOrigin: https://evil.example\r\n"),
                4000,
                &known()
            ),
            Err((403, "Forbidden origin"))
        );
    }

    #[test]
    fn token_checks() {
        // the token decides which connection it is
        assert_eq!(who(&format!("Bearer {TOKEN}")).as_deref(), Some("a"));
        assert_eq!(who(&format!("Bearer {OTHER}")).as_deref(), Some("b"));
        for bad in [
            TOKEN.to_string(),
            format!("Basic {TOKEN}"),
            format!("Bearer {}", &TOKEN[1..]),
            format!("Bearer {TOKEN}x"),
            format!("Bearer {}", hash_token(TOKEN)), // the stored hash is not a token
            "Bearer ".to_string(),
        ] {
            assert_eq!(who(&bad), None, "{bad}");
        }
        assert!(client_of(None, &known()).is_none());
        // a forgotten connection, and a server that knows none
        assert!(client_of(Some(&format!("Bearer {TOKEN}")), &known()[1..]).is_none());
        assert!(client_of(Some(&format!("Bearer {TOKEN}")), &[]).is_none());
        // SHA-256 as the page computes it
        assert_eq!(
            hash_token("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(client("earlier", TOKEN).valid());
        for (id, hash) in [
            ("", hash_token(TOKEN)),
            ("a b", hash_token(TOKEN)),
            ("a", TOKEN[1..].into()),
        ] {
            assert!(!Client {
                id: id.into(),
                hash
            }
            .valid());
        }
        let no = with(&[
            "POST /mcp HTTP/1.1",
            "Host: 127.0.0.1:4000",
            "Content-Type: application/json",
            "Content-Length: 2",
        ]);
        assert_eq!(check(&no, 4000, &known()), Err((401, "Unauthorized")));
        assert!(ct_eq(b"abc", b"abc") && !ct_eq(b"abc", b"abd") && !ct_eq(b"abc", b"ab"));
        assert!(valid_token(TOKEN) && !valid_token("short") && !valid_token(&format!("{TOKEN} ")));
    }

    #[test]
    fn limits_and_shapes() {
        let big = format!("Content-Length: {}\r\n", MAX_BODY + 1);
        assert_eq!(check(&req(&big), 4000, &known()).unwrap_err().0, 413);
        assert_eq!(
            check(
                &req(&format!("Content-Length: {MAX_BODY}\r\n")),
                4000,
                &known()
            ),
            Ok(MAX_BODY)
        );
        assert_eq!(check(&req(""), 4000, &known()).unwrap_err().0, 411);
        assert_eq!(
            check(&req("Transfer-Encoding: chunked\r\n"), 4000, &known())
                .unwrap_err()
                .0,
            411
        );
        assert_eq!(
            check(&req("Content-Length: x\r\n"), 4000, &known())
                .unwrap_err()
                .0,
            400
        );
        assert_eq!(
            check(&req("Content-Length: 0\r\n"), 4000, &known())
                .unwrap_err()
                .0,
            400
        );
        assert_eq!(
            check(
                &req("Content-Length: 2\r\nContent-Length: 3\r\n"),
                4000,
                &known()
            )
            .unwrap_err()
            .0,
            411
        );
        assert_eq!(
            check(
                &req("Content-Length: 2\r\nMCP-Protocol-Version: 1999-01-01\r\n"),
                4000,
                &known()
            )
            .unwrap_err()
            .0,
            400
        );
        assert_eq!(
            check(
                &req("Content-Length: 2\r\nMCP-Protocol-Version: 2025-11-25\r\n"),
                4000,
                &known()
            ),
            Ok(2)
        );
        assert_eq!(
            check(
                &req("Content-Length: 2\r\nMcp-Session-Id: a b\r\n"),
                4000,
                &known()
            )
            .unwrap_err()
            .0,
            400
        );
        let text = with(&[
            "POST /mcp HTTP/1.1",
            "Host: 127.0.0.1:4000",
            &format!("Authorization: Bearer {TOKEN}"),
            "Content-Type: text/plain",
            "Content-Length: 2",
        ]);
        assert_eq!(check(&text, 4000, &known()).unwrap_err().0, 415);
        let other = with(&["POST /other HTTP/1.1", "Host: 127.0.0.1:4000"]);
        assert_eq!(check(&other, 4000, &known()).unwrap_err().0, 404);
        let put = with(&[
            "PUT /mcp HTTP/1.1",
            "Host: 127.0.0.1:4000",
            &format!("Authorization: Bearer {TOKEN}"),
        ]);
        assert_eq!(check(&put, 4000, &known()).unwrap_err().0, 405);
        let get = with(&[
            "GET /mcp HTTP/1.1",
            "Host: 127.0.0.1:4000",
            &format!("Authorization: Bearer {TOKEN}"),
            "Accept: application/json",
        ]);
        assert_eq!(check(&get, 4000, &known()).unwrap_err().0, 405);
        assert!(parse_head(b"garbage\r\n\r\n").is_none());
        assert!(parse_head(b"GET /mcp HTTP/1.1\r\nBad Header: x\r\n\r\n").is_none());
        assert_eq!(
            parse_head(b"GET /mcp?x=1 HTTP/1.1\r\n\r\n").unwrap().path,
            "/mcp"
        );
    }

    #[test]
    fn sse_events() {
        assert_eq!(
            sse_event("{\"a\":1}"),
            "event: message\ndata: {\"a\":1}\n\n"
        );
        assert_eq!(sse_event("a\nb"), "event: message\ndata: a\ndata: b\n\n");
        assert!(valid_session("0a1b") && !valid_session("") && !valid_session("a\nb"));
    }

    fn pair() -> (TcpStream, TcpStream) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let far = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        (l.accept().unwrap().0, far)
    }

    #[test]
    fn a_dripping_request_ends_in_time() {
        let (mut near, mut far) = pair();
        thread::spawn(move || {
            while far.write_all(b"x").is_ok() {
                thread::sleep(Duration::from_millis(20));
            }
        });
        let start = Instant::now();
        let mut chunk = [0u8; 16];
        while read_by(&mut near, &mut chunk, start + Duration::from_millis(300)).is_some() {}
        assert!(start.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn a_client_that_does_not_read_holds_up_nobody() {
        let (slow, _far) = pair();
        let (good, mut reader) = pair();
        let stream = |io| {
            Arc::new(EventStream {
                io,
                turn: Mutex::new(()),
            })
        };
        let slow = stream(slow);
        let map = Arc::new(Mutex::new(HashMap::from([
            ("slow".to_string(), vec![Arc::clone(&slow)]),
            ("good".to_string(), vec![stream(good)]),
        ])));
        let busy = lock(&slow.turn); // a message is on its way to a client that does not read
        let other = Arc::clone(&map);
        let blocked = thread::spawn(move || send_event(&other, Some("slow"), "x"));
        thread::sleep(Duration::from_millis(100));
        assert!(send_event(&map, Some("good"), "hi") == 1);
        let mut got = [0u8; 2];
        reader.read_exact(&mut got).unwrap();
        // closing does not wait either, and a closed stream leaves the list
        slow.io.shutdown(Shutdown::Both).unwrap();
        drop(busy);
        assert_eq!(blocked.join().unwrap(), 0);
        assert!(lock(&map)["slow"].is_empty());
        assert_eq!(lock(&map)["good"].len(), 1);
    }
}
