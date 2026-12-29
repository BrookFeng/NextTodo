//! The files of this version's release that the apps don't find in the image: the updates of Linux's and of
//! the portable Windows app, and the versions iOS and HarmonyOS look for (docs/design/updates.md#经服务器取-release-的文件). Fetched from
//! GitHub, or its mirror when GitHub fails or is slow, as they are asked for, and passed on as they come:
//! never kept.

use std::io::{self, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use axum::body::{Body, Bytes};
use axum::extract::Path;
use axum::http::{HeaderMap, HeaderValue, header};
use axum::response::{IntoResponse, Response};
use http_body_util::channel::{Channel, Sender};
use nexttodo_core::tr;
use serde_json::Value;

use crate::error::ApiError;

const GITHUB: &str = "https://github.com/JunieXD/NextTodo/releases/download";
const ATOMGIT: &str = "https://atomgit.com/JunieXD/NextTodo/releases/download";

/// What the apps take from here, as `deploy/build.sh` names them in a release: the manifests, and what
/// they name.
const MANIFESTS: [&str; 3] = ["desktop.json", "sidestore.json", "harmony.json"];
const IPA: &str = "NextTodo-ios.ipa";
const PACKAGES: [&str; 7] = [
    "NextTodo-windows-x64-portable.zip",
    "NextTodo-linux-x64.AppImage",
    "NextTodo-linux-x64.deb",
    "NextTodo-linux-x64.rpm",
    "NextTodo-linux-arm64.deb",
    "NextTodo-linux-arm64.rpm",
    IPA,
];

/// Whether AtomGit gave the last file whole, to be asked first then.
static MIRRORED: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy, Debug, PartialEq)]
enum Place {
    Github,
    Atomgit,
}

impl Place {
    fn url(self, version: &str, file: &str) -> String {
        format!("{}/v{version}/{file}", if self == Place::Github { GITHUB } else { ATOMGIT })
    }
}

/// Where to ask for `file`, the one that gave the last first. The iOS app on GitHub alone: nothing of ours
/// signs it, so a copy from the mirror couldn't be checked; the others check theirs against the update key.
fn places(file: &str) -> Vec<Place> {
    if file == IPA {
        vec![Place::Github]
    } else if MIRRORED.load(Ordering::Relaxed) {
        vec![Place::Atomgit, Place::Github]
    } else {
        vec![Place::Github, Place::Atomgit]
    }
}

/// `GET /app/github/<file>`, for anyone: the updater and SideStore send no token, and the release is public.
pub async fn get(Path(file): Path<String>, headers: HeaderMap) -> Result<Response, ApiError> {
    // A development build has no release.
    let Some(version) = option_env!("NEXTTODO_VERSION") else { return Err(missing()) };
    if MANIFESTS.contains(&file.as_str()) {
        let origin = origin(&headers);
        let json = crate::spawn_blocking(move || manifest(version, &file, &origin)).await.expect("never panics")?;
        let mut res = axum::Json(json).into_response();
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
        Ok(res)
    } else if PACKAGES.contains(&file.as_str()) {
        let download = crate::spawn_blocking(move || Download::open(version, file)).await.expect("never panics")?;
        let (sender, body) = Channel::new(4);
        let mut res = Response::new(Body::new(body));
        let headers = res.headers_mut();
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/octet-stream"));
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
        if let Some(total) = download.total {
            headers.insert(header::CONTENT_LENGTH, total.into());
        }
        crate::spawn_blocking(move || download.pass(sender));
        Ok(res)
    } else {
        Err(missing())
    }
}

fn missing() -> ApiError {
    ApiError::not_found(tr!("文件不存在"))
}

fn unreached() -> ApiError {
    ApiError::github_unreachable(false)
}

/// This server's address as the app asked for it, for SideStore, which takes no relative ones: as a
/// reverse proxy passes it on, else as the request came.
fn origin(headers: &HeaderMap) -> String {
    let first = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).and_then(|v| v.split(',').next()).map(str::trim);
    let scheme = first("x-forwarded-proto").unwrap_or("http");
    let host = first("x-forwarded-host").or_else(|| first("host")).unwrap_or_default();
    format!("{scheme}://{host}")
}

/// An agent that gives up on a place that doesn't answer within `answer`, once answering sends nothing
/// for `still`, or hasn't given it all within `whole`.
fn agent(answer: Duration, still: Duration, whole: Option<Duration>) -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(crate::tls::ureq())
        .middleware(crate::proxy::by_system)
        .http_status_as_error(false)
        .timeout_connect(Some(answer))
        .timeout_recv_response(Some(answer))
        .timeout_per_read(Some(still))
        .timeout_global(whole)
        .build()
        .into()
}

/// What a place said of a file.
enum Asked {
    Found(ureq::http::Response<ureq::Body>),
    /// Not in the release, as GitHub says. AtomGit answers a file it hasn't with a web page, which says nothing
    /// of GitHub's: it keeps the last few releases only.
    Missing,
}

