//! GitHub, as plugins are installed from it and shown (docs/design/plugins/install.md): read through its
//! API without an account, which allows 60 calls an hour, so what does not change often is kept a while, and what is
//! only counted waits for what the hour has to spare. Packages
//! are downloaded from the website, which is not a call of the API, or else from the mirror; when the API turns the
//! server away for the hour, files come from where GitHub serves them as they are, and the latest release's tag
//! from the website. Out of GitHub's reach, the list, the blocklist and the latest releases come from the index the
//! mirror has, signed.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use minisign_verify::{PublicKey, Signature};
use nexttodo_core::model::{MAX_FILE_SIZE, PluginId};
use nexttodo_core::tr;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};

use crate::error::ApiError;
use crate::plugins::Counted;

/// The repository of the community list and the plugins turned off for good.
pub const LIST: &str = "JunieXD/nexttodo-plugins";
/// Where the mirror of the plugins' packages has the releases' files (docs/design/plugins/install.md#镜像).
const MIRROR: &str = "https://atomgit.com/JunieXD/nexttodo-plugins/releases/download";
/// The public half of the key the mirror's indexes are signed with, minisign's: the other is on the maintainer's server
/// alone (deploy/mirror.sh).
const INDEX_KEY: &str = "RWRudC1pbmRleLE1tKEUbebs6muUPhLYWdM9BNLc3Ly+n5eGmumhTSER";
/// The mirror has an index for each of these, in seconds, in a release tagged by when it starts, in UTC,
/// `index-2026-12-30T06` (deploy/mirror/mirror.py).
const INDEX_EVERY: i64 = 6 * 3600;
/// An index as old as this isn't taken: it would lack what was turned off since.
const INDEX_LASTS: i64 = 3 * 24 * 3600;

/// How long GitHub is passed over once it was out of reach, what the mirror has being asked of it first.
const PASSED_OVER: Duration = Duration::from_secs(10 * 60);

const A_DAY: Duration = Duration::from_secs(24 * 3600);
/// How long the list is kept: a plugin merged into it shows within this.
const LIST_KEPT: Duration = Duration::from_secs(5 * 60);
/// The most calls an hour reading the list again takes, of the API's 60.
pub const LIST_READS: u32 = (3600 / LIST_KEPT.as_secs()) as u32;
const JSON: &str = "application/vnd.github+json";
/// A file's content as it is.
const RAW: &str = "application/vnd.github.raw";

pub struct GitHub {
    /// `https://api.github.com`.
    api: String,
    /// `https://raw.githubusercontent.com`: files in repositories as they are.
    raw: String,
    /// `https://github.com`.
    web: String,
    /// `MIRROR`.
    mirror: String,
    /// `INDEX_KEY`.
    key: PublicKey,
    agent: ureq::Agent,
    /// What it answered, by what was asked.
    kept: Mutex<HashMap<String, Answer>>,
    /// What the API said it allows more this hour, and when it allows more again; none before it said.
    left: Mutex<Option<Left>>,
    /// Until when GitHub is passed over.
    away: Mutex<Option<Instant>>,
    /// Asked from the user's own device, in local mode, rather than from a server.
    on_device: bool,
}

#[derive(Clone, Copy)]
struct Left {
    calls: u32,
    /// When the hour ends, by this server's clock.
    until: Instant,
}

struct Answer {
    at: Instant,
    body: Arc<[u8]>,
}

/// A repository's latest release, as the API tells it or, while the API turns the server away, as the website
/// does: only its tag.
pub struct Release {
    pub tag: String,
    /// Not known from the website.
    pub published_at: Option<i64>,
    /// What changed, in Markdown; empty when it says nothing, or is not known.
    pub notes: String,
    /// Its `plugin.zip`: none when the API lists none.
    pub package: Option<Package>,
}

pub struct Package {
    /// Where it is downloaded from GitHub.
    pub url: String,
    /// `sha256:<hex>`, as the API tells it: none from the website, or for one uploaded before GitHub kept it.
    pub digest: Option<String>,
}

