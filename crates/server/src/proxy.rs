//! The proxy the server's requests to the internet go through: the one its environment names, as ureq has it, else, in
//! the desktop app, the one the system is set to use, as the browser there does (docs/local.md#系统代理).

use std::net::IpAddr;
use std::sync::OnceLock;

use ureq::http::{Request, Response, Uri};
use ureq::middleware::MiddlewareNext;
use ureq::{Body, Proxy, RequestExt, SendBody};

use crate::ai::llm::public;

/// Finds the proxy the system gives for a URL, `http://127.0.0.1:7890` say; none for one it has go straight there.
type Find = fn(&str) -> Option<String>;

static SYSTEM: OnceLock<Find> = OnceLock::new();

/// Has requests go through the system's proxy from now on, which `find` looks up for each, as it changes while the app
/// runs.
pub fn follow(find: Find) {
    SYSTEM.set(find).expect("once, as the app starts");
}

/// What the agents of requests to the internet do first with each: gives it the system's proxy, where there is one to
/// follow.
pub(crate) fn by_system(request: Request<SendBody>, next: MiddlewareNext) -> Result<Response<Body>, ureq::Error> {
    let Some(find) = SYSTEM.get() else { return next.handle(request) };
    let proxy = proxy(request.uri(), Proxy::try_from_env(), *find)?;
    next.handle(request.middleware_config().expect("one of the agent's").proxy(proxy).build())
}

/// The proxy to reach `uri` through in the app: the one `named` in the environment, else the one the system gives, but
/// none to this device or the local network, whichever there is.
fn proxy(uri: &Uri, named: Option<Proxy>, find: Find) -> Result<Option<Proxy>, ureq::Error> {
    if nearby(uri) {
        return Ok(None);
    }
    named.map(Ok).or_else(|| find(&uri.to_string()).map(|p| Proxy::new(&p))).transpose()
}

/// Whether `uri` is on this device or the local network, going by its host, as browsers do.
fn nearby(uri: &Uri) -> bool {
    let host = uri.host().unwrap_or_default();
    match host.trim_matches(['[', ']']).parse::<IpAddr>() {
        Ok(ip) => !public(ip),
        Err(_) => !host.contains('.') || host.ends_with(".local"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_apps_requests_to_the_internet_go_through_the_proxy_there_is() {
        let find: Find = |_| Some("http://127.0.0.1:7890/".into());
        let through = |url: &str, named: Option<&str>| {
            proxy(&url.parse().unwrap(), named.map(|p| Proxy::new(p).unwrap()), find).unwrap().map(|p| p.port())
        };
        for url in ["https://api.github.com/repos", "https://8.8.8.8/", "https://[2408:8207::1]/dav"] {
            assert_eq!(through(url, None), Some(7890), "{url}");
            assert_eq!(through(url, Some("socks5h://127.0.0.1:1080")), Some(1080), "{url}");
        }
        // The NAS at home, or a model on this computer.
        for url in [
            "http://localhost:11434/v1",
            "http://127.0.0.1:1234",
            "http://192.168.1.2:5005/dav",
            "http://[fd00::2]/",
            "http://nas/dav",
            "http://nas.local",
        ] {
            assert_eq!(through(url, None), None, "{url}");
            assert_eq!(through(url, Some("http://127.0.0.1:1080")), None, "{url}");
        }
    }
}
