// The dialog of a task's dates and reminders: its due date, how it repeats, its start, each with a month to
// pick the day in and a row for the time (day-time.tsx).

import { ChevronsUpDown } from "lucide-react";
import { Popover } from "radix-ui";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Region } from "../api/types/Region";
import type { Remind } from "../api/types/Remind";
import type { RemindAt } from "../api/types/RemindAt";
import type { Repeat } from "../api/types/Repeat";
import type { Task } from "../api/types/Task";
import type { RepeatFrom } from "../api/types/RepeatFrom";
import type { RepeatUnit } from "../api/types/RepeatUnit";
import { day, follow, formatDue, inOrder, isoDate, minutesOf, nthWeekdayCircle, nthWeekdayLong, startInOrder, startLabel, timeAt, upperFirst } from "../domain/dates";
import type { TaskFields } from "../domain/apply";
import { dueAfterOn } from "../domain/apply/check";
import type { Timing } from "../domain/reminders";
import { dayName, lunarDate, lunarText } from "../domain/lunar";
import { daysBefore, firstInTurn, firstNth, firstOnShift, firstPicked, mondayOf, nextDue, nthOf, plus, repeatLabel, resized, rotated, sameRule, SIX_DAYS, turnOf, usual, WEEKEND, WORKDAYS } from "../domain/repeat";
import { dueDefaults, fromDefaults, startDefaults, lastPickedGiven } from "../remind-settings";
import { useBuiltIn, useView } from "../session";
import { useBack } from "../ui/back";
import { Seg, Select, Stepper, Switch } from "../ui/controls";
import { Fold } from "../ui/fold";
import { Modal, RootContext, SafeAreaContext, useFeedback } from "../ui/feedback";
import { useNow } from "../ui/hooks";
import { useReveal } from "../ui/reveal";
import { Icon } from "../ui/icons";
import { useMarkedRegion } from "./daynote";
import { regionName } from "../domain/holidays";
import { Calendar, Controls, TimeRow } from "./day-time";
import { Reminders } from "./remind";
import { useQuickDays } from "./reschedule";
import { tr } from "../i18n";

/** The units of a repeat every `n` of them. */
const units = (n: number): [RepeatUnit | "year", string][] => [
  ["day", tr("天", { count: n })],
  ["week", tr("周", { count: n })],
  ["month", tr("个月", { count: n })],
  ["year", tr("年", { count: n })],
];

/** Whether what the dialog makes is what the task has, whatever order its fields were written in. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return Object.keys(x).length === Object.keys(y).length && Object.keys(x).every((k) => same(x[k], y[k]));
}

/** As the dialog writes a due: with no reminders, no list of them. */
function listless<T extends { reminders?: Remind[] }>(d: T | null | undefined) {
  if (!d?.reminders || d.reminders.length) return d;
  const { reminders: _, ...rest } = d;
  return rest;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];
/** The longest a start is counted back from the due date. */
const MAX_AHEAD = 365;
/** Whether a start on `start` is counted back from a due date on `due`: not after it, nor further back than that goes. */
const countsBack = (start: string, due: string) => daysBefore(start, due) >= 0 && daysBefore(start, due) <= MAX_AHEAD;

/** The sides of the dialog of dates and reminders: the due date, the start of the span, and when it can be done from. */
export type DatesTab = "due" | "from" | "start";

/** A task's reminders of each kind, as the dialog has them. */
type Reminding = { due: Remind[]; from: Remind[]; start: Remind[]; at: RemindAt[] };

/** Where a start set anew is, as days before the due date and the time: an hour before a due `time`, the day
 * before a due date without one. */
function freshFrom(time: string): [number, string] {
  if (!time) return [1, ""];
  const m = minutesOf(time) - 60;
  return m < 0 ? [1, timeAt(m + 1440)] : [0, timeAt(m)];
}

interface EditorProps {
  task: Timing & Pick<Task, "unlocked_on">;
  tab: DatesTab;
  prereqs: boolean;
  endedAs: string | null;
  adding?: { day?: string; time?: string };
  onSave(fields: TaskFields): void;
  onClose(): void;
}

/** What the dialog sets of `t`, to be compared. */
const settable = (t: Timing) => [listless(t.due) ?? null, listless(t.due_after) ?? null, t.start, t.start_time ?? null, t.start_reminders ?? [], t.remind_at ?? []];

/** The dialog setting a task's due date and how it repeats, the start of its span, when it can be done from
 * and its reminders together, open on `tab` (docs/ui/dialogs.md). `task` is the task as it is, or as it is being `adding`, from an add box:
 * opened on a calendar's day and time, the due starts there. With `prereqs` the due date may count from
 * when they are done (docs/design/dates.md#前置完成后的截止); a task `endedAs` “已完成” or “已放弃”
 * doesn't repeat. The start of the span is so many days before the due date, moving with it
 * (docs/design/dates.md#时段); when it can be done from is picked, or counted back from the due date, as a
 * repeating task's opens (docs/design/dates.md#可做时间). A side not set is set by picking a day; set, or timed, or cleared, the
 * reminders by it follow it (docs/design/dates.md#提醒). `onSave` is given what changed; adding, the due
 * always, for the draft to keep what the dialog showed. Set anew elsewhere while it is open, a repeating task done on
 * another device and on to its next time say, it starts over from what is set now, saying so: what it opened on is not
 * written back over that. */