/// The mirror's index, `made` by the job there, in seconds.
#[derive(Deserialize)]
struct Index {
    made: i64,
    /// `plugins.json` and `blocked.json` as they were.
    list: String,
    blocked: String,
    /// The latest releases with packages the mirror has, by the plugins' IDs.
    latest: HashMap<String, Indexed>,
}

#[derive(Deserialize)]
struct Indexed {
    tag: String,
    #[serde(with = "rfc3339")]
    published_at: i64,
    notes: String,
    url: String,
    digest: String,
}

impl Indexed {
    fn release(&self) -> Release {
        Release {
            tag: self.tag.clone(),
            published_at: Some(self.published_at),
            notes: self.notes.clone(),
            package: Some(Package { url: self.url.clone(), digest: Some(self.digest.clone()) }),
        }
    }
}

/// A release as the API tells it.
#[derive(Deserialize)]
struct Released {
    tag_name: String,
    #[serde(with = "rfc3339")]
    published_at: i64,
    body: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    download_count: u64,
    digest: Option<String>,
}

/// A release among a repository's, as the API lists them.
#[derive(Deserialize)]
struct Listed {
    prerelease: bool,
    #[serde(with = "rfc3339")]
    published_at: i64,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
pub struct Repository {
    /// `Oahgnoh/nexttodo-pixel-blocks`, its capitals as GitHub writes them: plugin IDs are lowercase.
    pub full_name: String,
    pub stargazers_count: u32,
    pub homepage: Option<String>,
    pub license: Option<License>,
}

/// What counting a plugin on the list finds.
pub struct Found {
    pub counted: Counted,
    /// Where its latest release's `plugin.zip` is downloaded, if it has one.
    pub package: Option<String>,
    /// Its repository's name as GitHub writes it.
    pub name: String,
}

#[derive(Deserialize)]
pub struct License {
    pub spdx_id: Option<String>,
}

/// Why the API gave no answer.
enum Refused {
    /// It has had all it allows this hour, and allows more in so many minutes.
    Limited(u64),
    Failed(ApiError),
}

impl From<Refused> for ApiError {
    fn from(r: Refused) -> Self {
        match r {
            Refused::Limited(minutes) => ApiError::upstream(tr!("GitHub 访问次数已达上限，请 {{count}} 分钟后重试", count = minutes)),
            Refused::Failed(e) => e,
        }
    }
}

impl Default for GitHub {
    fn default() -> Self {
        GitHub::at("https://api.github.com", "https://raw.githubusercontent.com", "https://github.com", MIRROR, INDEX_KEY)
    }
}

impl GitHub {
    /// As reached from the user's own device.
    pub fn on_device() -> Self {
        GitHub { on_device: true, ..GitHub::default() }
    }

    /// What stands in for GitHub at `base`, answering for its API, its files, its website and the mirror, which ask for
    /// paths of their own; the mirror's indexes signed with `key`'s other half, should it have any.
    pub fn stand_in(base: &str, key: Option<&str>) -> Self {
        GitHub::at(base, base, base, &format!("{base}/mirror"), key.unwrap_or(INDEX_KEY))
    }

    fn at(api: &str, raw: &str, web: &str, mirror: &str, key: &str) -> Self {
        let agent = ureq::Agent::config_builder()
            .tls_config(crate::tls::ureq())
            .middleware(crate::proxy::by_system)
            .http_status_as_error(false)
            // One silent for so long is taken for one that won't get through: there is the mirror.
            .timeout_resolve(Some(Duration::from_secs(10)))
            .timeout_connect(Some(Duration::from_secs(10)))
            .timeout_recv_response(Some(Duration::from_secs(10)))
            .timeout_per_read(Some(Duration::from_secs(20)))
            .build()
            .into();
        GitHub {
            api: api.into(),
            raw: raw.into(),
            web: web.into(),
            mirror: mirror.into(),
            key: PublicKey::from_base64(key).expect("the indexes' key is minisign's"),
            agent,
            kept: Mutex::default(),
            left: Mutex::default(),
            away: Mutex::default(),
            on_device: false,
        }
    }

