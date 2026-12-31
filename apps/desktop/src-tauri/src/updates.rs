//! Updates from the server the app is signed in to, or as the page asks from the latest release, on
//! GitHub or its mirror: a newer version is downloaded, and runs from the next start. See
//! docs/desktop.md#更新, docs/local.md#更新 and docs/design/updates.md#下载源.

use std::sync::Mutex;
use std::sync::atomic::{AtomicU8, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use nexttodo_server::upgrade::Version;
use serde::{Deserialize, Serialize};

use tauri::ipc::Channel;
use tauri::utils::config::BundleType;
use tauri::{AppHandle, ExitRequestApi, Manager, State, Url};
use tauri_plugin_http::reqwest;
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::dirs;

/// The version downloaded, which isn't put in place again when the page, loaded anew, looks for one again. With its
/// installer, on Windows and for a deb or an rpm, to run as the app restarts: Windows's quits the app at once, and
/// a deb or an rpm asks for the password (`pkexec`). macOS, an AppImage and the portable app put it in place right
/// away, to run from the next start. Held meanwhile: the look before the page went may still be going on.
#[derive(Default)]
pub struct Downloaded(Mutex<Option<(Update, Option<Vec<u8>>)>>);

fn installs_on_restart() -> bool {
    (cfg!(windows) && dirs::beside().is_none()) || matches!(tauri::utils::platform::bundle_type(), Some(BundleType::Deb | BundleType::Rpm))
}

/// Why looking for or getting a version failed, which the page tells the user in its words
/// (apps/web/src/updates.ts): the place updates come from out of reach, nothing usable there, or a
/// version downloaded that would not install. What went wrong exactly goes to the log.
#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Failure {
    Offline,
    Unavailable,
    Install,
}

impl Failure {
    /// Offline when the place could not be reached, else unavailable; logged under `doing`. Errors
    /// are logged without their address: the server's may have been typed with a password in it, and
    /// GitHub's downloads redirect to addresses signed for a while.
    fn fetching(doing: &str, unreached: bool, e: impl std::fmt::Display) -> Self {
        (if unreached { Failure::Offline } else { Failure::Unavailable }).logged(doing, e)
    }

    fn logged(self, doing: &str, e: impl std::fmt::Display) -> Self {
        tracing::warn!("{doing}: {e}");
        self
    }
}

/// Where the page takes updates from (apps/web/src/updates.ts): the manifest a server gives at an
/// address, or the latest release's, from these places in this order.
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum From {
    Server(String),
    Releases(Vec<Mirror>),
}

/// Where the latest release is: on GitHub, or its mirror on AtomGit (docs/design/updates.md#下载源).
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mirror {
    Github,
    Atomgit,
}

/// A release's files on GitHub, as the manifests name them; on AtomGit under the same paths.
const GITHUB: &str = "https://github.com/JunieXD/NextTodo/releases";
const ATOMGIT: &str = "https://atomgit.com/JunieXD/NextTodo/releases";
/// AtomGit's branches and tags, as git reads them. It has no address for the latest release's files, and its
/// API, which names the release, counts the requests of everyone without an account against one limit, which
/// is often used up.
const ATOMGIT_REFS: &str = "https://atomgit.com/JunieXD/NextTodo.git/info/refs?service=git-upload-pack";
/// How long a place may take to give the manifest before the other is asked.
const PATIENCE: Duration = Duration::from_secs(10);

impl Mirror {
    /// `url`, a file of a release on GitHub, here.
    fn on(self, url: &str) -> String {
        match self {
            Mirror::Github => url.to_owned(),
            Mirror::Atomgit => url.replacen(GITHUB, ATOMGIT, 1),
        }
    }

    /// The latest release's manifest here.
    async fn manifest(self) -> Result<(Url, serde_json::Value), Failure> {
        let url = match self {
            Mirror::Github => format!("{GITHUB}/latest/download/desktop.json"),
            Mirror::Atomgit => {
                let version = newest(&String::from_utf8_lossy(&get(ATOMGIT_REFS).await?))
                    .ok_or_else(|| Failure::Unavailable.logged("checking for updates", "no release among AtomGit's tags"))?;
                format!("{ATOMGIT}/download/v{version}/desktop.json")
            }
        };
        manifest(&url).await
    }
}

