//! AI jobs: what the user asks for, and how the server moves them on.

use nexttodo_core::model::{Access, AiJob, AiJobId, Change, DefaultReminders, Effect, FolderId, JobKind, JobState, JobText, MutationId};
use nexttodo_core::ops::AiJobCreate;
use nexttodo_core::recap::RECAP_DAYS;
use nexttodo_core::tr;
use rusqlite::Connection;
use uuid::Uuid;

use crate::error::ApiError;
use crate::store;

use super::done::{Done, Side};
use super::{Actor, Cx, record};

impl Cx<'_> {
    pub(super) fn ai_job_create(&mut self, op: &AiJobCreate) -> Result<(), ApiError> {
        let AiJobCreate { id, kind, text, local_time, folder_id, reminders, day, time, from_time, apply, recap } = op;
        if store::job_id_taken(self.c, *id)? {
            return Err(ApiError::conflict(tr!("请求 ID 已存在")));
        }
        let kind = kind.unwrap_or_default();
        if day.is_some() && kind != JobKind::Organize {
            return Err(ApiError::invalid(tr!("仅整理成事项的请求可指定日历日期"), Some("day".into())));
        }
        if time.is_some() && day.is_none() {
            return Err(ApiError::invalid(tr!("指定日历钟点时也须指定日期"), Some("time".into())));
        }
        if from_time.is_some() && (time.is_none() || from_time >= time) {
            return Err(ApiError::invalid(tr!("日历时段的开始须早于截止的钟点"), Some("from_time".into())));
        }
        if *apply && kind != JobKind::Tidy {
            return Err(ApiError::invalid(tr!("仅整理文件夹的请求可直接应用"), Some("apply".into())));
        }
        asks(kind, text)?;
        if recap.is_some() != (kind == JobKind::Recap) {
            return Err(ApiError::invalid(tr!("回顾总结的请求须带上时间段，别的请求不能带"), Some("recap".into())));
        }
        if let Some(r) = recap {
            if folder_id.is_some() {
                return Err(ApiError::invalid(tr!("回顾总结的请求不能指定文件夹"), Some("folder_id".into())));
            }
            match r.to.days_after(&r.from) {
                ..0 => return Err(ApiError::invalid(tr!("结束日期不能早于开始日期"), Some("recap".into()))),
                RECAP_DAYS.. => return Err(ApiError::invalid(tr!("回顾总结最多 366 天"), Some("recap".into()))),
                _ => {}
            }
        }
        if let Some(f) = folder_id {
            self.folder(*f)?;
        }
        self.create_job(AiJob {
            id: *id,
            folder_id: *folder_id,
            kind,
            text: text.clone(),
            local_time: local_time.clone(),
            day: day.clone(),
            time: time.clone(),
            from_time: from_time.clone(),
            apply: *apply,
            to_tidy: false,
            reminders: reminders.clone(),
            state: JobState::Waiting,
            error: None,
            suggestions: None,
            recap: recap.clone(),
            report: None,
            created_at: self.now,
            updated_at: self.now,
        })
    }

    pub(super) fn ai_job_retry(
        &mut self,
        id: AiJobId,
        text: Option<&JobText>,
        folder_id: Option<Option<FolderId>>,
        reminders: Option<&DefaultReminders>,
    ) -> Result<(), ApiError> {
        let before = self.job(id)?;
        if before.kind == JobKind::Recap {
            // Its days and overdue tasks go by when it was asked for.
            return Err(ApiError::invalid(tr!("回顾总结不能重试，请重新生成"), None));
        }
        match before.state {
            JobState::Failed | JobState::Ready => {}
            JobState::Running => return Err(ApiError::conflict(tr!("正在整理，请稍后再修改"))),
            JobState::Waiting => return Err(ApiError::conflict(tr!("这条请求已在等待整理"))),
        }
        let mut j = AiJob {
            state: JobState::Waiting,
            error: None,
            suggestions: None,
            to_tidy: false,
            reminders: reminders.cloned(),
            ..before.clone()
        };
        if let Some(text) = text {
            asks(j.kind, text)?;
            j.text = text.clone();
        }
        if let Some(folder_id) = folder_id {
            if let Some(f) = folder_id {
                self.folder(f)?;
            }
            j.folder_id = folder_id;
        }
        let user = self.user;
        self.update_job(before, j, user)
    }

    pub(super) fn ai_job_delete(&mut self, id: AiJobId, if_updated_at: Option<i64>) -> Result<(), ApiError> {
        let j = self.job(id)?;
        if if_updated_at.is_some_and(|t| t != j.updated_at) {
            return Err(ApiError::conflict(tr!("整理结果已更新")));
        }
        let user = self.user;
        self.delete_job(j, user)
    }

    pub(super) fn create_job(&mut self, j: AiJob) -> Result<(), ApiError> {
        self.job_target(j.folder_id)?;
        store::insert_job(self.c, self.user, &j)?;
        let side = Side::of(vec![self.user.to_owned()]);
        self.push(Effect::AiJob(Change::Created(Box::new(j))), Side::default(), side, false);
        Ok(())
    }

    /// Changes a job of `owner`'s.
    pub(super) fn update_job(&mut self, before: AiJob, mut after: AiJob, owner: &str) -> Result<(), ApiError> {
        if after == before {
            return Ok(());
        }
        if after.folder_id != before.folder_id {
            self.job_target(after.folder_id)?;
        }
        after.updated_at = self.now;
        store::update_job(self.c, &after)?;
        let side = Side::of(vec![owner.to_owned()]);
        self.push(Effect::AiJob(Change::Updated { before: Box::new(before), after: Box::new(after) }), side.clone(), side, false);
        Ok(())
    }

    /// Where a job's results go: not in a plugin's hidden folder, whose request the change log and other plugins would
    /// see (docs/design/plugins/folders.md). Checked as jobs are made or moved, however: an op, an undo, an import.
    fn job_target(&self, folder: Option<FolderId>) -> Result<(), ApiError> {
        if let Some(f) = folder
            && self.area(f)?.is_some_and(|a| a.access == Access::Hidden)
        {
            return Err(ApiError::invalid(tr!("AI 整理不能用在插件隐藏的文件夹里"), Some("folder_id".into())));
        }
        Ok(())
    }

    pub(super) fn delete_job(&mut self, j: AiJob, owner: &str) -> Result<(), ApiError> {
        for a in store::job_attachments(self.c, j.id)? {
            self.delete_attachment(a, Side::of(vec![owner.to_owned()]))?;
        }
        store::delete_job(self.c, j.id)?;
        self.push(Effect::AiJob(Change::Deleted(Box::new(j))), Side::of(vec![owner.to_owned()]), Side::default(), false);
        Ok(())
    }

    /// Takes a job of `owner`'s out of a folder they can no longer change: organizing goes on at their root,
    /// tidying it is over.
    pub(super) fn drop_job(&mut self, j: AiJob, owner: &str) -> Result<(), ApiError> {
        match j.kind {
            JobKind::Organize => self.update_job(j.clone(), AiJob { folder_id: None, ..j }, owner),
            JobKind::Tidy | JobKind::Recap => self.delete_job(j, owner),
        }
    }
}

