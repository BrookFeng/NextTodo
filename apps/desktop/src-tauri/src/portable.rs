//! What only the portable app does (docs/desktop.md#便携版): it quits as its drive is pulled out; and as no installer puts a new
//! version in its place, it does so itself, while it runs, for the next start.

use std::io;
use std::path::{Path, PathBuf};

use zip::ZipArchive;

/// Quits `app` once `data`, its folder, is gone, with the drive it is on. It would run on from memory, saving nothing, and be what
/// shows again when it is opened from the drive put back. First, what its updates left there goes: not at once, as the version
/// before may just be quitting.
#[cfg(windows)]
pub fn watch(app: tauri::AppHandle, data: &'static Path) {
    const LOOK: std::time::Duration = std::time::Duration::from_secs(2);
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
