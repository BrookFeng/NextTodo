//! What a user has for themselves alone, seen by no one else (store/own.rs).

use nexttodo_core::model::{Change, Effect};

use crate::error::ApiError;
use crate::store::{self, OnTask, Own};

use super::Cx;
use super::done::Side;

impl Cx<'_> {
    /// Puts `after` in place of `before`, the user's alone.
    pub(super) fn put_own<T: Own>(&mut self, before: Option<T>, after: T) -> Result<(), ApiError> {
        let after = after.kept();
        if before.as_ref() == Some(&after) {
            return Ok(());
        }
        store::put_own(self.c, self.user, &after)?;
        self.push_own(T::EFFECT, before, after);
        Ok(())
    }

    pub(super) fn delete_own<T: Own>(&mut self, t: T) -> Result<(), ApiError> {
        store::delete_own(self.c, self.user, &t)?;
        self.push(T::EFFECT(Change::Deleted(t)), Side::of(vec![self.user.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// Notes `after` taking the place of `before`, the user's and seen by them alone.
    pub(super) fn push_own<T: Clone>(&mut self, effect: fn(Change<T>) -> Effect, before: Option<T>, after: T) {
        let me = Side::of(vec![self.user.to_owned()]);
        let (change, was) = match before {
            Some(before) => (Change::Updated { before, after }, me.clone()),
            None => (Change::Created(after), Side::default()),
        };
        self.push(effect(change), was, me, false);
    }

    /// Takes what each user has of `T` on the tasks that go from `from` to `to` along with them: to the user if
    /// they see it now, from them if they don't.
    pub(super) fn carry_own<T: OnTask>(&mut self, own: Vec<(String, T)>, from: &Side, to: &Side) {
        for (owner, t) in own {
            self.push(T::EFFECT(Change::Updated { before: t.clone(), after: t }), from.only(&owner), to.only(&owner), true);
        }
    }

    /// Records what each user had of `T` on tasks `side` sees as gone with them.
    pub(super) fn own_gone<T: OnTask>(&mut self, own: Vec<(String, T)>, side: &Side) {
        for (owner, t) in own {
            self.push(T::EFFECT(Change::Deleted(t)), side.only(&owner), Side::default(), false);
        }
    }
}
