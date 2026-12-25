//! A task edited, done, opened again and given up: its text, start, due date and reminders, and what it unlocks.

use axum::http::StatusCode;
use serde_json::{Value, json};

use super::{numbers, text};
use crate::common::TestApp;

#[tokio::test]
async fn completing_a_task_reports_what_it_unlocks() {
    let t = TestApp::new();
    let s = t.admin().await;
    let plan = json!({ "tasks": [
        { "ref": "a", "title": "写初稿" },
        { "ref": "b", "title": "改稿", "after": ["a"] },
        { "title": "交电费", "due": "2026-11-05" },
        { "title": "投稿", "after": ["b"] },
    ] });
    t.ok(&s, "apply", json!({ "plan": plan })).await;
    assert_eq!(numbers(&t.ok(&s, "next", json!({})).await["data"]["tasks"]), vec![3, 1], "tasks with a due date come first");

    let done = t.ok(&s, "done", json!({ "tasks": [1] })).await;
    assert_eq!(numbers(&done["data"]["unlocked"]), vec![2]);
    assert!(text(&done).contains("解锁 #2 改稿"), "{}", text(&done));
    assert_eq!(numbers(&t.ok(&s, "next", json!({})).await["data"]["tasks"]), vec![3, 2]);

    t.ok(&s, "reopen", json!({ "tasks": [1] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 2 })).await["data"]["status"], "waiting");
}

#[tokio::test]
async fn editing_a_task() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "交电费", "due": "2026-11-20" })).await;
    let cleared = t.ok(&s, "edit", json!({ "task": 1, "remind": null })).await;
    assert!(text(&cleared).starts_with("无变化"), "there was no reminder to clear: {}", text(&cleared));
    assert_eq!(t.tool(&s, "edit", json!({ "task": 1, "remind": 10 })).await.status, StatusCode::BAD_REQUEST, "no time to remind before");
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-11-20 18:00", "remind": 30 })).await;
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-11-21 09:00" })).await;
    let due = t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"].clone();
    assert_eq!(
        due,
        json!({ "date": "2026-11-21", "time": "09:00", "reminders": [{ "before": 30 }] }),
        "moving the deadline keeps the reminder"
    );
    t.ok(&s, "edit", json!({ "task": 1, "remind": null })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"]["reminders"], Value::Null);
    // Several, the first to come first, also by the day; moved to a date alone, those before its time go.
    t.ok(&s, "edit", json!({ "task": 1, "remind": [0, "1d 20:00", "09:00"] })).await;
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await;
    assert!(text(&shown).contains("截止：2026-11-21 09:00\n提醒：前一天 20:00、截止时、当天 09:00"), "{}", text(&shown));
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-11-22" })).await;
    let due = t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"].clone();
    assert_eq!(due, json!({ "date": "2026-11-22", "reminders": [{ "days": 1, "time": "20:00" }, { "days": 0, "time": "09:00" }] }));
    t.ok(&s, "edit", json!({ "task": 1, "remind": [] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"]["reminders"], Value::Null);
    // As long before, in minutes, hours, days or weeks; a list also as one string, as models write them.
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-11-30 09:00", "remind": ["2h30m", "1d", "1w 08:00, 3d", "30m"] })).await;
    let due = t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"].clone();
    assert_eq!(
        due["reminders"],
        json!([{ "days": 7, "time": "08:00" }, { "before": 4320 }, { "before": 1440 }, { "before": 150 }, { "before": 30 }])
    );
    for bad in [
        json!("1x 20:00"),
        json!("25:00"),
        json!(["31d 09:00"]),
        json!("5w"),
        json!("1d 2h 09:00"),
        json!("24h 09:00"),
        json!("1 2m"),
        json!("2x"),
        json!("30m,,1d"),
    ] {
        assert_eq!(t.tool(&s, "edit", json!({ "task": 1, "remind": bad })).await.status, StatusCode::BAD_REQUEST, "{bad}");
    }
    assert_eq!(t.tool(&s, "edit", json!({ "task": 1 })).await.status, StatusCode::BAD_REQUEST, "nothing to change");
}

#[tokio::test]
async fn reminders_go_by_the_due_the_start_or_times_of_their_own() {
    let t = TestApp::new();
    let s = t.admin().await;
    assert_eq!(t.tool(&s, "add", json!({ "title": "领券", "remind": "start 0" })).await.status, StatusCode::BAD_REQUEST, "no start");
    // A time of its own needs no due.
    t.ok(&s, "add", json!({ "title": "领券", "remind": "2026-12-15 10:00" })).await;
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await;
    assert!(text(&shown).contains("提醒：2026-12-15 10:00"), "{}", text(&shown));
    assert_eq!(shown["data"]["remind_at"], json!([{ "date": "2026-12-15", "time": "10:00" }]));
    // All three kinds at once, in place of those it had, each the first to come first.
    t.ok(&s, "edit", json!({ "task": 1, "start": "2026-12-01 20:00", "due": "2026-12-10", "remind": ["1d 20:00", "start 30m", "start 09:00", "2026-12-05 12:00"] }))
        .await;
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await;
    assert!(text(&shown).contains("提醒：前一天 20:00、可做当天 09:00、可做前 30 分钟、2026-12-05 12:00"), "{}", text(&shown));
    // The start's time moved past one by the day, they stay as they are, no change of theirs; undoing
    // that leaves those set since.
    let moved = t.ok(&s, "edit", json!({ "task": 1, "start": "2026-12-01 08:00" })).await;
    assert_eq!(moved["data"]["changes"], json!([{ "kind": "task_edited", "task": 1, "fields": ["start"] }]));
    assert_eq!(
        t.ok(&s, "show", json!({ "task": 1 })).await["data"]["start_reminders"],
        json!([{ "days": 0, "time": "09:00" }, { "before": 30 }])
    );
    t.ok(&s, "edit", json!({ "task": 1, "remind": ["1d 20:00", "start 07:00", "2026-12-05 12:00"] })).await;
    t.ok(&s, "undo", json!({ "batch": moved["data"]["batch"] })).await;
    let data = t.ok(&s, "show", json!({ "task": 1 })).await["data"].clone();
    assert_eq!((&data["start_time"], &data["start_reminders"]), (&json!("20:00"), &json!([{ "days": 0, "time": "07:00" }])));
    t.ok(&s, "edit", json!({ "task": 1, "remind": ["1d 20:00", "start 30m", "start 09:00", "2026-12-05 12:00"] })).await;
    // The start's time gone, those so long before it go; undone, they come back with it.
    let dated = t.ok(&s, "edit", json!({ "task": 1, "start": "2026-12-02" })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 1 })).await["data"]["start_reminders"], json!([{ "days": 0, "time": "09:00" }]));
    t.ok(&s, "undo", json!({ "batch": dated["data"]["batch"] })).await;
    let data = t.ok(&s, "show", json!({ "task": 1 })).await["data"].clone();
    assert_eq!((&data["start"], &data["start_time"]), (&json!("2026-12-01"), &json!("20:00")));
    assert_eq!(data["start_reminders"], json!([{ "days": 0, "time": "09:00" }, { "before": 30 }]));
    // Whole days on a date alone are at 09:00.
    t.ok(&s, "edit", json!({ "task": 1, "start": "2026-12-02", "remind": ["start 1d", "2026-12-05 12:00"] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 1 })).await["data"]["start_reminders"], json!([{ "days": 1, "time": "09:00" }]));
    // The start gone, all those by it; the others stay.
    t.ok(&s, "edit", json!({ "task": 1, "start": null })).await;
    let data = t.ok(&s, "show", json!({ "task": 1 })).await["data"].clone();
    assert_eq!((&data["start_reminders"], &data["remind_at"]), (&Value::Null, &json!([{ "date": "2026-12-05", "time": "12:00" }])));
    // Cleared since, undoing what set it before leaves it so.
    let undone = t.ok(&s, "undo", json!({ "batch": moved["data"]["batch"] })).await;
    assert_eq!((&undone["data"]["changes"], &undone["data"]["kept"][0]["fields"]), (&json!([]), &json!(["start"])));
    // At most 100 of all kinds together.
    t.ok(&s, "edit", json!({ "task": 1, "start": "2026-12-01 20:00" })).await;
    let many: Vec<String> = (0..100).map(|i| format!("2026-12-{:02} 10:{:02}", 20 + i / 60, i % 60)).collect();
    let too_many = [many.clone(), vec!["start 0".to_owned()]].concat();
    let r = t.tool(&s, "edit", json!({ "task": 1, "remind": too_many })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    t.ok(&s, "edit", json!({ "task": 1, "remind": many })).await;
    // Changed alone, those at times of their own are a change of its reminders.
    let fewer = t.ok(&s, "edit", json!({ "task": 1, "remind": many[1..] })).await;
    assert_eq!(fewer["data"]["changes"], json!([{ "kind": "task_edited", "task": 1, "fields": ["reminders"] }]));
}

