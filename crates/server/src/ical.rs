//! The calendar to subscribe to (docs/design/ical.md): what is due, as iCalendar (RFC 5545) events,
//! read with the secret of a `calendar` token in the path.

use axum::extract::{Path, State};
use axum::http::header;
use axum::response::IntoResponse;
use nexttodo_core::board::{Board, Now};
use nexttodo_core::calendar::{due_between, ended_between, ending_record};
use nexttodo_core::model::{BuiltIn, Completion, Date, Enabled, Task, Time};
use nexttodo_core::tr;

use crate::error::ApiError;
use crate::{AppState, auth, store};

const DAY_MS: i64 = 86_400_000;
/// How far the calendar goes back and on, in days: three months and six.
const BACK: i64 = 92;
const ON: u32 = 183;

pub async fn feed(State(st): State<AppState>, Path(file): Path<String>) -> Result<impl IntoResponse, ApiError> {
    let secret = file.strip_suffix(".ics").ok_or_else(|| ApiError::unauthenticated(tr!("订阅链接错误或已停用")))?;
    let user = auth::calendar_user(&st, secret.to_owned()).await?;
    let now = st.clock.now();
    let body = st
        .db
        .call(move |c| {
            let snap = store::shown(c, &user)?;
            let b = Board::new(&snap, Now::utc(now), &user);
            if b.built_in(BuiltIn::Ical) == Enabled::OFF {
                return Err(ApiError::not_found(tr!("日历订阅已停用")));
            }
            Ok(calendar(&b, now))
        })
        .await?;
    Ok(([(header::CONTENT_TYPE, "text/calendar; charset=utf-8")], body))
}

/// The calendar as of `now`, milliseconds since 1970-01-01.
fn calendar(b: &Board, now: i64) -> String {
    let (from, to) = (Date::utc(now - BACK * DAY_MS), b.now().today.plus(ON));
    let stamp = stamp(now);
    let mut out = String::new();
    for line in [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//NextTodo//NextTodo//ZH",
        "CALSCALE:GREGORIAN",
        "X-WR-CALNAME:NextTodo",
        "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
        "X-PUBLISHED-TTL:PT1H",
    ] {
        put(&mut out, line);
    }
    for (date, list) in due_between(b, &from, &to) {
        for d in list {
            event(&mut out, b, d.task, &date, if d.later { When::Later } else { When::Now }, &stamp);
        }
    }
    for (date, list) in ended_between(b, &from, &to) {
        for d in list.into_iter().filter(|d| d.record.is_some() || !d.task.dropped) {
            event(&mut out, b, d.task, &date, When::Ended(d.record), &stamp);
        }
    }
    put(&mut out, "END:VCALENDAR");
    out
}

/// Which time of a task an event is.
#[derive(Clone, Copy)]
enum When<'a> {
    /// As it is due now.
    Now,
    /// A time a repeating one will be due after that.
    Later,
    /// Ended, done or given up; or, with its record, a time a repeating one was done.
    Ended(Option<&'a Completion>),
}

