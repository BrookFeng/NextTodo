// A twin of `crates/core/src/repeat.rs`; both are checked against `fixtures/repeat.json`.

import type { Due } from "../api/types/Due";
import type { Occurrence } from "../api/types/Occurrence";
import type { Op } from "../api/types/Op";
import type { Repeat } from "../api/types/Repeat";
import type { Task } from "../api/types/Task";
import { formatDue, minutesOf, nthWeekday, timeAt } from "./dates";
import type { Region } from "../api/types/Region";
import { holidayIn, regionName } from "./holidays";
import { dayName, dayOf, lunarDate, monthName, monthOf, monthOn } from "./lunar";
import { tr } from "../i18n";

/** Midnight UTC of a day, years before 100 included (`Date.UTC` takes them for 19xx). */
function utc(y: number, m: number, d: number): Date {
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, d);
  return t;
}

const DAY = 86_400_000;
const daysIn = (y: number, m: number) => utc(y, m + 1, 0).getUTCDate();
const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const iso = (t: Date) => `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;

/** The repeats by a region's days off (docs/design/repeat.md#重复): 每个法定工作日, 单休, 休息日 and 大小周. */
export type Workweek = "five" | "six" | "rest" | "alternate";

/** Monday to Friday, as `Repeat.days` has them, and the days of the others by days off. */
export const WORKDAYS = [1, 2, 3, 4, 5];
export const WORKWEEK_DAYS: Record<Workweek, number[]> = { five: WORKDAYS, six: [1, 2, 3, 4, 5, 6], rest: [6, 7], alternate: [1, 2, 3, 4, 5, 6] };

/** Which of them `r` is, if one: by its days whatever their order, as a plugin may write them. */
export function workweekOf(r: Repeat): Workweek | null {
  if (!r.legal) return null;
  if (r.big_week) return "alternate";
  const days = new Set(r.days);
  return days.has(6) ? (days.has(1) ? "six" : "rest") : "five";
}

/** Whether `day` is one of `r`'s, by its region's days off: one of its days of the week unless a day off, or a weekend
 * day worked to make up for one; for the days of rest, the other way round. Past the table, by the days of the week.
 * As `on_workweek` in Rust. */
function onWorkweek(day: Date, r: Repeat): boolean {
  const week = workweekOf(r);
  const h = holidayIn(iso(day), r.region ?? "CN");
  const weekday = (day.getUTCDay() + 6) % 7;
  // Saturday in a long week: one an even number of weeks from the one given.
  const longWeek = week === "six" || (week === "alternate" && (((Math.round((day.getTime() - utcDay(r.big_week!)) / DAY) - 5) % 14) + 14) % 14 === 0);
  const worked = h ? h === "work" : weekday < 5 || (weekday === 5 && longWeek);
  return worked !== (week === "rest");
}

/** The due date after `due`, the task done `today` (both `YYYY-MM-DD`): a step on from the start,
 * or as many as it takes to reach today, so that the times missed are made up for at once and today's
 * is still to do. On some days of the week or month, a step is to the next
 * of them: later that week or month, or in the first one `every` on; counted from the day done, from
 * `due` if done before it. Moved this time only, it steps
 * on from the day it was moved from, past `due`. Null when that was the last
 * time: the next is after `until`, past the year 9999, which dates don't go beyond, or past the lunar
 * calendar's table for a repeat by it. As `Repeat::next` in Rust. */
export function nextDue(r: Repeat, due: string, today: string): string | null {
  let next = stepped(r, due, today);
  while (next && r.skip_holidays && holidayIn(next, r.region ?? "CN") === "off") next = stepped(r, next, next);
  return next && !(r.until && next > r.until) ? next : null;
}

/** `nextDue`, days off or not and until whenever. */
function stepped(r: Repeat, due: string, today: string): string | null {
  // Done early, the first of the days from today on may be this very time again.
  const from = r.from === "due" ? (r.moved_from ?? due) : (r.days || r.legal) && due > today ? due : today;
  const [y, m, d] = from.split("-").map(Number);
  // The day `day` of the month `k` months on, or its last day if it has none.
  const inMonth = (k: number, day: number) => {
    const months = y * 12 + m - 1 + k;
    const [ny, nm] = [Math.floor(months / 12), (months % 12) + 1];
    return utc(ny, nm, Math.min(day, daysIn(ny, nm)));
  };
  const step = (k: number) =>
    r.unit === "month"
      ? // The end of a month stays the end of the month, the 28th or the 31st.
        inMonth(k * r.every, d === daysIn(y, m) ? 31 : d)
      : utc(y, m, d + k * r.every * (r.unit === "week" ? 7 : 1));
  const todayTime = r.from === "due" ? Math.max(utcDay(today), utcDay(due) + DAY) : utcDay(today);
  const startTime = utc(y, m, d).getTime();
  // After the start, and today or later.
  const counts = (day: Date) => day.getTime() > startTime && day.getTime() >= todayTime;
  const steppedOn = () => {
    let k = 1;
    while (step(k).getTime() < todayTime) k++;
    return step(k);
  };
  const onWeekdays = (days: number[]) => {
    const monday = d - ((utc(y, m, d).getUTCDay() + 6) % 7);
    for (let w = 0; ; w += r.every)
      for (let i = 0; i < 7; i++) {
        const day = utc(y, m, monday + 7 * w + i);
        if (days.includes(i + 1) && counts(day)) return day;
      }
  };
  const onMonthdays = (days: number[]) => {
    for (let k = 0; ; k += r.every)
      for (let i = 1; i <= 31; i++) {
        const day = inMonth(k, i);
        if (days.includes(i) && counts(day)) return day;
      }
  };
  const onLunarDays = (days: number[]) => {
    const month = monthOf(utc(y, m, d).getTime() / DAY);
    for (let k = 0; month !== undefined; k++) {
      const at = monthOn(month, k * r.every, r.every % 12 === 0);
      if (at === undefined) return undefined;
      for (let i = 1; i <= 30; i++) {
        const day = new Date(dayOf(at, i) * DAY);
        if (days.includes(i) && counts(day)) return day;
      }
    }
  };
  const onWorkweekDays = () => {
    for (let i = 1; ; i++) {
      const day = utc(y, m, d + i);
      if (counts(day) && onWorkweek(day, r)) return day;
    }
  };
  const onShift = (days: number[], first: string) => {
    for (let i = 1; ; i++) {
      const day = utc(y, m, d + i);
      const n = Math.round((day.getTime() - utcDay(first)) / DAY);
      if (counts(day) && days.includes((((n % r.every) + r.every) % r.every) + 1)) return day;
    }
  };
  const next = r.legal
    ? onWorkweekDays()
    : r.cycle_from
      ? onShift(r.days!, r.cycle_from)
      : !r.days
        ? steppedOn()
        : r.lunar
          ? onLunarDays(r.days)
          : r.unit === "week"
            ? onWeekdays(r.days)
            : onMonthdays(r.days);
  return next && next.getUTCFullYear() <= 9999 ? iso(next) : null;
}

/** The day the time due `due` is in its repeat: the one it was moved from this time only, else its
 * own. As `Due::usual` in Rust. */
export const usual = (due: Due) => due.repeat?.moved_from ?? due.date;

/** Where `start`, at `startTime`, goes as `due` is due `next` time. As `Due::next_start` in Rust. */
export function nextStart(due: Due, start: string, startTime: string | undefined, next: string): string {
  const from = usual(due);
  const byUsual = start < from || (start === from && (!startTime || !due.time || startTime <= due.time));
  return shifted(start, byUsual ? from : due.date, next);
}

/** `due` the `next` time, no longer moved. As `Due::moved_on` in Rust. */
export function movedOn(due: Due, next: string): Due {
  const moved = moveTo(due, next);
  if (!due.repeat?.moved_from) return moved;
  const { moved_from: _, ...repeat } = due.repeat;
  return { ...moved, repeat };
}

/** `due` due on `date`, its span starting as long before it. As `Due::move_to` in Rust. */
export const moveTo = (due: Due, date: string): Due =>
  due.from ? { ...due, date, from: { ...due.from, date: shifted(due.from.date, due.date, date) } } : { ...due, date };

/** When `due`'s span starts as the whole span is moved, due on `date` at `time` (none for a date alone): as
 * many days, and minutes while both have a time; losing its time, gone on the day it is then due, else
 * keeping its day; getting one, starting at it (docs/design/dates.md#时段, docs/ui/drag.md). */
export function fromMoved(due: Due, date: string, time: string | undefined): { date: string; time?: string } | undefined {
  const f = due.from;
  if (!f) return undefined;
  if (f.time && due.time && time) {
    const at = (d: string, t: string) => utcDay(d) + minutesOf(t) * 60_000;
    const ms = at(f.date, f.time) + at(date, time) - at(due.date, due.time);
    const on = iso(new Date(ms));
    return { date: on, time: timeAt((ms - utcDay(on)) / 60_000) };
  }
  const on = shifted(f.date, due.date, date);
  if (time) return { date: on, time };
  return on < date ? { date: on } : undefined;
}

/** Whether a task due `due`, done `today`, is done for good: it repeats, and this was the last time. */
export const lastTime = (due: Due, today: string) => due.repeat !== undefined && nextDue(due.repeat, due.date, today) === null;

/** Where skipping the time due `due` moves it `today`, never back: skipped early, one counted from the
 * day done is counted from its due date. Null when that was the last time. */
export const skipTo = (due: Due, today: string) => (due.repeat ? nextDue(due.repeat, due.date, due.date > today ? due.date : today) : null);

/** The due date a paused task due `due` is taken up again with `today`, as `Repeat::resumed` in Rust
 * (docs/design/repeat.md#暂停); null when it stays as it is. */
export function resumeTo(r: Repeat, due: string, today: string): string | null {
  if (due >= today) return null;
  const next = r.from === "due" ? nextDue(r, due, today) : today;
  return next !== null && !(r.until && next > r.until) ? next : null;
}

/** The change taking paused task `t` up again `today`: a past due date, and the start with it, moved on
 * from today (docs/design/repeat.md#暂停). */
export function resumeOp(t: Task, today: string): Extract<Op, { op: "task.update" }> {
  const next = t.due?.repeat ? resumeTo(t.due.repeat, t.due.date, today) : null;
  if (!t.due || !next) return { op: "task.update", id: t.id, paused: false };
  return { op: "task.update", id: t.id, paused: false, due: movedOn(t.due, next), ...(t.start && { start: nextStart(t.due, t.start, t.start_time, next) }) };
}

/** Whether a task can skip to its next time `today`: it repeats, is to do, and this isn't the last time. */
export const skippable = (t: Task, today: string) => t.done_at === null && t.due !== null && skipTo(t.due, today) !== null;

/** The change skipping task `t`'s time due now, `today`, the start moved on with it; none when that is its last time
 * (docs/design/repeat.md#重复). */
export function skipOp(t: Task, today: string): Extract<Op, { op: "task.update" }> | null {
  const next = t.due && skipTo(t.due, today);
  if (!t.due || !next) return null;
  return { op: "task.update", id: t.id, due: movedOn(t.due, next), ...(t.start && { start: nextStart(t.due, t.start, t.start_time, next) }) };
}

/** The time a task is due now, should it repeat, as `Task::occurrence` in Rust has it. */
export const occurrence = (t: Task): Occurrence | undefined => (t.due?.repeat ? { due: t.due.date, completions: t.completions?.count ?? 0 } : undefined);

/** The date `days` days after `date`, but no later than 9999-12-31: dates go no further. */
export function plus(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = utc(y, m, d + days);
  return t.getUTCFullYear() > 9999 ? "9999-12-31" : iso(t);
}

/** The moment `date` begins in UTC, to count days by alike in every time zone. */
function utcDay(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return utc(y, m, d).getTime();
}

/** How many days `date` is before `due`; below 0 for one after it. */
export const daysBefore = (date: string, due: string) => Math.round((utcDay(due) - utcDay(date)) / 864e5);

/** `date` moved as many days as `from` moved to `to`: a start date kept as far before its due date. */
export function shifted(date: string, from: string, to: string): string {
  return iso(new Date(utcDay(date) + utcDay(to) - utcDay(from)));
}

/** The first day from `date` on that a repeat on `days` falls on: days of the week, 1 for Monday, or of
 * the month, a month's last for those it lacks (docs/ui/dialogs.md). Null when none is before 10000. */
export function firstPicked(date: string, weekly: boolean, days: number[]): string | null {
  for (let t = new Date(utcDay(date)); t.getUTCFullYear() <= 9999; t = new Date(t.getTime() + DAY)) {
    const last = daysIn(t.getUTCFullYear(), t.getUTCMonth() + 1);
    if (weekly ? days.includes(((t.getUTCDay() + 6) % 7) + 1) : days.some((n) => Math.min(n, last) === t.getUTCDate())) return iso(t);
  }
  return null;
}

/** The first day from `date` on that a shift (轮班) of `every` days from `first` is on, `days` of each. */
export function firstOnShift(date: string, first: string, every: number, days: number[]): string {
  const n = daysBefore(first, date);
  const k = Array.from({ length: every }, (_, i) => i).find((i) => days.includes((((n + i) % every) + every) % every + 1))!;
  return plus(date, k);
}

/** One of the repeats by days off, by `region`'s, which it names when not mainland China's. */
export function workweekLabel(week: Workweek, region: Region): string {
  const name = { five: tr("每个法定工作日"), six: tr("单休"), rest: tr("休息日"), alternate: tr("大小周") }[week];
  return region === "CN" ? name : tr("{{v1}}（{{v2}}）", { v1: name, v2: regionName(region) });
}

/** `每天`, `每 2 周`, `每 3 个月`, `每个工作日`, `每个法定工作日`, `单休（香港）`, `4 天一轮的第 1、2 天`, `每天，跳过放假`, `每 2 周的周二、四`,
 * `每月 1、15 号`, `每月 15 号、最后一天`, `每年`; by the lunar calendar `农历每月初一、十五`, `每年农历八月十五`, its month that of
 * the task `due`. As the command line has them too. */
export const repeatLabel = (r: Repeat, due: string) => skipping(r, periodLabel(r, due));

/** `label`, of `r`, saying it skips the days off if it does. */
export function skipping(r: Repeat, label: string): string {
  if (!r.skip_holidays) return label;
  return r.region ? tr("{{repeat}}，跳过放假（{{region}}）", { repeat: label, region: regionName(r.region) }) : tr("{{repeat}}，跳过放假", { repeat: label });
}

/** The Monday of `date`'s week. */
export const mondayOf = (date: string) => plus(date, -((new Date(utcDay(date)).getUTCDay() + 6) % 7));

/** Whether the week of `date` is a long one of a 大小周 with the long week of Monday `bigWeek`. */
export const longWeek = (bigWeek: string, date: string) => ((daysBefore(bigWeek, mondayOf(date)) % 14) + 14) % 14 === 0;

/** `repeatLabel` but for skipping the days off. */
export function periodLabel(r: Repeat, due: string): string {
  if (r.days && r.lunar) {
    const days = r.days.map(dayName).join(tr("、"));
    // Picked past the table in the editor, which says so before it is saved.
    const l = lunarDate(due);
    const month = l ? monthName(l.month) : "";
    if (r.every === 1) return tr("农历每月{{days}}", { days });
    if (r.every === 12) return tr("每年农历{{month}}{{days}}", { month, days });
    return r.every % 12 === 0 ? tr("每 {{count}} 年的农历{{month}}{{days}}", { count: r.every / 12, month, days }) : tr("农历每 {{count}} 个月的{{days}}", { count: r.every, days });
  }
  if (r.legal) return workweekLabel(workweekOf(r)!, r.region ?? "CN");
  if (r.cycle_from) return tr("{{count}} 天一轮的第 {{days}} 天", { count: r.every, days: r.days!.join(tr("、")) });
  if (r.days && r.unit === "week") {
    if (r.every === 1 && r.days.join() === WORKDAYS.join()) return tr("每个工作日");
    const names = r.days.map((d) => nthWeekday(d - 1)).join(tr("、"));
    return r.every > 1 ? tr("每 {{count}} 周的周{{names}}", { count: r.every, names }) : tr("每周{{names}}", { names });
  }
  if (r.days) {
    // The 31st is the last day of every month.
    const [days, last] = [r.days.filter((d) => d !== 31).join(tr("、")), r.days.includes(31)];
    const count = r.every;
    if (count > 1) {
      if (!days) return tr("每 {{count}} 个月的最后一天", { count });
      return last ? tr("每 {{count}} 个月的 {{days}} 号、最后一天", { count, days }) : tr("每 {{count}} 个月的 {{days}} 号", { count, days });
    }
    if (!days) return tr("每月最后一天");
    return last ? tr("每月 {{days}} 号、最后一天", { days }) : tr("每月 {{days}} 号", { days });
  }
  if (r.unit === "month" && r.every % 12 === 0) return r.every === 12 ? tr("每年") : tr("每 {{count}} 年", { count: r.every / 12 });
  const count = r.every;
  if (r.unit === "day") return count > 1 ? tr("每 {{count}} 天", { count }) : tr("每天");
  if (r.unit === "week") return count > 1 ? tr("每 {{count}} 周", { count }) : tr("每周");
  return count > 1 ? tr("每 {{count}} 个月", { count }) : tr("每月");
}

/** `每天，到12月19日`: how a task due `due` repeats, and until when if it ends. */
export const repeatText = (r: Repeat, due: string, now: Date) =>
  r.until ? tr("{{repeat}}，到{{until}}", { repeat: repeatLabel(r, due), until: formatDue({ date: r.until }, now) }) : repeatLabel(r, due);
