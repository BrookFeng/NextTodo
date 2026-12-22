//! The pages' sync connections to the server in the app (docs/local.md#页面直连): carried by the app, not over
//! the web view's network, which may keep a page from this computer's addresses. WebView2 asks the user first,
//! once its checks are on, and the page waits, its changes going nowhere.

use std::collections::HashMap;
use std::sync::Mutex;

use nexttodo_core::tr;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tokio::sync::mpsc;

use crate::local::Server;

/// The connection each window's page has, one at a time, by the id the page gave it: letting go of it ends it.
#[derive(Default)]
pub struct Connections(Mutex<HashMap<String, Connection>>);

struct Connection {
    id: u32,
    heard: mpsc::UnboundedSender<String>,
}

/// Opens connection `id` of the page of `window`, in place of the one it has: what the server says goes to
/// `said`, and none once it has ended.
#[tauri::command]
pub async fn open_sync(
    window: WebviewWindow,
    server: State<'_, Server>,
    connections: State<'_, Connections>,
    id: u32,
    said: Channel<Option<String>>,
) -> Result<(), String> {
    let local = server.0.lock().await.local.clone().ok_or_else(|| tr!("本机模式未运行"))?;
    let (heard, hears) = mpsc::unbounded_channel();
    connections.0.lock().unwrap().insert(window.label().to_owned(), Connection { id, heard });
    tauri::async_runtime::spawn(async move {
        // A page gone hears nothing, and its connection ends (`gone`).
        local.connect(hears, |text| drop(said.send(Some(text)))).await;
        let _ = said.send(None);
    });
    Ok(())
}

#[tauri::command]
pub fn say_sync(window: WebviewWindow, connections: State<Connections>, id: u32, text: String) {
    if let Some(open) = connections.0.lock().unwrap().get(window.label()).filter(|c| c.id == id) {
        // The server ended it: the page hears so.
        let _ = open.heard.send(text);
    }
}

#[tauri::command]
pub fn close_sync(window: WebviewWindow, connections: State<Connections>, id: u32) {
    let mut open = connections.0.lock().unwrap();
    if open.get(window.label()).is_some_and(|c| c.id == id) {
        open.remove(window.label());
    }
}

/// The page of window `label` is gone, another loading in its place or none: its connection ends, as one of the
/// web view's own would.
pub fn gone(app: &AppHandle, label: &str) {
    app.state::<Connections>().0.lock().unwrap().remove(label);
}