/// The newest release in `refs`, one a line: `<commit> refs/tags/v0.1.212`.
fn newest(refs: &str) -> Option<Version> {
    refs.lines().filter_map(|line| line.split_once(" refs/tags/v")?.1.parse().ok()).max()
}

/// What a look for updates found: the version downloaded, if there was a newer one; and the place of
/// the latest release that gave it, or else the manifest, to ask first next time.
#[derive(Serialize)]
pub struct Found {
    version: Option<String>,
    mirror: Option<Mirror>,
}

/// How far the download of `version` has come, for the page to show: the percent, when its size is known.
#[derive(Clone, Serialize)]
pub struct Progress {
    version: String,
    percent: Option<u8>,
}

/// Downloads the version `from` offers when it is newer, and returns it; nothing when this one is the
/// newest. The latest release's comes from the place that gives it faster. Tells `progress` how far
/// the download has come.
#[tauri::command]
pub async fn update(app: AppHandle, downloaded: State<'_, Downloaded>, from: From, progress: Channel<Progress>) -> Result<Found, Failure> {
    // `tauri dev` runs from the build folder, not a bundle: the released app would be installed over
    // the folder, and the one running would no longer be what macOS knows it as.
    if tauri::is_dev() {
        return Ok(Found { version: None, mirror: None });
    }
    let ((url, manifest), mirrors) = match from {
        From::Server(url) => (manifest(&url).await?, Vec::new()),
        From::Releases(order) => released(order).await?,
    };
    let mut updater = app.updater_builder();
    // An archive of its own, the installer's being for where that puts the app.
    if dirs::beside().is_some() {
        updater = updater.target("windows-x86_64-portable");
    }
    let updater =
        updater.endpoints(vec![url]).and_then(|b| b.build()).map_err(|e| Failure::Unavailable.logged("checking for updates", e))?;
    let Some(mut update) = updater.restore_update(manifest).map_err(|e| Failure::Unavailable.logged("update manifest invalid", e))? else {
        return Ok(Found { version: None, mirror: mirrors.first().copied() });
    };
    let there = |downloaded: &Option<(Update, _)>, version: &str| downloaded.as_ref().is_some_and(|(had, _)| had.version == version);
    if there(&downloaded.0.lock().expect("never poisoned"), &update.version) {
        return Ok(Found { version: Some(update.version), mirror: mirrors.first().copied() });
    }
    // The plugin's client brings no TLS crypto, and panics with none installed: its own check
    // installs ring, which restoring an update skips. Installing fails only when one is already.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let places: Vec<_> = if mirrors.is_empty() {
        vec![(None, update.download_url.to_string())]
    } else {
        mirrors.iter().map(|&m| (Some(m), m.on(update.download_url.as_str()))).collect()
    };
    let mut got = None;
    for (i, (mirror, at)) in places.iter().enumerate() {
        update.download_url = Url::parse(at).map_err(|e| Failure::Unavailable.logged("update address invalid", e))?;
        update.proxy = proxy(at).await?;
        match download(&update, i + 1 < places.len(), &progress).await {
            Ok(bytes) => {
                got = Some((bytes, *mirror));
                break;
            }
            Err(e) if i + 1 < places.len() => tracing::warn!("the update not downloaded from {mirror:?}, trying the next: {e:?}"),
            Err(e) => return Err(e),
        }
    }
    let (bytes, mirror) = got.expect("the last place's failure returned");
    let version = update.version.clone();
    let handle = app.clone();
    // Off the threads the app's other requests run on: a slow drive takes seconds.
    tauri::async_runtime::spawn_blocking(move || {
        let state = handle.state::<Downloaded>();
        let mut downloaded = state.0.lock().expect("never poisoned");
        if there(&downloaded, &update.version) {
            return Ok(());
        }
        let installer = if installs_on_restart() {
            Some(bytes)
        } else {
            install(&update, &bytes).map_err(|e| Failure::Install.logged("installing the update", e))?;
            None
        };
        *downloaded = Some((update, installer));
        Ok(())
    })
    .await
    .map_err(|e| Failure::Install.logged("installing the update", e))??;
    Ok(Found { version: Some(version), mirror })
}

