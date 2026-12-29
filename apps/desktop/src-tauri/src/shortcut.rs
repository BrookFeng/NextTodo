//! The global shortcuts, one for the panel and one for the main window: none until the user picks one in the settings,
//! kept on this computer and registered as the app starts. See docs/desktop.md#全局快捷键.

use std::io::ErrorKind;
use std::path::PathBuf;

use nexttodo_core::tr;
use nexttodo_server::error::for_user;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

/// What a shortcut opens.
#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Opens {
    Panel,
    Main,
}

/// What the settings show: the shortcut, as `control+alt+KeyK`, and whether it could be registered.
#[derive(Serialize)]
pub struct Saved {
    keys: String,
    taken: bool,
}

/// The file holding the one for `opens`, there only while there is one.
fn file(app: &AppHandle, opens: Opens) -> Result<PathBuf, String> {
    let name = match opens {
        Opens::Panel => "shortcut",
        Opens::Main => "main-shortcut",
    };
    Ok(app.path().app_config_dir().map_err(|e| for_user(&tr!("查找 App 的配置目录"), &e))?.join(name))
}

fn saved(app: &AppHandle, opens: Opens) -> Result<Option<Shortcut>, String> {
    match std::fs::read_to_string(file(app, opens)?) {
        Ok(keys) => keys.parse().map(Some).map_err(|e| for_user(&tr!("读取快捷键"), &e)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(for_user(&tr!("读取快捷键"), &e)),
    }
}

/// Registers the saved ones that aren't. One that another app has taken is left for the settings to tell, as one that
/// can't be read is.
pub fn register(app: &AppHandle) {
    let shortcuts = app.global_shortcut();
    for opens in [Opens::Panel, Opens::Main] {
        if let Ok(Some(shortcut)) = saved(app, opens)
            && !shortcuts.is_registered(shortcut)
            && let Err(e) = shortcuts.register(shortcut)
        {
            tracing::warn!("registering the shortcut {shortcut}: {e}");
        }
    }
}

/// What `shortcut`, pressed, opens.
pub fn opens(app: &AppHandle, shortcut: &Shortcut) -> Opens {
    if matches!(saved(app, Opens::Main), Ok(Some(main)) if main == *shortcut) { Opens::Main } else { Opens::Panel }
}

#[tauri::command]
pub fn shortcut(app: AppHandle, opens: Opens) -> Result<Option<Saved>, String> {
    Ok(saved(&app, opens)?.map(|s| Saved { keys: s.to_string(), taken: !app.global_shortcut().is_registered(s) }))
}

/// Puts `keys` in place of the shortcut for `opens`, or none. What is registered stays what is saved: one that can't be
/// registered is not saved, and one that can't be saved is not left registered. The other one is stopped too while the
/// settings take one, and starts again as they are done (`pause_shortcuts`).
#[tauri::command]
pub fn set_shortcut(app: AppHandle, opens: Opens, keys: Option<String>) -> Result<(), String> {
    let file = file(&app, opens)?;
    let shortcuts = app.global_shortcut();
    let was = saved(&app, opens).ok().flatten().filter(|s| shortcuts.is_registered(*s));
    let stop = |s: Option<Shortcut>| s.map_or(Ok(()), |s| shortcuts.unregister(s)).map_err(|e| for_user(&tr!("停用快捷键"), &e));
    let Some(keys) = keys else {
        if let Err(e) = std::fs::remove_file(&file)
            && e.kind() != ErrorKind::NotFound
        {
            return Err(for_user(&tr!("清除快捷键"), &e));
        }
        return stop(was);
    };
    let shortcut: Shortcut = keys.parse().map_err(|_| tr!("不支持该按键"))?;
    let other = if opens == Opens::Panel { Opens::Main } else { Opens::Panel };
    if saved(&app, other).is_ok_and(|s| s == Some(shortcut)) {
        return Err(match other {
            Opens::Panel => tr!("该快捷键已用于弹出小窗，请更换"),
            Opens::Main => tr!("该快捷键已用于打开主窗口，请更换"),
        });
    }
    stop(was)?;
    shortcuts.register(shortcut).map_err(|_| tr!("该快捷键无法使用，可能已被其他应用占用，请更换"))?;
    std::fs::create_dir_all(file.parent().expect("in the config directory"))
        .and_then(|()| std::fs::write(&file, shortcut.to_string()))
        .map_err(|e| {
            // Taking one ends with the saved one registered again.
            let _ = shortcuts.unregister(shortcut);
            for_user(&tr!("保存快捷键"), &e)
        })
}

/// Stops them while the settings take a new one, so that pressing the same keys there opens nothing; starts them again
/// after.
#[tauri::command]
pub fn pause_shortcuts(app: AppHandle, paused: bool) -> Result<(), String> {
    if paused {
        return app.global_shortcut().unregister_all().map_err(|e| for_user(&tr!("停用快捷键"), &e));
    }
    register(&app);
    Ok(())
}
