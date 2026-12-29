//! Requests to other sites made for plugins (docs/design/plugins/runtime.md#由-nexttodo-代为请求): those a frame's own `fetch`
//! can't make, as few sites let the pages of another read them. One request and its answer: redirects are followed by the
//! page, each asked for here, to a site the plugin names.

use std::collections::HashMap;
use std::io::{ErrorKind, Read};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, header};
use axum::response::{IntoResponse, Response};
use nexttodo_core::model::{MAX_FILE_SIZE, PluginId};
use nexttodo_core::tr;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;
use ts_rs::TS;
use ureq::http::{Request, Uri};

use crate::AppState;
use crate::ai::llm::agent;
use crate::auth::Auth;
use crate::error::ApiError;
use crate::rt::Instant;
use crate::store;

/// How long a request may take, its turn and its answer included.
const TIMEOUT: Duration = Duration::from_secs(60);
/// The most of a request's own body, and of an answer's: a file's.
const MAX_SIZE: usize = MAX_FILE_SIZE as usize;
/// What a request may be, its address and headers with its body.
pub const MAX_BODY: usize = MAX_SIZE + 256 * 1024;
/// How many go at once: each has a thread, and its answer in memory.
const TURNS: usize = 16;
/// How many of a user's go or wait at once, and how many go in a minute, all their plugins' and devices' together.
const AT_ONCE: usize = 12;
const MINUTELY: usize = 300;
const MINUTE_MS: i64 = 60_000;

