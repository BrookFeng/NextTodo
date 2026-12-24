//! The files of tasks and of AI jobs.

use nexttodo_core::model::{
    AiJobId, Attachment, AttachmentId, Change, Effect, FileId, FileName, FileSize, Holder, JobState, MediaType, TaskId,
};
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::store;

use super::Cx;
use super::done::Side;

impl Cx<'_> {
    pub(super) fn attachment_add(
        &mut self,
        id: AttachmentId,
        name: &FileName,
        media_type: &MediaType,
        size: FileSize,
        task_id: Option<TaskId>,
        job_id: Option<AiJobId>,
    ) -> Result<(), ApiError> {
        let holder = match (task_id, job_id) {
            (Some(t), None) => Holder::Task(t),
            (None, Some(j)) => Holder::Job(j),
            _ => {
                return Err(ApiError::invalid(tr!("附件须属于一个事项或一条 AI 整理请求：task_id 和 job_id 须且只能指定一个"), None));
            }
        };
        let side = self.holder_side(holder)?;
        self.uploaded(id.first_file(), media_type, size)?;
        let a = Attachment {
            id,
            holder,
            name: name.clone(),
            media_type: media_type.clone(),
            size,
            created_at: self.now,
            file: id.first_file(),
        };
        self.create_attachment(a, side)
    }

    pub(super) fn attachment_update(
        &mut self,
        id: AttachmentId,
        name: Option<&FileName>,
        task_id: Option<TaskId>,
        job_id: Option<AiJobId>,
    ) -> Result<(), ApiError> {
        let (before, side) = self.attachment(id)?;
        let mut a = before.clone();
        if let Some(name) = name {
            a.name = name.clone();
        }
        match (task_id, job_id) {
            (Some(t), None) => a.holder = Holder::Task(t),
            (None, Some(j)) => {
                // What it is made of is read as it starts.
                if self.job(j)?.state == JobState::Running {
                    return Err(ApiError::conflict(tr!("正在整理，请稍后再修改")));
                }
                a.holder = Holder::Job(j)
            }
            (None, None) => {}
            (Some(_), Some(_)) => {
                return Err(ApiError::invalid(tr!("附件只能改属一个事项或一条 AI 整理请求：task_id 和 job_id 只能指定一个"), None));
            }
        }
        self.update_attachment(before, side, a)
    }

    pub(super) fn attachment_save(
        &mut self,
        file: FileId,
        was: FileId,
        media_type: &MediaType,
        size: FileSize,
        task_id: TaskId,
        name: &FileName,
    ) -> Result<(), ApiError> {
        self.uploaded(file, media_type, size)?;
        let held = match store::file_attachment(self.c, was)? {
            Some(a) => self.visible_attachment(a.id)?,
            None => None,
        };
        match held {
            Some((before, side)) => {
                let after = Attachment { file, media_type: media_type.clone(), size, ..before.clone() };
                self.update_attachment(before, side, after)
            }
            _ => {
                let holder = Holder::Task(task_id);
                let side = self.holder_side(holder)?;
                let a = Attachment {
                    id: file.first_attachment(),
                    holder,
                    name: name.clone(),
                    media_type: media_type.clone(),
                    size,
                    created_at: self.now,
                    file,
                };
                self.create_attachment(a, side)
            }
        }
    }

    pub(super) fn attachment_delete(&mut self, id: AttachmentId) -> Result<(), ApiError> {
        let (a, side) = self.attachment(id)?;
        self.delete_attachment(a, side)
    }

    /// Who sees what an attachment belongs to, which the user has to see: a task, or their own job.
    pub(super) fn holder_side(&self, holder: Holder) -> Result<Side, ApiError> {
        match holder {
            Holder::Task(t) => {
                let (t, owner) = self.task(t)?;
                Ok(self.space(&owner, t.folder_id)?.side())
            }
            Holder::Job(j) => {
                self.job(j)?;
                Ok(Side::of(vec![self.user.to_owned()]))
            }
        }
    }

    /// An attachment the user can see, and who sees it.
    pub(super) fn attachment(&self, id: AttachmentId) -> Result<(Attachment, Side), ApiError> {
        self.visible_attachment(id)?.ok_or_else(|| ApiError::not_found(tr!("附件不存在")))
    }

    /// Checks that file `id` is one the user uploaded, as `media_type` and `size`, and attached to nothing
    /// yet.
    pub(super) fn uploaded(&self, id: FileId, media_type: &MediaType, size: FileSize) -> Result<(), ApiError> {
        let Some(f) = store::load_file(self.c, id)?.filter(|f| f.owner == self.user) else { return Err(ApiError::file_missing()) };
        if store::file_taken(self.c, id)? {
            return Err(ApiError::conflict(tr!("附件 ID 已存在")));
        }
        if f.media_type != *media_type || f.size != size {
            return Err(ApiError::invalid(tr!("附件的类型或大小与上传的文件不一致"), None));
        }
        Ok(())
    }

    pub(super) fn visible_attachment(&self, id: AttachmentId) -> Result<Option<(Attachment, Side)>, ApiError> {
        let Some(a) = store::load_attachment(self.c, id)? else { return Ok(None) };
        match self.holder_side(a.holder) {
            Ok(side) => Ok(Some((a, side))),
            Err(e) if e.code() == "not_found" => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub(super) fn create_attachment(&mut self, a: Attachment, side: Side) -> Result<(), ApiError> {
        store::insert_attachment(self.c, &a)?;
        self.push(Effect::Attachment(Change::Created(a)), Side::default(), side, false);
        Ok(())
    }

    /// Renames an attachment, moves it to what the user sees too, or gives it another file.
    pub(super) fn update_attachment(&mut self, before: Attachment, side: Side, after: Attachment) -> Result<(), ApiError> {
        if after == before {
            return Ok(());
        }
        let after_side = if after.holder == before.holder { side.clone() } else { self.holder_side(after.holder)? };
        store::update_attachment(self.c, &before, &after, self.now)?;
        self.push(Effect::Attachment(Change::Updated { before, after }), side, after_side, false);
        Ok(())
    }

    pub(super) fn delete_attachment(&mut self, a: Attachment, side: Side) -> Result<(), ApiError> {
        store::delete_attachment(self.c, &a, self.now)?;
        self.push(Effect::Attachment(Change::Deleted(a)), side, Side::default(), false);
        Ok(())
    }
}