    /// The latest release of `repo` now: one just published is what its author wants installed.
    pub fn release(&self, repo: &PluginId) -> Result<Release, ApiError> {
        self.or_mirrored(|| self.released(repo), |index| index.latest.get(repo.as_str()).map(Indexed::release))
    }

    /// What `ask` gets of GitHub, or else, where it can't be got there, `find` in the mirror's index: in the index first
    /// while GitHub is passed over.
    fn or_mirrored<T>(&self, ask: impl FnOnce() -> Result<T, ApiError>, find: impl Fn(&Index) -> Option<T>) -> Result<T, ApiError> {
        let mirrored = || self.index().as_ref().and_then(&find);
        let away = self.away();
        if away && let Some(found) = mirrored() {
            return Ok(found);
        }
        ask().or_else(|e| if away || e.code() == "not_found" { Err(e) } else { mirrored().ok_or(e) })
    }

    /// Whether GitHub was out of reach a while ago, and is passed over.
    pub fn away(&self) -> bool {
        self.away.lock().unwrap_or_else(PoisonError::into_inner).is_some_and(|until| until > Instant::now())
    }

    /// The mirror's latest index, none that can be read or taken.
    fn index(&self) -> Option<Index> {
        let read = self.kept("index", LIST_KEPT, || self.signed_index().map_err(ApiError::upstream)).map_err(|e| e.describe());
        read.and_then(|body| serde_json::from_slice(&body).map_err(|e| e.to_string()))
            .inspect_err(|e| tracing::warn!(error = %e, "the mirror's index not read"))
            .ok()
    }

    /// What is under the four lines of the signature in the mirror's latest index, which is one by its key and not old. That
    /// of these hours comes some time after they start.
    fn signed_index(&self) -> Result<Vec<u8>, String> {
        let now = jiff::Timestamp::now().as_second();
        for back in 0..=INDEX_LASTS / INDEX_EVERY {
            let of = jiff::Timestamp::from_second((now / INDEX_EVERY - back) * INDEX_EVERY).map_err(|e| e.to_string())?;
            let url = format!("{}/index-{}/index", self.mirror, of.strftime("%Y-%m-%dT%H"));
            let Some(signed) = self.fetch(&url).map_err(|e| e.to_string())?.map_err(|e| e.describe())? else { continue };
            let (at, _) = signed.iter().enumerate().filter(|(_, b)| **b == b'\n').nth(3).ok_or("no signature")?;
            let signature = str::from_utf8(&signed[..at]).map_err(|e| e.to_string())?;
            let body = &signed[at + 1..];
            self.key.verify(body, &Signature::decode(signature).map_err(|e| e.to_string())?, false).map_err(|e| e.to_string())?;
            let made = serde_json::from_slice::<Index>(body).map_err(|e| e.to_string())?.made;
            return if now - made > INDEX_LASTS { Err("too old".into()) } else { Ok(body.to_vec()) };
        }
        Err("none for days".into())
    }

    /// The latest release of `repo` as GitHub has it.
    fn released(&self, repo: &PluginId) -> Result<Release, ApiError> {
        let r: Released = match self.api(&format!("/repos/{}/releases/latest", repo.as_str()), JSON) {
            Ok(body) => json(&body)?,
            Err(Refused::Limited(_)) => return self.tagged(repo),
            Err(Refused::Failed(e)) => return Err(e),
        };
        let package =
            r.assets.into_iter().find(|a| a.name == "plugin.zip").map(|a| Package { url: a.browser_download_url, digest: a.digest });
        Ok(Release { tag: r.tag_name, published_at: Some(r.published_at), notes: r.body.unwrap_or_default(), package })
    }