#[tokio::test]
async fn default_reminders_come_with_a_due_date_or_start_and_follow_its_time() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "set_prefs", json!({ "remind_timed": ["15m", "start 0"], "remind_dated": ["09:00", "start 1d 20:00"] })).await;
    let prefs = t.ok(&s, "prefs", json!({})).await;
    assert_eq!(
        (&prefs["data"]["remind_timed"], &prefs["data"]["remind_dated"]),
        (&json!([15, "start 0"]), &json!(["09:00", "start 1d 20:00"]))
    );
    assert!(text(&prefs).contains("有具体时间的事项默认提醒：提前 15 分钟、可做时"), "{}", text(&prefs));
    assert_eq!(t.tool(&s, "set_prefs", json!({ "remind_timed": "2026-12-05 12:00" })).await.status, StatusCode::BAD_REQUEST);
    // A new task gets those for its due date and its start, each by whether it has a time; none when
    // it says none.
    t.ok(&s, "add", json!({ "title": "开会", "due": "2026-12-10 15:00", "start": "2026-12-08" })).await;
    let data = t.ok(&s, "show", json!({ "task": 1 })).await["data"].clone();
    assert_eq!(
        (&data["due"]["reminders"], &data["start_reminders"]),
        (&json!([{ "before": 15 }]), &json!([{ "days": 1, "time": "20:00" }]))
    );
    t.ok(&s, "add", json!({ "title": "交表", "due": "2026-12-10", "remind": [] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 2 })).await["data"]["due"]["reminders"], Value::Null);
    // The defaults of a timed due date become those of one on a date alone as the time goes, and the
    // start's the other way round.
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-12-10" })).await;
    t.ok(&s, "edit", json!({ "task": 1, "start": "2026-12-08 10:00" })).await;
    let data = t.ok(&s, "show", json!({ "task": 1 })).await["data"].clone();
    assert_eq!(
        (&data["due"]["reminders"], &data["start_reminders"]),
        (&json!([{ "days": 0, "time": "09:00" }]), &json!([{ "before": 0 }]))
    );
    // Changed by hand, they stay, but those so long before as the time goes.
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-12-10 15:00", "remind": ["30m", "1d 20:00", "start 0"] })).await;
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-12-11" })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"]["reminders"], json!([{ "days": 1, "time": "20:00" }]));
    // A task given its first due date gets the defaults.
    t.ok(&s, "add", json!({ "title": "复印" })).await;
    t.ok(&s, "edit", json!({ "task": 3, "due": "2026-12-12 10:00" })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 3 })).await["data"]["due"]["reminders"], json!([{ "before": 15 }]));
}