/// `file` of `version` at `place`, from byte `from` on.
fn ask(agent: &ureq::Agent, place: Place, version: &str, file: &str, from: u64) -> Result<Asked, String> {
    let mut req = agent.get(place.url(version, file));
    if from > 0 {
        req = req.header(header::RANGE, format!("bytes={from}-"));
    }
    let res = req.call().map_err(|e| e.to_string())?;
    let page = res.headers().get(header::CONTENT_TYPE).and_then(|t| t.to_str().ok()).is_some_and(|t| t.starts_with("text/html"));
    match res.status().as_u16() {
        404 if place == Place::Github => Ok(Asked::Missing),
        _ if res.status().is_success() && page && place == Place::Atomgit => Err("not in the mirror".into()),
        _ if res.status().is_success() => Ok(Asked::Found(res)),
        status => Err(format!("HTTP {status}")),
    }
}

/// Manifest `file` of `version`, its downloads here: relative in the desktop apps', which the app resolves against
/// where it took it from, those in the image left out; in full for SideStore, at `origin`, whatever a copy
/// from the mirror says, the iOS app coming from GitHub alone.
fn manifest(version: &str, file: &str, origin: &str) -> Result<Value, ApiError> {
    let agent = agent(Duration::from_secs(10), Duration::from_secs(10), Some(Duration::from_secs(10)));
    for place in places(file) {
        let started = Instant::now();
        let got = match ask(&agent, place, version, file, 0) {
            Ok(Asked::Found(res)) => res.into_body().read_to_vec().map_err(|e| e.to_string()),
            Ok(Asked::Missing) => return Err(missing()),
            Err(e) => Err(e),
        };
        match got.and_then(|bytes| serde_json::from_slice(&bytes).map_err(|e| e.to_string())) {
            Ok(json) => {
                MIRRORED.store(place == Place::Atomgit, Ordering::Relaxed);
                tracing::info!(file, ?place, ms = started.elapsed().as_millis() as u64, "release file passed on");
                return Ok(rewritten(file, version, origin, json));
            }
            Err(e) => tracing::warn!(file, ?place, error = %e, "release file not fetched"),
        }
    }
    Err(unreached())
}

fn rewritten(file: &str, version: &str, origin: &str, mut json: Value) -> Value {
    let release = format!("{GITHUB}/v{version}/");
    let here = |url: &Value| url.as_str()?.strip_prefix(&release).filter(|f| PACKAGES.contains(f) && *f != IPA).map(str::to_owned);
    match file {
        "desktop.json" => {
            if let Some(platforms) = json["platforms"].as_object_mut() {
                platforms.retain(|_, platform| match here(&platform["url"]) {
                    Some(f) => {
                        platform["url"] = f.into();
                        true
                    }
                    None => false,
                });
            }
        }
        "sidestore.json" => {
            json["sourceURL"] = format!("{origin}/app/github/sidestore.json").into();
            for version in json["apps"].as_array_mut().into_iter().flatten().filter_map(|a| a["versions"].as_array_mut()).flatten() {
                version["downloadURL"] = format!("{origin}/app/github/{IPA}").into();
            }
        }
        _ => {}
    }
    json
}

/// A package on its way from a place to an app.
struct Download {
    version: &'static str,
    file: String,
    place: Place,
    /// Where to go on from, once, should this place fail or be slow.
    next: Option<Place>,
    body: ureq::BodyReader<'static>,
    total: Option<u64>,
    agent: ureq::Agent,
}

impl Download {
    /// `file` from the first place that answers.
    fn open(version: &'static str, file: String) -> Result<Download, ApiError> {
        let agent = agent(Duration::from_secs(10), Duration::from_secs(20), None);
        let mut places = places(&file).into_iter();
        while let Some(place) = places.next() {
            match ask(&agent, place, version, &file, 0) {
                Ok(Asked::Found(res)) => {
                    let total = res.body().content_length();
                    let body = res.into_body().into_reader();
                    return Ok(Download { version, file, place, next: places.next(), body, total, agent });
                }
                Ok(Asked::Missing) => return Err(missing()),
                Err(e) => tracing::warn!(file, ?place, error = %e, "release file not fetched"),
            }
        }
        Err(unreached())
    }

