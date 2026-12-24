//! The user's devices.

use nexttodo_core::model::{Change, Device, DeviceApp, DeviceId, DeviceKind, DeviceName, DeviceNote, Effect, LockRequest};
use nexttodo_core::ops::DeviceSet;
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::store;

use super::Cx;
use super::done::Side;

impl Cx<'_> {
    pub(super) fn device_set(&mut self, op: &DeviceSet) -> Result<(), ApiError> {
        let DeviceSet { id, name, app, kind, desktop, pin, locked, answered } = op;
        let before = self.device(*id)?;
        let request = before.as_ref().and_then(|d| d.request.clone()).filter(|r| Some(r.at) != *answered);
        // As named by the user, which the device does not know: as the session it registers through
        // is named, kept while that is the session it was registered through.
        let alias = match &before {
            Some(d) if store::device_session(self.c, *id)?.as_deref() == Some(self.token) => d.alias.clone(),
            _ => store::session_name(self.c, self.token)?,
        };
        let note = before.as_ref().and_then(|d| d.note.clone());
        self.set_device(
            before,
            Device {
                id: *id,
                name: name.clone(),
                app: DeviceApp::said(*app, *desktop),
                kind: DeviceKind::said(*kind),
                pin: *pin,
                alias,
                note,
                locked: *locked,
                request,
            },
        )?;
        Ok(store::link_device(self.c, *id, self.token)?)
    }

    pub(super) fn device_alias(&mut self, id: DeviceId, alias: Option<&DeviceName>) -> Result<(), ApiError> {
        let before = self.device(id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表中")))?;
        // Named the same in the devices signed in, as the session it registered through.
        if let Some(session) = store::device_session(self.c, id)? {
            store::rename_session(self.c, &session, alias)?;
        }
        self.set_device(Some(before.clone()), Device { alias: alias.cloned(), ..before })
    }

    pub(super) fn device_note(&mut self, id: DeviceId, note: Option<&DeviceNote>) -> Result<(), ApiError> {
        let before = self.device(id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表中")))?;
        self.set_device(Some(before.clone()), Device { note: note.cloned(), ..before })
    }

    pub(super) fn device_request(&mut self, id: DeviceId, lock: bool, by: &DeviceName, at: i64) -> Result<(), ApiError> {
        let before = self.device(id)?.ok_or_else(|| ApiError::not_found(tr!("这台设备已不在列表中")))?;
        if !before.app.locks() {
            return Err(ApiError::invalid(tr!("仅可远程锁定网页和桌面 App"), None));
        }
        if lock && !before.pin && !store::has_password(self.c, self.user)? {
            return Err(ApiError::invalid(tr!("这台设备未开启隐私锁，账号也未设密码，锁定后只能远程解锁"), None));
        }
        let request = LockRequest { lock, by: by.clone(), at };
        self.set_device(Some(before.clone()), Device { request: Some(request), ..before })
    }

    pub(super) fn device_remove(&mut self, id: DeviceId) -> Result<(), ApiError> {
        match self.device(id)? {
            Some(d) => self.delete_device(d),
            None => Ok(()),
        }
    }

    /// The user's device `id`, none when it is not on their list.
    pub(super) fn device(&self, id: DeviceId) -> Result<Option<Device>, ApiError> {
        match store::load_device(self.c, self.user, id)? {
            None if store::device_id_taken(self.c, id)? => Err(ApiError::conflict(tr!("设备 ID 已存在"))),
            d => Ok(d),
        }
    }

    pub(super) fn set_device(&mut self, before: Option<Device>, after: Device) -> Result<(), ApiError> {
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_device(self.c, self.user, &after)?;
        let me = Side::of(vec![self.user.to_owned()]);
        let (change, was) = match before {
            Some(before) => (Change::Updated { before, after }, me.clone()),
            None => (Change::Created(after), Side::default()),
        };
        self.push(Effect::Device(change), was, me, false);
        Ok(())
    }

    pub(super) fn delete_device(&mut self, d: Device) -> Result<(), ApiError> {
        store::delete_device(self.c, d.id)?;
        self.push(Effect::Device(Change::Deleted(d)), Side::of(vec![self.user.to_owned()]), Side::default(), false);
        Ok(())
    }
}