#[tokio::test]
async fn a_task_given_up_ends_and_lets_go_of_those_after_it_or_takes_them_along() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "办签证" })).await;
    t.ok(&s, "add", json!({ "title": "订机票", "after": [1] })).await;
    t.ok(&s, "add", json!({ "title": "订酒店", "after": [2] })).await;
    t.ok(&s, "add", json!({ "title": "打卡", "due": "2026-11-16", "repeat": "1d" })).await;
    t.ok(&s, "add", json!({ "title": "写游记", "after": [3] })).await;
    t.ok(&s, "done", json!({ "tasks": [5] })).await;

    // Given up alone, it no longer holds up the next one, which says so.
    let dropped = t.ok(&s, "drop", json!({ "tasks": [1] })).await;
    assert!(text(&dropped).starts_with("放弃 #1 办签证") && text(&dropped).contains("解锁 #2 订机票"), "{}", text(&dropped));
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await;
    assert_eq!(shown["data"]["status"], "dropped");
    assert!(text(&shown).contains("[已放弃]") && text(&shown).contains("放弃："), "{}", text(&shown));
    assert_eq!(t.tool(&s, "drop", json!({ "tasks": [1] })).await.status, StatusCode::CONFLICT);
    assert_eq!(dropped["data"]["changes"][0]["kind"], "task_dropped", "{}", dropped["data"]);
    t.ok(&s, "undo", json!({ "batch": dropped["data"]["batch"] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 2 })).await["data"]["status"], "waiting");

    // With those after it still open, theirs too, in one batch, which undoing takes back whole.
    let all = t.ok(&s, "drop", json!({ "tasks": [1], "with_after": true })).await;
    let statuses = |v: Value| {
        v["data"]["tasks"].as_array().unwrap().iter().map(|t| (t["number"].as_i64().unwrap(), t["status"].clone())).collect::<Vec<_>>()
    };
    let listed = statuses(t.ok(&s, "list", json!({ "folder": "/", "all": true })).await);
    for (n, want) in [(1, "dropped"), (2, "dropped"), (3, "dropped"), (5, "done")] {
        assert!(listed.contains(&(n, json!(want))), "#{n}: {listed:?}");
    }
    t.ok(&s, "undo", json!({ "batch": all["data"]["batch"] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 3 })).await["data"]["status"], "waiting");

    // A repeating one ends for good, without counting as done; reopened, it is open, not repeating.
    t.ok(&s, "drop", json!({ "tasks": [4] })).await;
    let shown = t.ok(&s, "show", json!({ "task": 4 })).await;
    assert_eq!((shown["data"]["status"].as_str(), &shown["data"]["due"]), (Some("dropped"), &json!({ "date": "2026-11-16" })));
    assert_eq!(shown["data"]["completions"], Value::Null);
    t.ok(&s, "reopen", json!({ "tasks": [4] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 4 })).await["data"]["status"], "ready");
}

#[tokio::test]
async fn a_task_waits_for_its_start_date_and_keeps_it_as_far_before_its_due_date() {
    let t = TestApp::new();
    let s = t.admin().await;
    let today = "2026-11-12";
    t.ok(&s, "add", json!({ "title": "续费域名", "start": "2026-11-20", "due": "2026-12-20", "repeat": "1y" })).await;
    t.ok(&s, "add", json!({ "title": "领券", "start": today, "due": today })).await;
    let late = t.tool(&s, "add", json!({ "title": "晚了", "start": "2026-11-21", "due": "2026-11-20" })).await;
    assert_eq!((late.status, late.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("start")));

    // Not started, it waits; the day it starts, it can be done.
    let next = t.ok(&s, "next", json!({ "today": today })).await;
    assert_eq!(numbers(&next["data"]["tasks"]), [2]);
    let shown = t.ok(&s, "show", json!({ "task": 1, "today": today })).await;
    assert_eq!((shown["data"]["status"].as_str(), shown["data"]["start"].as_str()), (Some("waiting"), Some("2026-11-20")));
    assert!(
        text(&shown).starts_with("#1 [2026-11-20 起可做] 续费域名\n") && text(&shown).contains("可做时间：2026-11-20"),
        "{}",
        text(&shown)
    );
    assert_eq!(numbers(&t.ok(&s, "next", json!({ "today": "2026-11-20" })).await["data"]["tasks"]), [2, 1]);

    // Done, it moves on a year, and the start date with it.
    t.ok(&s, "done", json!({ "tasks": [1], "today": "2026-11-25" })).await;
    let shown = t.ok(&s, "show", json!({ "task": 1, "today": "2026-11-25" })).await;
    assert_eq!((shown["data"]["start"].as_str(), shown["data"]["due"]["date"].as_str()), (Some("2027-11-20"), Some("2027-12-20")));
    assert_eq!(shown["data"]["status"], "waiting", "it waits for next time");
    t.ok(&s, "edit", json!({ "task": 1, "start": null })).await;
    assert!(t.ok(&s, "show", json!({ "task": 1 })).await["data"].get("start").is_none());
}

