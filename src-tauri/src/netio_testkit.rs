//! A small FTP and mail server for the tests of netio.rs, ftp.rs and smtp.rs: it makes its own keys and
//! certificates, writes down every line it hears and whether that line was encrypted.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use ring::rand::SystemRandom;
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::{ServerConfig, ServerConnection, StreamOwned};

// ------------------------------------------------------------------ certificates

struct Key {
    pkcs8: Vec<u8>,
    pair: EcdsaKeyPair,
}

fn key() -> Key {
    let (rng, alg) = (SystemRandom::new(), &ECDSA_P256_SHA256_ASN1_SIGNING);
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(alg, &rng)
        .unwrap()
        .as_ref()
        .to_vec();
    let pair = EcdsaKeyPair::from_pkcs8(alg, &pkcs8, &rng).unwrap();
    Key { pkcs8, pair }
}

fn tlv(tag: u8, parts: &[&[u8]]) -> Vec<u8> {
    let body = parts.concat();
    let mut out = vec![tag];
    match body.len() {
        n if n < 128 => out.push(n as u8),
        n if n < 256 => out.extend([0x81, n as u8]),
        n => out.extend([0x82, (n >> 8) as u8, n as u8]),
    }
    out.extend(body);
    out
}

/// UTCTime of a moment, `days` from today.
fn time(days: i64) -> Vec<u8> {
    let today = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        / 86_400;
    let z = today as i64 + days + 719_468;
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (
        doy - (153 * mp + 2) / 5 + 1,
        if mp < 10 { mp + 3 } else { mp - 9 },
    );
    let y = yoe + if m <= 2 { 1 } else { 0 };
    tlv(
        0x17,
        &[format!("{:02}{m:02}{d:02}000000Z", y % 100).as_bytes()],
    )
}

const OID_ECDSA_SHA256: &[u8] = &[0x06, 8, 0x2a, 0x86, 0x48, 0xce, 0x3d, 4, 3, 2];
const OID_EC_KEY: &[u8] = &[0x06, 7, 0x2a, 0x86, 0x48, 0xce, 0x3d, 2, 1];
const OID_P256: &[u8] = &[0x06, 8, 0x2a, 0x86, 0x48, 0xce, 0x3d, 3, 1, 7];

fn name(cn: &str) -> Vec<u8> {
    let attr = tlv(
        0x30,
        &[&[0x06, 3, 0x55, 4, 3], &tlv(0x0c, &[cn.as_bytes()])],
    );
    tlv(0x30, &[&tlv(0x31, &[&attr])])
}

/// A certificate for `host` (None: an authority), from `days.0` to `days.1` days around today.
fn certificate(host: Option<&str>, days: (i64, i64), key: &Key, issuer: (&str, &Key)) -> Vec<u8> {
    let alg = tlv(0x30, &[OID_ECDSA_SHA256]);
    let ext = |oid: u8, critical: bool, value: &[u8]| {
        let flag: &[u8] = if critical { &[1, 1, 0xff] } else { &[] };
        tlv(
            0x30,
            &[&[0x06, 3, 0x55, 0x1d, oid], flag, &tlv(4, &[value])],
        )
    };
    let extensions = match host {
        None => [
            ext(19, true, &tlv(0x30, &[&[1, 1, 0xff]])),
            ext(15, true, &[3, 2, 1, 6]),
        ]
        .concat(),
        Some(host) => [
            ext(17, false, &tlv(0x30, &[&tlv(0x82, &[host.as_bytes()])])),
            ext(
                37,
                false,
                &tlv(0x30, &[&[0x06, 8, 0x2b, 6, 1, 5, 5, 7, 3, 1]]),
            ),
        ]
        .concat(),
    };
    let mut serial = [0u8; 9];
    ring::rand::SecureRandom::fill(&SystemRandom::new(), &mut serial[1..]).unwrap();
    serial[1] |= 0x80; // a leading zero is only allowed before a high bit
    let point = [&[0], key.pair.public_key().as_ref()].concat();
    let tbs = tlv(
        0x30,
        &[
            &tlv(0xa0, &[&[2, 1, 2]]),
            &tlv(2, &[&serial]),
            &alg,
            &name(issuer.0),
            &tlv(0x30, &[&time(days.0), &time(days.1)]),
            &name(host.unwrap_or(ROOT_NAME)),
            &tlv(
                0x30,
                &[&tlv(0x30, &[OID_EC_KEY, OID_P256]), &tlv(3, &[&point])],
            ),
            &tlv(0xa3, &[&tlv(0x30, &[&extensions])]),
        ],
    );
    let sig = issuer.1.pair.sign(&SystemRandom::new(), &tbs).unwrap();
    tlv(0x30, &[&tbs, &alg, &tlv(3, &[&[0], sig.as_ref()])])
}

