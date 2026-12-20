//! The app's log, to standard error and to a file in the app's log folder (docs/desktop.md#日志), for a user to
//! send along when the app failed: there is no console to read it in. The runs go on in one file, so that a failure
//! and the app started anew after it are both there; a full one goes aside as `nexttodo.1.log`. It tells what
//! the computer is and what went on, but never what users wrote nor who they are: the pages give it only
//! `PageLog`s, and the app logs only words of its own, numbers and the system's versions and names of windows.
//! Paths in what fails, which the libraries' errors have, name the user by their home folder: written `~`.

mod system;
pub mod watch;

use std::fs::{File, OpenOptions};
use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use nexttodo_core::app_log::PageLog;
use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Manager, WebviewWindow};
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, fmt};

#[cfg(windows)]
pub use system::memory;

/// The file, once the app knows where it goes; till then only standard error has it.
static FILE: OnceLock<Mutex<Kept>> = OnceLock::new();

struct Kept {
    path: PathBuf,
    file: File,
    written: u64,
    /// The home folder, as paths have it, in lowercase ASCII: on Windows and macOS their case may differ.
    home: Vec<String>,
}

/// A file goes aside at this, in place of the one before: the two take no more than twice it, and what led up
/// to the latest line is there.
const MAX: u64 = 2 << 20;

impl Kept {
    fn open(path: PathBuf, home: Vec<String>) -> io::Result<Self> {
        std::fs::create_dir_all(path.parent().expect("in the log folder"))?;
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        Ok(Self { written: file.metadata()?.len(), path, file, home })
    }
}

/// `text` with the `home` folder in it written `~`; `home` in lowercase ASCII, which leaves every byte where it was.
fn unnamed(text: &str, home: &[String]) -> String {
    let mut text = text.to_owned();
    for home in home {
        let lower = text.to_ascii_lowercase();
        let mut out = String::with_capacity(text.len());
        let mut last = 0;
        for (at, _) in lower.match_indices(home.as_str()) {
            out.push_str(&text[last..at]);
            out.push('~');
            last = at + home.len();
        }
        out.push_str(&text[last..]);
        text = out;
    }
    text
}

/// The log as an earlier version wrote it, which left the home folder in: out of it now, for what is sent along.
fn unname(path: &Path, home: &[String]) -> io::Result<()> {
    let text = match std::fs::read(path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    let clean = unnamed(&text, home);
    if clean != text {
        std::fs::write(path, clean)?;
    }
    Ok(())
}

struct ToFile;

impl Write for ToFile {
    /// A whole line, in a new file once it would take this one past `MAX`.
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if let Some(kept) = FILE.get() {
            let mut kept = kept.lock().unwrap();
            let line = unnamed(&String::from_utf8_lossy(buf), &kept.home);
            if kept.written + line.len() as u64 > MAX {
                // Windows renames a file open here: Rust opens them sharing their deletion.
                std::fs::rename(&kept.path, kept.path.with_extension("1.log"))?;
                *kept = Kept::open(kept.path.clone(), std::mem::take(&mut kept.home))?;
            }
            kept.file.write_all(line.as_bytes())?;
            kept.written += line.len() as u64;
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Logs from now on, to standard error as `RUST_LOG` says, and to the file once [`open`] has it; panics too, by
/// where they happened. The file has no more than `info`, whatever `RUST_LOG` says: below it, libraries log what
/// they are handed (rmcp, an MCP tool's arguments and results), and the file is sent to others.
pub fn start() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::registry()
        .with(fmt::layer().with_writer(io::stderr).with_ansi(io::stderr().is_terminal()).with_filter(filter))
        .with(fmt::layer().with_writer(|| ToFile).with_ansi(false).with_filter(LevelFilter::INFO))
        .init();
    let said = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        // Only what is written in the code: a message made at run time may hold what a user wrote.
        let message = info.payload().downcast_ref::<&str>().copied().unwrap_or("(made at run time)");
        let at = info.location().map(ToString::to_string).unwrap_or_default();
        tracing::error!(thread = std::thread::current().name().unwrap_or("unnamed"), at, message, "panicked");
        said(info);
    }));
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
    let opened = path(app).and_then(|path| {
        for file in [&path, &path.with_extension("1.log")] {
            unname(file, &home).map_err(|e| e.to_string())?;
        }
        Kept::open(path, home).map_err(|e| e.to_string())
    });
    match opened {
        Ok(kept) => {
            let _ = FILE.set(Mutex::new(kept));
        }
        Err(e) => tracing::warn!("the log goes to standard error only: {e}"),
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
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn home_folders_go() {
        let home = ["c:/users/李四".to_owned(), "c:\\users\\李四".to_owned()];
        let line = "snapshot failed: unable to open C:\\Users\\李四\\AppData\\x.db and c:/USERS/李四/y\n";
        assert_eq!(super::unnamed(line, &home), "snapshot failed: unable to open ~\\AppData\\x.db and ~/y\n");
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
