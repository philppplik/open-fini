//! Large videos and recordings play from where they are: `ofmedia://localhost/<path>` answers with parts of a file, so
//! nothing has to hold the whole film in memory (app/src/platform/media-source.js).
//!
//! Narrower than Tauri's own `asset:` address, which is off:
//!
//! - only files the page may read anyway (the fs scope: opened by the person, or in the folders of the capability);
//! - only the types in [`TYPES`], reading only;
//! - only for the app's own windows and pages: the answer names the page that may read it, and requests of other
//!   pages, for example a website in the preview, are refused;
//! - never more than [`MOST`] bytes in one answer.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::{Runtime, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_fs::FsExt;

pub const SCHEME: &str = "ofmedia";
/// One answer; players ask for the next part by themselves.
const MOST: u64 = 8 * 1024 * 1024;

/// Extension and MIME type; the video and audio types of app/src/platform/file-types.js.
const TYPES: [(&str, &str); 14] = [
    ("mp4", "video/mp4"),
    ("m4v", "video/mp4"),
    ("mov", "video/quicktime"),
    ("webm", "video/webm"),
    ("mkv", "video/x-matroska"),
    ("ogv", "video/ogg"),
    ("mp3", "audio/mpeg"),
    ("wav", "audio/wav"),
    ("m4a", "audio/mp4"),
    ("aac", "audio/aac"),
    ("ogg", "audio/ogg"),
    ("oga", "audio/ogg"),
    ("opus", "audio/ogg"),
    ("flac", "audio/flac"),
];

fn mime(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    TYPES.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m)
}

/// The pages of the app itself (Windows, macOS and Linux), and the development server in debug builds.
fn own_page(origin: &str) -> bool {
    matches!(
        origin,
        "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost"
    ) || (cfg!(debug_assertions) && origin.starts_with("http://localhost:"))
}

/// `%20` and friends; None when the result is no text.
fn decoded(s: &str) -> Option<String> {
    let mut out = Vec::with_capacity(s.len());
    let mut bytes = s.bytes();
    while let Some(b) = bytes.next() {
        if b != b'%' {
            out.push(b);
            continue;
        }
        let hex = [bytes.next()?, bytes.next()?];
        out.push(u8::from_str_radix(std::str::from_utf8(&hex).ok()?, 16).ok()?);
    }
    String::from_utf8(out).ok()
}

/// First and last byte of `bytes=a-b`, `bytes=a-` or `bytes=-n`, cut to [`MOST`]. Several ranges are not answered.
fn range(text: &str, size: u64) -> Option<(u64, u64)> {
    let (a, b) = text.trim().strip_prefix("bytes=")?.split_once('-')?;
    let (from, to) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        (size.saturating_sub(n), size.checked_sub(1)?)
    } else {
        let to = if b.is_empty() {
            u64::MAX
        } else {
            b.parse().ok()?
        };
        (a.parse().ok()?, to.min(size.checked_sub(1)?))
    };
    (from <= to).then(|| (from, to.min(from.saturating_add(MOST - 1))))
}

fn refuse(status: StatusCode) -> Response<Vec<u8>> {
    let mut r = Response::new(Vec::new());
    *r.status_mut() = status;
    r
}

fn part(path: &Path, mime: &str, asked: Option<&str>) -> Result<Response<Vec<u8>>, StatusCode> {
    let mut file = File::open(path).map_err(|_| StatusCode::NOT_FOUND)?;
    let meta = file.metadata().map_err(|_| StatusCode::NOT_FOUND)?;
    if !meta.is_file() {
        return Err(StatusCode::NOT_FOUND);
    }
    let size = meta.len();
    let (from, to) =
        range(asked.unwrap_or("bytes=0-"), size).ok_or(StatusCode::RANGE_NOT_SATISFIABLE)?;
    let mut body = Vec::with_capacity((to - from + 1) as usize);
    file.seek(SeekFrom::Start(from))
        .and_then(|_| file.take(to - from + 1).read_to_end(&mut body))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let last = (from + body.len() as u64).saturating_sub(1);
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, body.len())
        .header(header::CONTENT_RANGE, format!("bytes {from}-{last}/{size}"))
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