#[tokio::test]
async fn a_task_with_a_start_time_waits_for_that_moment_and_keeps_the_time() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "抢票", "start": "2026-11-12 20:00", "due": "2026-11-13", "repeat": "1d" })).await;
    // A due date without a time lasts all day; one with a time ends there.
    t.ok(&s, "add", json!({ "title": "领券", "start": "2026-11-12 23:00", "due": "2026-11-12" })).await;
    let late = t.tool(&s, "add", json!({ "title": "晚了", "start": "2026-11-12 19:00", "due": "2026-11-12 18:00" })).await;
    assert_eq!((late.status, late.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("start_time")));

    // Before the time it waits, from it it can be done; with only the day known, it has started.
    let shown = t.ok(&s, "show", json!({ "task": 1, "today": "2026-11-12", "time": "19:59" })).await;
    assert_eq!((shown["data"]["status"].as_str(), shown["data"]["start_time"].as_str()), (Some("waiting"), Some("20:00")));
    assert!(
        text(&shown).starts_with("#1 [2026-11-12 20:00 起可做] 抢票\n") && text(&shown).contains("可做时间：2026-11-12 20:00"),
        "{}",
        text(&shown)
    );
    // With it, when the next one starts, for the widget to fetch it again then.
    let at_eight = t.ok(&s, "next", json!({ "today": "2026-11-12", "time": "20:00" })).await["data"].clone();
    assert_eq!((numbers(&at_eight["tasks"]), at_eight["next_start"].as_str()), (vec![1], Some("2026-11-12 23:00")));
    let all_day = t.ok(&s, "next", json!({ "today": "2026-11-12" })).await["data"].clone();
    assert_eq!((numbers(&all_day["tasks"]), all_day.get("next_start")), (vec![2, 1], None));
    let alone = t.tool(&s, "next", json!({ "time": "20:00" })).await;
    assert_eq!((alone.status, alone.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("today")));

    // Done, it moves on a day, at the same time.
    t.ok(&s, "done", json!({ "tasks": [1], "today": "2026-11-13" })).await;
    let moved = t.ok(&s, "show", json!({ "task": 1 })).await["data"].clone();
    assert_eq!(
        (moved["start"].as_str(), moved["start_time"].as_str(), moved["due"]["date"].as_str()),
        (Some("2026-11-13"), Some("20:00"), Some("2026-11-14"))
    );

    // A client that knows only dates moves the date and keeps the time; the edit tool, given only a
    // date, starts at the start of that day.
    let task = |snap: Value| snap["tasks"].as_array().unwrap().iter().find(|t| t["number"] == 1).unwrap().clone();
    let id = task(t.snapshot(&s).await)["id"].clone();
    assert_eq!(t.mutate(&s, json!([{ "op": "task.update", "id": id, "start": "2026-11-12" }])).await.status, StatusCode::OK);
    assert_eq!(task(t.snapshot(&s).await)["start_time"], "20:00");
    t.ok(&s, "edit", json!({ "task": 1, "start": "2026-11-13" })).await;
    let edited = task(t.snapshot(&s).await);
    assert_eq!((edited["start"].as_str(), edited.get("start_time")), (Some("2026-11-13"), None));

    // Its time can go alone, but can't be without a date.
    t.ok(&s, "edit", json!({ "task": 1, "start": "2026-11-13 08:00" })).await;
    assert_eq!(t.mutate(&s, json!([{ "op": "task.update", "id": id, "start_time": null }])).await.status, StatusCode::OK);
    let cleared = task(t.snapshot(&s).await);
    assert_eq!((cleared["start"].as_str(), cleared.get("start_time")), (Some("2026-11-13"), None));
    let dateless = t.mutate(&s, json!([{ "op": "task.update", "id": id, "start": null, "start_time": "08:00" }])).await;
    assert_eq!((dateless.status, dateless.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("start_time")));

    // Cleared and undone, the date and the time come back.
    t.ok(&s, "edit", json!({ "task": 1, "start": "2026-11-13 08:00" })).await;
    let gone = t.ok(&s, "edit", json!({ "task": 1, "start": null })).await;
    t.ok(&s, "undo", json!({ "batch": gone["data"]["batch"] })).await;
    let back = task(t.snapshot(&s).await);
    assert_eq!((back["start"].as_str(), back["start_time"].as_str()), (Some("2026-11-13"), Some("08:00")));
    // Undoing a new time once the date is gone brings back no time without a date.
    let later = t.ok(&s, "edit", json!({ "task": 1, "start": "2026-11-13 09:00" })).await;
    t.ok(&s, "edit", json!({ "task": 1, "start": null })).await;
    t.ok(&s, "undo", json!({ "batch": later["data"]["batch"] })).await;
    let undone = task(t.snapshot(&s).await);
    assert_eq!((undone.get("start"), undone.get("start_time")), (Some(&Value::Null), None));
}

#[tokio::test]
async fn editing_part_of_a_description_keeps_what_others_changed_meanwhile() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写接口", "description": "- [ ] 登录\n- [ ] 列表" })).await;
    let id = t.snapshot(&s).await["tasks"][0]["id"].as_str().unwrap().to_owned();
    // The user adds a line in the app after the agent has read the description.
    t.mutate(&s, json!([{ "op": "task.update", "id": id, "description": "- [ ] 登录\n- [ ] 列表\n- [ ] 退出" }])).await;
    let edited = t
        .ok(&s, "edit", json!({ "task": 1, "replace": [{ "old": "- [ ] 登录", "new": "- [x] 登录" }], "append": "进度：登录已完成" }))
        .await;
    assert_eq!(edited["data"]["changes"], json!([{ "kind": "task_edited", "task": 1, "fields": ["description"] }]));
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await;
    assert_eq!(shown["data"]["description"], "- [x] 登录\n- [ ] 列表\n- [ ] 退出\n进度：登录已完成");

    let edit = |args: Value| t.tool(&s, "edit", args);
    for (args, status, says) in [
        (json!({ "task": 1, "replace": [{ "old": "- [ ] 注册", "new": "x" }] }), StatusCode::CONFLICT, "先 show"),
        (json!({ "task": 1, "replace": [{ "old": "- [ ]", "new": "x" }] }), StatusCode::BAD_REQUEST, "不止一处"),
        (json!({ "task": 1, "replace": [{ "old": "", "new": "x" }] }), StatusCode::BAD_REQUEST, "不能为空"),
        (json!({ "task": 1, "description": "新的", "append": "x" }), StatusCode::BAD_REQUEST, "整段替换"),
        (json!({ "task": 1, "append": " " }), StatusCode::BAD_REQUEST, "不能为空"),
    ] {
        let r = edit(args).await;
        assert_eq!(r.status, status, "{}", r.body);
        assert!(r.body["message"].as_str().unwrap().contains(says), "{}", r.body);
    }
    t.ok(&s, "edit", json!({ "task": 1, "description": "aaa" })).await;
    let r = edit(json!({ "task": 1, "replace": [{ "old": "aa", "new": "b" }] })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "it overlaps itself: {}", r.body);
    let r = edit(json!({ "task": 1, "replace": [{ "old": "aaa", "new": "b" }, { "old": "aaa", "new": "c" }] })).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "one after the other, and all or nothing: {}", r.body);
    assert_eq!(t.ok(&s, "show", json!({ "task": 1 })).await["data"]["description"], "aaa");
}

