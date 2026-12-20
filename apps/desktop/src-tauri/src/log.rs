//! The app's log, to standard error and to a file in the app's log folder (docs/desktop.md#日志), for a user to
//! send along when the app failed: there is no console to read it in. The runs go on in one file, so that a failure
//! and the app started anew after it are both there; a full one goes aside as `nexttodo.1.log`. What is logged never
//! has what users wrote: no titles, descriptions or payloads.

use std::fs::{File, OpenOptions};
use std::io::{self, IsTerminal, Write};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use tauri::{AppHandle, Manager};
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, fmt};

/// The file, once the app knows where it goes; till then only standard error has it.
static FILE: OnceLock<Mutex<Kept>> = OnceLock::new();

struct Kept {
    file: File,
    written: u64,
}

/// A file stops here: a loop of warnings won't fill the disk. One past half of it goes aside as the app starts.
const MAX: u64 = 4 << 20;

struct ToFile;

impl Write for ToFile {
    /// A whole line, or none once it would take the file past `MAX`.
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if let Some(kept) = FILE.get() {
            let mut kept = kept.lock().unwrap();
            if kept.written + buf.len() as u64 <= MAX {
                kept.file.write_all(buf)?;
                kept.written += buf.len() as u64;
            }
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

/// Opens the file to go on with, moving it aside first when past half full.
pub fn open(app: &AppHandle) {
    let opened = path(app).and_then(|path| {
        std::fs::create_dir_all(path.parent().expect("in the log folder")).map_err(|e| e.to_string())?;
        let written = match std::fs::metadata(&path) {
            Ok(m) if m.len() <= MAX / 2 => m.len(),
            Ok(_) => {
                std::fs::rename(&path, path.with_extension("1.log")).map_err(|e| e.to_string())?;
                0
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => 0,
            Err(e) => return Err(e.to_string()),
        };
        let file = OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;
        Ok(Kept { file, written })
    });
    match opened {
        Ok(kept) => {
            let _ = FILE.set(Mutex::new(kept));
            tracing::info!(version = app.package_info().version.to_string(), os = std::env::consts::OS, "started");
        }
        Err(e) => tracing::warn!("the log goes to standard error only: {e}"),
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
