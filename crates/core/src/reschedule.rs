//! 改期: a task due on another day, and those after it put off with it, as the web app's `domain/reschedule.ts` has it
//! (docs/ui.md#事项菜单, docs/design/dates.md#后续一并顺延). Checked against `fixtures/reschedule.json` and `fixtures/put-off.json`.

use std::collections::BTreeMap;

use crate::board::{Board, behind};
use crate::model::{Date, Due, RepeatFrom, Task, TaskId, follow};
use crate::ops::TaskUpdate;

/// The tasks put off, and those that can't be, repeating until before then.
#[derive(Default)]
pub struct PutOff<'a> {
    pub moved: Vec<TaskUpdate>,
    pub late: Vec<&'a Task>,
}

/// Whether `t` repeats until before `date`, which it cannot then be due on.
pub fn past_until(t: &Task, date: &Date) -> bool {
    t.due.as_ref().and_then(|d| d.repeat.as_ref()?.until.as_ref()).is_some_and(|until| until < date)
}

/// What puts off the tasks after `tasks`, each due as given with it, that would be due too soon for them: the first after one by as
/// few days as have it done in time, and the others after it by as many, the time between them as it was. After several
/// of `tasks`, by the most; none of `tasks` themselves.
pub fn put_off<'a>(b: &Board<'a>, tasks: &[(&Task, &Due)]) -> PutOff<'a> {
    let mut by: BTreeMap<TaskId, (&'a Task, u32)> = BTreeMap::new();
    for (t, due) in tasks {
        let after = b.to_make_after(t);
        let Some(days) = after.first().and_then(|first| behind(due, first)) else { continue };
        for a in after.into_iter().filter(|a| tasks.iter().all(|(t, _)| t.id != a.id)) {
            let most = by.entry(a.id).or_insert((a, days));
            most.1 = most.1.max(days);
        }
    }
    let mut off = PutOff::default();
    for (a, days) in by.into_values() {
        let to = a.due.as_ref().expect("one with a deadline").date.plus(days);
        if past_until(a, &to) { off.late.push(a) } else { off.moved.extend(rescheduled(b, a, &to)) }
    }
    off
}

/// What has `t` due on `date`: its span whole, at its time and with its reminders as they were, the time it can be done
/// from going along; one that repeats by its due date for this time only. None when it is due that day already.
pub fn rescheduled(b: &Board, t: &Task, date: &Date) -> Option<TaskUpdate> {
    let mut start = None;
    let due = match (&t.due, &t.due_after) {
        (Some(was), None) => {
            if was.date == *date {
                return None;
            }
            let mut due = was.clone();
            due.move_to(date.clone());
            if let Some(r) = due.repeat.as_mut().filter(|r| r.from == RepeatFrom::Due) {
                r.moved_from = Some(was.usual().clone()).filter(|usual| usual != date);
            }
            due
        }
        // Due some days after its prerequisites, it is due that day from now on, even the day worked out.
        (_, Some(after)) => Due { date: date.clone(), at: after.at.clone(), remind_on: after.remind_on.clone(), repeat: None, from: None },
        (None, None) => {
            let given = |timed| b.prefs().reminders.as_ref().map_or_else(Vec::new, |d| d.for_due(timed));
            let remind = follow(&[], None, Some(false), given, t.start_reminders.len() + t.remind_at.len());
            Due::new(date.clone(), None, remind, None, None).expect("default reminders fit a date")
        }
    };
    if let Some(from) = &t.start {
        if let Some(was) = &t.due {
            // Repeating by its due date, it goes along only where the later times still start where they would
            // (docs/design/repeat.md#重复).
            let to = from.shifted(&was.date, date);
            let time = t.start_time.as_ref();
            let by_due = due.repeat.as_ref().is_some_and(|r| r.from == RepeatFrom::Due);
            if !by_due || due.next_start(&to, time, date) == was.next_start(from, time, date) {
                start = Some((to, t.start_time.clone()));
            }
        } else if from >= date {
            // Not to start after it is due: that day, by its time at the latest.
            let late = t.start_time.as_ref().zip(due.at.as_ref()).filter(|(start, at)| **start > at.time).map(|(_, at)| at.time.clone());
            if from > date || late.is_some() {
                start = Some((date.clone(), late));
            }
        }
    }
    let (start, start_time) = start.map_or((None, None), |(date, time)| (Some(Some(date)), time.map(Some)));
    Some(TaskUpdate { due: Some(Some(due)), start, start_time, ..TaskUpdate::of(t.id) })
}
