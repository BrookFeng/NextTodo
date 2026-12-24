//! An app's log in a file, for a user to send along when the app failed: the computer's (docs/desktop.md#日志), and
//! what local mode's server says on a phone (docs/android.md#运行日志). The runs go on in one file, so that a failure and
//! the app started anew after it are both there; a full one goes aside as `….1.log`. It has no more than `info`, whatever
//! the console is given: below it, libraries log what they are handed (rmcp, an MCP tool's arguments and results), and
//! the file is sent to others. Paths in what fails, which the libraries' errors have, name the user by their home folder:
//! written `~`.

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use tracing::Subscriber;
use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::registry::LookupSpan;
use tracing_subscriber::{Layer, fmt};

/// The file, once the app knows where it goes.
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

/// What is logged, to the file once [`open`] has it.
pub fn layer<S: Subscriber + for<'a> LookupSpan<'a>>() -> impl Layer<S> {
    fmt::layer().with_writer(|| ToFile).with_ansi(false).with_filter(LevelFilter::INFO)
}

/// Opens the file at `path` to go on with; `home`, the user's home folder, as paths write it, in lowercase ASCII.
pub fn open(path: PathBuf, home: Vec<String>) -> io::Result<()> {
    for file in [&path, &path.with_extension("1.log")] {
        unname(file, &home)?;
    }
    let _ = FILE.set(Mutex::new(Kept::open(path, home)?));
    Ok(())
}

/// Logs panics too, by where they happened.
pub fn with_panics() {
    let said = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        // Only what is written in the code: a message made at run time may hold what a user wrote.
        let message = info.payload().downcast_ref::<&str>().copied().unwrap_or("(made at run time)");
        let at = info.location().map(ToString::to_string).unwrap_or_default();
        tracing::error!(thread = std::thread::current().name().unwrap_or("unnamed"), at, message, "panicked");
        said(info);
    }));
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
