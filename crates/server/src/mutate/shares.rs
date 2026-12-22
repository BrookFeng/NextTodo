//! Who a folder is shared with.

use nexttodo_core::model::{Change, Effect, Folder, FolderId, Person, Role, Share, Show};
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::store;

use super::Cx;
use super::done::Side;
use super::places::Space;

impl Cx<'_> {
    pub(super) fn share_add(&mut self, folder_id: FolderId, username: &str, role: Option<Role>) -> Result<(), ApiError> {
        let (f, owner) = self.folder(folder_id)?;
        if owner != self.user {
            return Err(ApiError::forbidden(tr!("仅共享人可添加成员")));
        }
        let person = store::person_named(self.c, username)?
            .ok_or_else(|| ApiError::not_found(tr!("用户“{{username}}”不存在", username = username.trim())))?;
        if person.id == owner {
            return Err(ApiError::invalid(tr!("不能共享给自己"), Some("username".into())));
        }
        let id = person.id.clone();
        self.add_member(&f, &owner, person)?;
        match role {
            Some(Role::View) => self.set_role(&f, &owner, &id, Role::View),
            Some(Role::Edit) | None => Ok(()),
        }
    }

    pub(super) fn share_remove(&mut self, folder_id: FolderId, user_id: &str) -> Result<(), ApiError> {
        let (f, owner) = self.seen_folder(folder_id)?;
        if self.user != owner && self.user != user_id {
            return Err(ApiError::forbidden(tr!("仅共享人可移除成员")));
        }
        self.remove_member(&f, &owner, user_id)
    }

    pub(super) fn share_role(&mut self, folder_id: FolderId, user_id: &str, role: Role) -> Result<(), ApiError> {
        let (f, owner) = self.folder(folder_id)?;
        if owner != self.user {
            return Err(ApiError::forbidden(tr!("仅共享人可修改成员的权限")));
        }
        self.set_role(&f, &owner, user_id, role)
    }

    /// Shares folder `f` of `owner`'s with `person`. The first time, its tasks lose their
    /// dependencies on those outside it, as only what is in it is shared.
    pub(super) fn add_member(&mut self, f: &Folder, owner: &str, person: Person) -> Result<(), ApiError> {
        let space = self.space(owner, Some(f.id))?;
        // Members would find it nowhere either (docs/design/plugins/folders.md).
        if self.area(f.id)?.is_some_and(|a| !a.shows(Show::Tree)) {
            return Err(ApiError::invalid(tr!("插件隐藏或不在文件夹树里显示的文件夹不能共享"), None));
        }
        if space.root.is_some_and(|r| r != f.id) {
            return Err(ApiError::invalid(tr!("共享的文件夹中的文件夹不能再共享"), None));
        }
        if !space.shared() && !store::shared_within(self.c, f.id)?.is_empty() {
            return Err(ApiError::invalid(tr!("“{{name}}”中已有共享的文件夹，不能再共享", name = f.name.as_str()), None));
        }
        if space.members.contains(&person.id) {
            return Err(ApiError::conflict(tr!("{{name}} 已是成员", name = person.display_name)));
        }
        if !space.shared() {
            if store::shared_name_taken(self.c, owner, f.name.as_str(), f.id)? {
                return Err(ApiError::conflict(tr!("已共享过名为“{{name}}”的文件夹，请先改名", name = f.name.as_str())));
            }
            self.cut_off(f.id, &space)?;
        }
        store::insert_member(self.c, f.id, &person.id)?;
        self.roots.borrow_mut().clear();
        let mut members = space.members.clone();
        members.push(person.id.clone());
        members.sort();
        let before = space.share(f.id);
        let after = Share { members, ..before.clone() };
        let side = share_side(&after);
        self.done.resync.push(person.id.clone());
        self.push(Effect::Person(Change::Created(person)), Side::default(), side.clone(), false);
        let change = if space.shared() { Change::Updated { before, after } } else { Change::Created(after) };
        self.push(Effect::Share(change), space.side(), side, false);
        Ok(())
    }

    /// The space of folder `f`, shared by `owner`, with `user` in it.
    fn with_member(&self, f: &Folder, owner: &str, user: &str) -> Result<Space, ApiError> {
        // Not `space`: one who can only view it can leave it.
        let space = self.place(owner, Some(f.id))?;
        if space.root != Some(f.id) || !space.members.iter().any(|m| m == user) {
            return Err(ApiError::not_found(tr!("不是该文件夹的成员")));
        }
        Ok(space)
    }

    /// Takes `user` of folder `f`, which `space` it is, off the tasks they were to do, everyone off them
    /// when `everyone`, and their AI jobs out of it.
    fn step_out(&mut self, f: &Folder, space: &Space, user: &str, everyone: bool) -> Result<(), ApiError> {
        for t in store::subtree_tasks(self.c, f.id)? {
            let mut after = t.clone();
            after.assignees.retain(|u| !everyone && u != user);
            if after != t {
                store::update_task(self.c, &space.owner, &after)?;
                self.push(Effect::Task(Change::Updated { before: Box::new(t), after: Box::new(after) }), space.side(), space.side(), false);
            }
        }
        for (j, by) in store::subtree_jobs(self.c, f.id)? {
            if by == user {
                self.drop_job(j, &by)?;
            }
        }
        Ok(())
    }

    /// Lets `user` change what is in folder `f`, shared by `owner`, or only view it, then off the tasks
    /// they were to do and their AI jobs out of it, as when they leave.
    pub(super) fn set_role(&mut self, f: &Folder, owner: &str, user: &str, role: Role) -> Result<(), ApiError> {
        let space = self.with_member(f, owner, user)?;
        let before = space.share(f.id);
        let mut after = before.clone();
        after.viewers.retain(|v| v != user);
        if role == Role::View {
            after.viewers.push(user.to_owned());
            after.viewers.sort();
            self.step_out(f, &space, user, false)?;
        }
        if after != before {
            store::set_role(self.c, f.id, user, role)?;
            self.push(Effect::Share(Change::Updated { before, after }), space.side(), space.side(), false);
        }
        Ok(())
    }

    /// Takes `user` off folder `f`, shared by `owner`: off the tasks they were to do, and their AI
    /// jobs out of it. Once nobody is left, it is no longer shared, and nobody is assigned anything.
    pub(super) fn remove_member(&mut self, f: &Folder, owner: &str, user: &str) -> Result<(), ApiError> {
        let space = self.with_member(f, owner, user)?;
        let last = space.members.len() == 1;
        self.step_out(f, &space, user, last)?;
        store::delete_member(self.c, f.id, user)?;
        self.roots.borrow_mut().clear();
        let before = space.share(f.id);
        let after = Share {
            members: before.members.iter().filter(|m| *m != user).cloned().collect(),
            viewers: before.viewers.iter().filter(|m| *m != user).cloned().collect(),
            ..before.clone()
        };
        self.done.resync.push(user.to_owned());
        let change = if last { Change::Deleted(before) } else { Change::Updated { before, after: after.clone() } };
        self.push(Effect::Share(change), space.side(), share_side(&after), false);
        Ok(())
    }
}

/// Who sees a share: its owner and members.
pub(super) fn share_side(s: &Share) -> Side {
    Side::of(std::iter::once(&s.owner).chain(&s.members).cloned().collect())
}