#[tokio::test]
async fn a_task_due_some_days_after_its_prerequisites_reads_so_until_they_are_done() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "拿到发票", "folder": "/报销" })).await;
    let added = t.ok(&s, "add", json!({ "title": "报销", "folder": "/报销", "after": [1], "due_after": "30d 18:00", "remind": 60 })).await;
    assert!(text(&added).contains("报销"), "{}", text(&added));
    let shown = t.ok(&s, "show", json!({ "task": 2 })).await;
    assert!(text(&shown).contains("截止：前置完成后 30 天内 18:00\n提醒：提前 1 小时"), "{}", text(&shown));
    assert_eq!(shown["data"]["due_after"], json!({ "days": 30, "time": "18:00", "reminders": [{ "before": 60 }] }));

    let done = t.ok(&s, "done", json!({ "tasks": [1], "today": "2026-11-20" })).await;
    assert!(text(&done).contains("解锁 #2 报销"), "{}", text(&done));
    let line = text(&t.ok(&s, "list", json!({ "folder": "/报销" })).await).to_owned();
    assert!(line.contains("截止 2026-12-20 18:00（前置完成后 30 天内 18:00）"), "{line}");

    // Changing the reminders keeps it after the prerequisites; a date given makes it one.
    t.ok(&s, "edit", json!({ "task": 2, "remind": "1d 09:00" })).await;
    let shown = t.ok(&s, "show", json!({ "task": 2 })).await["data"].clone();
    assert_eq!(
        (shown["due_after"]["reminders"].clone(), shown["due"]["date"].clone()),
        (json!([{ "days": 1, "time": "09:00" }]), json!("2026-12-20"))
    );
    let dated = t.ok(&s, "edit", json!({ "task": 2, "due": "2026-12-01" })).await["data"]["batch"].clone();
    let log = t.ok(&s, "log", json!({ "batch": dated })).await;
    assert!(text(&log).contains("截止：2026-12-20 18:00（前置完成后 30 天内 18:00） → 2026-12-01"), "{}", text(&log));
    let shown = t.ok(&s, "show", json!({ "task": 2 })).await["data"].clone();
    assert_eq!(
        (shown.get("due_after"), shown["due"].clone()),
        (None, json!({ "date": "2026-12-01", "reminders": [{ "days": 1, "time": "09:00" }] }))
    );
    let r = t.tool(&s, "edit", json!({ "task": 2, "due_after": "3d", "repeat": "1w" })).await;
    assert_eq!((r.status, r.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("repeat")), "{}", r.body);
    let r = t.tool(&s, "add", json!({ "title": "付款", "due": "2026-12-01", "due_after": "3d" })).await;
    assert_eq!((r.status, r.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("due_after")), "{}", r.body);

    // Copied, it waits again for the copy of its prerequisite; one without any counts from the day.
    t.ok(&s, "edit", json!({ "task": 2, "due_after": "30d" })).await;
    t.ok(&s, "add", json!({ "title": "归档", "folder": "/报销", "due_after": "7d" })).await;
    t.ok(&s, "copy", json!({ "folder": "/报销", "today": "2026-11-25" })).await;
    let copy = t.ok(&s, "list", json!({ "folder": "/报销 副本" })).await["data"]["tasks"].clone();
    let by = |title: &str| copy.as_array().unwrap().iter().find(|x| x["title"] == title).unwrap().clone();
    assert_eq!((by("报销").get("due").cloned(), by("报销")["due_after"]["days"].clone()), (None, json!(30)), "{copy}");
    assert_eq!(by("归档")["due"]["date"], "2026-12-02", "{copy}");
}

#[tokio::test]
async fn a_task_done_says_how_long_it_took_from_being_added_unless_given_up_repeated_or_at_once() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写周报" })).await;
    t.ok(&s, "add", json!({ "title": "顺手记下" })).await;
    t.ok(&s, "add", json!({ "title": "不做了" })).await;
    t.ok(&s, "add", json!({ "title": "打卡", "due": "2025-11-03", "repeat": "1d", "repeat_until": "2025-11-03" })).await;
    t.ok(&s, "done", json!({ "tasks": [2] })).await;
    t.advance((2 * 24 + 4) * 3_600_000 + 59 * 60_000);
    t.ok(&s, "done", json!({ "tasks": [1, 4], "today": "2025-11-03" })).await;
    t.ok(&s, "drop", json!({ "tasks": [3] })).await;
    let mut shown = Vec::new();
    for n in 1..=4 {
        shown.push(text(&t.ok(&s, "show", json!({ "task": n })).await).to_owned());
    }
    assert!(shown[0].contains("完成：刚刚，用时 2 天 4 小时"), "{}", shown[0]);
    assert!(shown[1].contains("完成：2 天前") && !shown[1].contains("用时"), "{}", shown[1]);
    assert!(shown[2].contains("放弃：刚刚") && !shown[2].contains("用时"), "{}", shown[2]);
    assert!(shown[3].contains("完成：刚刚") && !shown[3].contains("用时"), "{}", shown[3]);
}

