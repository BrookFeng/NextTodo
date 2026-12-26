//! Reading and writing entities. Lookups by id find whatever has it; who can see it is for the caller
//! to decide, by its owner and the folder it is in (docs/design/sharing.md). Lists are those of a user.

mod columns;
mod devices;
mod due;
mod files;
mod folders;
mod jobs;
mod own;
mod plugins;
mod tasks;
mod users;

use nexttodo_core::board::Snapshot;
use nexttodo_core::model::{AiJob, Folder, FolderId, Share, Task};
use rusqlite::{Connection, Params, Row};

use columns::{Columns, names, row};
pub use devices::*;
pub use files::*;
pub use folders::*;
pub use jobs::*;
pub use own::*;
pub use plugins::*;
pub use tasks::*;
pub use users::*;

/// Folder ids in the subtree rooted at `?1`, including the root.
const SUBTREE: &str = "WITH RECURSIVE sub(id, depth) AS (
    SELECT ?1, 0 UNION ALL SELECT f.id, sub.depth + 1 FROM folders f JOIN sub ON f.parent_id = sub.id)";

/// The folders shared with user `?1` and everything in them.
const SHARED: &str = "WITH RECURSIVE shared(id) AS (
    SELECT folder_id FROM members WHERE user_id = ?1 UNION ALL SELECT f.id FROM folders f JOIN shared ON f.parent_id = shared.id)";

fn all<T>(c: &Connection, sql: &str, p: impl Params, f: fn(&Row) -> rusqlite::Result<T>) -> rusqlite::Result<Vec<T>> {
    c.prepare_cached(sql)?.query_map(p, f)?.collect()
}

/// All a user can see, in id order: their own data, and the folders shared with them, which there
/// have no parent.
/// What the user and their agents see: the snapshot without plugins' hidden folders
/// (docs/design/plugins/folders.md). The devices get all of it, for the plugins.
pub fn shown(c: &Connection, user: &str) -> rusqlite::Result<Snapshot> {
    Ok(snapshot(c, user)?.shown())
}

pub fn snapshot(c: &Connection, user: &str) -> rusqlite::Result<Snapshot> {
    let shares: Vec<(FolderId, String)> = c
        .prepare_cached(
            "SELECT DISTINCT m.folder_id, f.owner_id FROM members m JOIN folders f ON f.id = m.folder_id
             WHERE f.owner_id = ?1 OR m.folder_id IN (SELECT folder_id FROM members WHERE user_id = ?1) ORDER BY m.folder_id",
        )?
        .query_map([user], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let shares = shares
        .into_iter()
        .map(|(folder_id, owner)| Ok(Share { members: members(c, folder_id)?, viewers: viewers(c, folder_id)?, folder_id, owner }))
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let visible = "owner_id = ?1 OR folder_id IN shared";
    let tasks: Vec<Task> = all(c, &format!("{SHARED} SELECT {} FROM tasks WHERE {visible} ORDER BY id", task_columns()), [user], task_row)?;
    let mut ids: Vec<&str> = shares
        .iter()
        .flat_map(|s| std::iter::once(&s.owner).chain(&s.members))
        .chain(tasks.iter().flat_map(|t| [&t.created_by, &t.updated_by]))
        .map(String::as_str)
        .collect();
    ids.push(user);
    ids.sort();
    ids.dedup();
    let people = people(c, ids)?;
    // One shared with the user is at the top.
    let top = "CASE WHEN id IN (SELECT folder_id FROM members WHERE user_id = ?1) THEN NULL ELSE parent_id END";
    let columns = Folder::names().into_iter().map(|n| if n == "parent_id" { top } else { n }).collect::<Vec<_>>().join(", ");
    let mut folders: Vec<Folder> =
        all(c, &format!("{SHARED} SELECT {columns} FROM folders WHERE owner_id = ?1 OR id IN shared ORDER BY id"), [user], row)?;
    // Shared from within a plugin's fenced folder or an archived one, it is as that one (docs/api.md#共享).
    for f in folders.iter_mut().filter(|f| shares.iter().any(|s| s.folder_id == f.id && s.owner != user)) {
        if f.plugin.is_none() {
            f.plugin = plugin_area(c, f.id)?;
        }
        if f.archived_at.is_none() {
            f.archived_at = archived_around(c, f.id)?;
        }
    }
    Ok(Snapshot {
        folders,
        tasks,
        dependencies: all(
            c,
            &format!(
                "{SHARED} SELECT before_id, after_id, created_at FROM dependencies
                 WHERE before_id IN (SELECT id FROM tasks WHERE {visible}) ORDER BY before_id, after_id"
            ),
            [user],
            dep_row,
        )?,
        completions: all(
            c,
            &format!(
                "{SHARED} SELECT task_id, due_date, done_on, again, deleted FROM completions
                 WHERE task_id IN (SELECT id FROM tasks WHERE {visible}) ORDER BY task_id, due_date, again"
            ),
            [user],
            completion_row,
        )?,
        attachments: all(
            c,
            &format!(
                "{SHARED} {ATTACHMENTS}
                 WHERE a.task_id IN (SELECT id FROM tasks WHERE {visible}) OR a.job_id IN (SELECT id FROM ai_jobs WHERE owner_id = ?1)
                 ORDER BY a.id"
            ),
            [user],
            attachment_row,
        )?,
        ai_jobs: all(c, &format!("SELECT {} FROM ai_jobs WHERE owner_id = ?1 ORDER BY id", names::<AiJob>()), [user], row)?,
        shares,
        people,
        prefs: prefs(c, user)?,
        devices: devices(c, user)?,
        plugins: plugins(c, user)?,
        plugin_data: owned(c, user)?,
        plugin_badges: owned_on_seen(c, user)?,
        plugin_marks: owned(c, user)?,
        plugin_cards: owned(c, user)?,
        reminder_handles: owned_on_seen(c, user)?,
        next_order: owned_on_seen(c, user)?,
    })
}

/// The latest mutation sequence number: every change a user is to see up to it has been sent to them,
/// or will download with their data.
pub fn latest_seq(c: &Connection, user: &str) -> rusqlite::Result<i64> {
    c.query_row("SELECT max(pruned_seq, coalesce((SELECT max(seq) FROM mutations), 0)) FROM users WHERE id = ?1", [user], |r| r.get(0))
}
