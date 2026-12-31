//! Where the app keeps what it has on this computer: in the system's folders for an app's files; or, the portable app for
//! Windows, all of it in a folder beside the program, to be carried along with it (docs/desktop.md#便携版).

use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use tauri::{AppHandle, Manager};

/// The portable app's folder for all it keeps; none for one installed. The program's name tells them apart: `NextTodo.exe` in
/// the portable app's archive, and as Cargo names it where the installer puts it (portable.sh). As the disk has the name, for one
/// started by a short name or in capitals: an app installed that took itself for portable would open without the user's tasks.
pub fn beside() -> Option<&'static Path> {
    static DIR: LazyLock<Option<PathBuf>> = LazyLock::new(|| {
        let named = tauri::utils::platform::current_exe().ok()?;
        let portable = cfg!(windows) && !named.file_stem()?.eq_ignore_ascii_case(env!("CARGO_PKG_NAME"));
        portable.then(|| std::env::current_exe().ok()).flatten().map(|exe| exe.with_file_name("nexttodo-data"))
    });
    DIR.as_deref()
}

/// For the settings the app keeps itself.
pub fn config(app: &AppHandle) -> tauri::Result<PathBuf> {
    beside().map_or_else(|| app.path().app_config_dir(), |dir| Ok(dir.to_owned()))
}

/// For local mode's data, and the reminders to come.
pub fn data(app: &AppHandle) -> tauri::Result<PathBuf> {
    beside().map_or_else(|| app.path().app_data_dir(), |dir| Ok(dir.to_owned()))
}

/// For what can be made again.
pub fn cache(app: &AppHandle) -> tauri::Result<PathBuf> {
    beside().map_or_else(|| app.path().app_cache_dir(), |dir| Ok(dir.join("cache")))
}

pub fn logs(app: &AppHandle) -> tauri::Result<PathBuf> {
    beside().map_or_else(|| app.path().app_log_dir(), |dir| Ok(dir.join("logs")))
}