#[tokio::test]
async fn a_task_copies_open_again_with_its_attachments_and_no_dependencies() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "开发票", "folder": "/报销" })).await;
    t.ok(&s, "add", json!({ "title": "报销", "folder": "/报销", "due": "2026-11-20", "repeat": "1m", "after": [1] })).await;
    t.ok(&s, "attach", json!({ "task": 2, "name": "发票.txt", "data": "5oql5Lu3" })).await;
    let old = t.ok(&s, "show", json!({ "task": 2 })).await["data"]["attachments"][0]["id"].as_str().unwrap().to_owned();
    t.ok(&s, "edit", json!({ "task": 2, "description": format!("见[发票](attachment:{old})") })).await;
    t.ok(&s, "done", json!({ "tasks": [1, 2], "today": "2026-11-20" })).await;

    let copied = t.ok(&s, "copy", json!({ "task": 2 })).await;
    let list = t.ok(&s, "list", json!({ "folder": "/报销" })).await["data"]["tasks"].clone();
    let copy = list.as_array().unwrap().iter().find(|x| x["number"] != 2).unwrap_or_else(|| panic!("{list}"));
    assert_eq!(list[1]["number"], copy["number"], "last, whatever new tasks do");
    let shown = t.ok(&s, "show", json!({ "task": copy["number"] })).await;
    assert!(!text(&shown).contains("前置：") && !text(&shown).contains("后续："), "{}", text(&shown));
    let copy = shown["data"].clone();
    assert_eq!((copy["title"].as_str(), copy["status"].as_str()), (Some("报销"), Some("ready")), "{copy}");
    assert_eq!(copy["due"]["date"], "2026-12-20", "the date it is due now");
    assert_eq!(copy["completions"], Value::Null, "counted from nothing again");
    let new = copy["attachments"][0]["id"].as_str().unwrap();
    assert_ne!(new, old);
    assert_eq!(copy["description"], format!("见[发票](attachment:{new})"));
    assert_eq!(t.download(&s, new).await.2, "报价".as_bytes());
    t.ok(&s, "undo", json!({ "batch": copied["data"]["batch"] })).await;
    assert_eq!(numbers(&t.ok(&s, "list", json!({ "folder": "/报销" })).await["data"]["tasks"]), [2]);

    t.ok(&s, "copy", json!({ "task": 2, "to": "/" })).await;
    let root = t.ok(&s, "list", json!({})).await["data"]["tasks"].clone();
    assert_eq!(root.as_array().unwrap().iter().map(|x| x["title"].as_str().unwrap()).collect::<Vec<_>>(), ["报销"], "{root}");
    for args in [json!({ "task": 2, "name": "报销二" }), json!({ "task": 2, "folder": "/报销" }), json!({})] {
        assert_eq!(t.tool(&s, "copy", args.clone()).await.status, StatusCode::BAD_REQUEST, "{args}");
    }
}

#[tokio::test]
async fn tasks_copied_together_keep_the_dependencies_between_them_and_no_others() {
    let t = TestApp::new();
    let s = t.admin().await;
    // 审价 → 盖章 → 归档, waiting for one that is not copied, with one more after them.
    for (title, after) in [("报价", json!([])), ("审价", json!([1])), ("盖章", json!([2])), ("归档", json!([3])), ("付款", json!([3]))]
    {
        t.ok(&s, "add", json!({ "title": title, "folder": "/合同", "after": after })).await;
    }
    t.ok(&s, "done", json!({ "tasks": [1, 2] })).await;
    let copied = t.ok(&s, "copy", json!({ "tasks": [4, 3, 2, 3] })).await;
    let list = t.ok(&s, "list", json!({ "folder": "/合同" })).await["data"]["tasks"].clone();
    let titles = |list: &Value| list.as_array().unwrap().iter().map(|x| x["title"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert_eq!(titles(&list), ["盖章", "付款", "归档", "审价", "盖章", "归档"], "after the rest, in the order they were in");
    assert_eq!(numbers(&list)[3..], [8, 7, 6], "numbered as they were given");
    assert_eq!(list[3]["status"], "ready", "waiting for no other, open again");
    let [first, second, third] = numbers(&list)[3..].try_into().unwrap();
    let graph = t.ok(&s, "graph", json!({ "folder": "/合同" })).await["data"].clone();
    let between: Vec<(i64, i64)> = graph["edges"]
        .as_array()
        .unwrap_or_else(|| panic!("{graph}"))
        .iter()
        .map(|e| (e["before"].as_i64().unwrap(), e["after"].as_i64().unwrap()))
        .filter(|(before, after)| [first, second, third].iter().any(|n| n == before || n == after))
        .collect();
    assert_eq!(between, [(first, second), (second, third)]);
    t.ok(&s, "undo", json!({ "batch": copied["data"]["batch"] })).await;
    assert_eq!(titles(&t.ok(&s, "list", json!({ "folder": "/合同" })).await["data"]["tasks"]), ["盖章", "付款", "归档"]);

    // Into one folder, from wherever they are.
    t.ok(&s, "copy", json!({ "tasks": [2, 3], "to": "/" })).await;
    let root = t.ok(&s, "list", json!({})).await["data"]["tasks"].clone();
    assert_eq!(titles(&root), ["审价", "盖章"]);
    assert_eq!(root[1]["status"], "waiting");
}

#[tokio::test]
async fn a_repeating_task_moved_this_time_only_goes_on_from_the_day_it_was_due() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "例会", "due": "2026-12-14 09:30", "repeat": "1w", "start": "2026-12-13" })).await;
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-12-16 09:30", "this_time": true })).await;
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await;
    assert!(text(&shown).contains("2026-12-16 09:30，每周（仅修改本次，原为 2026-12-14）"), "{}", text(&shown));
    // Moved again, it keeps the day it was first due; its time only, or its repeat given as it is, it
    // stays moved.
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-12-17 09:30", "this_time": true })).await;
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-12-17 10:00" })).await;
    t.ok(&s, "edit", json!({ "task": 1, "repeat": "1w" })).await;
    let due = t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"].clone();
    assert_eq!((due["date"].as_str(), due["repeat"]["moved_from"].as_str()), (Some("2026-12-17"), Some("2026-12-14")), "{due}");
    let agenda = t.ok(&s, "agenda", json!({ "today": "2026-12-14", "days": 15 })).await;
    let dates: Vec<&str> = agenda["data"]["days"].as_array().unwrap().iter().map(|d| d["date"].as_str().unwrap()).collect();
    assert_eq!(dates, ["2026-12-17", "2026-12-21", "2026-12-28"]);

    t.ok(&s, "done", json!({ "tasks": [1], "today": "2026-12-17" })).await;
    let shown = t.ok(&s, "show", json!({ "task": 1 })).await["data"].clone();
    assert_eq!((shown["due"]["date"].as_str(), shown["start"].as_str()), (Some("2026-12-21"), Some("2026-12-20")), "{shown}");
    assert_eq!(shown["due"]["repeat"].get("moved_from"), None, "{shown}");

    // Moved for good, it goes on from the new day; skipped, one moved this time only goes on as done.
    t.ok(&s, "edit", json!({ "task": 1, "due": "2026-12-23 10:00" })).await;
    t.ok(&s, "done", json!({ "tasks": [1], "today": "2026-12-23" })).await;
    t.ok(&s, "edit", json!({ "task": 1, "due": "2027-01-01 10:00", "this_time": true })).await;
    t.ok(&s, "skip", json!({ "tasks": [1], "today": "2027-01-01" })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 1 })).await["data"]["due"]["date"], "2027-01-06");

    t.ok(&s, "add", json!({ "title": "换滤芯", "due": "2026-12-14", "repeat": "30d", "repeat_from": "done" })).await;
    t.ok(&s, "add", json!({ "title": "交房租", "due": "2026-12-14" })).await;
    for args in [
        json!({ "task": 1, "title": "周会", "this_time": true }),
        json!({ "task": 1, "due": "2027-01-08", "repeat": "2w", "this_time": true }),
        json!({ "task": 2, "due": "2026-12-16", "this_time": true }),
        json!({ "task": 3, "due": "2026-12-16", "this_time": true }),
    ] {
        let r = t.tool(&s, "edit", args.clone()).await;
        assert_eq!((r.status, r.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("this_time")), "{args}");
    }
}

