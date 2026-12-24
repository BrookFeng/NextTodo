//! What a task due on another day comes to be, as `fixtures/reschedule.json` has it: the web app does the same.

use nexttodo_core::board::{Board, Now, Snapshot};
use nexttodo_core::model::Date;
use nexttodo_core::reschedule::{put_off, rescheduled};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Case {
    name: String,
    task: Value,
    date: String,
    expect: Option<Value>,
}

const ME: &str = "019a4b2c-0000-7000-8000-0000000000ee";

fn task(id: &str) -> Value {
    json!({ "id": id, "number": 1, "folder_id": null, "title": "交报告", "description": "", "done_at": null, "dropped": false,
        "start": null, "due": null, "sort_key": "a1", "created_at": 0, "updated_at": 0, "assignees": [], "created_by": ME, "updated_by": ME,
        "created_via": null, "updated_via": null })
}

#[test]
fn a_task_moved_to_another_day() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/reschedule.json")).unwrap();
    for c in cases {
        let mut task = task("019a4b2c-0000-7000-8000-000000000001");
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

#[derive(Deserialize)]
struct Off {
    name: String,
    tasks: Vec<Value>,
    links: Vec<(usize, usize)>,
    expect: Option<Value>,
}

#[test]
fn the_tasks_after_one_put_off_with_it() {
    let id = |n: usize| format!("019a4b2c-0000-7000-8000-{n:012}");
    let cases: Vec<Off> = serde_json::from_str(include_str!("../../../fixtures/put-off.json")).unwrap();
    for c in cases {
        let tasks = c.tasks.iter().enumerate().map(|(i, given)| {
            let mut task = task(&id(i + 1));
            task.as_object_mut().unwrap().extend(given.as_object().unwrap().clone());
            serde_json::from_value(task).unwrap()
        });
        let links = c.links.iter().map(|(before, after)| json!({ "before": id(*before), "after": id(*after), "created_at": 0 }));
        let snap = Snapshot {
            tasks: tasks.collect(),
            dependencies: links.map(|l| serde_json::from_value(l).unwrap()).collect(),
            ..Snapshot::default()
        };
        let b = Board::new(&snap, Now::utc(1_797_120_000_000), ME);
        let first = &snap.tasks[0];
        let off = first.due.as_ref().map(|due| put_off(&b, &[(first, due)])).unwrap_or_default();
        let days = |to: &Value| {
            let date = |v: &Value| Date::try_from(v["due"]["date"].as_str().unwrap().to_owned()).unwrap();
            let n: usize = to["id"].as_str().unwrap()[24..].parse().unwrap();
            date(to).days_after(&date(&c.tasks[n - 1]))
        };
        let moved: Vec<Value> = off.moved.iter().map(|op| serde_json::to_value(op).unwrap()).collect();
        let got = moved.first().map(|one| {
            let to = moved.iter().map(|op| {
                let mut op = op.clone();
                let n = op.as_object_mut().unwrap().remove("id").unwrap().as_str().unwrap()[24..].trim_start_matches('0').to_owned();
                (n, op)
            });
            json!({ "days": days(one), "late": off.late.len(), "moved": to.collect::<serde_json::Map<_, _>>() })
        });
        assert_eq!(got, c.expect, "{}", c.name);
    }
}