    /// The latest release of `repo` as the website tells it: its tag, which `releases/latest` goes to; by way of
    /// the repository's new name when it was renamed or moved, as the API's answer would be.
    fn tagged(&self, repo: &PluginId) -> Result<Release, ApiError> {
        let mut at = format!("{}/{}/releases/latest", self.web, repo.as_str());
        for _ in 0..3 {
            let res = self.agent.get(&at).config().max_redirects(0).build().call().map_err(|e| self.unreachable(&e))?;
            let to = match res.status().as_u16() {
                300..=399 => res.headers().get("location").and_then(|l| l.to_str().ok()),
                404 => None,
                status => return Err(failed(status)),
            };
            // Only within the website; a repository without releases goes to its releases page.
            let to = to.map(|l| if l.starts_with('/') { format!("{}{l}", self.web) } else { l.to_owned() });
            let to = to.filter(|l| l.strip_prefix(&self.web).is_some_and(|path| path.starts_with('/'))).ok_or_else(no_release)?;
            if let Some((releases, tag)) = to.split_once("/releases/tag/") {
                let package = Package { url: format!("{releases}/releases/download/{tag}/plugin.zip"), digest: None };
                return Ok(Release { tag: tag.to_owned(), published_at: None, notes: String::new(), package: Some(package) });
            }
            if !to.ends_with("/releases/latest") {
                return Err(no_release());
            }
            at = to;
        }
        Err(no_release())
    }

    pub fn repository(&self, repo: &PluginId) -> Result<Repository, ApiError> {
        // The mirror has nothing of it: said at once.
        if self.away() {
            return Err(ApiError::github_unreachable(self.on_device));
        }
        let path = format!("/repos/{}", repo.as_str());
        json(&self.kept(&path, A_DAY, || Ok(self.api(&path, JSON)?))?)
    }

    /// The community list.
    pub fn listed(&self) -> Result<Arc<[u8]>, ApiError> {
        self.kept("plugins.json", LIST_KEPT, || {
            self.or_mirrored(|| self.listed_file("plugins.json"), |index| Some(index.list.clone().into()))
        })
    }