/// Moves a job from state `from` to `to`, as the server does when it starts organizing one and when
/// that fails: a change of its own, with no operations, as nobody asked for it. Returns the job as it
/// is now and the change's sequence number; nothing when the job is gone or no longer `from`.
pub fn set_job_state(
    c: &mut Connection,
    actor: &Actor,
    id: AiJobId,
    from: JobState,
    to: JobState,
    error: Option<String>,
    now: i64,
) -> Result<Option<(AiJob, i64)>, ApiError> {
    change_job(c, actor, id, from, |j| AiJob { state: to, error, ..j }, now)
}

fn change_job(
    c: &mut Connection,
    actor: &Actor,
    id: AiJobId,
    from: JobState,
    change: impl FnOnce(AiJob) -> AiJob,
    now: i64,
) -> Result<Option<(AiJob, i64)>, ApiError> {
    let tx = c.transaction()?;
    let Some((after, done)) = job_change(&tx, actor, id, from, change, now)? else { return Ok(None) };
    let seq = record(&tx, actor, MutationId(Uuid::now_v7()), &[], &done, now)?.seq;
    tx.commit()?;
    Ok(Some((after, seq)))
}

/// Moves job `id` on from state `from` in the caller's transaction, as `change` has it: the job after,
/// and what that did. Nothing when the job is gone or no longer `from`.
pub fn job_change(
    c: &Connection,
    actor: &Actor,
    id: AiJobId,
    from: JobState,
    change: impl FnOnce(AiJob) -> AiJob,
    now: i64,
) -> Result<Option<(AiJob, Done)>, ApiError> {
    let Some(before) = store::load_job(c, actor.user, id)? else { return Ok(None) };
    if before.state != from {
        return Ok(None);
    }
    let mut cx = Cx::new(c, actor, now);
    let after = change(before.clone());
    cx.update_job(before, after.clone(), actor.user)?;
    Ok(Some((after, cx.done)))
}

/// Puts `report` on recap job `id` as written, in the caller's transaction, in place of those asked for before on the
/// same days, written or not (docs/ai.md#回顾总结): what that did. Nothing when the job is gone or no longer being
/// written.
pub fn report_written(c: &Connection, actor: &Actor, id: AiJobId, report: String, now: i64) -> Result<Option<Done>, ApiError> {
    let Some(before) = store::load_job(c, actor.user, id)? else { return Ok(None) };
    if before.state != JobState::Running {
        return Ok(None);
    }
    let days = before.recap.as_ref().map(|o| (&o.from, &o.to));
    let older: Vec<AiJob> = store::recap_jobs(c, actor.user)?
        .into_iter()
        .filter(|j| j.created_at < before.created_at && j.recap.as_ref().map(|o| (&o.from, &o.to)) == days)
        .collect();
    let mut cx = Cx::new(c, actor, now);
    // No suggestions, an empty list, which apps not updated yet read on every job ready.
    cx.update_job(
        before.clone(),
        AiJob { state: JobState::Ready, suggestions: Some(Vec::new()), report: Some(report), ..before },
        actor.user,
    )?;
    for j in older {
        cx.delete_job(j, actor.user)?;
    }
    Ok(Some(cx.done))
}

/// Whether a job of `kind` says what to do with `text`: a tidying has to, an organizing may leave it
/// to its pictures, which only running it can tell the model sees.
fn asks(kind: JobKind, text: &JobText) -> Result<(), ApiError> {
    if kind == JobKind::Tidy && text.as_str().trim().is_empty() {
        return Err(ApiError::invalid(tr!("要求不能为空"), Some("text".into())));
    }
    Ok(())
}
