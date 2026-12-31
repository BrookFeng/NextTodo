//! The plugins' shortcuts (docs/ui/plugins.md#快捷入口): in the tray's menu after “快速添加”, each showing its plugin's small window
//! in the panel, as a button of a plugin's card on a desktop widget does.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::MenuItem;
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::{card, panel};

/// One as the main window's page has it: `of`, its plugin's name, where that isn't its title too.
#[derive(Deserialize)]
pub struct Shortcut {
    plugin: String,
    id: String,
    title: String,
    of: Option<String>,
}

/// Those in the menu.
#[derive(Default)]
pub struct Listed(Mutex<Vec<Shortcut>>);

/// What the ID of one's item in the menu begins with, its plugin's and its own after that: neither has a space.
const ITEM: &str = "shortcut ";

pub fn items(app: &AppHandle) -> tauri::Result<Vec<MenuItem<Wry>>> {
    let item = |s: &Shortcut| {
        let name = s.of.as_ref().map_or_else(|| s.title.clone(), |of| format!("{} · {of}", s.title));
        MenuItem::with_id(app, format!("{ITEM}{} {}", s.plugin, s.id), name, true, None::<&str>)
    };
    app.state::<Listed>().0.lock().unwrap().iter().map(item).collect()
}

/// Item `id` of the menu is picked: one of these, or none.
pub fn picked(app: &AppHandle, id: &str) {
    if let Some((plugin, shortcut)) = id.strip_prefix(ITEM).and_then(|of| of.split_once(' ')) {
        open_plugin_shortcut(app.clone(), plugin.to_owned(), shortcut.to_owned(), None);
    }
}

/// Has the menu list `shortcuts`.
#[tauri::command]
pub fn set_plugin_shortcuts(app: AppHandle, shortcuts: Vec<Shortcut>) {
    *app.state::<Listed>().0.lock().unwrap() = shortcuts;
    card::remark(&app);
}

/// Shows the window of `shortcut` of `plugin` in the panel, open or not, on an `item` of the plugin's own.
#[tauri::command]
pub fn open_plugin_shortcut(app: AppHandle, plugin: String, shortcut: String, item: Option<String>) {
    #[derive(Clone, Serialize)]
    struct Of {
        plugin: String,
        shortcut: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        item: Option<String>,
    }
    crate::in_turn(&app, |app| {
        panel::open(app);
        let _ = app.emit_to(panel::LABEL, "shortcut", Of { plugin, shortcut, item });
    });
}
