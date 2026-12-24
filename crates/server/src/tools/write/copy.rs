//! Copies of tasks and folders.

use std::collections::HashMap;

use nexttodo_core::board::Board;
use nexttodo_core::model::{Attachment, AttachmentId, Description, FolderId, MAX_NAME, Name, Task, TaskId};
use nexttodo_core::ops::{FolderCreate, MAX_OPS, Op, TaskCreate};
use nexttodo_core::sort_key::SortKey;
use nexttodo_core::tr;
use uuid::Uuid;

use super::{Write, WriteCx, folder_id};
use crate::attachments::copy_file;
use crate::error::ApiError;
use crate::store::{self, StoredFile};
use crate::tools::args::{CopyArgs, TaskRef};
use crate::tools::{find_folder, find_task};

/// What a copy of a folder named `name` is called where `taken` says which names are in use: its
/// own name, else "名字 副本", "名字 副本 2" and on, in the language spoken (docs/design.md#文件夹). As
/// `copyName` in apps/web/src/domain/copy.ts.
pub(crate) fn copy_name(name: &str, taken: impl Fn(&str) -> bool) -> String {
    // A long name is cut short to leave room for what tells the copy apart.
    let copy = |mark: String| name.chars().take(MAX_NAME - mark.chars().count()).chain(mark.chars()).collect::<String>();
    [name.to_owned(), copy(format!(" {}", tr!("副本")))]
        .into_iter()
        .chain((2..).map(|n| copy(format!(" {}", tr!("副本 {{n}}", n = n)))))
        .find(|n| !taken(n))
        .expect("endless")
}

/// Copies a task, or a folder with all in it (docs/design.md#事项, docs/design.md#文件夹).
pub fn copy(w: &WriteCx, a: CopyArgs) -> Result<Write, ApiError> {
    match (a.task, a.folder) {
        (Some(_), None) if a.name.is_some() => {
            Err(ApiError::invalid(tr!("name 仅用于复制文件夹，副本的标题请用 edit 修改"), Some("name".into())))
        }
        (Some(task), None) => copy_task(w, &task, a.to.as_deref()),
        (None, Some(folder)) => copy_folder(w, &folder, a.to.as_deref(), a.name),
        _ => Err(ApiError::invalid(tr!("task 和 folder 须且只能指定一个"), None)),
    }
}

/// Copies a task, open again, with its attachments, whose files it copies, and no dependencies: last in
/// `to`, or in its own folder.
fn copy_task(w: &WriteCx, task: &TaskRef, to: Option<&str>) -> Result<Write, ApiError> {
    let b = w.board;
    let t = find_task(b, task)?;
    let to = match to {
        Some(path) => find_folder(b, path)?,
        None => t.folder_id,
    };
    let id = TaskId(Uuid::now_v7());
    let attachments = attachment_copies(b, [(t, id)]);
    let same_place = b.share(t.folder_id).map(|s| s.folder_id) == b.share(to).map(|s| s.folder_id);
    let last = SortKey::after(b.contents(to).iter().map(|x| &x.sort_key).max());
    let ops = vec![task_copy(t, id, to, Some(last), &attachments, same_place)];
    add_attachment_copies(w, ops, attachments)
}

