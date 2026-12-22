//! Which task comes before which.

use nexttodo_core::dag::find_path;
use nexttodo_core::model::{Dependency, Effect, Link, TaskId};
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::store;

use super::Cx;
use super::done::Side;
use super::places::Space;

impl Cx<'_> {
    pub(super) fn dep_add(&mut self, before: TaskId, after: TaskId) -> Result<(), ApiError> {
        if before == after {
            return Err(ApiError::invalid(tr!("事项不能依赖自己"), None));
        }
        let (b, b_owner) = self.task(before)?;
        let (a, a_owner) = self.task(after)?;
        let space = self.space(&b_owner, b.folder_id)?;
        let there = self.space(&a_owner, a.folder_id)?;
        if space.hidden != there.hidden {
            return Err(ApiError::invalid(tr!("插件 hidden 的文件夹里的事项只能和这个插件 hidden 的文件夹里的事项相连"), None));
        }
        if space != there {
            return Err(ApiError::invalid(tr!("只能连接同一处的事项：私人事项之间，或同一个共享文件夹中的事项之间"), None));
        }
        if store::load_dependency(self.c, before, after)?.is_some() {
            return Err(ApiError::conflict(tr!("该依赖已存在")));
        }
        self.create_dependency(Dependency { before, after, created_at: self.now }, &space)
    }

    pub(super) fn dep_remove(&mut self, before: TaskId, after: TaskId) -> Result<(), ApiError> {
        let (b, owner) = self.task(before)?;
        let d = store::load_dependency(self.c, before, after)?.ok_or_else(|| ApiError::not_found(tr!("该依赖不存在")))?;
        let space = self.space(&owner, b.folder_id)?;
        self.delete_dependency(d, &space)
    }

    pub(super) fn create_dependency(&mut self, d: Dependency, space: &Space) -> Result<(), ApiError> {
        let edges = store::dependency_edges(self.c, &space.owner)?;
        if let Some(path) = find_path(&edges, d.after, d.before) {
            let path: Vec<TaskId> = [d.before].into_iter().chain(path).collect();
            let titles =
                path.iter().map(|&id| Ok(format!("“{}”", self.task(id)?.0.title.as_str()))).collect::<Result<Vec<_>, ApiError>>()?;
            return Err(ApiError::cycle(path, &titles.join(" → ")));
        }
        store::insert_dependency(self.c, &space.owner, &d)?;
        self.push(Effect::Dependency(Link::Added(d)), Side::default(), space.side(), false);
        Ok(())
    }

    pub(super) fn delete_dependency(&mut self, d: Dependency, space: &Space) -> Result<(), ApiError> {
        store::delete_dependency(self.c, &d)?;
        self.push(Effect::Dependency(Link::Removed(d)), space.side(), Side::default(), false);
        Ok(())
    }
}