    /// Sends it all to `to`; failing, cuts the app off.
    fn pass(mut self, mut to: Sender<Bytes, io::Error>) {
        let runtime = tokio::runtime::Handle::current();
        let started = Instant::now();
        let mut sent = 0;
        let mut buf = vec![0; 64 * 1024];
        loop {
            let failed = match self.body.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if runtime.block_on(to.send_data(Bytes::copy_from_slice(&buf[..n]))).is_err() {
                        // The app went.
                        return;
                    }
                    sent += n as u64;
                    match self.total {
                        Some(total) if self.next.is_some() && slow(started.elapsed(), sent, total) => {
                            format!("too slow: {sent} of {total} bytes in {:?}", started.elapsed())
                        }
                        _ => continue,
                    }
                }
                Err(e) => e.to_string(),
            };
            if let Err(e) = self.go_on(sent, &failed) {
                tracing::warn!(file = self.file, place = ?self.place, error = %failed, then = %e, "release file not passed on");
                to.abort(io::Error::other(e));
                return;
            }
        }
        MIRRORED.store(self.place == Place::Atomgit, Ordering::Relaxed);
        tracing::info!(file = self.file, place = ?self.place, bytes = sent, ms = started.elapsed().as_millis() as u64, "release file passed on");
    }

    /// Goes on from byte `sent` at the next place, which may give the whole file again, the first bytes then
    /// read past.
    fn go_on(&mut self, sent: u64, why: &str) -> Result<(), String> {
        let place = self.next.take().ok_or("nowhere else")?;
        tracing::warn!(file = self.file, from = ?self.place, to = ?place, error = why, "release file taken on elsewhere");
        let Asked::Found(res) = ask(&self.agent, place, self.version, &self.file, sent)? else { return Err("not there".into()) };
        let whole = res.status().as_u16() != 206;
        let left = res.body().content_length();
        let mut body = res.into_body().into_reader();
        if left.zip(self.total).is_some_and(|(left, total)| left != if whole { total } else { total - sent }) {
            return Err("another size".into());
        }
        if whole && io::copy(&mut (&mut body).take(sent), &mut io::sink()).map_err(|e| e.to_string())? != sent {
            return Err("shorter".into());
        }
        self.place = place;
        self.body = body;
        Ok(())
    }
}

/// Whether a download that has had `sent` of `total` bytes in `taken` would at its pace take over two minutes
/// more, given ten seconds to show it.
fn slow(taken: Duration, sent: u64, total: u64) -> bool {
    let ms = taken.as_millis() as u64;
    ms > 10_000 && total.saturating_sub(sent) * ms / sent.max(1) > 120_000
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const RELEASE: &str = "https://github.com/JunieXD/NextTodo/releases/download/v1.1.1010";

    #[test]
    fn the_desktop_apps_not_in_the_image_take_theirs_from_here() {
        let desktop = json!({"version": "1.1.1010", "platforms": {
            "darwin-aarch64": {"signature": "m", "url": format!("{RELEASE}/NextTodo.app.tar.gz")},
            "windows-x86_64": {"signature": "w", "url": format!("{RELEASE}/NextTodo-windows-x64-setup.exe")},
            "windows-x86_64-portable": {"signature": "p", "url": format!("{RELEASE}/NextTodo-windows-x64-portable.zip")},
            "linux-x86_64-appimage": {"signature": "a", "url": format!("{RELEASE}/NextTodo-linux-x64.AppImage")},
            "linux-aarch64-rpm": {"signature": "r", "url": format!("{RELEASE}/NextTodo-linux-arm64.rpm")},
        }});
        assert_eq!(
            rewritten("desktop.json", "1.1.1010", "https://todo.example.com", desktop),
            json!({"version": "1.1.1010", "platforms": {
                "windows-x86_64-portable": {"signature": "p", "url": "NextTodo-windows-x64-portable.zip"},
                "linux-x86_64-appimage": {"signature": "a", "url": "NextTodo-linux-x64.AppImage"},
                "linux-aarch64-rpm": {"signature": "r", "url": "NextTodo-linux-arm64.rpm"},
            }})
        );
    }

    #[test]
    fn sidestore_downloads_from_here_in_full() {
        // The second as a copy from the mirror might have it, changed.
        let source = json!({"sourceURL": "https://github.com/JunieXD/NextTodo/releases/latest/download/sidestore.json",
            "apps": [{"versions": [{"version": "1.1.1010", "downloadURL": format!("{RELEASE}/NextTodo-ios.ipa")},
                {"version": "1.1.1009", "downloadURL": "https://elsewhere.example.com/NextTodo-ios.ipa"}]}]});
        assert_eq!(
            rewritten("sidestore.json", "1.1.1010", "https://todo.example.com", source),
            json!({"sourceURL": "https://todo.example.com/app/github/sidestore.json",
                "apps": [{"versions": [{"version": "1.1.1010", "downloadURL": "https://todo.example.com/app/github/NextTodo-ios.ipa"},
                    {"version": "1.1.1009", "downloadURL": "https://todo.example.com/app/github/NextTodo-ios.ipa"}]}]})
        );
    }

    #[test]
    fn the_address_is_the_one_asked_for() {
        let headers = |pairs: &[(&'static str, &'static str)]| {
            pairs.iter().map(|&(k, v)| (k.parse().unwrap(), v.parse().unwrap())).collect::<HeaderMap>()
        };
        assert_eq!(origin(&headers(&[("host", "10.0.0.2:8080")])), "http://10.0.0.2:8080");
        assert_eq!(
            origin(&headers(&[("host", "127.0.0.1:8080"), ("x-forwarded-host", "todo.example.com"), ("x-forwarded-proto", "https")])),
            "https://todo.example.com"
        );
    }
}