/// Copies a folder with all in it: subfolders, tasks open again, the dependencies between them, and
/// their attachments, whose files it copies.
fn copy_folder(w: &WriteCx, folder: &str, to: Option<&str>, name: Option<String>) -> Result<Write, ApiError> {
    let b = w.board;
    let from = folder_id(b, folder, || tr!("根目录不能复制"))?;
    let source = b.folder(from).expect("found by path");
    let to = match to {
        Some(path) => find_folder(b, path)?,
        // Beside it, or, shared with the user, at their root.
        None if b.shared_with_me().iter().any(|f| f.id == from) => None,
        None => source.parent_id,
    };
    let name = match name {
        Some(name) => name,
        None => copy_name(source.name.as_str(), |n| b.subfolders(to).iter().any(|f| f.name.as_str() == n)),
    };
    let name = Name::try_from(name).map_err(|m| ApiError::invalid(m, Some("name".into())))?;
    let shared_root = |f: Option<FolderId>| b.share(f).map(|s| s.folder_id);

    let root = FolderId(Uuid::now_v7());
    let mut ops = vec![Op::FolderCreate(FolderCreate {
        access: None,
        show: None,
        plugins: None,
        id: root,
        name,
        parent_id: to,
        sort_key: None,
        sort_by: source.sort_by,
        color: source.color,
        icon: source.icon,
        description: source.description.clone(),
    })];
    // Each task with its copy's id and folder, folder by folder.
    let mut tasks: Vec<(&Task, TaskId, FolderId)> = Vec::new();
    let mut stack = vec![(from, root)];
    while let Some((old, new)) = stack.pop() {
        tasks.extend(b.contents(Some(old)).iter().map(|t| (*t, TaskId(Uuid::now_v7()), new)));
        for f in b.subfolders(Some(old)) {
            let id = FolderId(Uuid::now_v7());
            ops.push(Op::FolderCreate(FolderCreate {
                access: None,
                show: None,
                plugins: None,
                id,
                name: f.name.clone(),
                parent_id: Some(new),
                sort_key: Some(f.sort_key.clone()),
                sort_by: f.sort_by,
                color: f.color,
                icon: f.icon,
                description: f.description.clone(),
            }));
            stack.push((f.id, id));
        }
    }
    let copied: HashMap<TaskId, TaskId> = tasks.iter().map(|(t, new, _)| (t.id, *new)).collect();
    let attachments = attachment_copies(b, tasks.iter().map(|(t, new, _)| (*t, *new)));
    let mut deps = Vec::new();
    for (t, new, folder) in &tasks {
        // Still in the shared folder it was in, a task keeps who it is assigned to.
        let same_place = shared_root(t.folder_id) == shared_root(to);
        ops.push(task_copy(t, *new, Some(*folder), Some(t.sort_key.clone()), &attachments, same_place));
        deps.extend(b.after(t).iter().filter_map(|after| Some(Op::DepAdd { before: *new, after: *copied.get(&after.id)? })));
    }
    ops.extend(deps);
    // Counted before copying any file: too many, there would be nothing to copy them for.
    if ops.len() + attachments.len() > MAX_OPS {
        return Err(ApiError::invalid(
            tr!("文件夹内容过多，一次最多复制 {{MAX_OPS}} 项（文件夹、事项、依赖和附件合计）", MAX_OPS = MAX_OPS),
            None,
        ));
    }
    add_attachment_copies(w, ops, attachments)
}

/// The attachments of each task with the ids of their copies and of the task's copy.
fn attachment_copies<'a>(
    b: &Board<'a>,
    tasks: impl IntoIterator<Item = (&'a Task, TaskId)>,
) -> Vec<(&'a Attachment, AttachmentId, TaskId)> {
    tasks.into_iter().flat_map(|(t, new)| b.attachments(t).iter().map(move |a| (*a, AttachmentId(Uuid::now_v7()), new))).collect()
}

/// Task `t` made again, open, as `id` in `folder`, its description referring to the copies of its
/// attachments among `attachments`; `assignees` keeps who it is assigned to.
fn task_copy(
    t: &Task,
    id: TaskId,
    folder: Option<FolderId>,
    sort_key: Option<SortKey>,
    attachments: &[(&Attachment, AttachmentId, TaskId)],
    assignees: bool,
) -> Op {
    let mut description = t.description.as_str().to_owned();
    for (a, copy, _) in attachments.iter().filter(|(_, _, holder)| *holder == id) {
        description = description.replace(&format!("attachment:{}", a.id), &format!("attachment:{copy}"));
    }
    Op::TaskCreate(TaskCreate {
        id,
        title: t.title.clone(),
        folder_id: folder,
        description: Description::try_from(description).expect("ids as long as before"),
        start: t.start.clone(),
        start_time: t.start_time.clone(),
        start_reminders: t.start_reminders.clone(),
        remind_at: t.remind_at.clone(),
        // One due after its prerequisites counts anew (docs/design/dates.md#前置完成后的截止).
        due: t.due.clone().filter(|_| t.due_after.is_none()),
        due_after: t.due_after.clone(),
        sort_key,
        done: false,
        done_at: None,
        assignees: if assignees { t.assignees.clone() } else { Vec::new() },
        tags: t.tags.clone(),
        starred: t.starred,
    })
}

/// `ops` and then the attachments `copies`, their files copied first.
fn add_attachment_copies(w: &WriteCx, mut ops: Vec<Op>, copies: Vec<(&Attachment, AttachmentId, TaskId)>) -> Result<Write, ApiError> {
    for (a, id, task) in copies {
        // As `attach` does: rolled back with the rest when syncing through a drive, and left for the
        // daily sweep when the change fails after this.
        store::insert_file(
            w.c,
            id.first_file(),
            &StoredFile { owner: w.user.to_owned(), media_type: a.media_type.clone(), size: a.size },
            w.now,
            false,
        )?;
        w.files.publish(copy_file(w.files, a)?, id.first_file())?;
        ops.push(Op::AttachmentAdd {
            id,
            name: a.name.clone(),
            media_type: a.media_type.clone(),
            size: a.size,
            task_id: Some(task),
            job_id: None,
        });
    }
    Ok(ops.into())
}