const ROOT_NAME: &str = "OpenFini test authority";

fn authority() -> &'static (Key, Vec<u8>) {
    static ROOT: OnceLock<(Key, Vec<u8>)> = OnceLock::new();
    ROOT.get_or_init(|| {
        let k = key();
        let der = certificate(None, (-2, 30), &k, (ROOT_NAME, &k));
        (k, der)
    })
}

/// The authority that the normal check trusts in tests, besides those of the system.
pub fn root() -> native_tls::Certificate {
    native_tls::Certificate::from_der(&authority().1).unwrap()
}

#[derive(Clone)]
pub struct Identity {
    pub der: Vec<u8>,
    key: Vec<u8>,
}

impl Identity {
    /// Issued by the trusted authority.
    pub fn issued(host: &str, days: (i64, i64)) -> Self {
        let (ca, k) = (authority(), key());
        let der = certificate(Some(host), days, &k, (ROOT_NAME, &ca.0));
        Identity { der, key: k.pkcs8 }
    }
    pub fn self_signed(host: &str) -> Self {
        let k = key();
        let der = certificate(Some(host), (-2, 30), &k, (host, &k));
        Identity { der, key: k.pkcs8 }
    }
    /// Shows `other`'s certificate without having its key.
    pub fn stolen(other: &Identity) -> Self {
        Identity {
            der: other.der.clone(),
            key: key().pkcs8,
        }
    }
    pub fn fingerprint(&self) -> String {
        crate::wire::fingerprint(&self.der)
    }
    fn config(&self) -> Arc<ServerConfig> {
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(self.key.clone()));
        let signer = rustls::crypto::ring::sign::any_ecdsa_type(&key).unwrap();
        // not checked against the certificate, so that the server can also lie
        let shown =
            rustls::sign::CertifiedKey::new(vec![CertificateDer::from(self.der.clone())], signer);
        let config = ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_cert_resolver(Arc::new(rustls::sign::SingleCertAndKey::from(shown)));
        Arc::new(config)
    }
}

// ------------------------------------------------------------------ the server

#[derive(Clone)]
pub struct Setup {
    pub id: Identity,
    /// Another certificate on the FTP data connection.
    pub data_id: Option<Identity>,
    /// TLS from the first byte.
    pub implicit: bool,
    /// Knows no encryption: refuses AUTH TLS, does not list STARTTLS.
    pub plain_only: bool,
    /// Sends this in the same packet as its consent to start TLS.
    pub early: &'static str,
}

impl Setup {
    pub fn new(id: Identity) -> Self {
        Setup {
            id,
            data_id: None,
            implicit: false,
            plain_only: false,
            early: "",
        }
    }
}

pub struct Server {
    pub port: u16,
    heard: Arc<Mutex<Vec<String>>>,
}

trait Stream: Read + Write + Send {}
impl<T: Read + Write + Send> Stream for T {}

type Log = Arc<Mutex<Vec<String>>>;

fn encrypt(id: &Identity, mut tcp: TcpStream, log: &Log, what: &str) -> Option<Box<dyn Stream>> {
    let mut conn = ServerConnection::new(id.config()).unwrap();
    while conn.is_handshaking() {
        if conn.complete_io(&mut tcp).is_err() {
            log.lock().unwrap().push(format!("{what}: refused"));
            return None;
        }
    }
    Some(Box::new(StreamOwned::new(conn, tcp)))
}