    /// What plugin `repo` counts now (docs/design/plugins/install.md): its stars, the downloads of `plugin.zip`
    /// in its latest 100 releases, and when the latest of them that is not a pre-release came out; where that one's
    /// `plugin.zip` is downloaded, if it has one; and the repository's name as GitHub writes it. None without such a
    /// release, or without the repository. Turned away rather than leave fewer than `keep` calls this hour.
    pub fn count(&self, repo: &PluginId, keep: u32) -> Result<Option<Found>, ApiError> {
        let releases: Vec<Listed> = match self.api(&format!("/repos/{}/releases?per_page=100", repo.as_str()), JSON) {
            Ok(body) => json(&body)?,
            Err(Refused::Failed(e)) if e.code() == "not_found" => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let Some(latest) = releases.iter().find(|r| !r.prerelease) else { return Ok(None) };
        let downloads = releases.iter().flat_map(|r| &r.assets).filter(|a| a.name == "plugin.zip").map(|a| a.download_count).sum();
        // The repository is one call more, unless kept from the details page.
        if let Some(wait) = self.spare(keep + 1) {
            return Err(limited(wait).into());
        }
        let package = latest.assets.iter().find(|a| a.name == "plugin.zip").map(|a| a.browser_download_url.clone());
        let r = self.repository(repo)?;
        Ok(Some(Found {
            counted: Counted { stars: r.stargazers_count, downloads, released: latest.published_at },
            package,
            name: r.full_name,
        }))
    }

    /// How long to wait for `calls` calls to be left this hour: none when they are.
    pub fn spare(&self, calls: u32) -> Option<Duration> {
        let left = self.left.lock().unwrap_or_else(PoisonError::into_inner);
        left.as_ref().filter(|l| l.calls < calls).and_then(|l| l.until.checked_duration_since(Instant::now()))
    }

    /// The blocklist now: a version added to it is not to be installed from then on.
    pub fn blocklist(&self) -> Result<Vec<u8>, ApiError> {
        self.or_mirrored(|| self.listed_file("blocked.json"), |index| Some(index.blocked.clone().into()))
    }

    /// Plugin `repo`'s package `p` of its release `tag`: from GitHub, or should that fail or be passed over, from the mirror
    /// when it is known what the package is, the copy checked by it (docs/design/plugins/install.md#镜像); none when there
    /// is none.
    pub fn package(&self, repo: &PluginId, tag: &str, p: &Package) -> Result<Option<Vec<u8>>, ApiError> {
        let Some(digest) = &p.digest else { return self.download(&p.url) };
        // Not found on GitHub, which lists it, is a failure too.
        let got = (!self.away()).then(|| self.download(&p.url));
        if let Some(Ok(Some(zip))) = got {
            return Ok(Some(zip));
        }
        let mirrored = format!("{}/{}--{tag}/plugin.zip", self.mirror, repo.as_str().replace('/', "--"));
        match self.fetch(&mirrored) {
            Ok(Ok(Some(zip))) if crate::upgrade::matches(digest, Sha256::new_with_prefix(&zip)) => Ok(Some(zip)),
            Ok(Ok(Some(_))) => {
                tracing::warn!(plugin = repo.as_str(), tag, "the mirror's package is not GitHub's");
                Err(ApiError::upstream(tr!("镜像中的插件包与 GitHub 上的不一致")))
            }
            // Not mirrored yet, or out of reach too.
            _ => got.unwrap_or_else(|| self.download(&p.url)),
        }
    }

    /// The package at `url` on GitHub, no bigger than any file is; none when there is none there.
    pub fn download(&self, url: &str) -> Result<Option<Vec<u8>>, ApiError> {
        self.fetch(url).map_err(|e| self.unreachable(&e))?
    }

    /// The package at `url`, no bigger than any file is; none when there is none there; what went wrong on the way apart.
    fn fetch(&self, url: &str) -> Result<Result<Option<Vec<u8>>, ApiError>, ureq::Error> {
        let res = self.agent.get(url).call()?;
        match res.status().as_u16() {
            200..=299 => {}
            404 => return Ok(Ok(None)),
            status => return Ok(Err(failed(status))),
        }
        let mut bytes = Vec::new();
        res.into_body().as_reader().take(u64::from(MAX_FILE_SIZE) + 1).read_to_end(&mut bytes)?;
        Ok(if bytes.len() > MAX_FILE_SIZE as usize { Err(ApiError::too_large()) } else { Ok(Some(bytes)) })
    }

    /// File `path` of the community list's repository as it is now: from the API, which servers in mainland China
    /// reach where raw.githubusercontent.com often isn't; from there while the API turns the server away.
    fn listed_file(&self, path: &str) -> Result<Vec<u8>, ApiError> {
        match self.api(&format!("/repos/{LIST}/contents/{path}"), RAW) {
            Ok(body) => Ok(body),
            Err(Refused::Limited(_)) => self.read(&format!("{}/{LIST}/HEAD/{path}", self.raw)),
            Err(Refused::Failed(e)) => Err(e),
        }
    }

    /// What `read` gave within `kept_for`, or gives now.
    fn kept(&self, key: &str, kept_for: Duration, read: impl FnOnce() -> Result<Vec<u8>, ApiError>) -> Result<Arc<[u8]>, ApiError> {
        if let Some(kept) = self.kept.lock().unwrap_or_else(PoisonError::into_inner).get(key)
            && kept.at.elapsed() < kept_for
        {
            return Ok(kept.body.clone());
        }
        let body: Arc<[u8]> = read()?.into();
        self.kept.lock().unwrap_or_else(PoisonError::into_inner).insert(key.to_owned(), Answer { at: Instant::now(), body: body.clone() });
        Ok(body)
    }

    /// What the API answers to `path`.
    fn api(&self, path: &str, accept: &str) -> Result<Vec<u8>, Refused> {
        let mut res = self
            .agent
            .get(&format!("{}{path}", self.api))
            .header("Accept", accept)
            .header("X-GitHub-Api-Version", "2022-11-28")
            .call()
            .map_err(|e| Refused::Failed(self.unreachable(&e)))?;
        let quota = quota(res.headers());
        if let Some(said) = quota {
            let mut left = self.left.lock().unwrap_or_else(PoisonError::into_inner);
            // Answers come in any order, and of another hour once the server's way out changes: while one's hour lasts,
            // the fewest left till the later end.
            *left = Some(match *left {
                Some(l) if l.until > Instant::now() => Left { calls: l.calls.min(said.calls), until: l.until.max(said.until) },
                _ => said,
            });
        }
        if matches!(res.status().as_u16(), 403 | 429)
            && let Some(Left { calls: 0, until, .. }) = quota
        {
            return Err(limited(until.saturating_duration_since(Instant::now())));
        }
        ok(&res).map_err(Refused::Failed)?;
        res.body_mut().read_to_vec().map_err(|e| Refused::Failed(self.unreachable(&e)))
    }

    fn unreachable(&self, e: &dyn std::fmt::Display) -> ApiError {
        tracing::warn!(error = %e, "GitHub unreachable");
        *self.away.lock().unwrap_or_else(PoisonError::into_inner) = Some(Instant::now() + PASSED_OVER);
        ApiError::github_unreachable(self.on_device)
    }

    /// What is at `url`, not through the API.
    fn read(&self, url: &str) -> Result<Vec<u8>, ApiError> {
        let mut res = self.agent.get(url).call().map_err(|e| self.unreachable(&e))?;
        ok(&res)?;
        res.body_mut().read_to_vec().map_err(|e| self.unreachable(&e))
    }
}

fn ok(res: &ureq::http::Response<ureq::Body>) -> Result<(), ApiError> {
    match res.status().as_u16() {
        200..=299 => Ok(()),
        404 => Err(no_release()),
        status => Err(failed(status)),
    }
}

/// Turned away for `wait`, in whole minutes.
fn limited(wait: Duration) -> Refused {
    Refused::Limited(wait.as_secs().div_ceil(60).max(1))
}

/// How many more calls the API allows this hour, and when it allows more: by its own clock, which the server's may be
/// off from.
fn quota(headers: &ureq::http::HeaderMap) -> Option<Left> {
    let header = |name| headers.get(name).and_then(|v| v.to_str().ok());
    let calls = header("x-ratelimit-remaining")?.parse().ok()?;
    let reset: i64 = header("x-ratelimit-reset")?.parse().ok()?;
    let now = jiff::fmt::rfc2822::DateTimeParser::new().parse_timestamp(header("date")?).ok()?;
    Some(Left { calls, until: Instant::now() + Duration::from_secs((reset - now.as_second()).max(0).unsigned_abs()) })
}

fn no_release() -> ApiError {
    ApiError::not_found(tr!("GitHub 上无此仓库，或该仓库尚未发布版本"))
}

fn failed(status: u16) -> ApiError {
    ApiError::upstream(tr!("GitHub 出错（{{status}}）", status = status))
}

fn json<T: DeserializeOwned>(body: &[u8]) -> Result<T, ApiError> {
    serde_json::from_slice(body).map_err(|e| ApiError::upstream(tr!("无法解析 GitHub 的响应：{{e}}", e = e.to_string())))
}

/// A time GitHub writes, `2026-12-10T08:00:00Z`, in milliseconds.
pub(crate) mod rfc3339 {
    use serde::{Deserialize, Deserializer};

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        let at: jiff::Timestamp = String::deserialize(d)?.parse().map_err(serde::de::Error::custom)?;
        Ok(at.as_millisecond())
    }
}