export function DatesEditor(props: EditorProps) {
  const [of, setOf] = useState({ task: props.task, anew: 0 });
  if (!same(settable(of.task), settable(props.task))) setOf({ task: props.task, anew: of.anew + 1 });
  return <Dates key={of.anew} {...props} anew={of.anew > 0} />;
}

/** The dialog on the dates as they are as it is drawn first; `anew`, in place of others changed elsewhere. */
function Dates(props: EditorProps & { anew: boolean }) {
  const now = useNow();
  const { board } = useView();
  const { choose } = useFeedback();
  // As it opened: what changes elsewhere meanwhile, to its prerequisites or its being done, is left as it is.
  const [{ task: t, tab: opened, prereqs, endedAs, adding }] = useState(props);
  const { onSave, onClose } = props;
  const [tab, setTab] = useState(opened);
  const timing = t.due_after ?? t.due;
  // 自用：上次选的提醒优先于账号默认提醒；本地没记过（null）时才退回账号默认。
  const lastGiven = lastPickedGiven();
  const given = lastGiven
    ? { due: lastGiven.due, from: lastGiven.from, start: lastGiven.start }
    : { due: dueDefaults(board), from: fromDefaults(board), start: startDefaults(board) };

  const [dueOn, setDueOn] = useState(timing !== null || opened === "due");
  // The day picked on the calendar, or the due date as it was: days a rule picks move the due date to the first of
  // them from it, not from where an earlier rule moved it (docs/ui/dialogs.md).
  const [anchor, setAnchor] = useState(() => {
    const today = isoDate(new Date());
    return t.due?.date ?? adding?.day ?? (t.start && t.start > today ? t.start : today);
  });
  const [date, setDate] = useState(anchor);
  const [after, setAfter] = useState(t.due_after !== undefined);
  const [afterDays, setAfterDays] = useState(t.due_after?.days ?? 7);
  // The calendar's time for one being added only while it has no due: one set without a time keeps none.
  const [time, setTime] = useState(timing ? (timing.time ?? "") : (adding?.time ?? ""));
  const was = t.due?.repeat;
  const today = isoDate(now);
  // One of the units, every one of them; a year, every 12 months; or every so many of a unit, a year 12 months.
  const [kind, setKind] = useState<RepeatUnit | "year" | "custom" | "off">(
    !was
      ? "off"
      : was.every === 1 && !was.cycle_from
        ? was.unit
        : was.every === 12 && was.unit === "month" && (!was.days || was.lunar || !!was.nth)
          ? "year"
          : "custom",
  );
  const inYears = kind === "custom" && was?.unit === "month" && was.every % 12 === 0;
  const [every, setEvery] = useState(was ? (inYears ? was.every / 12 : was.every) : 2);
  const [unit, setUnit] = useState<RepeatUnit | "year">(inYears ? "year" : (was?.unit ?? "day"));
  const [from, setFrom] = useState<RepeatFrom>(was?.from ?? "due");
  // A weekly repeat's days of the week; a monthly one's of the month, or with `nth` of the week; a shift's of its
  // cycle; null for a plain one, on the due date's day whichever it is moved to. One by the lunar calendar has them
  // always, by default the due date's lunar day.
  const [days, setDays] = useState(was?.days ?? null);
  // Every 2–4 weeks on days of each in turn, this week's first; null while just the due date's week has days.
  const [weeks, setWeeks] = useState(() => (was?.weeks ? rotated(was.weeks, turnOf(was.cycle_from!, today, was.every)) : null));
  // The weeks of the month for `days`, 1–4 or -1 for the last.
  const [nth, setNth] = useState(was?.nth ?? null);
  const [lunar, setLunar] = useState(was?.lunar ?? false);
  // By the days off of a region (按调休): the region the task has, or once it is turned on, the one the settings have
  // (docs/design/repeat.md#其他地区).
  const [legal, setLegal] = useState<Region | null>(was?.legal ? (was.region ?? "CN") : null);
  // 轮班: every so many days from a day 1, once days other than it have been picked; till then just every so many days,
  // by the due date.
  const [cycleFrom, setCycleFrom] = useState(was?.cycle_from && was.unit === "day" ? was.cycle_from : null);
  // The last day it falls on, or none: on and on.
  const [until, setUntil] = useState(was?.until ?? null);
  const on = kind === "custom" ? unit : kind;
  const monthly = on === "month" || on === "year";
  const n = kind === "custom" ? (unit === "year" ? every * 12 : every) : kind === "year" ? 12 : 1;
  // Every 2–4 weeks has a line of days for each week, this week's first; every 2–31 days, the days of the cycle.
  const inTurn = on === "week" && n >= 2 && n <= 4;
  const cycles = (n: number) => n >= 2 && n <= 31;
  const cyclic = on === "day" && cycles(n);
  const monday = mondayOf(today);
  const dueWeek = turnOf(monday, date, n);
  // What a rule picked adds under the repeat, brought into sight.
  // From the repeat's row, just above its settings.
  const [settings, reveal] = useReveal<HTMLDivElement>((fold) => fold.previousElementSibling);
  const lunarDay = lunarDate(date);
  const weekday = (d: string) => ((day(d).getDay() + 6) % 7) + 1;
  const dayOf = (d: string) => (lunar ? (lunarDate(d)?.day ?? 1) : on === "week" || nth ? weekday(d) : on === "day" ? 1 : day(d).getDate());
  const shownWeeks = weeks ?? Array.from({ length: n }, (_, w) => (w === dueWeek ? (days ?? [dayOf(date)]) : []));
  // Days in weeks other than the due date's go by the weeks from this one; those of its week alone, every so many
  // weeks from it, as any days of the week do.
  const turns = inTurn && weeks?.some((w, i) => i !== dueWeek && w.length > 0) ? weeks : null;
  const weekDays = inTurn && weeks && !turns ? weeks[dueWeek] : days;
  const region = on === "week" ? legal : null;
  const picked = lunar
    ? (days ?? [dayOf(date)])
    : cyclic
      ? cycleFrom && days
        ? days
        : undefined
      : on === "week"
        ? turns
          ? undefined
          : (weekDays ?? (region ? [dayOf(date)] : undefined))
        : monthly
          ? (days ?? (nth ? [dayOf(date)] : undefined))
          : undefined;
  const shiftFrom = cycleFrom ?? anchor;
  // The task's own first week of the turn while it turns as before, for the same rule to stay the same.
  const first = was?.weeks && was.every === n ? was.cycle_from! : monday;
  const repeat: Repeat | null =
    on === "off"
      ? null
      : {
          every: n,
          unit: on === "year" ? "month" : on,
          from,
          ...(picked && { days: picked }),
          ...(turns && { weeks: rotated(turns, (n - turnOf(first, today, n)) % n), cycle_from: first }),
          ...(monthly && nth && !lunar && { nth }),
          ...(lunar && { lunar }),
          ...(region && { legal: true, ...(region !== "CN" && { region }) }),
          ...(cyclic && picked && { cycle_from: shiftFrom }),
          ...(until && { until }),
        };
  // The day the repeat goes by: the one this time was moved from, while the date and the rule are as they were.
  const ruled = t.due && was && repeat && date === t.due.date && sameRule(repeat, was) ? usual(t.due) : date;
  const shownDays = days ?? [dayOf(ruled)];
  const pick = (picked: number[], weekly: boolean) => {
    setDays(picked);
    setDate(firstPicked(anchor, weekly, picked));
  };
  const turn = (picked: number[][]) => {
    setWeeks(picked);
    setDate(firstInTurn(anchor, monday, picked));
  };
  const shift = (picked: number[], every: number, first: string) => {
    setDays(picked);
    setEvery(every);
    setCycleFrom(first);
    setDate(firstOnShift(anchor, first, every, picked));
  };
  const nths = (picked: number[], weekdays: number[]) => {
    setNth(picked);
    setDays(weekdays);
    setDate(firstNth(anchor, picked, weekdays));
  };
  // Days picked, by days off or not, are a menu item of their own, named by them as 每个工作日 is: picking any other
  // item is then a change, all the menu reports, and starts over without them.
  const workdays = kind === "week" && !region && repeat?.days?.join() === WORKDAYS.join();
  const named = repeat && (repeat.days || repeat.weeks || repeat.legal) && !workdays ? repeatLabel(repeat, ruled) : null;
  const menu = workdays ? "workdays" : named ? "days" : kind;
  // Offered where the days off are marked, or kept as the task has it (docs/design/repeat.md#节日和放假).
  const marked = useMarkedRegion();
  const legalRegion = legal ?? marked;
  // Likewise by the lunar calendar (docs/design/plugins.md#内置插件).
  const lunarOffered = useBuiltIn("lunar") || !!was?.lunar;
  // Starting over on a rule of the menu or 常用: no days, weeks, nths or lunar days of the one before, nor its days off.
  const restart = (to: typeof kind) => {
    setKind(to);
    setDays(null);
    setWeeks(null);
    setNth(null);
    setLunar(false);
    setLegal(null);
    setCycleFrom(null);
    setDate(anchor);
    reveal();
  };
  const presets: [string, () => void][] = [
    ...(legalRegion
      ? ([
          [tr("法定工作日"), () => (preset(1, WORKDAYS), setLegal(legalRegion))],
          [tr("单休"), () => (preset(1, SIX_DAYS), setLegal(legalRegion))],
          [tr("大小周"), () => (preset(2, null), turn([SIX_DAYS, WORKDAYS]), setLegal(legalRegion))],
          [tr("休息日"), () => (preset(1, WEEKEND), setLegal(legalRegion))],
        ] satisfies [string, () => void][])
      : []),
    [tr("做二休二"), () => (restart("custom"), setUnit("day"), shift([1, 2], 4, anchor))],
  ];
  function preset(weeks: number, weekdays: number[] | null) {
    restart("custom");
    setUnit("week");
    setEvery(weeks);
    if (weekdays) pick(weekdays, true);
  }

  const [startOn, setStartOn] = useState(t.start !== null || opened === "start");
  // Picked on the calendar, or counting back from the due date, as a repeating task's opens unless it is
  // further back than that counts. Either way the start is a day: the due date moved, it stays.
  const [back, setBack] = useState(!!t.due?.repeat && !t.due_after && (t.start !== null || opened === "start"));
  const [startDate, setStartDate] = useState(() => {
    const today = isoDate(new Date());
    return t.start ?? (t.due && !t.due_after && (back || t.due.date < today) ? t.due.date : today);
  });
  const [startTime, setStartTime] = useState(t.start_time ?? "");
  // The due date set here, on a day: the start of the span is before it, when it can be done from is not
  // after it, and may count back from it.
  const bound = dueOn && !after ? date : null;
  const backFrom = back && bound !== null && countsBack(startDate, bound) ? bound : null;

  const [fromOn, setFromOn] = useState(!!t.due?.from || (opened === "from" && !!t.due && !t.due_after));
  // Days before the due date, the due date moved, the start moves with it.
  const [fromDays, setFromDays] = useState(() => (t.due?.from ? daysBefore(t.due.from.date, t.due.date) : freshFrom(time)[0]));
  const [fromTime, setFromTime] = useState(() => t.due?.from?.time ?? (fromOn ? freshFrom(time)[1] : ""));
  const fromDate = plus(date, -fromDays);

  const [reminding, setReminding] = useState((): Reminding => {
    const at = t.remind_at ?? [];
    const had = t.due?.from?.reminders ?? [];
    // The side opened on, not set, is set as it opens, with the reminders by it.
    const due = timing ? (timing.reminders ?? []) : opened === "due" ? inOrder(follow([], null, !!time, given.due, (t.start_reminders?.length ?? 0) + at.length), time || undefined) : [];
    const start = t.start || opened !== "start" ? (t.start_reminders ?? []) : startInOrder(follow([], null, false, given.start, due.length + had.length + at.length));
    const from = t.due?.from || !fromOn ? had : inOrder(follow([], null, !!fromTime, given.from, due.length + start.length + at.length), fromTime || undefined);
    return { due, from, start, at };
  });
  /** Sets the start of the span on or off, at time `to` or none, the reminders by it following. */
  const fromAt = (set: boolean, to: string) => {
    setReminding((r) => ({ ...r, from: inOrder(follow(r.from, fromOn ? !!fromTime : null, set ? !!to : null, given.from, r.due.length + r.start.length + r.at.length), to || undefined) }));
    setFromOn(set);
    setFromTime(to);
  };
  /** Likewise the due date, the start of the span following as docs/design/dates.md#时段 says: a time only
   * changed, it stays; one given, it starts at the same; taken away, one on the day goes, one before loses its own. */
  const dueAt = (set: boolean, to: string) => {
    setReminding((r) => ({ ...r, due: inOrder(follow(r.due, dueOn ? !!time : null, set ? !!to : null, given.due, r.from.length + r.start.length + r.at.length), to || undefined) }));
    setDueOn(set);
    setTime(to);
    if (fromOn && !!to !== !!time) fromAt(!!to || fromDays > 0, to);
  };
  /** Likewise when it can be done from. */
  const startAt = (set: boolean, to: string) => {
    setReminding((r) => ({ ...r, start: startInOrder(follow(r.start, startOn ? !!startTime : null, set ? !!to : null, given.start, r.due.length + r.from.length + r.at.length)) }));
    setStartOn(set);
    setStartTime(to);
  };
  const span = fromOn && bound !== null ? { date: fromDate, ...(fromTime && { time: fromTime }), reminders: reminding.from } : null;
  const timed = { ...(time && { time }), reminders: reminding.due };
  // Counting from the prerequisites' being done, the day it falls on once they are.
  const settled = after && t.unlocked_on ? dueAfterOn(t.unlocked_on, startOn ? startDate : null, afterDays) : null;
  const draft: Timing = {
    due: !dueOn ? null : !after ? { date, ...timed, ...(span && { from: span }) } : settled ? { date: settled, ...timed } : null,
    ...(dueOn && after && { due_after: { days: afterDays, ...timed } }),
    start: startOn ? startDate : null,
    ...(startOn && startTime && { start_time: startTime }),
    start_reminders: reminding.start,
    remind_at: reminding.at,
  };
  const reminders = (
    <Reminders
      task={draft}
      now={now}
      update={(f) =>
        setReminding((r) => ({
          due: f.due !== undefined ? (f.due?.reminders ?? []) : f.due_after !== undefined ? (f.due_after?.reminders ?? []) : r.due,
          from: f.due !== undefined ? (f.due?.from?.reminders ?? []) : r.from,
          start: f.start_reminders ?? r.start,
          at: f.remind_at ?? r.at,
        }))
      }
    />
  );

  // Said once saving is tried, until it is put right.
  const [tried, setTried] = useState(false);
  /** What keeps the dates from being saved with the due date, the start of the span and when it can be done
   * from, set or not, and the side to say it on. */
  const problem = (due: boolean, from: boolean, start: boolean): [DatesTab, string] | null => {
    if (due && !after && repeat?.until && repeat.until < date) return ["due", tr("重复到不能早于截止")];
    if (due && !after && lunar && !lunarDay) return ["due", tr("按农历重复的截止日期应在 1900 年 1 月 31 日到 2101 年 1 月 28 日之间")];
    if (due && from && fromDays === 0 && fromTime >= time) return tab === "due" ? ["due", tr("截止不能早于开始")] : ["from", tr("开始要早于截止")];
    // When it can be done from after the due date: on a later day, or the same at a later time.
    const sameDay = after ? afterDays === 0 : date === startDate;
    if (due && start && ((bound !== null && startDate > bound) || (sameDay && time && startTime && startTime > time))) {
      return tab === "due" ? ["due", tr("截止不能早于可做时间")] : ["start", tr("可做时间不能晚于截止")];
    }
    return null;
  };
  const wrong = problem(dueOn, span !== null, startOn);
  // The repeat as it is to be saved: the same as before, moved to another day this time only, should
  // that be asked for (docs/design/repeat.md#重复); null when not answered.
  const moving = async (r: Repeat): Promise<Repeat | null> => {
    const due = t.due;
    if (adding || !due || !was || r.from !== "due" || !sameRule(r, was)) return r;
    if (date === due.date) return was.moved_from ? { ...r, moved_from: was.moved_from } : r;
    const from = usual(due);
    const once = from === date ? r : { ...r, moved_from: from };
    const today = isoDate(new Date());
    const [onceNext, allNext] = [nextDue(once, date, today), nextDue(r, date, today)];
    if (onceNext === allNext) return r;
    const then = (next: string | null) => (next ? tr("下一次在{{v1}}", { v1: formatDue({ date: next }, now) }) : tr("这是最后一次"));
    const chosen = await choose({
      title: tr("仅修改本次？"),
      body: tr("仅修改本次，{{v1}}；修改本次及以后，{{v2}}。", { v1: then(onceNext), v2: then(allNext) }),
      options: [tr("仅修改本次"), tr("修改本次及以后")],
    });
    return chosen === null ? null : chosen === 0 ? once : r;
  };
  /** Saves what is set, but for the side `clear`, cleared: the due date with the start of its span. */
  const save = async (clear?: DatesTab) => {
    const [due, start] = [dueOn && clear !== "due", startOn && clear !== "start"];
    const from = due && span !== null && clear !== "from";
    const p = problem(due, from, start);
    if (p) return (setTried(true), setTab(p[0]));
    const fields: TaskFields = {};
    if (!due) {
      if (timing) fields.due = null;
    } else {
      const reminders = inOrder(reminding.due, time || undefined);
      const timing = { ...(time && { time }), ...(reminders.length && { reminders }) };
      if (after) {
        const v = { days: afterDays, ...timing };
        if (adding || !same(v, listless(t.due_after))) fields.due_after = v;
      } else {
        const saved = repeat ? await moving(repeat) : undefined;
        if (saved === null) return;
        const byFrom = inOrder(reminding.from, fromTime || undefined);
        const withFrom = from && { from: { date: fromDate, ...(fromTime && { time: fromTime }), ...(byFrom.length && { reminders: byFrom }) } };
        const v = { date, ...timing, ...(saved && { repeat: saved }), ...withFrom };
        if (adding || t.due_after || !same(v, listless(t.due))) fields.due = v;
      }
    }
    if (!start) {
      if (t.start) fields.start = null;
    } else {
      if (startDate !== t.start) fields.start = startDate;
      if (startTime !== (t.start_time ?? "")) fields.start_time = startTime || null;
      const reminders = startInOrder(reminding.start);
      if (!same(reminders, t.start_reminders ?? [])) fields.start_reminders = reminders;
    }
    if (!same(reminding.at, t.remind_at ?? [])) fields.remind_at = reminding.at;
    if (Object.keys(fields).length) onSave(fields);
    onClose();
  };

  const saving = useRef(save);
  useLayoutEffect(() => {
    saving.current = save;
  });
  // A day most dues are set to, saved at once with whatever else the dialog has.
  const settle = (on: string) => {
    flushSync(() => {
      setAnchor(on);
      setDate(on);
      if (!dueOn) dueAt(true, time);
    });
    void saving.current();
  };
  const quickDays = useQuickDays(today);

  const duePane = (
    <>
      {(prereqs || t.due_after) && (
        <>
          <div className="due-mode">
            <Seg<"date" | "after">
              label={tr("截止方式")}
              items={[
                ["date", tr("按日期")],
                ["after", tr("前置完成后")],
              ]}
              value={after ? "after" : "date"}
              disabled={dueOn && (repeat || span) ? ["after"] : undefined}
              onChange={(m) => {
                setAfter(m === "after");
                if (m === "after") setBack(false);
                if (!dueOn) dueAt(true, time);
              }}
            />
          </div>
          {dueOn && repeat && <p className="group-note">{tr("重复的事项按日期算截止")}</p>}
        </>
      )}
      {after ? (
        <>
          <div className="group settings">
            <Controls name={tr("几天内")}>
              <Stepper label={tr("几天内")} min={0} max={365} value={afterDays} onChange={setAfterDays} />
            </Controls>
          </div>
          <p className="group-note">
            {tr("从前置全部完成之日起算，0 表示当天")}
            {settled && (
              <>
                <br />
                {tr("已定下：{{v1}}", { v1: formatDue({ date: settled }, now) })}
              </>
            )}
          </p>
        </>
      ) : (
        <>
          <div className="quick-days">
            {quickDays.map(([icon, label, on]) => (
              <button key={label} type="button" className="chip" disabled={startOn && on < startDate} onClick={() => settle(on)}>
                <Icon of={icon} size={16} />
                {label}
              </button>
            ))}
          </div>
          <Calendar
            value={dueOn ? date : ""}
            min={startOn ? startDate : undefined}
            onChange={(d) => {
              setAnchor(d);
              setDate(d);
              if (!dueOn) dueAt(true, time);
            }}
          />
        </>
      )}
      <div className="group settings">
        {dueOn && <TimeRow value={time} extra={timing?.time} min={startOn && (after ? afterDays === 0 : date === startDate) ? startTime || undefined : undefined} onChange={(to) => dueAt(true, to)} optional />}
        {reminders}
        {dueOn && !after && (
          <Select<typeof menu>
            label={tr("重复")}
            look="row"
            items={[
              ["off", endedAs ? tr("{{endedAs}}的事项不能重复", { endedAs }) : tr("不重复")],
              ["day", tr("每天")],
              ["workdays", tr("每个工作日")],
              ["week", tr("每周")],
              ...(named ? [["days", named] satisfies [typeof menu, string]] : []),
              ["month", tr("每月")],
              ["year", tr("每年")],
              ["custom", tr("自定义")],
            ]}
            value={menu}
            disabled={endedAs !== null}
            onChange={(k) => {
              // For the type: "days" is listed only while it is the value, which isn't picked anew.
              if (k === "days") return;
              restart(k === "workdays" ? "week" : k);
              if (k === "workdays") pick(WORKDAYS, true);
            }}
          />
        )}
        {dueOn && !after && (
          <Fold ref={settings} open={repeat !== null}>
            {kind === "custom" && (
              <Controls name={tr("常用")}>
                {presets.map(([name, use]) => (
                  <button key={name} type="button" className="chip" onClick={use}>
                    {name}
                  </button>
                ))}
              </Controls>
            )}
            {kind === "custom" && (
              // “每 2 周”: “间隔 2 周” could be read as every third.
              <Controls name={tr("频率")}>
                <span className="controls-lead">
                  {tr("每")}
                  <Stepper
                    label={tr("频率")}
                    min={1}
                    value={every}
                    max={unit === "year" ? 30 : 365}
                    onChange={(v) => {
                      setEvery(v);
                      const kept = weeks && resized(weeks, v);
                      if (kept && v >= 2 && v <= 4) turn(kept);
                      else {
                        setWeeks(kept);
                        // Weeks in turn no longer in force: the due date goes by the days left, from the day picked.
                        if (weeks) setDate(days ? firstPicked(anchor, true, days) : anchor);
                      }
                      // A shift's days past its new cycle go; none left, its first. No longer a shift, the day picked.
                      if (unit === "day" && days) {
                        const kept = days.filter((d) => d <= v);
                        if (cycles(v)) shift(kept.length ? kept : [1], v, shiftFrom);
                        else setDate(anchor);
                      }
                    }}
                  />
                </span>
                <Select<RepeatUnit | "year">
                  label={tr("频率的单位")}
                  look="text"
                  items={units(every)}
                  value={unit}
                  onChange={(u) => {
                    restart("custom");
                    setUnit(u);
                    if (u === "year") setEvery((e) => Math.min(e, 30));
                  }}
                />
              </Controls>
            )}
            {cyclic && (
              <>
                <Controls name={tr("第几天")}>
                  <Days
                    label={tr("第几天")}
                    texts={CYCLE_DAYS.slice(0, n)}
                    name={(t) => tr("第 {{t}} 天", { t })}
                    value={shownDays.filter((d) => d <= n)}
                    onChange={(d) => shift(d, n, shiftFrom)}
                  />
                </Controls>
                {picked && <DateRow name={tr("从哪天算第 1 天")} value={shiftFrom} onChange={(d) => shift(shownDays, n, d)} />}
              </>
            )}
            {on === "week" &&
              (inTurn ? (
                shownWeeks.map((row, w) => (
                  <Controls key={w} name={[tr("本周"), tr("下周"), tr("第 3 周"), tr("第 4 周")][w]}>
                    <Days
                      label={[tr("本周"), tr("下周"), tr("第 3 周"), tr("第 4 周")][w]}
                      texts={WEEKDAYS.map(nthWeekdayCircle)}
                      name={(_, i) => nthWeekdayLong(i)}
                      value={row}
                      keep={shownWeeks.flat().length === row.length}
                      onChange={(d) => turn(shownWeeks.map((r, i) => (i === w ? d : r)))}
                    />
                  </Controls>
                ))
              ) : (
                <Controls name={tr("周几")}>
                  <Days label={tr("周几")} texts={WEEKDAYS.map(nthWeekdayCircle)} name={(_, i) => nthWeekdayLong(i)} value={shownDays} onChange={(d) => pick(d, true)} />
                </Controls>
              ))}
            {on === "week" && legalRegion && (
              <Switch
                label={legalRegion === "CN" ? tr("按调休") : tr("{{v1}}（{{v2}}）", { v1: tr("按调休"), v2: regionName(legalRegion) })}
                sub={tr("放假的日子当周末，补班的日子当工作日")}
                on={legal !== null}
                onChange={(to) => setLegal(to ? legalRegion : null)}
              />
            )}
            {monthly && lunarOffered && (
              <Switch
                label={tr("按农历")}
                sub={lunarDay ? tr("截止日期是农历{{v1}}", { v1: lunarText(lunarDay) }) : tr("截止日期超出农历的范围")}
                on={lunar}
                onChange={(to) => {
                  setLunar(to);
                  setDays(null);
                  setNth(null);
                  setDate(anchor);
                  reveal();
                }}
              />
            )}
            {monthly && !lunar && (
              <Controls name={tr("按")}>
                <Seg<"days" | "nth">
                  label={tr("按")}
                  small
                  items={[
                    ["days", tr("几号")],
                    ["nth", tr("第几个周几")],
                  ]}
                  value={nth ? "nth" : "days"}
                  onChange={(by) => {
                    if (by === "nth") nths([nthOf(anchor)], [weekday(anchor)]);
                    else {
                      setNth(null);
                      setDays(null);
                      setDate(anchor);
                    }
                    reveal();
                  }}
                />
              </Controls>
            )}
            {lunar ? (
              <Controls name={tr("几号")}>
                <Days label={tr("几号")} lunar texts={LUNAR_DAYS} name={(t) => t} value={shownDays} onChange={setDays} />
              </Controls>
            ) : (
              monthly &&
              (nth ? (
                <>
                  <Controls name={tr("第几个")}>
                    <Days
                      label={tr("第几个")}
                      nth
                      texts={["1", "2", "3", "4", tr("最后", { context: "nth" })]}
                      name={(_, i) => [tr("第一个"), tr("第二个"), tr("第三个"), tr("第四个"), tr("最后一个")][i]}
                      value={nth.map((o) => (o === -1 ? 5 : o))}
                      onChange={(o) => nths(o.map((i) => (i === 5 ? -1 : i)), shownDays)}
                    />
                  </Controls>
                  <Controls name={tr("周几")}>
                    <Days label={tr("周几")} texts={WEEKDAYS.map(nthWeekdayCircle)} name={(_, i) => nthWeekdayLong(i)} value={shownDays} onChange={(d) => nths(nth, d)} />
                  </Controls>
                </>
              ) : (
                <Controls name={tr("几号")}>
                  <Days label={tr("几号")} texts={[...MONTHDAYS, tr("最后一天")]} name={(t, i) => (i < 30 ? tr("{{t}} 号", { t }) : t)} value={shownDays} onChange={(d) => pick(d, false)} />
                </Controls>
              ))
            )}
            {repeat && (
              <Controls name={tr("下一次从")}>
                <Seg<RepeatFrom>
                  label={tr("下一次从")}
                  small
                  items={[
                    ["due", tr("截止日期算")],
                    ["done", tr("完成那天算")],
                  ]}
                  value={from}
                  onChange={setFrom}
                />
              </Controls>
            )}
            {repeat && <DateRow name={tr("重复到")} value={until} min={date} none={tr("永不结束")} onChange={setUntil} />}
          </Fold>
        )}
      </div>
    </>
  );
  const fromPane = (
    <>
      <p className="group-note">{tr("从开始到截止是它的时段，日历照这段画")}</p>
      {bound === null ? (
        <div className="cal-off">
          <div inert>
            <Calendar value="" onChange={() => {}} />
          </div>
          {dueOn ? (
            <p>{tr("前置完成后截止的不能设开始")}</p>
          ) : (
            <button className="tonal-btn" onClick={() => setTab("due")}>
              {tr("先设截止")}
            </button>
          )}
        </div>
      ) : (
        // Before the due date, on its day only at a time before it.
        <Calendar
          value={fromOn ? fromDate : ""}
          max={time ? date : plus(date, -1)}
          onChange={(d) => {
            setFromDays(daysBefore(d, date));
            if (!fromOn) fromAt(true, freshFrom(time)[1]);
          }}
        />
      )}
      <div className="group settings">
        {span && time && <TimeRow value={fromTime} extra={t.due?.from?.time} max={fromDays === 0 ? time : undefined} onChange={(to) => fromAt(true, to)} />}
        {reminders}
      </div>
    </>
  );
  // When it can be done from, on the day of the due date, is not after its time.
  const latest = dueOn && (after ? afterDays === 0 : startDate === date) ? time || undefined : undefined;
  const startPane = (
    <>
      <p className="group-note">{tr("可做时间之前不在“接下来”中显示")}</p>
      {bound !== null && (
        <div className="due-mode">
          <Seg<"date" | "before">
            label={tr("可做方式")}
            items={[
              ["date", tr("按日期")],
              ["before", tr("截止前")],
            ]}
            value={backFrom !== null ? "before" : "date"}
            // The same day, the other way; one not set yet, the due date.
            onChange={(m) => {
              if (m === "before") setStartDate(startOn ? plus(bound, -Math.min(Math.max(daysBefore(startDate, bound), 0), MAX_AHEAD)) : bound);
              setBack(m === "before");
              if (!startOn) startAt(true, startTime);
            }}
          />
        </div>
      )}
      {backFrom === null ? (
        // A day picked is the start, whatever becomes of the due date meanwhile.
        <Calendar
          value={startOn ? startDate : ""}
          max={bound ?? undefined}
          onChange={(d) => {
            setStartDate(d);
            setBack(false);
            if (!startOn) startAt(true, startTime);
          }}
        />
      ) : (
        <>
          <div className="group settings">
            <Controls name={tr("提前几天")}>
              <Stepper label={tr("提前几天")} min={0} max={MAX_AHEAD} value={daysBefore(startDate, backFrom)} onChange={(n) => setStartDate(plus(backFrom, -n))} />
            </Controls>
          </div>
          <p className="group-note">{startDate === backFrom ? tr("截止当天起可做") : upperFirst(startLabel(startDate, undefined, now))}</p>
        </>
      )}
      <div className="group settings">
        {startOn && <TimeRow value={startTime} extra={t.start_time} max={latest} onChange={(to) => startAt(true, to)} optional />}
        {reminders}
      </div>
    </>
  );
  return (
    <Modal
      title={tr("日期和提醒")}
      onClose={onClose}
      head={
        <Seg<DatesTab>
          label={tr("日期")}
          items={[
            ["due", tr("截止")],
            ["from", tr("开始")],
            ["start", tr("可做", { context: "tab" })],
          ]}
          value={tab}
          onChange={setTab}
        />
      }
      footer={
        <>
          {tried && wrong && (
            <p className="form-error" role="alert">
              {wrong[1]}
            </p>
          )}
          {(tab === "due" ? timing : tab === "from" ? t.due?.from : t.start) && (
            <button className="text-btn danger-text" onClick={() => void save(tab)}>
              {tab === "due" ? tr("清除截止时间") : tab === "from" ? tr("清除开始") : tr("清除可做时间")}
            </button>
          )}
          <button className="filled-btn" onClick={() => void save()}>
            {adding ? tr("确定") : tr("保存")}
          </button>
        </>
      }
    >
      {props.anew && (
        <p className="group-note" role="status">
          {tr("日期已在别处修改，以下为最新设置")}
        </p>
      )}
      {tab === "due" ? duePane : tab === "from" ? fromPane : startPane}
    </Modal>
  );
}

