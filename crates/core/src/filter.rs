//! Which tasks a filter picks (docs/ui/next.md#接下来的筛选).
//! The web app has a TypeScript twin of this module, `next-filter.ts`; both are checked against
//! `fixtures/board.json`.

use std::collections::HashMap;

use crate::board::{Board, FolderPicks, Status, making};
use crate::model::{BadgeText, ByDue, Date, Due, FilterDue, FilterState, Picks, PluginBadge, PluginId, Task, TaskId};

/// Whether the folders `filter` goes by are gone, all of them: deleted, archived, no longer shared or out of the folder tree.
pub fn folders_gone(b: &Board, filter: &Picks) -> bool {
    !filter.folders.is_empty() && !filter.folders.iter().any(|f| f.is_none_or(|id| b.in_tree(id)))
}

/// Whether `filter`, as kept, lets each task through, going by `badges`: folders ticked that are gone count no more, all there
/// are when none is left (`folders_gone`, docs/design/tags.md#筛选). For “接下来” (`next`), by the folders hidden from it
/// too (`Board::picks`).
pub fn passes<'a>(b: &'a Board, filter: &'a Picks, badges: &'a [PluginBadge], next: bool) -> impl Fn(&Task) -> bool + 'a {
    let mut folders: Vec<_> = filter.folders.iter().copied().filter(|f| f.is_none_or(|id| b.in_tree(id))).collect();
    let gone = folders_gone(b, filter);
    if folders.is_empty() {
        folders.push(None);
    }
    move |t| {
        let has = |(p, texts): (&PluginId, &Vec<BadgeText>)| {
            badges.iter().any(|x| x.task == t.id && x.plugin == *p && texts.contains(x.badge.text_on(t.due.as_ref().map(|d| &d.date))))
        };
        let by = FolderPicks { folders: &folders, except_folders: &filter.except_folders, direct: filter.direct && !gone };
        b.picks(t.folder_id, by, next)
            && (t.starred || !filter.starred)
            && (filter.tags.is_empty() || filter.tags.iter().any(|g| t.tags.contains(g)))
            && (!filter.every_tag || filter.tags.iter().all(|g| t.tags.contains(g)))
            && !filter.except_tags.iter().any(|g| t.tags.contains(g))
            && filter.badges.iter().all(has)
            && !filter.except_badges.iter().any(has)
            && filter.assignee.as_ref().is_none_or(|who| match who {
                Some(who) => t.assignees.contains(who),
                None => t.assignees.is_empty() && b.share(t.folder_id).is_some(),
            })
            // By the days in UTC, for it to be the same wherever it is worked out.
            && filter.idle.is_none_or(|n| b.now().today.days_after(&Date::utc(t.updated_at)) >= i64::from(u16::from(n)))
    }
}

/// Whether task `t` is, as a filter's page has it, one that can be done, as those ended were, or one that can't yet, put aside too.
pub fn in_state(b: &Board, state: FilterState, t: &Task) -> bool {
    matches!(b.status(t), Status::Waiting { .. } | Status::Paused | Status::Archived) == (state == FilterState::Waiting)
}

/// What can't be done yet, as a filter's page by `state` lists it, but for those the rest of the filter leaves out: those waiting;
/// on one of those alone, the paused ones after them (docs/ui/pages.md#更多条件).
pub fn held<'a>(b: &Board<'a>, state: Option<FilterState>) -> Vec<&'a Task> {
    let mut held = b.waiting();
    if state == Some(FilterState::Waiting) {
        held.extend(b.paused());
    }
    held
}

/// Whether repeating task `t` is done with for today: done today, it is next to be done, by `due_by`, on a later one.
pub fn done_with(b: &Board, due_by: &HashMap<TaskId, (&Task, &Due)>, t: &Task) -> bool {
    b.done_today(t) && making(due_by, t).is_some_and(|(date, _)| date > b.now().today.as_str())
}

/// Whether “接下来” leaves repeating task `t` out today, but where it is picked by the days to come: done with, by `due_by`, it
/// comes back tomorrow, as the user has set (docs/design.md#接下来).
pub fn rests(b: &Board, due_by: &HashMap<TaskId, (&Task, &Due)>, t: &Task) -> bool {
    b.prefs().rest_repeats == Some(true) && done_with(b, due_by, t)
}

/// Whether each task is to be done as `by` has it as of `today`, by `due_by`, the deadlines of others they are to make.
pub fn made_by<'a>(by: ByDue, due_by: &'a HashMap<TaskId, (&'a Task, &'a Due)>, today: &Date) -> impl Fn(&'a Task) -> bool + 'a {
    let [today, tomorrow] = [0, 1].map(|n| today.plus(n));
    let last = today.plus(by.days.map_or(7, |n| u16::from(n).into()));
    move |t| match (by.due, making(due_by, t)) {
        (due, None) => due == FilterDue::Never || by.undated,
        (FilterDue::Today, Some((date, _))) => date <= today.as_str(),
        (FilterDue::Tomorrow, Some((date, _))) => date == tomorrow.as_str(),
        (FilterDue::Week, Some((date, _))) => date <= last.as_str(),
        (FilterDue::Never, Some(_)) => false,
    }
}