fn answer(
    request: &Request<Vec<u8>>,
    window: &str,
    allowed: impl Fn(&Path) -> bool,
) -> Response<Vec<u8>> {
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|o| o.to_str().ok())
        .unwrap_or("");
    if !own_page(origin) || !(window == "main" || window.starts_with("popout-")) {
        return refuse(StatusCode::FORBIDDEN);
    }
    let mut r = if request.method() == Method::OPTIONS {
        refuse(StatusCode::NO_CONTENT)
    } else if request.method() != Method::GET {
        refuse(StatusCode::METHOD_NOT_ALLOWED)
    } else {
        let path = decoded(request.uri().path().trim_start_matches('/')).map(PathBuf::from);
        match path.as_deref().and_then(|p| Some((p, mime(p)?))) {
            Some((p, m)) if p.is_absolute() && allowed(p) => {
                let asked = request.headers().get(header::RANGE);
                part(p, m, asked.and_then(|v| v.to_str().ok())).unwrap_or_else(refuse)
            }
            _ => refuse(StatusCode::FORBIDDEN),
        }
    };
    let h = r.headers_mut();
    if let Ok(v) = origin.parse() {
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, v);
    }
    h.insert(header::VARY, header::HeaderValue::from_static("Origin"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        header::HeaderValue::from_static("range"),
    );
    h.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        header::HeaderValue::from_static("content-range"),
    );
    r
}

pub fn serve<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = ctx.app_handle().clone();
    let window = ctx.webview_label().to_string();
    // reading from a slow disk must not hold up the window
    tauri::async_runtime::spawn_blocking(move || {
        responder.respond(answer(&request, &window, |p| app.fs_scope().is_allowed(p)));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: &str = "http://tauri.localhost";

    fn ask(path: &Path, origin: &str, range: Option<&str>) -> Request<Vec<u8>> {
        let name: String = path
            .to_string_lossy()
            .bytes()
            .map(|b| format!("%{b:02X}"))
            .collect();
        let mut r = Request::builder()
            .uri(format!("http://ofmedia.localhost/{name}"))
            .header("origin", origin);
        if let Some(v) = range {
            r = r.header("range", v);
        }
        r.body(Vec::new()).unwrap()
    }

    fn film(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ofini-media-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(name);
        std::fs::write(&p, (0..=255u8).collect::<Vec<_>>()).unwrap();
        p
    }

    #[test]
    fn ranges() {
        assert_eq!(range("bytes=0-", 100), Some((0, 99)));
        assert_eq!(range("bytes=10-19", 100), Some((10, 19)));
        assert_eq!(range("bytes=90-500", 100), Some((90, 99)));
        assert_eq!(range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(range("bytes=0-", MOST * 3), Some((0, MOST - 1)));
        for bad in [
            "bytes=100-",
            "bytes=5-4",
            "bytes=0-1,5-6",
            "bytes=x-",
            "items=0-1",
            "bytes=-0",
        ] {
            assert_eq!(range(bad, 100), None, "{bad}");
        }
        assert_eq!(range("bytes=0-", 0), None);
    }

    #[test]
    fn a_part_of_a_file() {
        let p = film("Ein Film ä.mp4");
        let r = answer(&ask(&p, APP, Some("bytes=5-7")), "main", |_| true);
        assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(r.body(), &[5, 6, 7]);
        assert_eq!(r.headers()["content-range"], "bytes 5-7/256");
        assert_eq!(r.headers()["access-control-allow-origin"], APP);
        let all = answer(&ask(&p, APP, None), "popout-1", |_| true);
        assert_eq!(all.body().len(), 256);
        let past = answer(&ask(&p, APP, Some("bytes=256-")), "main", |_| true);
        assert_eq!(past.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    }

    #[test]
    fn refusals() {
        let p = film("a.mp4");
        let status = |r: Request<Vec<u8>>, w: &str, ok: bool| answer(&r, w, |_| ok).status();
        assert_eq!(
            status(ask(&p, APP, None), "main", false),
            403,
            "outside the scope"
        );
        assert_eq!(
            status(ask(&p, "null", None), "main", true),
            403,
            "a page in the preview"
        );
        assert_eq!(
            status(ask(&p, "https://example.com", None), "main", true),
            403
        );
        assert_eq!(status(ask(&p, APP, None), "splash", true), 403);
        assert_eq!(
            status(ask(&film("a.txt"), APP, None), "main", true),
            403,
            "another type"
        );
        assert_eq!(
            status(ask(Path::new("a.mp4"), APP, None), "main", true),
            403,
            "relative"
        );
        assert_eq!(
            status(ask(&p.with_file_name("b.mp4"), APP, None), "main", true),
            404
        );
    }
}
