//! What only the portable app does (docs/desktop.md#便携版): on a USB drive it quits with its window, and as the drive is pulled
//! out; and as no installer puts a new version in its place, it does so itself, while it runs, for the next start.

use std::io;
use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::time::Duration;

#[cfg(windows)]
use tauri::{AppHandle, Manager};
use zip::ZipArchive;

/// Whether the app is on a drive people take along, a USB stick or disk or a memory card, which Windows ejects only once nothing
/// on it runs: closing the window quits it there.
#[cfg(windows)]
pub fn on_usb() -> bool {
    static USB: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| {
        crate::dirs::beside().is_some_and(|data| {
            plugged_in(data).unwrap_or_else(|e| {
                tracing::info!("the app's drive doesn't say what it is: {e}");
                false
            })
        })
    });
    *USB
}

/// What the portable app runs from, as its pages and the log are told: `usb`, or `disk`, one of the computer's own; none installed.
#[cfg(windows)]
pub fn runs_from() -> Option<&'static str> {
    crate::dirs::beside().map(|_| if on_usb() { "usb" } else { "disk" })
}

/// Whether the drive `path` is on is plugged in from outside, as it says of itself; one on the network says nothing.
#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one asks a drive opened here what it is")]
fn plugged_in(path: &Path) -> io::Result<bool> {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::{Component, Prefix};
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::BusTypeUsb;
    use windows::Win32::System::IO::DeviceIoControl;
    use windows::Win32::System::Ioctl::{
        IOCTL_STORAGE_QUERY_PROPERTY, PropertyStandardQuery, STORAGE_DEVICE_DESCRIPTOR, STORAGE_PROPERTY_QUERY, StorageDeviceProperty,
    };

    let Some(Component::Prefix(prefix)) = path.components().next() else { return Ok(false) };
    let Prefix::Disk(letter) = prefix.kind() else { return Ok(false) };
    // Without the right to read it, which takes an administrator.
    let drive = std::fs::OpenOptions::new().access_mode(0).open(format!(r"\\.\{}:", char::from(letter)))?;
    let query = STORAGE_PROPERTY_QUERY { PropertyId: StorageDeviceProperty, QueryType: PropertyStandardQuery, ..Default::default() };
    let (mut told, mut length) = (STORAGE_DEVICE_DESCRIPTOR::default(), 0);
    // SAFETY: the drive is open; what is asked and told are of the sizes said, and outlive the call.
    unsafe {
        DeviceIoControl(
            HANDLE(drive.as_raw_handle()),
            IOCTL_STORAGE_QUERY_PROPERTY,
            Some((&raw const query).cast()),
            size_of_val(&query) as u32,
            Some((&raw mut told).cast()),
            size_of_val(&told) as u32,
            Some(&mut length),
            None,
        )?;
    }
    // Sticks and cards say the first, but for a few; disks the second.
    Ok(told.RemovableMedia || told.BusType == BusTypeUsb)
}

/// The main window was closed: on a USB drive the app quits, as the page says that what was changed is saved and sent
/// (`quit_closed`), or once it has had a while to: what is left goes from the next start.
#[cfg(windows)]
pub fn closed(app: &AppHandle) {
    const PATIENCE: Duration = Duration::from_secs(5);
    if !on_usb() {
        return;
    }
    tracing::info!("quitting with the main window, on a USB drive");
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PATIENCE);
        quit_closed(app);
    });
}

/// Quits, unless the main window has been opened again since it was closed, as it may be while an update is put in place.
#[cfg(windows)]
#[tauri::command(async)]
pub fn quit_closed(app: AppHandle) {
    crate::updates::placed(&app);
    if app.get_webview_window("main").is_some_and(|window| !window.is_visible().unwrap_or(false)) {
        app.exit(0);
    }
}

/// Quits `app` once `data`, its folder, is gone, with the drive it is on. It would run on from memory, saving nothing, and be what
/// shows again when it is opened from the drive put back. First, what its updates left there goes: not at once, as the version
/// before may just be quitting.
#[cfg(windows)]
pub fn watch(app: AppHandle, data: &'static Path) {
    const LOOK: Duration = Duration::from_secs(2);
    std::thread::spawn(move || {
        std::thread::sleep(LOOK);
        crate::updates::tidy(&app, data);
        while data.exists() {
            std::thread::sleep(LOOK);
        }
        app.exit(0);
    });
}

/// In its data, a folder for each update, with what it took the place of.
#[cfg(windows)]
const UPDATES: &str = "update";