/// Headers about the connection, which the server makes; and `host`, by which a site would answer as another.
const OWN_HEADERS: [&str; 12] = [
    "accept-encoding",
    "connection",
    "content-length",
    "expect",
    "host",
    "keep-alive",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

/// What a plugin asks for: the first line of what is sent, as JSON, the rest being the request's own body.
#[derive(Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, rename = "PluginRequest")]
pub struct Asked {
    plugin: PluginId,
    url: String,
    method: String,
    /// Their names and values, a character of a value a byte.
    headers: Vec<(String, String)>,
}

/// What the site answered: the first line of the answer, as JSON, the rest being its body.
#[derive(Serialize, TS)]
#[ts(export, rename = "PluginResponse")]
pub struct Answered {
    status: u16,
    /// Their names and values, a character of a value a byte.
    headers: Vec<(String, String)>,
}

/// The requests of users' plugins under way.
pub struct Relays {
    turns: Arc<Semaphore>,
    users: Mutex<HashMap<String, Recent>>,
}

/// A user's: how many go or wait, and when those of the last minute began.
#[derive(Default)]
struct Recent {
    going: usize,
    began: Vec<i64>,
}

/// One of `user`'s, over when dropped.
struct Going {
    relays: Arc<Relays>,
    user: String,
}

impl Default for Relays {
    fn default() -> Self {
        Relays { turns: Arc::new(Semaphore::new(TURNS)), users: Mutex::default() }
    }
}

impl Relays {
    fn begin(self: &Arc<Self>, user: String, now: i64) -> Result<Going, ApiError> {
        let mut users = self.users.lock().unwrap_or_else(PoisonError::into_inner);
        let recent = users.entry(user.clone()).or_default();
        recent.began.retain(|at| (0..MINUTE_MS).contains(&(now - at)));
        if recent.going >= AT_ONCE || recent.began.len() >= MINUTELY {
            return Err(ApiError::too_many(tr!("插件请求网站过于频繁，请稍后重试")));
        }
        recent.going += 1;
        recent.began.push(now);
        drop(users);
        Ok(Going { relays: self.clone(), user })
    }
}

impl Drop for Going {
    fn drop(&mut self) {
        let mut users = self.relays.users.lock().unwrap_or_else(PoisonError::into_inner);
        users.get_mut(&self.user).expect("begun").going -= 1;
    }
}

/// Whether `owner` installed plugin `id` and agreed to it connecting to `host`.
fn allowed(c: &Connection, owner: &str, id: &PluginId, host: &str) -> Result<(), ApiError> {
    let package = store::load_plugin(c, owner, id)?.and_then(|p| p.package).filter(|k| !k.unconfirmed);
    match package {
        Some(k) if k.manifest.network.iter().any(|site| site.covers(host)) => Ok(()),
        Some(_) => Err(ApiError::forbidden(tr!("插件未获准连接 {{site}}：须在 plugin.json 的 network 中添加该网站", site = host))),
        None => Err(ApiError::forbidden(tr!("未安装该插件"))),
    }
}

/// Makes a request for a plugin, from a device signed in: an agent's token can't, to reach other sites from here.
pub async fn fetch(State(st): State<AppState>, auth: Auth, headers: HeaderMap, sent: Bytes) -> Result<Response, ApiError> {
    auth.require_device()?;
    // As `Json` has it: a form on another site can't say so.
    if headers.get(header::CONTENT_TYPE).is_none_or(|t| t != "application/octet-stream") {
        return Err(ApiError::invalid(tr!("请求须为 application/octet-stream"), None));
    }
    let line = sent.iter().position(|&b| b == b'\n').unwrap_or(sent.len());
    let asked: Asked = serde_json::from_slice(&sent[..line]).map_err(|e| ApiError::invalid(e.to_string(), None))?;
    let body = sent.slice((line + 1).min(sent.len())..);
    if body.len() > MAX_SIZE {
        return Err(ApiError::too_large());
    }
    let (plugin, request) = (asked.plugin.clone(), asked.request()?);
    let host = request.uri().host().expect("checked").to_owned();
    // The network the server is in, where its administrator opened it, plain HTTP too; on a device of the user's own, with
    // only them on it, whatever it reaches, over HTTPS still: what is there by HTTP is not for every plugin.
    let (open, own) = (!st.public_only.load(Ordering::Relaxed), st.local.is_some());
    let going = st.relays.begin(auth.user_id.clone(), st.clock.now())?;
    let began = Instant::now();
    {
        let (owner, plugin, host) = (auth.user_id, plugin.clone(), host.clone());
        st.db.call(move |c| allowed(c, &owner, &plugin, &host)).await?;
    }
    let turn = crate::rt::timeout(TIMEOUT, st.relays.turns.clone().acquire_owned())
        .await
        .map_err(|_| ApiError::unavailable(tr!("服务器正忙，请稍后重试")))?
        .expect("the semaphore stays open");
    // Till it ends, though the device stop waiting.
    let answer = crate::spawn_blocking(move || {
        let _held = (going, turn);
        let agent = agent(TIMEOUT.saturating_sub(began.elapsed()), !open || own, !open && !own);
        answer(&agent, request, &body).map_err(|e| failed(&host, e))
    })
    .await
    .expect("a plugin's request panicked");
    tracing::debug!(plugin = plugin.as_str(), failed = answer.is_err(), ms = began.elapsed().as_millis(), "plugin fetch");
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], answer?).into_response())
}

impl Asked {
    /// The request it asks for, without its body.
    fn request(self) -> Result<Request<()>, ApiError> {
        let invalid = |m: String, field: &str| ApiError::invalid(m, Some(field.into()));
        let uri: Uri = self.url.parse().map_err(|_| invalid(tr!("网址无效"), "url"))?;
        if !matches!(uri.scheme_str(), Some("https" | "http")) || uri.host().is_none_or(str::is_empty) {
            return Err(invalid(tr!("网址无效"), "url"));
        }
        let mut request = Request::builder().method(self.method.as_str()).uri(uri);
        for (name, value) in &self.headers {
            if OWN_HEADERS.contains(&name.to_ascii_lowercase().as_str()) {
                return Err(invalid(tr!("不能设置请求头 {{name}}", name = name), "headers"));
            }
            let bytes: Option<Vec<u8>> = value.chars().map(|c| u8::try_from(c).ok()).collect();
            let value = bytes
                .and_then(|b| HeaderValue::from_bytes(&b).ok())
                .ok_or_else(|| invalid(tr!("请求头 {{name}} 无效", name = name), "headers"))?;
            request = request.header(name.as_str(), value);
        }
        if !self.headers.iter().any(|(name, _)| name.eq_ignore_ascii_case("user-agent")) {
            request = request.header(header::USER_AGENT, format!("NextTodo/{}", crate::VERSION));
        }
        // How long what it asks of is, unpacked as `GET` gives it.
        if self.method == "HEAD" {
            request = request.header(header::ACCEPT_ENCODING, "identity");
        }
        let request = request.body(()).map_err(|_| invalid(tr!("请求的方法或请求头无效"), "method"))?;
        // Neither is a request to a site: one opens a way through a proxy, the other has the request itself come back.
        if matches!(request.method().as_str(), "CONNECT" | "TRACE") {
            return Err(invalid(tr!("请求的方法或请求头无效"), "method"));
        }
        Ok(request)
    }
}

