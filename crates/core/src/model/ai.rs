//! AI jobs and the suggestions they make.

use crate::tr;

use super::{
    ActionId, AiJobId, Date, DefaultReminders, Description, Due, DueAfter, FolderColor, FolderIcon, FolderId, JobText, LocalTime,
    MutationId, Occurrence, Picks, PluginId, Remind, RemindAt, RunId, Tag, TaskId, Time, Title, line, nullable,
};
use crate::ops::Op;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

text_type!(
    /// What the user calls one of their model configs (docs/ai.md#模型配置); without one, it goes by
    /// its provider's name.
    AiConfigName,
    |s| line(s, || tr!("名字"), 20)
);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum JobState {
    Waiting,
    Running,
    Failed,
    /// A tidying's suggestions are there to be taken.
    Ready,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum JobKind {
    /// Organizing the text into tasks.
    #[default]
    Organize,
    /// Suggesting changes to the folder's open tasks, the text saying what to look for.
    Tidy,
    /// Writing a report on some days in the recap (docs/ai.md#回顾总结), the text saying what of.
    Recap,
}

sql_text_enum!(JobState { Waiting = "waiting", Running = "running", Failed = "failed", Ready = "ready" });
sql_text_enum!(JobKind { Organize = "organize", Tidy = "tidy", Recap = "recap" });

/// What AI suggests doing in the folder it tidies, for the user to take or leave part by part. Each
/// kind is told by a field only it has (`task`, `delete`, `create`, `order`, `style`), with no tag:
/// changes to a task came first, and are kept as they were then.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum Suggestion {
    Edit(Box<TaskEdit>),
    Delete(TaskDeletion),
    Create(NewTask),
    Order(Reorder),
    Style(Restyle),
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
#[ts(export)]
pub enum CompletionMark {
    State(bool),
    Date(Date),
}

/// Changes to a task, the fields given set and the dependencies given added or removed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TaskEdit {
    pub task: TaskId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub title: Option<Title>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub description: Option<Description>,
    /// `null` clears the start date, with its time and the reminders by it.
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start: Option<Option<Date>>,
    /// With `start`: `null` starts at the start of the day.
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_time: Option<Option<Time>>,
    /// `null` clears the due date.
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub due: Option<Option<Due>>,
    /// Reminders by the start and at times of their own, all of each kind, in place of those it has.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_reminders: Option<Vec<Remind>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub remind_at: Option<Vec<RemindAt>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub done: Option<CompletionMark>,
    /// The folder tidied or one inside it, to move it into; `null` the root.
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub folder: Option<Option<FolderId>>,
    /// Tasks to put before it.
    pub after: Vec<TaskId>,
    /// Tasks before it now, to be so no more; none in suggestions made before there were these.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unlink: Vec<TaskId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tag>>", optional)]
    pub tag: Vec<Tag>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tag>>", optional)]
    pub untag: Vec<Tag>,
    /// What changes and why, in a sentence.
    pub reason: String,
    /// The task as the model saw it: a field changed since is the user's newer word, not to be
    /// overwritten unasked.
    pub was: Was,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TaskDeletion {
    pub delete: TaskId,
    pub reason: String,
    pub was: Was,
}

/// A task to add to the folder tidied, under the id it is to have.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewTask {
    pub create: TaskId,
    pub title: Title,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub description: Option<Description>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start: Option<Date>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_time: Option<Time>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub due: Option<Due>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Remind>>", optional)]
    pub start_reminders: Vec<Remind>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<RemindAt>>", optional)]
    pub remind_at: Vec<RemindAt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub done: Option<CompletionMark>,
    /// Tasks to put before it, new ones among them.
    pub after: Vec<TaskId>,
    /// Tasks already there to put after it.
    pub before: Vec<TaskId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tag>>", optional)]
    pub tags: Vec<Tag>,
    pub reason: String,
}

/// Some of the folder's open tasks in a new order among themselves, in the places they hold.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Reorder {
    pub order: Vec<TaskId>,
    pub reason: String,
}

/// A colour or an icon for the folder tidied or one inside it; `null` is the default.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Restyle {
    pub style: FolderId,
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub color: Option<Option<FolderColor>>,
    #[serde(default, deserialize_with = "nullable", skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub icon: Option<Option<FolderIcon>>,
    pub reason: String,
    /// The folder's as the model saw them.
    pub was: FolderLook,
}

/// A folder's colour and icon, `None` the default.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FolderLook {
    pub color: Option<FolderColor>,
    pub icon: Option<FolderIcon>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Was {
    pub title: Title,
    pub description: Description,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start: Option<Date>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_time: Option<Time>,
    pub due: Option<Due>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub done_at: Option<i64>,
    /// Given up rather than done; suggestions from before it was kept lack it, as if not.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub dropped: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub occurrence: Option<Occurrence>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub due_after: Option<DueAfter>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Remind>>", optional)]
    pub start_reminders: Vec<Remind>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<RemindAt>>", optional)]
    pub remind_at: Vec<RemindAt>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Tag>>", optional)]
    pub tags: Vec<Tag>,
    /// Absent, the folder tidied: the root, or in suggestions made before the tasks in its folders were
    /// shown, where every task was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub folder_id: Option<FolderId>,
}

