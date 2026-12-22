//! What a search finds as `fixtures/search.json` has it; the web app checks the same.

use nexttodo_core::model::{Attachment, Task};
use nexttodo_core::search::Query;
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

#[derive(Deserialize)]
struct Case {
    name: String,
    query: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    files: Vec<String>,
    found: bool,
    #[serde(default)]
    names: Vec<String>,
}

#[test]
fn searches_find_what_the_fixtures_say() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../../fixtures/search.json")).unwrap();
    for c in cases {
        let task: Task = serde_json::from_value(json!({
            "id": Uuid::now_v7(), "number": 1, "title": c.title, "description": c.description, "tags": c.tags, "sort_key": "a0",
            "assignees": [], "created_at": 0, "updated_at": 0, "created_by": "me", "updated_by": "me",
        }))
        .unwrap();
        let files: Vec<Attachment> = c.files.iter().map(|name| attachment(&task, name)).collect();
        let query = Query::new(&c.query);
        assert_eq!(query.finds(&task, &files.iter().collect::<Vec<_>>()), c.found, "{}", c.name);
        let names: Vec<&str> = files.iter().filter(|a| query.names(a)).map(|a| a.name.as_str()).collect();
        assert_eq!(names, c.names, "{}", c.name);
    }
}

fn attachment(t: &Task, name: &str) -> Attachment {
    serde_json::from_value(json!({
        "id": Uuid::now_v7(), "task_id": t.id, "name": name, "type": "text/plain", "size": 1, "created_at": 0,
    }))
    .unwrap()
}