/// What the site answers `request` with `body`: `Answered` on a line, and the answer's body, whole.
fn answer(agent: &ureq::Agent, request: Request<()>, body: &[u8]) -> Result<Vec<u8>, ureq::Error> {
    // None, not one of no length, where the method has none by itself.
    let bodied = !body.is_empty() || matches!(request.method().as_str(), "POST" | "PUT" | "PATCH");
    let headed = request.method() == "HEAD";
    let res = if bodied { agent.run(request.map(|()| body))? } else { agent.run(request)? };
    // Of no answer a page can have: a browser makes an error of it too.
    if !(200..600).contains(&res.status().as_u16()) {
        return Err(ureq::Error::StatusCode(res.status().as_u16()));
    }
    let text = |v: &HeaderValue| v.as_bytes().iter().map(|&b| char::from(b)).collect();
    let answered = Answered {
        status: res.status().as_u16(),
        headers: res.headers().iter().map(|(name, value)| (name.as_str().to_owned(), text(value))).collect(),
    };
    let mut all = serde_json::to_vec(&answered).expect("it serializes");
    all.push(b'\n');
    // Said to be gzip as the body it goes without would be, nothing isn't.
    if headed || matches!(res.status().as_u16(), 204 | 205 | 304) {
        return Ok(all);
    }
    // Counted as it comes out of gzip: ureq's own limit is on what comes in.
    let head = all.len();
    res.into_body()
        .into_with_config()
        .limit(u64::MAX)
        .reader()
        .take(MAX_SIZE as u64 + 1)
        .read_to_end(&mut all)
        .map_err(ureq::Error::from)?;
    if all.len() - head > MAX_SIZE { Err(ureq::Error::BodyExceedsLimit(MAX_SIZE as u64)) } else { Ok(all) }
}

/// Why `site` was not reached or its answer not read, for the plugin, which may show it.
fn failed(site: &str, e: ureq::Error) -> ApiError {
    ApiError::upstream(match e {
        ureq::Error::Timeout(_) => tr!("{{site}} 在 {{count}} 秒内没有答复", count = TIMEOUT.as_secs(), site = site),
        ureq::Error::BodyExceedsLimit(_) => tr!("{{site}} 的答复超过 20 MB", site = site),
        ureq::Error::StatusCode(status) => tr!("{{site}} 的答复无效：状态码 {{status}}", site = site, status = status),
        ureq::Error::Io(e) if e.kind() == ErrorKind::PermissionDenied => {
            tr!("{{site}} 不是公网上的网站，服务器不会连接；内网的网站须由服务器管理员放行", site = site)
        }
        ureq::Error::RequireHttpsOnly(_) => tr!("仅可连接 https:// 的网站"),
        ureq::Error::HostNotFound => tr!("无法解析 {{site}} 的域名", site = site),
        e if crate::tls::certificate(&e) => tr!("{{site}} 的 HTTPS 证书无效", site = site),
        e => {
            tracing::warn!("a plugin's request failed: {e}");
            tr!("无法连接 {{site}}", site = site)
        }
    })
}