/// What of a job is for plugins to do, by the actions they give (docs/ai.md#用插件的功能).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ForPlugins {
    /// In the order they are to be done.
    pub calls: Vec<PluginCall>,
    /// What organizing would have added in their place, as the changes that add it: for the user to have that instead.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Op>>", optional)]
    pub instead: Vec<Op>,
    /// What was asked of them that they can't do, as the model says it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub cannot: Vec<String>,
}

/// An action of a plugin's for a job, as the model wrote it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PluginCall {
    pub id: RunId,
    pub plugin: PluginId,
    pub action: ActionId,
    #[ts(type = "Record<string, unknown>")]
    pub args: serde_json::Map<String, serde_json::Value>,
    /// What it does, in a sentence.
    pub summary: String,
    /// Tasks that are in the plugin instead once it is done, deleted then.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<TaskId>>", optional)]
    pub moved: Vec<TaskId>,
    pub state: CallState,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CallState {
    /// For the user to have it done.
    Waiting,
    Running,
    /// `made`, the changes it made and those applied for it before, are undone with it.
    Done {
        made: Vec<MutationId>,
    },
    /// `unsure`: it may have been done all the same, in part or whole; `made`, as of one done, what of it was seen.
    Failed {
        why: String,
        unsure: bool,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[ts(as = "Option<Vec<MutationId>>", optional)]
        made: Vec<MutationId>,
    },
}

impl CallState {
    /// The changes to undo with the one it ended by.
    pub fn made(&self) -> &[MutationId] {
        match self {
            CallState::Done { made } | CallState::Failed { made, .. } => made,
            CallState::Waiting | CallState::Running => &[],
        }
    }
}

/// The most tasks a tidying may be of alone: as many as the model is shown of a folder's.
pub const MAX_JOB_TASKS: usize = 200;

/// What a recap's report goes over: the days from `from` to `to`, both in, and of the user's tasks those
/// the recap's filter on the device that asked lets through.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct RecapOf {
    pub from: Date,
    pub to: Date,
    #[serde(default, skip_serializing_if = "Picks::is_all")]
    #[ts(optional, as = "Option<Picks>")]
    pub filter: Picks,
    /// Of what is yet to be done of those days too, as the recap showed it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub todo: bool,
}

impl ForPlugins {
    /// The calls not done yet.
    pub fn left(&self) -> impl Iterator<Item = &PluginCall> {
        self.calls.iter().filter(|c| !matches!(c.state, CallState::Done { .. }))
    }
}

/// Text submitted for AI to organize into tasks in a folder, which goes once done, as the tasks come, or stays for what
/// plugins are to do of it;
/// or to tidy the folder's open tasks, which stays with its suggestions until they are taken; or a
/// request for a report on some days, which stays with the report.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiJob {
    pub id: AiJobId,
    pub folder_id: Option<FolderId>,
    /// Organizing for jobs recorded before there were kinds.
    #[serde(default)]
    pub kind: JobKind,
    pub text: JobText,
    pub local_time: LocalTime,
    /// Those of the device that asked, or asked again, for tasks it is to make with a due date and
    /// no reminders (docs/ai.md#提示词和结果); none when that device has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reminders: Option<DefaultReminders>,
    pub state: JobState,
    /// Why it failed; only when it has.
    pub error: Option<String>,
    /// Only when ready; none for a recap, as an empty list.
    #[serde(default)]
    pub suggestions: Option<Vec<Suggestion>>,
    /// Only while ready, or running: its calls being done then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub plugins: Option<ForPlugins>,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub day: Option<Date>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub time: Option<Time>,
    /// Of a stretch of the day dragged out in the calendar, which `time` ends: its start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub from_time: Option<Time>,
    /// A tidying whose suggestions are to be taken as they come, by whichever of the user's devices
    /// sees them first (docs/ai.md#整理文件夹).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub apply: bool,
    /// Only a tidying's, of these tasks alone, which its folder has in it (docs/ai.md#ai-修改); none for all the folder's.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<TaskId>>", optional)]
    pub tasks: Vec<TaskId>,
    /// Only a recap's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub recap: Option<RecapOf>,
    /// A recap's, in Markdown, once ready.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub report: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{from_value, json, to_value};

    #[test]
    fn suggestions_are_told_by_their_fields_and_read_as_kept_before() {
        let id = "019a4b2c-0000-7000-8000-000000000001";
        let was = json!({ "title": "官网", "description": "", "due": null });
        // As tidyings kept them before there were other kinds.
        let edit = json!({ "task": id, "title": "建好官网", "due": { "date": "2026-11-20" }, "after": [], "reason": "", "was": was });
        assert!(matches!(from_value::<Suggestion>(edit.clone()).unwrap(), Suggestion::Edit(e) if e.due.is_some() && e.unlink.is_empty()));
        assert_eq!(to_value(from_value::<Suggestion>(edit.clone()).unwrap()).unwrap(), edit);
        let cleared = json!({ "task": id, "due": null, "after": [], "reason": "", "was": was });
        assert!(matches!(from_value::<Suggestion>(cleared).unwrap(), Suggestion::Edit(e) if e.due == Some(None)));
        let kinds = [
            json!({ "delete": id, "reason": "", "was": was }),
            json!({ "create": id, "title": "新的", "after": [], "before": [id], "reason": "" }),
            json!({ "order": [id], "reason": "" }),
        ];
        for k in kinds {
            assert_eq!(to_value(from_value::<Suggestion>(k.clone()).unwrap()).unwrap(), k);
        }
    }
}
