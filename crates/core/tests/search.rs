//! What a search finds as `fixtures/search.json` has it; the web app checks the same.

use nexttodo_core::model::{Attachment, Folder, Task};
use nexttodo_core::search::Query;
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

#[derive(Deserialize)]
struct Cases {
    tasks: Vec<TaskCase>,
    folders: Vec<FolderCase>,
    numbers: Vec<NumberCase>,
}

#[derive(Deserialize)]
struct TaskCase {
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

#[derive(Deserialize)]
struct FolderCase {
    name: String,
    query: String,
    folder: String,
    #[serde(default)]
    description: String,
    found: bool,
}

#[derive(Deserialize)]
struct NumberCase {
    name: String,
    query: String,
    label: String,
    rank: Option<u8>,
}

#[test]
fn searches_find_what_the_fixtures_say() {
    let cases: Cases = serde_json::from_str(include_str!("../../../fixtures/search.json")).unwrap();
    for c in cases.tasks {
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
    for c in cases.numbers {
        assert_eq!(Query::new(&c.query).numbers(&c.label), c.rank, "{}", c.name);
    }
    for c in cases.folders {
        let folder: Folder = serde_json::from_value(json!({
            "id": Uuid::now_v7(), "name": c.folder, "description": c.description, "sort_key": "a0", "created_at": 0, "updated_at": 0,
        }))
        .unwrap();
        assert_eq!(Query::new(&c.query).folders(std::iter::once(&folder)).len(), usize::from(c.found), "{}", c.name);
    }
}

fn attachment(t: &Task, name: &str) -> Attachment {
    serde_json::from_value(json!({
        "id": Uuid::now_v7(), "task_id": t.id, "name": name, "type": "text/plain", "size": 1, "created_at": 0,
    }))
    .unwrap()
}
