//! The app's log, to standard error and to a file in the app's log folder (docs/desktop.md#日志, `log_file` in the server),
//! for a user to send along when the app failed: there is no console to read it in. It tells what the computer is and
//! what went on, but never what users wrote nor who they are: the pages give it only `PageLog`s, and the app logs only
//! words of its own, numbers and the system's versions and names of windows.

mod system;
pub mod watch;

use std::io::{self, IsTerminal};
use std::path::PathBuf;

use nexttodo_core::app_log::PageLog;
use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use nexttodo_server::log_file;
use tauri::{AppHandle, Manager, WebviewWindow};
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, fmt};

#[cfg(windows)]
pub use system::memory;

/// Logs from now on, to standard error as `RUST_LOG` says, and to the file once [`open`] has it.
pub fn start() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::registry()
        .with(fmt::layer().with_writer(io::stderr).with_ansi(io::stderr().is_terminal()).with_filter(filter))
        .with(log_file::layer())
        .init();
    log_file::with_panics();
}

/// Where the log is.
pub fn path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_log_dir().map_err(|e| e.to_string())?.join("nexttodo.log"))
}

/// Opens the file to go on with.
pub fn open(app: &AppHandle) {
    // Windows' paths come with either slash. Not a root, should it be one, which every path starts with.
    let home = app.path().home_dir().ok().filter(|h| h.parent().is_some());
    let home = home.map(|h| h.to_string_lossy().to_ascii_lowercase()).into_iter().flat_map(|h| [h.replace('\\', "/"), h]);
    let mut home: Vec<String> = home.collect();
    home.dedup();
    if let Err(e) = path(app).and_then(|path| log_file::open(path, home).map_err(|e| e.to_string())) {
        tracing::warn!("the log goes to standard error only: {e}");
    }
}

/// What the computer is, once the windows are made; and from then on what goes on with it and the windows.
pub fn started(app: &AppHandle) {
    system::started(app);
    watch::start(app.clone());
}

/// What a page tells, by its window.
#[tauri::command]
pub fn page_log(window: WebviewWindow, log: PageLog) {
    let window = window.label();
    match log {
        PageLog::Look { theme, plugin_theme, dark, glass } => {
            let glass = glass.map(|g| format!("{:?} blur {}", g.backdrop, g.blur));
            tracing::info!(window, ?theme, plugin_theme, dark, glass, "look");
        }
        PageLog::Failed { error, at } => {
            let at = at.iter().map(ToString::to_string).collect::<Vec<_>>().join(" < ");
            tracing::error!(window, ?error, at, "a page failed, unhandled");
        }
        PageLog::Busy { ms } => tracing::warn!(window, ms, "a page busy at once"),
        PageLog::Online { tries, offline_s } => tracing::info!(window, tries, offline_s, "sync connected"),
        PageLog::Offline { code } => tracing::warn!(window, code, "sync not connected"),
        // A phone's.
        PageLog::Font { .. } => {}
    }
}

/// Shows the log in Explorer or the Finder.
#[tauri::command]
pub async fn show_log(app: AppHandle) -> Result<(), String> {
    let path = path(&app)?;
    tauri::async_runtime::spawn_blocking(move || crate::reveal::show(&path).map_err(|e| for_user(&tr!("在文件管理器中显示"), &e)))
        .await
        .map_err(|e| e.to_string())?
}
