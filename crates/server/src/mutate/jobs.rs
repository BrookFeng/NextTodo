//! AI jobs: what the user asks for, and how the server moves them on.

use nexttodo_core::board::Now;
use nexttodo_core::model::{
    Access, AiJob, AiJobId, CallState, Change, Date, DefaultReminders, Effect, FolderId, JobKind, JobState, JobText, MAX_JOB_TASKS,
    MutationId, TaskId, Time,
};
use nexttodo_core::ops::{AiJobCreate, Op};
use nexttodo_core::recap::RECAP_DAYS;
use nexttodo_core::tr;
use rusqlite::Connection;

use crate::error::ApiError;
use crate::store;

use super::done::{Done, Side};
use super::{Actor, Cx, JobStep, Recorded, record, run_with};

impl Cx<'_> {
    pub(super) fn ai_job_create(&mut self, op: &AiJobCreate) -> Result<(), ApiError> {
        let AiJobCreate { id, kind, text, local_time, folder_id, reminders, day, time, from_time, apply, tasks, recap } = op;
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
        if tasks.is_empty() {
            asks(kind, text)?;
        } else if kind != JobKind::Tidy {
            return Err(ApiError::invalid(tr!("仅整理文件夹的请求可指定事项"), Some("tasks".into())));
        } else if tasks.len() > MAX_JOB_TASKS {
            return Err(ApiError::invalid(tr!("一次最多整理 {{MAX_JOB_TASKS}} 项", MAX_JOB_TASKS = MAX_JOB_TASKS), Some("tasks".into())));
        }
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
            tasks: tasks.clone(),
            reminders: reminders.clone(),
            state: JobState::Waiting,
            error: None,
            suggestions: None,
            plugins: None,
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
        if before.kind == JobKind::Organize && before.plugins.is_some() {
            // It would add again the tasks it has added.
            return Err(ApiError::conflict(tr!("该请求中的事项已添加，无法重新整理")));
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
            plugins: None,
            reminders: reminders.cloned(),
            ..before.clone()
        };
        if let Some(text) = text {
            if j.tasks.is_empty() {
                asks(j.kind, text)?;
            }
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

    pub(super) fn job_step(&mut self, step: JobStep) -> Result<(), ApiError> {
        match step {
            JobStep::Changed { before, after } => self.update_job(*before, *after, self.user),
            JobStep::Deleted(id) => self.delete_job(self.job(id)?, self.user),
        }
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

/// The day and time job `j` was asked on its device, as its `local_time` has them first,
/// `2026-11-04 16:30 星期三`; UTC's when it was made when it doesn't.
pub fn asked(j: &AiJob) -> Now {
    let mut parts = j.local_time.as_str().split_whitespace();
    let today = parts.next().and_then(|d| Date::try_from(d.to_owned()).ok());
    let time = parts.next().and_then(|t| Time::try_from(t.to_owned()).ok());
    today.map_or_else(|| Now::utc(j.created_at), |today| Now { today, time })
}

/// Makes `make`, a step of the server's own with a job, change `id`; none when there is nothing to do.
pub fn step(
    c: &mut Connection,
    actor: &Actor,
    id: MutationId,
    now: i64,
    make: impl FnOnce(&Connection, &Actor, i64) -> Result<Option<(Vec<Op>, Done)>, ApiError>,
) -> Result<Option<Recorded>, ApiError> {
    let tx = c.transaction()?;
    let Some((ops, done)) = make(&tx, actor, now)? else { return Ok(None) };
    let recorded = record(&tx, actor, id, &ops, &done, now)?;
    tx.commit()?;
    Ok(Some(recorded))
}

/// Job `id`, waiting, being organized, in the caller's transaction: what that did; nothing when it is gone or doesn't wait.
pub fn started(c: &Connection, actor: &Actor, id: AiJobId, now: i64) -> Result<Option<(Vec<Op>, Done)>, ApiError> {
    let running = |j| AiJob { state: JobState::Running, error: None, ..j };
    Ok(job_change(c, actor, id, JobState::Waiting, running, now)?.map(|(_, done)| (Vec::new(), done)))
}

/// Job `id`, in state `from`, failed for `why`, in the caller's transaction; or, its calls being done, ended with as many of them as had
/// been. What that did; nothing when it is gone or no longer `from`.
pub fn failed(
    c: &Connection,
    actor: &Actor,
    id: AiJobId,
    from: JobState,
    why: &str,
    now: i64,
) -> Result<Option<(Vec<Op>, Done)>, ApiError> {
    let Some(j) = store::load_job(c, actor.user, id)?.filter(|j| j.state == from) else { return Ok(None) };
    if j.state == JobState::Running && j.plugins.is_some() {
        return calls_ended(c, actor, id, true, now, &asked(&j));
    }
    let fail = |j| AiJob { state: JobState::Failed, error: Some(why.to_owned()), ..j };
    Ok(job_change(c, actor, id, from, fail, now)?.map(|(_, done)| (Vec::new(), done)))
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

/// Job `id`'s calls being done ended as they did here, those not got to being to do still, in the caller's transaction: with `moved`, the
/// tasks that are in plugins now deleted, and the job with its last call done. What that did; nothing when the job is gone or no longer
/// at it.
pub fn calls_ended(
    c: &Connection,
    actor: &Actor,
    id: AiJobId,
    moved: bool,
    now: i64,
    local: &Now,
) -> Result<Option<(Vec<Op>, Done)>, ApiError> {
    let Some(before) = store::load_job(c, actor.user, id)?.filter(|j| j.state == JobState::Running) else { return Ok(None) };
    let Some(mut plugins) = before.plugins.clone() else { return Ok(None) };
    let mut gone: Vec<TaskId> = Vec::new();
    for call in plugins.calls.iter_mut().filter(|c| c.state == CallState::Running) {
        call.state = store::call_here(c, id, call.id)?.unwrap_or(CallState::Waiting);
        if moved && matches!(call.state, CallState::Done { .. }) {
            for &task in &call.moved {
                if !gone.contains(&task) && store::sees_task(c, actor.user, task)? {
                    gone.push(task);
                }
            }
        }
    }
    let ops: Vec<Op> = gone.into_iter().map(|id| Op::TaskDelete { id }).collect();
    let over = plugins.left().next().is_none();
    let after = AiJob { state: JobState::Ready, suggestions: Some(Vec::new()), plugins: Some(plugins), ..before.clone() };
    // Before the tasks go: undone the other way round, they are back by the time what was done to them before the calls is undone.
    let ended = JobStep::Changed { before: Box::new(before), after: Box::new(after) };
    let done = run_with(c, actor, vec![ended], &ops, over.then_some(JobStep::Deleted(id)).into_iter().collect(), now, local)?;
    Ok(Some((ops, done)))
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