/// The latest release's manifest from the first of `order` that gives it within `PATIENCE`; and the
/// places, that one first.
async fn released(mut order: Vec<Mirror>) -> Result<((Url, serde_json::Value), Vec<Mirror>), Failure> {
    let mut failure = Failure::Unavailable;
    for i in 0..order.len() {
        match tokio::time::timeout(PATIENCE, order[i].manifest()).await {
            Ok(Ok(found)) => {
                order.rotate_left(i);
                return Ok((found, order));
            }
            Ok(Err(e)) => failure = e,
            Err(_) => failure = Failure::Offline.logged("checking for updates", format!("{:?} took over {PATIENCE:?}", order[i])),
        }
    }
    Err(failure)
}

/// The manifest at `url`, its downloads made full addresses: a server gives them relative to itself,
/// so that it does not need to know its own address; a release in full.
async fn manifest(url: &str) -> Result<(Url, serde_json::Value), Failure> {
    let url = Url::parse(url).map_err(|e| Failure::Unavailable.logged("update address invalid", e))?;
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&get(url.as_str()).await?).map_err(|e| Failure::Unavailable.logged("update manifest invalid", e))?;
    if let Some(platforms) = manifest["platforms"].as_object_mut() {
        for platform in platforms.values_mut() {
            let download = platform["url"]
                .as_str()
                .and_then(|u| url.join(u).ok())
                .ok_or_else(|| Failure::Unavailable.logged("update manifest invalid", "no download address"))?;
            platform["url"] = download.as_str().into();
        }
    }
    Ok((url, manifest))
}

/// The file at `url`.
pub async fn get(url: &str) -> Result<Vec<u8>, Failure> {
    let fetched = |e: reqwest::Error| {
        let e = e.without_url();
        Failure::fetching("checking for updates", e.is_connect() || e.is_timeout(), e)
    };
    let mut client = reqwest::Client::builder();
    if let Some(proxy) = proxy(url).await? {
        client = client.proxy(reqwest::Proxy::all(proxy).expect("a proxy reqwest takes"));
    }
    let client = client.build().map_err(|e| Failure::Unavailable.logged("checking for updates", e))?;
    let res = client.get(url).send().await.and_then(|r| r.error_for_status()).map_err(fetched)?;
    Ok(res.bytes().await.map_err(fetched)?.to_vec())
}

/// The proxy the system gives for `url` on Linux, where reqwest finds none by itself; none elsewhere.
async fn proxy(url: &str) -> Result<Option<Url>, Failure> {
    #[cfg(target_os = "linux")]
    return crate::proxy::for_url(url.to_owned()).await.map_err(|e| Failure::Offline.logged("finding the proxy", e));
    #[cfg(not(target_os = "linux"))]
    {
        let _ = url;
        Ok(None)
    }
}

/// The update downloaded, and checked against its signature. `hurried`, it gives up on a place that
/// sends nothing for 20 s, or after 10 s would at its pace take over two minutes more, for the next.
async fn download(update: &Update, hurried: bool, progress: &Channel<Progress>) -> Result<Vec<u8>, Failure> {
    let (got, total, told) = (AtomicU64::new(0), AtomicU64::new(0), AtomicU8::new(u8::MAX));
    // A page gone meanwhile has nothing to show it on.
    let tell = |percent| drop(progress.send(Progress { version: update.version.clone(), percent }));
    tell(None);
    let fetching = async {
        let counted = |n: usize, of: Option<u64>| {
            let n = got.fetch_add(n as u64, Ordering::Relaxed) + n as u64;
            total.store(of.unwrap_or(0), Ordering::Relaxed);
            if let Some(of) = of.filter(|&of| of > 0) {
                let percent = (n * 100 / of).min(100) as u8;
                if told.swap(percent, Ordering::Relaxed) != percent {
                    tell(Some(percent));
                }
            }
        };
        update.download(counted, || {}).await.map_err(|e| match e {
            tauri_plugin_updater::Error::Reqwest(e) => {
                let e = e.without_url();
                Failure::fetching("downloading the update", e.is_connect() || e.is_timeout(), e)
            }
            e => Failure::Install.logged("downloading the update", e),
        })
    };
    if !hurried {
        return fetching.await;
    }
    tokio::pin!(fetching);
    let start = Instant::now();
    let mut grew = (0, start);
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    loop {
        tokio::select! {
            done = &mut fetching => return done,
            _ = tick.tick() => {
                let (n, of, now) = (got.load(Ordering::Relaxed), total.load(Ordering::Relaxed), Instant::now());
                if n > grew.0 {
                    grew = (n, now);
                }
                let ms = now.duration_since(start).as_millis() as u64;
                let slow = ms > 10_000 && n > 0 && of.saturating_sub(n) * ms / n > 120_000;
                if slow || now.duration_since(grew.1) > Duration::from_secs(20) {
                    return Err(Failure::Offline.logged("downloading the update", format!("too slow: {n} of {of} bytes in {ms} ms")));
                }
            }
        }
    }
}

