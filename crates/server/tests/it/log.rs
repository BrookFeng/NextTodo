//! What is logged is sent along by users (docs/desktop.md#日志, docs/android.md#运行日志): nothing they wrote.

use std::io::Write;
use std::sync::Mutex;

use serde_json::{Value, json};
use tracing::level_filters::LevelFilter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::{Layer, fmt};

use crate::common::TestApp;

/// What every test of this binary logs from now on: those of the others too, which don't have this one's words.
static LOGGED: Mutex<Vec<u8>> = Mutex::new(Vec::new());

struct Kept;

impl Write for Kept {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        LOGGED.lock().unwrap().write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn the_log_has_nothing_the_user_wrote() {
    // As the files take it: no more than `info`.
    let layer = fmt::layer().with_writer(|| Kept).with_ansi(false).with_filter(LevelFilter::INFO);
    tracing::subscriber::set_global_default(tracing_subscriber::registry().with(layer)).unwrap();
    let t = TestApp::new();
    let s = t.admin().await;
    let ok = async |tool: &str, args: Value| t.ok(&s, tool, args).await;
    ok("mkdir", json!({ "path": "/机密甲" })).await;
    ok(
        "add",
        json!({ "title": "机密乙", "description": "机密丙", "folder": "/机密甲", "tags": ["机密丁"], "due": "2026-11-16", "repeat": "1w" }),
    )
    .await;
    ok("add", json!({ "title": "机密戊", "after": [1] })).await;
    ok("pause", json!({ "tasks": [2], "note": "机密己" })).await;
    ok("edit", json!({ "task": 1, "title": "机密庚" })).await;
    ok("done", json!({ "tasks": [1], "today": "2026-11-16" })).await;
    ok("search", json!({ "query": "机密" })).await;
    // Turned down, with the title in what the user is told.
    ok("pause", json!({ "tasks": [1] })).await;
    let refused = t.tool(&s, "done", json!({ "tasks": [1], "today": "2026-11-16" })).await;
    assert!(refused.body["message"].as_str().unwrap().contains("机密庚"), "{}", refused.body);
    t.tool(&s, "ls", json!({ "folder": "/机密辛" })).await;
    ok("delete", json!({ "tasks": [1] })).await;

    tracing::warn!("and this is logged");
    let logged = String::from_utf8(LOGGED.lock().unwrap().clone()).unwrap();
    assert!(logged.contains("and this is logged"));
    let told: Vec<&str> = logged.lines().filter(|l| l.contains("机密")).collect();
    assert!(told.is_empty(), "{told:#?}");
}