#[tokio::test]
async fn a_span_is_written_in_its_due_date_and_never_holds_it_back() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "准备材料" })).await;
    t.ok(&s, "add", json!({ "title": "评审", "due": "2026-12-21 14:00-15:00", "after": [1], "remind": ["from 15m"] })).await;
    t.ok(&s, "add", json!({ "title": "出差", "due": "2026-12-01 – 2026-12-03" })).await;
    t.ok(&s, "add", json!({ "title": "夜车", "due": "2026-12-21 22:00 - 2026-12-22 02:00" })).await;
    let shown = t.ok(&s, "show", json!({ "task": 2 })).await;
    assert_eq!(shown["data"]["due"]["from"], json!({ "date": "2026-12-21", "time": "14:00", "reminders": [{ "before": 15 }] }));
    assert!(text(&shown).contains("2026-12-21 14:00–15:00") && text(&shown).contains("开始前 15 分钟"), "{}", text(&shown));
    let night = t.ok(&s, "show", json!({ "task": 4 })).await;
    assert!(text(&night).contains("2026-12-21 22:00 – 2026-12-22 02:00"), "{}", text(&night));

    // Not started yet, it can be done; the one before it is to be done by the start.
    let next = t.ok(&s, "next", json!({ "today": "2026-12-21", "time": "10:00" })).await["data"]["tasks"].clone();
    let of = |n: u64| next.as_array().unwrap().iter().find(|x| x["number"] == n).cloned().unwrap_or_else(|| panic!("{next}"));
    assert_eq!(of(4)["status"], "ready");
    assert_eq!(of(1)["due_by"], json!({ "date": "2026-12-21", "time": "14:00", "from": true, "number": 2, "title": "评审" }));
    // Those to be done today, overdue too: by the start of the span after them, its end tomorrow.
    t.ok(&s, "add", json!({ "title": "打包", "before": [4] })).await;
    let today = t.ok(&s, "next", json!({ "today": "2026-12-21", "time": "10:00", "within": 0 })).await;
    assert_eq!(numbers(&today["data"]["tasks"]), [3, 1, 5]);
    // Listed on every day it covers.
    let days = |agenda: Value| -> Vec<(String, Vec<i64>)> {
        let days = agenda["data"]["days"].as_array().unwrap().clone();
        days.iter().map(|d| (d["date"].as_str().unwrap().to_owned(), numbers(&d["tasks"]))).collect()
    };
    let day = |d: &str, n: Vec<i64>| (d.to_owned(), n);
    let december = t.ok(&s, "agenda", json!({ "today": "2026-12-01", "days": 3 })).await;
    assert_eq!(days(december), [day("2026-12-01", vec![3]), day("2026-12-02", vec![3]), day("2026-12-03", vec![3])]);
    let overnight = t.ok(&s, "agenda", json!({ "today": "2026-12-21", "days": 3 })).await;
    assert_eq!(days(overnight), [day("2026-12-21", vec![2, 4]), day("2026-12-22", vec![4])]);

    // A start alike in having a time or not, and before the due; reminders by it need it.
    for bad in ["2026-12-21 14:00 - 2026-12-22", "2026-12-21 15:00-14:00", "2026-12-21 14:00-14:00"] {
        let r = t.tool(&s, "edit", json!({ "task": 2, "due": bad })).await;
        assert_eq!((r.status, r.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("due")), "{bad}: {}", r.body);
    }
    // A time wrong at the end says so, not that it isn't a date.
    let r = t.tool(&s, "edit", json!({ "task": 2, "due": "2026-12-21 14:00 - 2026-12-22 25:00" })).await;
    assert!(r.body["message"].as_str().is_some_and(|m| m.contains("25:00") && !m.contains("YYYY-MM-DD")), "{}", r.body);
    assert_eq!(t.tool(&s, "edit", json!({ "task": 1, "remind": "from 0" })).await.status, StatusCode::BAD_REQUEST);

    // Moved and undone, the span comes back with its reminders.
    let moved = t.ok(&s, "edit", json!({ "task": 2, "due": "2026-12-22 16:00-17:00" })).await;
    t.ok(&s, "undo", json!({ "batch": moved["data"]["batch"] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 2 })).await["data"]["due"], shown["data"]["due"]);
    // Its start taken off, then due before it: undoing the first can't set the start back, nor anything else.
    let plain = t.ok(&s, "edit", json!({ "task": 2, "due": "2026-12-21 15:00" })).await;
    t.ok(&s, "edit", json!({ "task": 2, "due": "2026-12-21 12:00" })).await;
    let r = t.tool(&s, "undo", json!({ "batch": plain["data"]["batch"] })).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    let due = t.ok(&s, "show", json!({ "task": 2 })).await["data"]["due"].clone();
    assert_eq!((due["time"].as_str(), due.get("from")), (Some("12:00"), None), "{due}");
    // One set since stays, not counting from its prerequisites again.
    t.ok(&s, "add", json!({ "title": "复盘", "after": [2], "due_after": "1d" })).await;
    let counted = t.ok(&s, "edit", json!({ "task": 6, "due_after": null })).await;
    t.ok(&s, "edit", json!({ "task": 6, "due": "2026-12-23 14:00-15:00" })).await;
    t.ok(&s, "undo", json!({ "batch": counted["data"]["batch"] })).await;
    assert_eq!(t.ok(&s, "show", json!({ "task": 6 })).await["data"]["due"]["from"]["time"], "14:00");

    // Repeating, the span moves on with the due date.
    t.ok(&s, "add", json!({ "title": "周会", "due": "2026-12-21 14:00-15:00", "repeat": "1w" })).await;
    t.ok(&s, "done", json!({ "tasks": [7], "today": "2026-12-21" })).await;
    let due = t.ok(&s, "show", json!({ "task": 7 })).await["data"]["due"].clone();
    assert_eq!(
        (due["date"].as_str(), &due["from"]["date"], &due["from"]["time"]),
        (Some("2026-12-28"), &json!("2026-12-28"), &json!("14:00"))
    );
}

