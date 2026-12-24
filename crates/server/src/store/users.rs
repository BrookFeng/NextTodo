//! People, and the settings that go with their accounts.

use nexttodo_core::model::{Language, Person, Prefs};
use rusqlite::{Connection, OptionalExtension, Row, params};

/// Whether user `user` signs in with a password: a local user has none.
pub fn has_password(c: &Connection, user: &str) -> rusqlite::Result<bool> {
    c.query_row("SELECT password_hash != '' FROM users WHERE id = ?1", [user], |r| r.get(0))
}

fn person_row(r: &Row) -> rusqlite::Result<Person> {
    Ok(Person { id: r.get(0)?, username: r.get(1)?, display_name: r.get(2)? })
}

/// The people with these ids, but for those deleted since (docs/design.md#账号).
pub fn people(c: &Connection, ids: impl IntoIterator<Item = impl AsRef<str>>) -> rusqlite::Result<Vec<Person>> {
    ids.into_iter().filter_map(|id| person(c, id.as_ref()).optional().transpose()).collect()
}

pub fn person(c: &Connection, id: &str) -> rusqlite::Result<Person> {
    c.query_row("SELECT id, username, display_name FROM users WHERE id = ?1", [id], person_row)
}

/// The user's settings that go with the account.
pub fn prefs(c: &Connection, user: &str) -> rusqlite::Result<Prefs> {
    c.query_row("SELECT prefs FROM users WHERE id = ?1", [user], |r| {
        let json: String = r.get(0)?;
        serde_json::from_str(&json).map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, e.into()))
    })
}

/// What the server writes in for `user` with no request of theirs: their language, else that of the
/// device they opened last (docs/design/languages.md#用哪种).
pub fn language(c: &Connection, user: &str) -> rusqlite::Result<Language> {
    let prefs = prefs(c, user)?;
    Ok(crate::auth::language_of(prefs.language, None, prefs.system_language))
}

/// What the server writes in for all its users at once: the language of its first account, who set it up.
pub fn first_language(c: &Connection) -> rusqlite::Result<Language> {
    let first: String = c.query_row("SELECT id FROM users ORDER BY created_at, id LIMIT 1", [], |r| r.get(0))?;
    language(c, &first)
}

pub fn set_prefs(c: &Connection, user: &str, prefs: &Prefs) -> rusqlite::Result<()> {
    c.execute("UPDATE users SET prefs = ?2 WHERE id = ?1", params![user, serde_json::to_string(prefs).expect("plain data")])?;
    Ok(())
}

/// Someone by the username they sign in with, whatever its case.
pub fn person_named(c: &Connection, username: &str) -> rusqlite::Result<Option<Person>> {
    c.query_row("SELECT id, username, display_name FROM users WHERE username = ?1", [username.trim()], person_row).optional()
}

/// Who else has `user` among the people of their snapshot: those sharing a folder with `user`, and
/// those who see a task `user` made or last changed.
pub fn known_by(c: &Connection, user: &str) -> rusqlite::Result<Vec<String>> {
    c.prepare_cached(
        "WITH RECURSIVE s(id, owner) AS (SELECT m.folder_id, f.owner_id FROM members m JOIN folders f ON f.id = m.folder_id
             WHERE f.owner_id = ?1 OR m.user_id = ?1),
         made(owner, folder) AS (SELECT owner_id, folder_id FROM tasks WHERE created_by = ?1 OR updated_by = ?1),
         up(id) AS (SELECT folder FROM made WHERE folder IS NOT NULL
             UNION SELECT f.parent_id FROM folders f JOIN up ON f.id = up.id WHERE f.parent_id IS NOT NULL)
         SELECT owner FROM s UNION SELECT m.user_id FROM members m JOIN s ON m.folder_id = s.id
         UNION SELECT owner FROM made UNION SELECT m.user_id FROM members m JOIN up ON m.folder_id = up.id
         EXCEPT SELECT ?1",
    )?
    .query_map([user], |r| r.get(0))?
    .collect()
}