/** The last day a repeat falls on, not before `min`, the due date; or none, on and on. */
/** A row named `name` with the day picked on its right, from `min` on if given; `none` the text for none, picked too. */
function DateRow<T extends string | null>({ name, value, min, none, onChange }: { name: string; value: T; min?: string; none?: string; onChange(day: string | T): void }) {
  const root = useContext(RootContext);
  const safe = useContext(SafeAreaContext);
  const now = useNow();
  const [open, setOpen] = useState(false);
  useBack("dialog", open ? () => setOpen(false) : null);
  const content = useRef<HTMLDivElement>(null);
  // Opened, the day picked, or the first of the month shown that can be, takes the focus for the
  // arrow keys.
  const show = (e: Event) => {
    e.preventDefault();
    content.current!.querySelector<HTMLElement>('.cal-days [tabindex="0"]')!.focus({ preventScroll: true });
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger className="row pick">
        <div className="row-inner">
          {name}
          <span className="row-value">{value ? upperFirst(formatDue({ date: value }, now)) : none}</span>
          <Icon of={ChevronsUpDown} size={16} />
        </div>
      </Popover.Trigger>
      <Popover.Portal container={root}>
        <Popover.Content ref={content} className="menu until-menu" align="end" sideOffset={4} collisionBoundary={safe} collisionPadding={8} onOpenAutoFocus={show}>
          <Calendar value={value ?? ""} min={min} onChange={onChange} onPicked={() => setOpen(false)} />
          {none && (
            <button className="menu-item" onClick={() => (onChange(null as T), setOpen(false))}>
              {none}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The 1st to the 30th; the 31st is the last day of every month. */
const MONTHDAYS = Array.from({ length: 30 }, (_, i) => String(i + 1));
const LUNAR_DAYS = Array.from({ length: 30 }, (_, i) => dayName(i + 1));
const CYCLE_DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));

/** The days a repeat falls on, seven a line: Monday 1 to Sunday 7, the 1st to the 30th and the last, 初一 to 三十 of a
 * `lunar` month, or the `nth` weeks of a month, the first to the fourth and the last. `texts` are on the buttons, `name`
 * says them in full. The last one picked stays, unless others are picked elsewhere: `keep` false. */
function Days(p: {
  label: string;
  lunar?: boolean;
  nth?: boolean;
  texts: string[];
  name(text: string, i: number): string;
  value: number[];
  keep?: boolean;
  onChange(days: number[]): void;
}) {
  return (
    <span className={p.lunar ? "days lunar" : p.nth ? "days nth" : "days"} role="group" aria-label={p.label}>
      {p.texts.map((text, i) => {
        const on = p.value.includes(i + 1);
        return (
          <button
            key={text}
            aria-pressed={on}
            aria-label={p.name(text, i)}
            disabled={on && p.value.length === 1 && (p.keep ?? true)}
            onClick={() => p.onChange(on ? p.value.filter((d) => d !== i + 1) : [...p.value, i + 1].sort((a, b) => a - b))}
          >
            <span>{text}</span>
          </button>
        );
      })}
    </span>
  );
}
