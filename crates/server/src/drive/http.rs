//! What the WebDAV and S3 clients share: the HTTP client, and what a failed request means.

use std::io::ErrorKind;
use std::time::Duration;

use nexttodo_core::tr;
use quick_xml::Reader;
use quick_xml::events::{BytesRef, Event};
use ureq::Timeout;
use ureq::http::Response;
use ureq::unversioned::resolver::DefaultResolver;
use ureq::unversioned::transport::{ConnectionDetails, Connector, DefaultConnector};

use super::remote::Failed;

/// The largest file read from a drive: a snapshot of a large database, gzipped.
const MAX_READ: u64 = 512 * 1024 * 1024;

/// How long a drive may take to answer a request, in seconds.
const ANSWER: u64 = 60;

/// A connection that broke off: the network, a proxy, or a gateway before the drive.
const CUT: [ErrorKind; 4] = [ErrorKind::ConnectionReset, ErrorKind::ConnectionAborted, ErrorKind::BrokenPipe, ErrorKind::UnexpectedEof];

pub(crate) fn agent() -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .tls_config(crate::tls::ureq())
        .middleware(crate::proxy::by_system)
        .http_status_as_error(false)
        // WebDAV's MOVE, MKCOL and PROPFIND.
        .allow_non_standard_methods(true)
        // Every request goes to the drive the user gave, and nowhere it sends it on to.
        .max_redirects(0)
        // The commits read at once, each on a connection of its own.
        .max_idle_connections_per_host(super::AHEAD)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(ANSWER)))
        .timeout_global(Some(Duration::from_secs(600)))
        .build();
    ureq::Agent::with_parts(config, Reach::default(), DefaultResolver::default())
}

/// Connects as ureq does, and tells of a drive it never reached: ureq gives the socket's own error, as it does for a
/// connection that broke off with the request sent.
#[derive(Debug, Default)]
pub(super) struct Reach(DefaultConnector);

impl Connector for Reach {
    type Out = <DefaultConnector as Connector>::Out;

    fn connect(&self, details: &ConnectionDetails, chained: Option<()>) -> Result<Option<Self::Out>, ureq::Error> {
        self.0.connect(details, chained).map_err(|e| match &e {
            ureq::Error::Io(io) if !CUT.contains(&io.kind()) && !crate::tls::certificate(&e) => {
                tracing::warn!("connecting to the drive: {io}");
                ureq::Error::ConnectionFailed
            }
            _ => e,
        })
    }
}

/// A request that got no answer. Only one that never reached the drive is known not to have done
/// anything.
pub(crate) fn transport(e: ureq::Error) -> Failed {
    tracing::warn!("drive request failed: {e}");
    match e {
        ureq::Error::HostNotFound => Failed::Unsent(tr!("无法解析网盘的地址，请检查地址")),
        ureq::Error::ConnectionFailed | ureq::Error::ConnectProxyFailed(_) | ureq::Error::Timeout(Timeout::Resolve | Timeout::Connect) => {
            Failed::Unsent(tr!("无法连接网盘"))
        }
        e if crate::tls::certificate(&e) => Failed::Unsent(tr!("网盘的 HTTPS 证书无效，请检查地址")),
        ureq::Error::BadUri(_) | ureq::Error::Http(_) | ureq::Error::RequireHttpsOnly(_) => Failed::Unsent(tr!("网盘的地址无效")),
        // Sent, and so maybe done, from here on.
        ureq::Error::Timeout(Timeout::RecvResponse) => Failed::Unknown(tr!("网盘 {{seconds}} 秒没有回应", seconds = ANSWER)),
        ureq::Error::Timeout(_) => Failed::Unknown(tr!("和网盘传输超时")),
        ureq::Error::Io(e) if CUT.contains(&e.kind()) => {
            Failed::Unknown(tr!("和网盘的连接断了，请检查网络和代理；网盘前面有网关或内网穿透的，看看它的日志"))
        }
        _ => Failed::Unknown(tr!("网盘无响应")),
    }
}

/// What a drive answered in place of what it should have: the status, and the code its body gives for it, if any.
pub(crate) struct Refusal {
    pub(crate) status: u16,
    pub(crate) code: Option<String>,
}

impl Refusal {
    pub(crate) fn of(res: Response<ureq::Body>) -> Refusal {
        let status = res.status().as_u16();
        // The status says enough where the body can't be read.
        let code = res.into_body().with_config().limit(64 * 1024).read_to_vec().ok().and_then(|xml| code(&xml));
        // The code alone: the rest of the body may name the user's folders.
        tracing::warn!(status, code, "the drive turned a request down");
        Refusal { status, code }
    }
}

/// The code of an error told in XML: `TrafficRateExhausted` of Jianguoyun's `<s:exception>`, `SlowDown` of S3's `<Code>`.
/// Of ASCII letters alone, as they all are, it is safe to log.
fn code(xml: &[u8]) -> Option<String> {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut inside = false;
    loop {
        match reader.read_event_into(&mut buf).ok()? {
            Event::Start(e) => inside = matches!(e.local_name().into_inner(), "exception" | "Code"),
            Event::Text(t) if inside => {
                let code = t.xml10_content();
                let code = code.trim();
                return (code.len() <= 64 && code.bytes().all(|b| b.is_ascii_alphabetic())).then(|| code.to_owned());
            }
            Event::Eof => return None,
            _ => {}
        }
        buf.clear();
    }
}

