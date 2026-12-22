//! The user's devices and the names of their sessions.

use nexttodo_core::model::{Device, DeviceId, DeviceName};
use rusqlite::{Connection, OptionalExtension, params};

use super::all;
use super::columns::{columns, names, put, row};

columns!(Device { id, name, app, kind, pin, alias, note, locked, request: json });

pub fn devices(c: &Connection, owner: &str) -> rusqlite::Result<Vec<Device>> {
    all(c, &format!("SELECT {} FROM devices WHERE owner_id = ?1 ORDER BY id", names::<Device>()), [owner], row)
}

pub fn load_device(c: &Connection, owner: &str, id: DeviceId) -> rusqlite::Result<Option<Device>> {
    c.query_row(&format!("SELECT {} FROM devices WHERE id = ?1 AND owner_id = ?2", names::<Device>()), params![id, owner], row).optional()
}

pub fn device_id_taken(c: &Connection, id: DeviceId) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM devices WHERE id = ?1)", [id], |r| r.get(0))
}

pub fn put_device(c: &Connection, owner: &str, d: &Device) -> rusqlite::Result<()> {
    put(c, "devices", "id", owner, d)
}

/// Notes that device `id` is registered through `token`, when that is a session: the name given it
/// goes to the device. Kept on this computer only, as its sessions are, not in a drive.
pub fn link_device(c: &Connection, id: DeviceId, token: &str) -> rusqlite::Result<()> {
    c.execute(
        "UPDATE devices SET session_id = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM tokens WHERE id = ?2 AND kind = 'session')",
        params![id, token],
    )?;
    Ok(())
}

/// The session device `id` was registered through, if any is.
pub fn device_session(c: &Connection, id: DeviceId) -> rusqlite::Result<Option<String>> {
    Ok(c.query_row("SELECT session_id FROM devices WHERE id = ?1", [id], |r| r.get(0)).optional()?.flatten())
}

/// The devices registered through session `session`.
pub fn session_devices(c: &Connection, session: &str) -> rusqlite::Result<Vec<Device>> {
    all(c, &format!("SELECT {} FROM devices WHERE session_id = ?1 ORDER BY id", names::<Device>()), [session], row)
}

/// What the user named session `id`, if it is one.
pub fn session_name(c: &Connection, id: &str) -> rusqlite::Result<Option<DeviceName>> {
    Ok(c.query_row("SELECT renamed FROM tokens WHERE id = ?1 AND kind = 'session'", [id], |r| r.get(0)).optional()?.flatten())
}

/// Names session `id` as `name`, or as its device again with none; what it was named before.
pub fn rename_session(c: &Connection, id: &str, name: Option<&DeviceName>) -> rusqlite::Result<Option<DeviceName>> {
    let was = session_name(c, id)?;
    c.execute("UPDATE tokens SET renamed = ?2 WHERE id = ?1", params![id, name])?;
    Ok(was)
}

pub fn delete_device(c: &Connection, id: DeviceId) -> rusqlite::Result<()> {
    c.execute("DELETE FROM devices WHERE id = ?1", [id])?;
    Ok(())
}