/// Puts `version`, the portable app's `archive`, in this one's place, by way of `data`, its folder.
#[cfg(windows)]
pub fn update(data: &Path, version: &str, archive: &[u8]) -> io::Result<()> {
    let aside = data.join(UPDATES).join(version);
    replace(&std::env::current_exe()?, &aside, archive).inspect_err(|_| {
        // For want of room maybe, which what the user writes needs too. Not `old`: should moving back have failed as well, it
        // has all there is.
        let _ = std::fs::remove_dir_all(aside.join("new"));
    })
}

/// Takes what its updates left out of `data`, but for what runs still, as `nexttodo mcp` may.
#[cfg(windows)]
pub fn tidy(data: &Path) {
    for update in std::fs::read_dir(data.join(UPDATES)).into_iter().flatten().flatten() {
        if let Err(e) = std::fs::remove_dir_all(update.path()) {
            tracing::info!("what an update took the place of not taken away yet: {e}");
        }
    }
}

/// Puts what is in `archive` in the place of the program `exe` and what is beside it: all of it or none. It is on the disk whole
/// first, in `aside`, so that an update broken off, by the drive pulled out say, leaves the app as it was. What it takes the place
/// of moves there: a program that runs can't be written over nor deleted, but moved it can be.
fn replace(exe: &Path, aside: &Path, archive: &[u8]) -> io::Result<()> {
    let mut archive = ZipArchive::new(io::Cursor::new(archive))?;
    let mut moves = Vec::new();
    for i in 0..archive.len() {
        let mut file = archive.by_index(i)?;
        if file.is_dir() {
            continue;
        }
        // All in one folder there.
        let name: PathBuf = file.enclosed_name().ok_or(io::ErrorKind::InvalidData)?.components().skip(1).collect();
        // The program keeps the name the user may have given it.
        let to = if name == Path::new("NextTodo.exe") { exe.to_owned() } else { exe.with_file_name(&name) };
        let (old, new) = (aside.join("old").join(&name), aside.join("new").join(&name));
        for file in [&to, &old, &new] {
            std::fs::create_dir_all(file.parent().expect("in a folder"))?;
        }
        let mut out = std::fs::File::create(&new)?;
        io::copy(&mut file, &mut out)?;
        out.sync_all()?;
        if to.exists() {
            moves.push((to.clone(), old));
        }
        moves.push((new, to));
    }
    for (i, (from, to)) in moves.iter().enumerate() {
        if let Err(e) = std::fs::rename(from, to) {
            for (from, to) in moves[..i].iter().rev() {
                std::fs::rename(to, from)?;
            }
            return Err(e);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use zip::ZipWriter;
    use zip::write::SimpleFileOptions;

    use super::*;

    fn archive(files: &[&str]) -> Vec<u8> {
        let mut zip = ZipWriter::new(io::Cursor::new(Vec::new()));
        for file in files {
            zip.start_file(*file, SimpleFileOptions::default()).unwrap();
            zip.write_all(b"new").unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    /// The app in a folder, its program given another name, with what the user has; what each of `files` says after `archive` was
    /// to take its place, and whether it did.
    fn updated(archive: &[u8], files: &[&str]) -> (bool, Vec<Option<String>>) {
        let dir = tempfile::tempdir().unwrap();
        for file in ["Tasks.exe", "bin/nexttodo.exe", "nexttodo-data/local/nexttodo.db"] {
            let file = dir.path().join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "old").unwrap();
        }
        let done = replace(&dir.path().join("Tasks.exe"), &dir.path().join("nexttodo-data/update/1.10.0"), archive);
        (done.is_ok(), files.iter().map(|file| std::fs::read_to_string(dir.path().join(file)).ok()).collect())
    }

    #[test]
    fn a_new_version_takes_the_place_of_the_program_not_of_what_the_user_has() {
        let archive = archive(&["NextTodo/NextTodo.exe", "NextTodo/bin/nexttodo.exe", "NextTodo/app-icons/blue.png"]);
        let files = ["Tasks.exe", "bin/nexttodo.exe", "app-icons/blue.png", "nexttodo-data/local/nexttodo.db", "NextTodo.exe"];
        let (new, old) = (Some("new".to_owned()), Some("old".to_owned()));
        assert_eq!(updated(&archive, &files), (true, vec![new.clone(), new.clone(), new, old, None]));
    }

    #[test]
    fn an_archive_that_is_wrong_changes_nothing() {
        let old = Some("old".to_owned());
        let wrong = archive(&["NextTodo/NextTodo.exe", "../../nexttodo.exe"]);
        assert_eq!(updated(&wrong, &["Tasks.exe", "bin/nexttodo.exe"]), (false, vec![old.clone(), old]));
    }
}
