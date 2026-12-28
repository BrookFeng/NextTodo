//! What was done over some days, what is overdue of them and what is yet to be done (docs/ui/recap.md), as `recap` and
//! `planned` in apps/web/src/domain/recap.ts have it: the fixtures in fixtures/board.json check both.

use std::collections::HashMap;

use crate::board::{Board, Now};
use crate::calendar::{ending_record, times};
use crate::model::{Date, Due, FolderId, Show, Task, Time};

/// The most days a recap goes over, from its first to its last: a year's.
pub const RECAP_DAYS: i64 = 366;

/// A task done over the days: `count` times, the last on `last`.
pub struct Recapped<'a> {
    pub task: &'a Task,
    pub count: usize,
    pub last: Date,
}

pub struct Recap<'a> {
    /// By folder, in the order of the folders, then by when last done: of a day, those repeating first, of which only the day
    /// is known.
    pub done: Vec<Recapped<'a>>,
    /// Open, due over the days and past due now, by when.
    pub overdue: Vec<&'a Task>,
}

/// A task yet to be done over the days: `count` times, the first due on `first`.
pub struct Planned<'a> {
    pub task: &'a Task,
    pub count: usize,
    pub first: Date,
}

/// Whether `due` has gone by at `now`: an earlier day, or today at a time now past.
fn past(due: &Due, now: &Now) -> bool {
    due.date < now.today || (due.date == now.today && due.time().zip(now.time.as_ref()).is_some_and(|(at, time)| at <= time))
}

/// Whether task `t`'s due date has gone by at `now`.
pub fn past_due(t: &Task, now: &Now) -> bool {
    t.due.as_ref().is_some_and(|d| past(d, now))
}

/// Of the tasks `keep` lets through, those a recap goes over.
fn goes_over(b: &Board, t: &Task, keep: impl Fn(&Task) -> bool) -> bool {
    b.mine(t) && b.shows(t.folder_id, Show::Tree) && keep(t)
}

/// What the user did of the tasks `keep` lets through from `from` to `to`, both in: those not repeating by the
/// day `day_of` puts the time they were done on, those repeating by the times done; not those given up. And what of them is
/// overdue now.
pub fn recap<'a>(b: &Board<'a>, from: &Date, to: &Date, day_of: impl Fn(i64) -> Date, keep: impl Fn(&Task) -> bool) -> Recap<'a> {
    let within = |d: &Date| (from..=to).contains(&d);
    let kept = |t: &Task| goes_over(b, t, &keep);
    // With the days done, when: known only of one done for good.
    let mut days: HashMap<_, (&'a Task, Vec<Date>, Option<i64>)> = HashMap::new();
    for r in b.completions().iter().filter(|r| !r.deleted && within(&r.done)) {
        if let Some(t) = b.task(r.task_id).filter(|t| kept(t)) {
            days.entry(t.id).or_insert((t, Vec::new(), None)).1.push(r.done.clone());
        }
    }
    // Done for good: by its record when it repeated, which is there already.
    for t in b.tasks().filter(|t| !t.dropped && kept(t)) {
        if let Some(d) = t.done_at.map(&day_of).filter(within)
            && ending_record(b, t).is_none()
        {
            let of = days.entry(t.id).or_insert((t, Vec::new(), None));
            of.1.push(d);
            of.2 = t.done_at;
        }
    }
    let mut order: Vec<&'a Task> = days.values().map(|(t, ..)| *t).collect();
    b.sort(&mut order);
    let rank: HashMap<_, usize> = order.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let mut folders: HashMap<Option<FolderId>, usize> = HashMap::new();
    for t in &order {
        let n = folders.len();
        folders.entry(t.folder_id).or_insert(n);
    }
    let at: HashMap<_, Option<i64>> = days.iter().map(|(id, (_, _, at))| (*id, *at)).collect();
    let mut done: Vec<Recapped> = days
        .into_values()
        .map(|(task, list, _)| Recapped { task, count: list.len(), last: list.into_iter().max().expect("done once at least") })
        .collect();
    done.sort_by_cached_key(|d| (folders[&d.task.folder_id], d.last.clone(), at[&d.task.id], rank[&d.task.id]));
    let mut overdue: Vec<&'a Task> =
        b.tasks().filter(|t| b.active(t) && t.due.as_ref().is_some_and(|d| within(&d.date)) && past_due(t, b.now()) && kept(t)).collect();
    b.by_due(&mut overdue);
    Recap { done, overdue }
}

/// What the user is yet to do of the tasks `keep` lets through from `from` to `to`, both in: the open ones due then or with
/// their span over those days, a repeating one each time, but for a time past due now, which is overdue. By folder, in the
/// order of the folders, then by when first due.
pub fn planned<'a>(b: &Board<'a>, from: &Date, to: &Date, keep: impl Fn(&Task) -> bool) -> Vec<Planned<'a>> {
    let mut tasks: Vec<&Task> = b.tasks().filter(|t| b.active(t) && goes_over(b, t, &keep)).collect();
    b.sort(&mut tasks);
    let mut list: Vec<Planned> = tasks
        .into_iter()
        .filter_map(|task| {
            let mut ahead = times(task.due.as_ref()?, to).filter(|at| at.date >= *from && !past(at, b.now()));
            let first = ahead.next()?.date;
            Some(Planned { task, count: 1 + ahead.count(), first })
        })
        .collect();
    let time = |p: &Planned<'a>| p.task.due.as_ref().and_then(Due::time).map_or("24:00", Time::as_str);
    for folder in list.chunk_by_mut(|a, b| a.task.folder_id == b.task.folder_id) {
        // Stable: those due at once in manual order.
        folder.sort_by(|a, b| (&a.first, time(a)).cmp(&(&b.first, time(b))));
    }
    list
}
