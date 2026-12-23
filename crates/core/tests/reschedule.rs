//! What a task due on another day comes to be, as `fixtures/reschedule.json` has it: the web app does the same.

use nexttodo_core::board::{Board, Now, Snapshot};
use nexttodo_core::reschedule::rescheduled;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Case {
    name: String,
    task: Value,
    date: String,
    expect: Option<Value>,
}

#[test]
fn a_task_moved_to_another_day() {
    const ME: &str = "019a4b2c-0000-7000-8000-0000000000ee";
    const ID: &str = "019a4b2c-0000-7000-8000-000000000001";
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/reschedule.json")).unwrap();
    for c in cases {
        let mut task = json!({ "id": ID, "number": 1, "folder_id": null, "title": "交报告", "description": "", "done_at": null, "dropped": false,
            "start": null, "due": null, "sort_key": "a1", "created_at": 0, "updated_at": 0, "assignees": [], "created_by": ME, "updated_by": ME,
            "created_via": null, "updated_via": null });
        task.as_object_mut().unwrap().extend(c.task.as_object().unwrap().clone());
        let prefs = json!({ "reminders": { "timed": [{ "before": 30 }], "dated": [{ "days": 1, "time": "20:00" }] } });
        let snap = Snapshot {
            tasks: vec![serde_json::from_value(task).unwrap()],
            prefs: serde_json::from_value(prefs).unwrap(),
            ..Snapshot::default()
        };
        let b = Board::new(&snap, Now::utc(0), ME);
        let op = rescheduled(&b, &snap.tasks[0], &c.date.try_into().unwrap()).map(|op| {
            let mut op = serde_json::to_value(op).unwrap();
            op.as_object_mut().unwrap().remove("id");
            op
        });
        assert_eq!(op, c.expect, "{}", c.name);
    }
}
