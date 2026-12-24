//! Whose clock the tools go by (docs/design/dates.md#时区). The test clock is at 2025-11-01 12:26:40 UTC.

use axum::http::StatusCode;
use serde_json::{Value, json};

use super::{numbers, text};
use crate::common::TestApp;

async fn set(t: &TestApp, s: &str, prefs: Value) {
    let mut op = json!({ "op": "prefs.set" });
    op.as_object_mut().unwrap().extend(prefs.as_object().unwrap().clone());
    assert_eq!(t.mutate(s, json!([op])).await.status, StatusCode::OK);
}

#[tokio::test]
async fn a_tool_not_told_the_day_goes_by_where_the_device_opened_last_is() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "抢票", "start": "2025-11-01 20:00" })).await;
    t.ok(&s, "add", json!({ "title": "浇花", "due": "2025-10-30", "repeat": "1d" })).await;
    let next = async |args: Value| numbers(&t.ok(&s, "next", args).await["data"]["tasks"]);
    assert_eq!(next(json!({})).await, [2]);
    let r = t.tool(&s, "done", json!({ "tasks": [2] })).await;
    assert_eq!((r.status, r.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("today")));

    // 20:26 there.
    set(&t, &s, json!({ "time_zone": "Asia/Shanghai" })).await;
    assert_eq!(next(json!({})).await, [2, 1]);
    assert_eq!(next(json!({ "today": "2025-11-01", "time": "08:26" })).await, [2]);
    // 02:26 on the 2nd there: days late, its next time is that day at the earliest.
    set(&t, &s, json!({ "time_zone": "Pacific/Kiritimati" })).await;
    let done = t.ok(&s, "done", json!({ "tasks": [2] })).await;
    assert!(text(&done).contains("#2 浇花 → 2025-11-02"), "{}", text(&done));
}

#[tokio::test]
async fn a_time_is_told_as_far_from_utc_as_the_zone_was_then() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写周报" })).await;
    t.ok(&s, "add", json!({ "title": "取快递" })).await;
    // On summer time till 02:00 the next morning, as the clock is at 08:26 there on the 1st.
    set(&t, &s, json!({ "fixed_time_zone": "America/New_York" })).await;
    t.ok(&s, "done", json!({ "tasks": [1], "at": "2025-01-15 23:30" })).await;
    // 04:30 UTC on the 16th.
    assert_eq!(t.snapshot(&s).await["tasks"][0]["done_at"], 1_737_001_800_000_i64);
    let recap = t.ok(&s, "recap", json!({ "from": "2025-01-15", "to": "2025-01-15" })).await;
    assert_eq!(numbers(&recap["data"]["done"]), [1]);
    let later = t.ok(&s, "snooze", json!({ "task": 2, "until": "2025-11-02 09:00" })).await;
    assert!(text(&later).contains("2025-11-02 09:00"), "{}", text(&later));
    // 14:00 UTC.
    assert_eq!(t.snapshot(&s).await["reminder_handles"][0]["until"], 1_762_092_000_000_i64);
}

#[tokio::test]
async fn every_tool_goes_by_the_zone_fixed_whatever_it_is_told() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "抢票", "start": "2025-11-01 20:00" })).await;
    set(&t, &s, json!({ "time_zone": "America/New_York" })).await;
    // As the command line there gives it.
    let next = async || numbers(&t.ok(&s, "next", json!({ "today": "2025-11-01", "time": "08:26" })).await["data"]["tasks"]);
    assert_eq!(next().await, [0; 0]);

    t.ok(&s, "set_prefs", json!({ "time_zone": "Asia/Shanghai" })).await;
    assert_eq!(next().await, [1]);
    let prefs = t.ok(&s, "prefs", json!({})).await;
    assert_eq!(prefs["data"]["time_zone"], "Asia/Shanghai");
    assert!(text(&prefs).contains("时区：Asia/Shanghai"), "{}", text(&prefs));

    let r = t.tool(&s, "set_prefs", json!({ "time_zone": "Mars/Olympus" })).await;
    assert_eq!((r.status, r.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("time_zone")));
    t.ok(&s, "set_prefs", json!({ "time_zone": null })).await;
    assert_eq!(next().await, [0; 0]);
}
