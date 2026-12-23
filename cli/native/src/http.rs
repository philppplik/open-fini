//! One HTTP/1.1 request to this computer, on a thread, for the relay to the desktop app (`ofini mcp`). The caller
//! (js/web.mjs ▸ fetch) allows loopback addresses only; this checks it again.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

/// What a request reports, in order: one head, any number of data chunks, and an end or an error.
pub enum Reply {
    /// Status code and `name: value` lines, joined with "\n".
    Head(String),
    Data(Vec<u8>),
    End,
    Error(&'static str),
}

pub struct Request {
    pub method: String,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub headers: Vec<String>,
    pub body: Vec<u8>,
}

fn code(e: &std::io::Error) -> &'static str {
    use std::io::ErrorKind::*;
    match e.kind() {
        ConnectionRefused => "ECONNREFUSED",
        TimedOut | WouldBlock => "ETIMEDOUT",
        _ => "ECONNRESET",
    }
}

pub fn run(req: Request, mut send: impl FnMut(Reply)) {
    match exchange(req, &mut send) {
        Ok(()) => send(Reply::End),
        Err(e) => send(Reply::Error(code(&e))),
    }
}

fn exchange(req: Request, send: &mut impl FnMut(Reply)) -> std::io::Result<()> {
    let refused = || std::io::Error::from(std::io::ErrorKind::ConnectionRefused);
    let mut last = refused();
    let mut stream = None;
    for addr in (req.host.as_str(), req.port).to_socket_addrs()? {
        let local = match addr.ip() {
            IpAddr::V4(ip) => ip.is_loopback(),
            IpAddr::V6(ip) => ip.is_loopback(),
        };
        if !local {
            continue;
        }
        match TcpStream::connect_timeout(&addr, Duration::from_secs(5)) {
            Ok(s) => {
                stream = Some(s);
                break;
            }
            Err(e) => last = e,
        }
    }
    let Some(mut stream) = stream else {
        return Err(last);
    };
    let mut head = format!("{} {} HTTP/1.1\r\n", req.method, req.path);
    for h in &req.headers {
        head.push_str(h);
        head.push_str("\r\n");
    }
    head.push_str(&format!(
        "connection: close\r\ncontent-length: {}\r\n\r\n",
        req.body.len()
    ));
    stream.write_all(head.as_bytes())?;
    stream.write_all(&req.body)?;
    read_reply(BufReader::new(stream), send)
}

fn line(r: &mut impl BufRead) -> std::io::Result<String> {
    let mut buf = Vec::new();
    r.take(64 * 1024).read_until(b'\n', &mut buf)?;
    if !buf.ends_with(b"\n") {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    Ok(String::from_utf8_lossy(&buf)
        .trim_end_matches(['\r', '\n'])
        .to_string())
}

/// Reads a reply: a head, then a body that is chunked, of a known length, or ends with the connection.
fn read_reply(mut r: impl BufRead, send: &mut impl FnMut(Reply)) -> std::io::Result<()> {
    let bad = || std::io::Error::from(std::io::ErrorKind::InvalidData);
    let (status, headers) = loop {
        let status: u16 = line(&mut r)?
            .split(' ')
            .nth(1)
            .and_then(|s| s.parse().ok())
            .ok_or_else(bad)?;
        let mut headers = Vec::new();
        loop {
            let l = line(&mut r)?;
            if l.is_empty() {
                break;
            }
            headers.push(l);
        }
        if status >= 200 {
            break (status, headers);
        }
    };
    let get = |name: &str| {
        headers.iter().find_map(|h| {
            let (k, v) = h.split_once(':')?;
            k.eq_ignore_ascii_case(name)
                .then(|| v.trim().to_ascii_lowercase())
        })
    };
    let chunked = get("transfer-encoding").is_some_and(|v| v.contains("chunked"));
    let length = get("content-length").and_then(|v| v.parse::<u64>().ok());
    send(Reply::Head(format!("{status}\n{}", headers.join("\n"))));
    if status == 204 || status == 304 {
        return Ok(());
    }
    if chunked {
        loop {
            let l = line(&mut r)?;
            let size = u64::from_str_radix(l.split(';').next().unwrap_or("").trim(), 16)
                .map_err(|_| bad())?;
            if size == 0 {
                return Ok(());
            }
            copy(&mut r, Some(size), send)?;
            line(&mut r)?;
        }
    }
    copy(&mut r, length, send)
}

fn copy(
    r: &mut impl BufRead,
    length: Option<u64>,
    send: &mut impl FnMut(Reply),
) -> std::io::Result<()> {
    let mut left = length.unwrap_or(u64::MAX);
    let mut buf = [0u8; 16 * 1024];
    while left > 0 {
        let want = left.min(buf.len() as u64) as usize;
        let n = r.read(&mut buf[..want])?;
        if n == 0 {
            return match length {
                None => Ok(()),
                Some(_) => Err(std::io::ErrorKind::UnexpectedEof.into()),
            };
        }
        send(Reply::Data(buf[..n].to_vec()));
        left -= n as u64;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> (String, String, bool) {
        let (mut head, mut body) = (String::new(), Vec::new());
        let r = read_reply(text.as_bytes(), &mut |x| match x {
            Reply::Head(h) => head = h,
            Reply::Data(d) => body.extend(d),
            _ => {}
        });
        (head, String::from_utf8(body).unwrap(), r.is_ok())
    }

    #[test]
    fn reads_bodies_of_every_kind() {
        let (h, b, ok) = read("HTTP/1.1 200 OK\r\nContent-Length: 5\r\nX: 1\r\n\r\nhello");
        assert_eq!(
            (h.as_str(), b.as_str(), ok),
            ("200\nContent-Length: 5\nX: 1", "hello", true)
        );
        let (_, b, ok) = read(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2;x=y\r\nde\r\n0\r\n\r\n",
        );
        assert_eq!((b.as_str(), ok), ("abcde", true));
        let (_, b, ok) = read("HTTP/1.1 200 OK\r\n\r\nuntil the end");
        assert_eq!((b.as_str(), ok), ("until the end", true));
        let (h, _, ok) = read("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 204 No Content\r\n\r\n");
        assert_eq!((h.as_str(), ok), ("204\n", true));
    }

    #[test]
    fn reports_cut_off_replies() {
        assert!(!read("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nhello").2);
        assert!(!read("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nab").2);
        assert!(!read("nonsense\r\n\r\n").2);
    }

    #[test]
    fn talks_to_this_computer_only() {
        let mut out = Vec::new();
        run(
            Request {
                method: "GET".into(),
                host: "192.0.2.1".into(),
                port: 80,
                path: "/".into(),
                headers: vec![],
                body: vec![],
            },
            |r| {
                if let Reply::Error(e) = r {
                    out.push(e)
                }
            },
        );
        assert_eq!(out, ["ECONNREFUSED"]);
    }
}