/// `task` due on `date`, `when` it is. The same event whatever becomes of it, done, moved: a task's, but for a
/// repeating one's time, its date's, and should it be due that day again, which time it is, as `again` counts them.
fn event(out: &mut String, b: &Board, task: &Task, date: &Date, when: When, stamp: &str) {
    let (done, record) = match when {
        When::Ended(record) => (true, record.or_else(|| ending_record(b, task))),
        When::Now | When::Later => (false, None),
    };
    let day = date.as_str().replace('-', "");
    // A time not done yet is as its record will be: after those of the times due that day done before.
    let next = || b.completions().iter().filter(|r| r.task_id == task.id && r.due == *date).map(|r| r.again + 1).max().unwrap_or(0);
    let again = record.map(|r| r.again).or_else(|| task.due.as_ref().is_some_and(|d| d.repeat.is_some()).then(next));
    let uid = match again {
        Some(0) => format!("{}-{day}", task.id),
        Some(again) => format!("{}-{day}-{again}", task.id),
        None => task.id.to_string(),
    };
    let mut title = if done { format!("✓ {}", task.title.as_str()) } else { task.title.as_str().to_owned() };
    if !b.mine(task) && !task.assignees.is_empty() {
        let names: Vec<&str> = task.assignees.iter().map(|id| b.person(id).map_or(id.as_str(), |p| p.display_name.as_str())).collect();
        title = tr!("{{v1}}（{{v2}}）", v1 = title, v2 = names.join(&tr!("、")));
    }
    put(out, "BEGIN:VEVENT");
    put(out, &format!("UID:{uid}@nexttodo"));
    put(out, &format!("DTSTAMP:{stamp}"));
    match task.due.as_ref().and_then(|d| d.at.as_ref()) {
        // Floating, as the app has it: the same time of day wherever the calendar is.
        // Said as no time taken, and the whole day, as some calendars add an hour to what says nothing.
        Some(at) => {
            let time = |t: &Time| format!("{day}T{}00", t.as_str().replace(':', ""));
            // From its start, at a time earlier on the day it is due, as the calendar's timeline draws it.
            match start_on(task, date, matches!(when, When::Later | When::Ended(Some(_)))).filter(|start| **start < at.time) {
                Some(start) => {
                    put(out, &format!("DTSTART:{}", time(start)));
                    put(out, &format!("DTEND:{}", time(&at.time)));
                }
                None => {
                    put(out, &format!("DTSTART:{}", time(&at.time)));
                    put(out, "DURATION:PT0S");
                }
            }
        }
        None => {
            put(out, &format!("DTSTART;VALUE=DATE:{day}"));
            put(out, "DURATION:P1D");
        }
    }
    put(out, &format!("SUMMARY:{}", text(&title)));
    if task.folder_id.is_some() {
        put(out, &format!("DESCRIPTION:{}", text(&b.path(task.folder_id))));
    }
    // A deadline, not time taken.
    put(out, "TRANSP:TRANSPARENT");
    put(out, "END:VEVENT");
}

/// The time `task` starts at, should it start on `date`: another time it repeats (`again`), its start moved there as
/// its due date is, as apps/web/src/domain/timegrid.ts has it.
fn start_on<'a>(task: &'a Task, date: &Date, again: bool) -> Option<&'a Time> {
    let (due, start) = (task.due.as_ref()?, task.start.as_ref()?);
    let time = task.start_time.as_ref();
    let day = if again { due.next_start(start, time, date) } else { start.clone() };
    time.filter(|_| day == *date)
}

/// `ms` milliseconds since 1970-01-01, in UTC: `20261203T101500Z`.
fn stamp(ms: i64) -> String {
    let seconds = ms.rem_euclid(DAY_MS) / 1000;
    let day = Date::utc(ms).as_str().replace('-', "");
    format!("{day}T{:02}{:02}{:02}Z", seconds / 3600, seconds / 60 % 60, seconds % 60)
}

/// A TEXT value, escaped.
fn text(s: &str) -> String {
    s.replace('\\', "\\\\").replace(';', "\\;").replace(',', "\\,").replace("\r\n", "\\n").replace(['\n', '\r'], "\\n")
}

/// A content line, folded at 75 bytes, never inside a character, and ended with CRLF.
fn put(out: &mut String, line: &str) {
    let mut room = 75;
    for c in line.chars() {
        if c.len_utf8() > room {
            out.push_str("\r\n ");
            room = 74;
        }
        out.push(c);
        room -= c.len_utf8();
    }
    out.push_str("\r\n");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_lines_fold_at_75_bytes_between_characters() {
        let mut out = String::new();
        let line = format!("SUMMARY:{}", text(&"装修，买灯;换插座".repeat(5)));
        put(&mut out, &line);
        let parts: Vec<&str> = out.trim_end_matches("\r\n").split("\r\n ").collect();
        assert!(parts.len() > 1 && parts.iter().enumerate().all(|(i, p)| p.len() + usize::from(i > 0) <= 75), "{parts:?}");
        assert_eq!(parts.concat(), line);
        assert_eq!(text("a,b;c\\d\ne"), r"a\,b\;c\\d\ne");
    }
}