#[tokio::test]
async fn several_tasks_are_edited_rescheduled_or_chained_in_one_batch() {
    let t = TestApp::new();
    let s = t.admin().await;
    t.ok(&s, "add", json!({ "title": "写提纲" })).await;
    t.ok(&s, "add", json!({ "title": "评审", "due": "2026-12-28 14:00-15:00", "start": "2026-12-27", "remind": "30m" })).await;
    t.ok(&s, "add", json!({ "title": "周报", "due": "2026-12-29", "repeat": "1w", "repeat_until": "2027-01-10" })).await;
    let show = async |n: i64| t.ok(&s, "show", json!({ "task": n })).await["data"].clone();

    t.ok(&s, "edit", json!({ "tasks": [1, 2, 3], "tag": ["早上"], "starred": true })).await;
    for n in 1..=3 {
        let shown = show(n).await;
        assert_eq!((&shown["tags"], &shown["starred"]), (&json!(["早上"]), &json!(true)));
    }
    let r = t.tool(&s, "edit", json!({ "tasks": [1, 2], "due": "2026-12-30" })).await;
    assert_eq!((r.status, r.body["details"]["field"].as_str()), (StatusCode::BAD_REQUEST, Some("due")));

    let moved = t.ok(&s, "reschedule", json!({ "tasks": [1, 2, 3], "to": "2026-12-30" })).await;
    let meeting = json!({ "date": "2026-12-30", "time": "15:00", "reminders": [{ "before": 30 }], "from": { "date": "2026-12-30", "time": "14:00" } });
    assert_eq!((&show(1).await["due"], &show(2).await["due"]), (&json!({ "date": "2026-12-30" }), &meeting));
    assert_eq!(show(2).await["start"], "2026-12-29");
    // Next week's is due when it was to be.
    assert_eq!(show(3).await["due"]["repeat"]["moved_from"], "2026-12-29");
    // Past what one repeats until, none is.
    let r = t.tool(&s, "reschedule", json!({ "tasks": [1, 3], "to": "2027-01-11" })).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    assert_eq!(show(1).await["due"]["date"], "2026-12-30");
    t.ok(&s, "undo", json!({ "batch": moved["data"]["batch"] })).await;
    assert_eq!((&show(1).await["due"], &show(2).await["due"]["date"]), (&Value::Null, &json!("2026-12-28")));

    // The link there already stays the one it is.
    t.ok(&s, "dep_add", json!({ "before": 1, "after": 2 })).await;
    let chained = t.ok(&s, "dep_add", json!({ "tasks": [1, 2, 3] })).await;
    assert_eq!(chained["data"]["changes"].as_array().unwrap().len(), 1, "{chained}");
    assert_eq!(show(3).await["status"], "waiting");
    let r = t.tool(&s, "dep_add", json!({ "tasks": [1] })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST, "{}", r.body);
}

#[tokio::test]
async fn follow_ups_go_along_with_a_task_put_off_past_them() {
    let t = TestApp::new();
    let s = t.admin().await;
    let plan = json!({ "tasks": [
        { "ref": "a", "title": "写初稿", "due": "2026-12-20" },
        { "ref": "b", "title": "评审", "due": "2026-12-23 14:00-15:00", "after": ["a"] },
        { "ref": "c", "title": "投稿", "due": "2026-12-26", "after": ["b"] },
        { "title": "周报", "due": "2026-12-27", "repeat": "1w", "repeat_until": "2026-12-28", "after": ["c"] },
    ] });
    t.ok(&s, "apply", json!({ "plan": plan })).await;
    let due = async |n: i64| t.ok(&s, "show", json!({ "task": n })).await["data"]["due"].clone();

    // Alone, it is told of what it is now too late for.
    let alone = t.ok(&s, "reschedule", json!({ "tasks": [1], "to": "2026-12-24" })).await;
    assert_eq!((numbers(&alone["data"]["late"]), &alone["data"]["late"][0]["due_by"]["number"]), (vec![1], &json!(2)), "{alone}");
    assert!(text(&alone).contains("截止晚于后续 #2 评审的开始（2026-12-23 14:00）"), "{}", text(&alone));
    // One that can't go along, repeating until before then, has none go.
    let r = t.tool(&s, "reschedule", json!({ "tasks": [1], "to": "2026-12-24", "with_after": true })).await;
    assert_eq!(r.status, StatusCode::CONFLICT, "{}", r.body);
    t.ok(&s, "dep_remove", json!({ "before": 3, "after": 4 })).await;
    let along = t.ok(&s, "reschedule", json!({ "tasks": [1], "to": "2026-12-24", "with_after": true })).await;
    assert_eq!((&along["data"]["late"], due(2).await["from"]["date"].clone()), (&Value::Null, json!("2026-12-25")));
    assert_eq!((due(3).await, due(4).await["date"].clone()), (json!({ "date": "2026-12-28" }), json!("2026-12-27")));
    t.ok(&s, "undo", json!({ "batch": along["data"]["batch"] })).await;
    assert_eq!((due(1).await["date"].clone(), due(3).await["date"].clone()), (json!("2026-12-24"), json!("2026-12-26")));
}