/// A request the drive turned down with `r`: refused, so not done, or failed on the drive's side, and maybe done.
pub(crate) fn refused(r: Refusal) -> Failed {
    let Refusal { status, code } = r;
    match code.as_deref() {
        // Jianguoyun's, with a 403 and a 503.
        Some("TrafficRateExhausted") => {
            return Failed::Unsent(tr!("坚果云本周期的流量已用完，下个周期恢复；如需立即恢复，请升级坚果云套餐或改用其他网盘"));
        }
        Some("BlockedTemporarily") => return Failed::Limited(tr!("请求过于频繁，坚果云暂时限制了访问，稍后将自动重试")),
        _ => {}
    }
    match status {
        // Jianguoyun's answer to a user name or password with Chinese in it; to any other wrong one, 401.
        400 => Failed::Unsent(tr!(
            "网盘拒绝了请求（HTTP 400），请检查地址、用户名和密码；坚果云的用户名为登录账号，而非昵称，密码须填写应用密码"
        )),
        401 => Failed::Unsent(tr!("网盘身份验证失败（HTTP 401），请检查用户名和密码；坚果云须填写应用密码，而非登录密码")),
        // S3 says so of a wrong key too, and Qiniu of most files from an account not yet verified.
        403 => Failed::Unsent(tr!(
            "网盘拒绝访问（HTTP 403），请检查密钥和账号对该文件夹的权限；也可能是网盘的流量或请求次数超出限额，或账号尚未实名认证"
        )),
        429 => Failed::Limited(tr!("网盘暂时限制了请求")),
        // Of requests coming too often, and from a proxy or tunnel whose other end is down.
        503 => Failed::Limited(tr!("网盘暂时不可用（HTTP 503）：可能是请求过于频繁，也可能是网盘或中间的代理、内网穿透出现问题")),
        // A gateway's: what is behind it may have done the request.
        502 | 504 => Failed::Unknown(tr!("网盘或中间的代理、内网穿透暂时出错（HTTP {{status}}）", status = status)),
        500.. => Failed::Unknown(tr!("网盘出错（HTTP {{status}}）", status = status)),
        _ => Failed::Unsent(tr!("网盘拒绝了请求（HTTP {{status}}）", status = status)),
    }
}

/// Folder `dir` as a path, ending in `/`; the drive's folder itself when empty.
pub(crate) fn folder(dir: &str) -> String {
    if dir.is_empty() { String::new() } else { format!("{dir}/") }
}

/// The whole body of `res`.
pub(crate) fn body(res: Response<ureq::Body>) -> Result<Vec<u8>, Failed> {
    res.into_body().with_config().limit(MAX_READ).read_to_vec().map_err(transport)
}

/// What a reference in XML text stands for: `&amp;` and the like, or a character by number. The text
/// around it comes apart from it, and is put together with it.
pub(crate) fn referred(r: &BytesRef) -> Result<String, Failed> {
    let unreadable = || Failed::Unknown(tr!("网盘的回复无法读取：XML 中有无法识别的引用"));
    if let Some(c) = r.resolve_char_ref().map_err(|_| unreadable())? {
        return Ok(c.to_string());
    }
    quick_xml::escape::resolve_predefined_entity(r).map(str::to_owned).ok_or_else(unreadable)
}

/// `s` as a part of a path or a query's value: all but the unreserved characters percent-encoded.
pub(crate) fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => char::from(b).to_string(),
            b => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drive_saying_why_it_turns_a_request_down_is_heard() {
        let told = |status: u16, body: &str| {
            let res = Response::builder().status(status).body(ureq::Body::builder().data(body.to_owned())).unwrap();
            refused(Refusal::of(res))
        };
        let jianguoyun = |exception: &str| {
            format!(
                r#"<?xml version="1.0" encoding="utf-8" standalone="no"?><d:error xmlns:d="DAV:" xmlns:s="http://ns.jianguoyun.com"><s:exception>{exception}</s:exception><s:message>/dav/同步 …</s:message></d:error>"#
            )
        };
        let spent = told(403, &jianguoyun("TrafficRateExhausted"));
        assert!(matches!(&spent, Failed::Unsent(m) if m.contains("流量已用完")), "{spent:?}");
        // Asked less from then on.
        assert!(matches!(told(503, &jianguoyun("BlockedTemporarily")), Failed::Limited(_)));
        for body in [jianguoyun("SomethingElse"), "<html>403</html>".into(), String::new()] {
            assert!(matches!(told(403, &body), Failed::Unsent(m) if m.contains("HTTP 403")));
        }
    }

    #[test]
    fn a_drive_never_reached_is_known_to_have_done_nothing() {
        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        // Straight to it, whatever proxy the environment names.
        let config = ureq::Agent::config_builder().proxy(None).build();
        let agent = ureq::Agent::with_parts(config, Reach::default(), DefaultResolver::default());
        let failed = transport(agent.get(format!("http://{closed}/")).call().unwrap_err());
        assert!(matches!(failed, Failed::Unsent(_)), "{failed:?}");
    }
}
