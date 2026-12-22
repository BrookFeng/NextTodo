//! Folders made, described, renamed, styled and shared.

use std::collections::HashMap;

use nexttodo_core::model::{FileName, Name, Role, SortBy};
use nexttodo_core::ops::{FolderCreate, FolderUpdate, Op, PrefsSet};
use nexttodo_core::tr;

use super::plan::Folders;
use super::{Write, WriteCx, folder_id, people};
use crate::error::ApiError;
use crate::tools::args::{DescribeArgs, MkdirArgs, RenameArgs, ShareArgs, SortArgs, StyleArgs, UnshareArgs};
use crate::tools::find_folder;

pub fn mkdir(w: &WriteCx, a: MkdirArgs) -> Result<Write, ApiError> {
    let b = w.board;
    let mut ops = Vec::new();
    let (_, path) = Folders { board: b, made: HashMap::new() }.ensure(&mut ops, &a.path)?;
    if ops.is_empty() {
        return Err(ApiError::conflict(tr!("文件夹 {{path}} 已存在", path = path)));
    }
    // The last made is the folder at the end of the path.
    if let Some(Op::FolderCreate(FolderCreate { description, .. })) = ops.last_mut() {
        *description = a.description;
    }
    Ok(ops.into())
}

pub fn describe(w: &WriteCx, a: DescribeArgs) -> Result<Write, ApiError> {
    let id = folder_id(w.board, &a.folder, || tr!("根目录无描述"))?;
    Ok(vec![Op::FolderUpdate(FolderUpdate { description: Some(a.description), ..FolderUpdate::of(id) })].into())
}

pub fn rename(w: &WriteCx, a: RenameArgs) -> Result<Write, ApiError> {
    let invalid = |m: String| ApiError::invalid(m, Some("name".into()));
    let op = match (a.folder, a.attachment) {
        (Some(folder), None) => match find_folder(w.board, &folder)? {
            Some(id) => Op::FolderUpdate(FolderUpdate { name: Some(Name::try_from(a.name).map_err(invalid)?), ..FolderUpdate::of(id) }),
            // Only the name the interface shows (docs/ui.md#文件夹的颜色和图标); none is its own again.
            None => Op::PrefsSet(Box::new(PrefsSet {
                root_name: Some((!a.name.trim().is_empty()).then(|| Name::try_from(a.name)).transpose().map_err(invalid)?),
                ..PrefsSet::default()
            })),
        },
        (None, Some(id)) => {
            Op::AttachmentUpdate { id, name: Some(FileName::try_from(a.name).map_err(invalid)?), task_id: None, job_id: None }
        }
        _ => return Err(ApiError::invalid(tr!("folder 和 attachment 须且只能指定一个"), None)),
    };
    Ok(vec![op].into())
}

pub fn style(w: &WriteCx, a: StyleArgs) -> Result<Write, ApiError> {
    if a.color.is_none() && a.icon.is_none() {
        return Err(ApiError::invalid(tr!("color 和 icon 至少指定一个"), None));
    }
    let op = match find_folder(w.board, &a.folder)? {
        Some(id) => Op::FolderUpdate(FolderUpdate { color: a.color, icon: a.icon, ..FolderUpdate::of(id) }),
        // The root's go with the account's settings, its colour on its icon alone (docs/ui.md#文件夹的颜色和图标).
        None => Op::PrefsSet(Box::new(PrefsSet { root_color: a.color, root_icon: a.icon, ..PrefsSet::default() })),
    };
    Ok(vec![op].into())
}

/// Sets how a folder lists its tasks (docs/design.md#排序); the root's goes with the account's settings.
pub fn sort(w: &WriteCx, a: SortArgs) -> Result<Write, ApiError> {
    let by: Option<SortBy> = a.by.into();
    let op = match find_folder(w.board, &a.folder)? {
        Some(id) => Op::FolderUpdate(FolderUpdate { sort_by: Some(by), ..FolderUpdate::of(id) }),
        None => Op::PrefsSet(Box::new(PrefsSet { root_sort_by: Some(by), ..PrefsSet::default() })),
    };
    Ok(vec![op].into())
}

pub fn share(w: &WriteCx, a: ShareArgs) -> Result<Write, ApiError> {
    let folder_id = folder_id(w.board, &a.folder, || tr!("根目录不能共享"))?;
    if a.users.is_empty() {
        return Err(ApiError::invalid(tr!("至少需要指定一个用户"), Some("users".into())));
    }
    let b = w.board;
    let role = if a.view { Role::View } else { Role::Edit };
    let share = b.share(Some(folder_id)).filter(|s| s.folder_id == folder_id);
    // Those already in it get the role given; new ones come in with it.
    let member = |username: &str| share.and_then(|s| s.members.iter().find(|m| b.person(m).is_some_and(|p| p.username == username)));
    let ops = a.users.into_iter().map(|username| match member(&username) {
        Some(user_id) => Op::ShareRole { folder_id, user_id: user_id.clone(), role },
        None => Op::ShareAdd { folder_id, username, role: Some(role) },
    });
    Ok(ops.collect::<Vec<_>>().into())
}

pub fn unshare(w: &WriteCx, a: UnshareArgs) -> Result<Write, ApiError> {
    let b = w.board;
    let folder_id = folder_id(b, &a.folder, || tr!("根目录不能共享"))?;
    let share = b
        .share(Some(folder_id))
        .filter(|s| s.folder_id == folder_id)
        .ok_or_else(|| ApiError::invalid(tr!("{{folder}} 未共享", folder = b.path(Some(folder_id))), None))?;
    let users = match (a.users.is_empty(), share.owner == w.user) {
        (true, true) => share.members.clone(),
        (true, false) => vec![w.user.to_owned()],
        (false, _) => people(b, &a.users)?,
    };
    Ok(users.into_iter().map(|user_id| Op::ShareRemove { folder_id, user_id }).collect::<Vec<_>>().into())
}