/// Starts the app again, running the version downloaded if there is one: on Windows its installer
/// does, once it has installed it; a deb or an rpm is installed first, off the thread that runs the app,
/// which would stop answering while the system asks for the password. The app exits first as when quit,
/// letting go of what it holds, such as the single instance's socket and local mode's data directory.
#[tauri::command]
pub async fn restart(app: AppHandle) -> Result<(), Failure> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Held while installing, so that a second click waits for the first; kept should it fail,
        // for another try.
        let state = handle.state::<Downloaded>();
        let mut downloaded = state.0.lock().expect("never poisoned");
        if let Some((update, Some(bytes))) = downloaded.as_ref() {
            install(update, bytes).map_err(|e| Failure::Install.logged("installing the update", e))?;
            *downloaded = None;
        }
        Ok(())
    })
    .await
    .map_err(|e| Failure::Install.logged("installing the update", e))??;
    app.request_restart();
    Ok(())
}

/// The app is about to quit: it waits for an update being put in place, half of which would not start again.
pub fn finish(app: &AppHandle, api: &ExitRequestApi) {
    if app.state::<Downloaded>().0.try_lock().is_ok() {
        return;
    }
    api.prevent_exit();
    let app = app.clone();
    std::thread::spawn(move || {
        placed(&app);
        app.exit(0);
    });
}

/// Waits while an update is being put in place.
pub fn placed(app: &AppHandle) {
    drop(app.state::<Downloaded>().0.lock());
}

/// Takes away what the portable app's updates left in `data`, not while one is being put in place.
#[cfg(windows)]
pub fn tidy(app: &AppHandle, data: &std::path::Path) {
    let state = app.state::<Downloaded>();
    let _held = state.0.lock().expect("never poisoned");
    crate::portable::tidy(data);
}

fn install(update: &Update, bytes: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "linux")]
    if tauri::utils::platform::bundle_type() == Some(BundleType::Rpm) {
        return install_rpm(bytes);
    }
    #[cfg(windows)]
    if let Some(data) = dirs::beside() {
        return Ok(crate::portable::update(data, &update.version, bytes)?);
    }
    Ok(update.install(bytes)?)
}

/// The plugin installs an rpm with `rpm -U`, which Fedora's rpm refuses for a package without an rpm
/// signature, as ours are: their bytes were checked against the update's own signature on download.
#[cfg(target_os = "linux")]
fn install_rpm(bytes: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let file = tempfile::Builder::new().suffix(".rpm").tempfile()?;
    std::fs::write(file.path(), bytes)?;
    let status = std::process::Command::new("pkexec").args(["rpm", "-U", "--nosignature"]).arg(file.path()).status()?;
    if !status.success() {
        return Err(format!("pkexec rpm -U：{status}").into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_newest_release_goes_by_its_numbers() {
        let refs = "001e# service=git-upload-pack\n0000014f680b8259 HEAD\0multi_ack thin-pack\n003d680b8259 refs/heads/main\n\
                    0041025fc263 refs/tags/v1.10.2001\n004118664901 refs/tags/v1.2.1154\n0041680b8259 refs/tags/v1.9.1990\n0000";
        assert_eq!(super::newest(refs), Some("1.10.2001".parse().unwrap()));
        assert_eq!(super::newest("<!DOCTYPE html>"), None);
    }
}
