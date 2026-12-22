//! The proxy the system is set to use, for requests made in Rust: the server's in the app, everywhere, which has only the
//! environment's by itself; and on Linux, where reqwest too reads only that, the page's and the updates', while GNOME
//! and KDE keep theirs in their settings. The WebView's own requests, the sync's WebSocket among them, follow the
//! settings already. See docs/local.md#系统代理 and docs/desktop.md#linux.

#[cfg(target_os = "linux")]
use gio::prelude::*;
#[cfg(target_os = "linux")]
use tauri::Url;

/// The proxy for `url`, for the server's requests; none for one that goes straight there.
#[cfg(not(target_os = "linux"))]
pub fn find(url: &str) -> Option<String> {
    let found = hyper_util::client::proxy::matcher::Matcher::from_system().intercept(&url.parse().ok()?)?;
    Some(found.uri().to_string())
}

/// The proxy for `url`, for the server's requests; none for one that goes straight there, which they try as well when
/// the settings can't be read.
#[cfg(target_os = "linux")]
pub fn find(url: &str) -> Option<String> {
    look_up(url).inspect_err(|e| tracing::warn!("finding the proxy: {e}")).ok()?.map(String::from)
}

/// The proxy the settings give for `url`, as the WebView gets it from gio; nothing for a direct
/// connection, which is left to the environment.
#[cfg(target_os = "linux")]
fn look_up(url: &str) -> Result<Option<Url>, gio::glib::Error> {
    let found = gio::ProxyResolver::default().lookup(url, gio::Cancellable::NONE)?;
    Ok(found.iter().filter_map(|p| Url::parse(p).ok()).find_map(|mut u| match u.scheme() {
        "http" | "https" | "socks4" | "socks4a" | "socks5h" => Some(u),
        // GLib's SOCKS 5 names the host to the proxy, which is reqwest's `socks5h`; a bare `socks`, as
        // GNOME's settings give it, GLib tries as SOCKS 5 first.
        "socks" | "socks5" => u.set_scheme("socks5h").is_ok().then_some(u),
        _ => None,
    }))
}

/// [`look_up`] off the thread that asks.
#[cfg(target_os = "linux")]
pub async fn for_url(url: String) -> Result<Option<Url>, gio::glib::Error> {
    tauri::async_runtime::spawn_blocking(move || look_up(&url)).await.expect("looking up a proxy doesn't panic")
}

/// [`for_url`] for the page, which gives it to the HTTP plugin.
#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn desktop_proxy(url: String) -> Result<Option<String>, String> {
    for_url(url).await.map(|p| p.map(String::from)).map_err(|e| {
        tracing::warn!("finding the proxy: {e}");
        e.to_string()
    })
}