impl Server {
    /// Speaks FTP and SMTP at once: the commands do not overlap.
    pub fn start(setup: Setup) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let heard = Log::default();
        let log = heard.clone();
        std::thread::spawn(move || {
            for tcp in listener.incoming().flatten() {
                let _ = session(tcp, &setup, &log);
            }
        });
        Server { port, heard }
    }

    /// `plain: …` and `tls: …`, line by line.
    pub fn heard(&self) -> Vec<String> {
        // what the client sent last may still be on its way
        std::thread::sleep(Duration::from_millis(150));
        self.heard.lock().unwrap().clone()
    }

    /// Nothing of a session arrived: no name, no password, no path, no byte inside the encryption.
    pub fn assert_nothing_given_away(&self) {
        let heard = self.heard();
        for line in &heard {
            assert!(!line.starts_with("tls:"), "{heard:?}");
            for word in [
                "USER",
                "PASS",
                "AUTH PLAIN",
                "AUTH LOGIN",
                "MAIL",
                "STOR",
                "CWD",
            ] {
                assert!(!line.contains(word), "{heard:?}");
            }
        }
    }
}

fn session(tcp: TcpStream, setup: &Setup, log: &Log) -> std::io::Result<()> {
    let timeout = Some(Duration::from_secs(10));
    tcp.set_read_timeout(timeout)?;
    let raw = tcp.try_clone()?;
    let mut secure = setup.implicit;
    let mut io: BufReader<Box<dyn Stream>> = BufReader::new(if secure {
        match encrypt(&setup.id, tcp, log, "handshake") {
            Some(s) => s,
            None => return Ok(()),
        }
    } else {
        Box::new(tcp)
    });
    let mut data: Option<TcpListener> = None;
    let say = |io: &mut BufReader<Box<dyn Stream>>, text: &str| {
        io.get_mut().write_all(text.as_bytes())?;
        io.get_mut().flush()
    };
    say(&mut io, "220 ready\r\n")?;
    loop {
        let mut line = String::new();
        if io.read_line(&mut line)? == 0 {
            return Ok(());
        }
        let line = line.trim_end().to_string();
        let how = if secure { "tls" } else { "plain" };
        log.lock().unwrap().push(format!("{how}: {line}"));
        let word = line.split(' ').next().unwrap_or("");
        match word {
            "AUTH" | "STARTTLS" if !secure && (word == "STARTTLS" || line == "AUTH TLS") => {
                if setup.plain_only {
                    say(&mut io, "502 not here\r\n")?;
                    continue;
                }
                let code = if word == "AUTH" { 234 } else { 220 };
                say(&mut io, &format!("{code} go ahead\r\n{}", setup.early))?;
                match encrypt(&setup.id, raw.try_clone()?, log, "handshake") {
                    Some(s) => io = BufReader::new(s),
                    None => return Ok(()),
                }
                secure = true;
            }
            "EHLO" if secure || setup.plain_only => say(&mut io, "250-hi\r\n250 AUTH PLAIN\r\n")?,
            "EHLO" => say(&mut io, "250-hi\r\n250-STARTTLS\r\n250 AUTH PLAIN\r\n")?,
            "AUTH" => say(&mut io, "235 welcome\r\n")?,
            "USER" => say(&mut io, "331 password\r\n")?,
            "PASS" => say(&mut io, "230 welcome\r\n")?,
            "EPSV" => {
                let l = TcpListener::bind("127.0.0.1:0")?;
                let port = l.local_addr()?.port();
                data = Some(l);
                say(&mut io, &format!("229 Extended (|||{port}|)\r\n"))?;
            }
            "STOR" => {
                let (tcp, _) = data.take().expect("EPSV first").accept()?;
                tcp.set_read_timeout(timeout)?;
                say(&mut io, "150 send\r\n")?;
                let id = setup.data_id.as_ref().unwrap_or(&setup.id);
                let mut body = Vec::new();
                if let Some(mut s) = encrypt(id, tcp, log, "data handshake") {
                    let _ = s.read_to_end(&mut body);
                    log.lock()
                        .unwrap()
                        .push(format!("data: {} bytes", body.len()));
                }
                say(&mut io, "226 stored\r\n")?;
            }
            "QUIT" => {
                say(&mut io, "221 bye\r\n")?;
                return Ok(());
            }
            _ => say(&mut io, "200 fine\r\n")?,
        }
    }
}
