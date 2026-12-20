// The dialog of a task's dates and reminders: its due date, how it repeats, its start, each with a month to
// pick the day in and a row for the time (day-time.tsx).

import { ChevronsUpDown } from "lucide-react";
import { Popover } from "radix-ui";
import { useContext, useRef, useState } from "react";
import type { Region } from "../api/types/Region";
import type { Remind } from "../api/types/Remind";
import type { RemindAt } from "../api/types/RemindAt";
import type { Repeat } from "../api/types/Repeat";
import type { Task } from "../api/types/Task";
import type { RepeatFrom } from "../api/types/RepeatFrom";
import type { RepeatUnit } from "../api/types/RepeatUnit";
import { day, follow, formatDue, inOrder, isoDate, minutesOf, nthWeekdayCircle, nthWeekdayLong, startInOrder, startLabel, timeAt, upperFirst } from "../domain/dates";
import { dueAfterOn, sameRule, type TaskFields } from "../domain/apply";
import type { Timing } from "../domain/reminders";
import { dayName, lunarDate, lunarText } from "../domain/lunar";
import {
  WORKDAYS,
  WORKWEEK_DAYS,
  type Workweek,
  daysBefore,
  firstOnShift,
  firstPicked,
  longWeek,
  mondayOf,
  nextDue,
  periodLabel,
  plus,
  usual,
  workweekLabel,
  workweekOf,
} from "../domain/repeat";
import { dueDefaults, fromDefaults, startDefaults } from "../remind-settings";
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
import { tr } from "../i18n";

/** The units of a repeat every `n` of them. */
const units = (n: number): [RepeatUnit, string][] => [
  ["day", tr("天", { count: n })],
  ["week", tr("周", { count: n })],
  ["month", tr("个月", { count: n })],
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

/** The dialog setting a task's due date and how it repeats, the start of its span, when it can be done from
 * and its reminders together, open on `tab` (docs/ui/dialogs.md). `task` is the task as it is, or as it is being `adding`, from an add box:
 * opened on a calendar's day and time, the due starts there. With `prereqs` the due date may count from
 * when they are done (docs/design/dates.md#前置完成后的截止); a task `endedAs` “已完成” or “已放弃”
 * doesn't repeat. The start of the span is so many days before the due date, moving with it
 * (docs/design/dates.md#时段); when it can be done from is picked, or counted back from the due date, as a
 * repeating task's opens (docs/design/dates.md#可做时间). A side not set is set by picking a day; set, or timed, or cleared, the
 * reminders by it follow it (docs/design/dates.md#提醒). `onSave` is given what changed; adding, the due
 * always, for the draft to keep what the dialog showed. */
export function DatesEditor(props: {
  task: Timing & Pick<Task, "unlocked_on">;
  tab: DatesTab;
  prereqs: boolean;
  endedAs: string | null;
  adding?: { day?: string; time?: string };
  onSave(fields: TaskFields): void;
  onClose(): void;
}) {
  const now = useNow();
  const { board } = useView();
  const { choose } = useFeedback();
  // As it opened: what changes elsewhere meanwhile, to the task, its prerequisites or its being done, is
  // left as it is.
  const [{ task: t, tab: opened, prereqs, endedAs, adding }] = useState(props);
  const { onSave, onClose } = props;
  const [tab, setTab] = useState(opened);
  const timing = t.due_after ?? t.due;
  const given = { due: dueDefaults(board), from: fromDefaults(board), start: startDefaults(board) };

  const [dueOn, setDueOn] = useState(timing !== null || opened === "due");
  const [date, setDate] = useState(() => {
    const today = isoDate(new Date());
    return t.due?.date ?? adding?.day ?? (t.start && t.start > today ? t.start : today);
  });
  const [after, setAfter] = useState(t.due_after !== undefined);
  const [afterDays, setAfterDays] = useState(t.due_after?.days ?? 7);
  // The calendar's time for one being added only while it has no due: one set without a time keeps none.
  const [time, setTime] = useState(timing ? (timing.time ?? "") : (adding?.time ?? ""));
  const was = t.due?.repeat;
  // One of the units, every one of them; a year, every 12 months; or every so many of a unit.
  const [kind, setKind] = useState<RepeatUnit | "year" | "shift" | "custom" | "off">(
    !was
      ? "off"
      : was.cycle_from
        ? "shift"
        : was.every === 1
          ? was.unit
          : was.every === 12 && was.unit === "month" && (!was.days || was.lunar)
            ? "year"
            : "custom",
  );
  const [every, setEvery] = useState(was?.every ?? 2);
  const [unit, setUnit] = useState<RepeatUnit>(was?.unit ?? "day");
  const [from, setFrom] = useState<RepeatFrom>(was?.from ?? "due");
  // A weekly repeat's days of the week, or a monthly one's of the month; null for a plain one, on the
  // due date's day whichever it is moved to. One by the lunar calendar has them always, by default the
  // due date's lunar day.
  const [days, setDays] = useState(was?.days ?? null);
  const [lunar, setLunar] = useState(was?.lunar ?? false);
  // By the days off of a region, 每个法定工作日, 单休, 休息日 or 大小周: weekly, by the region the task has, or once it is
  // picked, the one the settings have (docs/design/repeat.md#其他地区).
  const [legal, setLegal] = useState<Region | null>(was?.legal ? (was.region ?? "CN") : null);
  const [workweek, setWorkweek] = useState<Workweek>((was && workweekOf(was)) ?? "five");
  // 大小周: whether this week is a long one; its Monday the task's as long as that stays so.
  const today = isoDate(now);
  const [long, setLong] = useState(!was?.big_week || longWeek(was.big_week, today));
  const bigWeek = was?.big_week && longWeek(was.big_week, today) === long ? was.big_week : plus(mondayOf(today), long ? 0 : -7);
  // 轮班: a cycle of so many days, on some of them, from a day, the due date as it is picked.
  const [cycle, setCycle] = useState(was?.cycle_from ? was.every : 4);
  const [cycleFrom, setCycleFrom] = useState(was?.cycle_from ?? date);
  // 跳过放假, by the days off of the region the task has, or once it is turned on, the one the settings have.
  const [skip, setSkip] = useState<Region | null>(was?.skip_holidays ? (was.region ?? "CN") : null);
  // The last day it falls on, or none: on and on.
  const [until, setUntil] = useState(was?.until ?? null);
  const on = kind === "custom" ? unit : kind;
  const monthly = on === "month" || on === "year";
  // What a rule picked adds under the repeat, brought into sight.
  // From the repeat's row, just above its settings.
  const [settings, reveal] = useReveal<HTMLDivElement>((fold) => fold.previousElementSibling);
  const lunarDay = lunarDate(date);
  const dayOf = (d: string) => (lunar ? (lunarDate(d)?.day ?? 1) : on === "week" ? ((day(d).getDay() + 6) % 7) + 1 : day(d).getDate());
  const picked = lunar ? (days ?? [dayOf(date)]) : (on === "week" || on === "month" || on === "shift") && days ? days : undefined;
  const skippable = !legal && !lunar && (on === "day" || on === "week");
  const region = legal ?? (skippable ? skip : null);
  const repeat: Repeat | null =
    kind === "off"
      ? null
      : {
          ...(kind === "custom" ? { every, unit } : kind === "year" ? { every: 12, unit: "month" } : kind === "shift" ? { every: cycle, unit: "day" } : { every: 1, unit: kind }),
          from,
          ...(picked && { days: picked }),
          ...(lunar && { lunar }),
          ...(legal && { legal: true, ...(workweek === "alternate" && { big_week: bigWeek }) }),
          ...(kind === "shift" && { cycle_from: cycleFrom }),
          ...(skippable && skip && { skip_holidays: true }),
          ...(region && region !== "CN" && { region }),
          ...(until && { until }),
        };
  // The day the repeat goes by: the one this time was moved from, while the date and the rule are as they were.
  const ruled = t.due && was && repeat && date === t.due.date && sameRule(repeat, was) ? usual(t.due) : date;
  const shownDays = days ?? [dayOf(ruled)];
  const pick = (picked: number[], weekly: boolean) => {
    setDays(picked);
    setDate(firstPicked(date, weekly, picked) ?? date);
  };
  const shift = (picked: number[], every: number, first: string) => {
    setDays(picked);
    setCycle(every);
    setCycleFrom(first);
    setDate(firstOnShift(date, first, every, picked));
  };
  // Days picked are a menu item of their own, named by them as 每个工作日 is: picking any other item is
  // then a change, all the menu reports, and starts over without them.
  const workdays = repeat?.every === 1 && repeat.unit === "week" && repeat.days?.join() === WORKDAYS.join();
  const named = repeat?.days && !workdays && !legal && kind !== "shift" ? periodLabel(repeat, ruled) : null;
  const menu = legal ? workweek : workdays ? "workdays" : named ? "days" : kind;
  // Offered where the days off are marked, or kept as the task has it (docs/design/repeat.md#节日和放假).
  const marked = useMarkedRegion();
  const legalRegion = legal ?? marked;
  const skipRegion = skip ?? marked;
  // Likewise by the lunar calendar (docs/design/plugins.md#内置插件).
  const lunarOffered = useBuiltIn("lunar") || !!was?.lunar;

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
        <Calendar
          value={dueOn ? date : ""}
          min={startOn ? startDate : undefined}
          onChange={(d) => {
            setDate(d);
            if (!dueOn) dueAt(true, time);
          }}
        />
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
              ...(legalRegion
                ? ([
                    ["five", workweekLabel("five", legalRegion)],
                    ["six", workweekLabel("six", legalRegion), tr("周一到周六")],
                    ["rest", workweekLabel("rest", legalRegion), tr("周末和放假")],
                    ["alternate", workweekLabel("alternate", legalRegion), tr("两周一轮")],
                  ] satisfies [typeof menu, string, string?][])
                : []),
              ["week", tr("每周")],
              ...(named ? [["days", named] satisfies [typeof menu, string]] : []),
              ["month", tr("每月")],
              ["year", tr("每年")],
              ["shift", tr("轮班"), tr("几天一轮")],
              ["custom", tr("自定义")],
            ]}
            value={menu}
            disabled={endedAs !== null}
            onChange={(k) => {
              // For the type: "days" is listed only while it is the value, which isn't picked anew.
              if (k === "days") return;
              const week = k in WORKWEEK_DAYS ? (k as Workweek) : null;
              setKind(k === "workdays" || week ? "week" : (k as Exclude<typeof k, Workweek | "workdays">));
              if (k === "workdays") pick(WORKDAYS, true);
              else if (k === "shift") shift([1, 2], 4, date);
              else setDays(week ? WORKWEEK_DAYS[week] : null);
              setLunar(false);
              setLegal(week ? (legalRegion ?? null) : null);
              if (week) setWorkweek(week);
              reveal();
            }}
          />
        )}
        {dueOn && !after && (
          <Fold ref={settings} open={repeat !== null}>
            {kind === "custom" && (
              // “每 2 周”: “间隔 2 周” could be read as every third.
              <Controls name={tr("频率")}>
                <span className="controls-lead">
                  {tr("每")}
                  <Stepper label={tr("频率")} min={1} value={every} max={365} onChange={setEvery} />
                </span>
                <Select<RepeatUnit>
                  label={tr("频率的单位")}
                  look="text"
                  items={units(every)}
                  value={unit}
                  onChange={(u) => {
                    setUnit(u);
                    setDays(null);
                    setLunar(false);
                    reveal();
                  }}
                />
              </Controls>
            )}
            {kind === "shift" && (
              <>
                <Controls name={tr("几天一轮")}>
                  <Stepper
                    label={tr("几天一轮")}
                    min={2}
                    max={31}
                    value={cycle}
                    onChange={(n) => {
                      const kept = shownDays.filter((d) => d <= n);
                      shift(kept.length ? kept : [1], n, cycleFrom);
                    }}
                  />
                </Controls>
                <Controls name={tr("第几天")}>
                  <Days label={tr("第几天")} texts={CYCLE_DAYS.slice(0, cycle)} name={(t) => tr("第 {{t}} 天", { t })} value={shownDays} onChange={(d) => shift(d, cycle, cycleFrom)} />
                </Controls>
                <DateRow name={tr("从哪天算第 1 天")} value={cycleFrom} onChange={(d) => shift(shownDays, cycle, d)} />
              </>
            )}
            {legal && workweek === "alternate" && (
              <Controls name={tr("本周是")}>
                <Seg<"long" | "short">
                  label={tr("本周是")}
                  small
                  items={[
                    ["long", tr("大周")],
                    ["short", tr("小周")],
                  ]}
                  value={long ? "long" : "short"}
                  onChange={(v) => setLong(v === "long")}
                />
              </Controls>
            )}
            {on === "week" && !legal && (
              <Controls name={tr("周几")}>
                <Days label={tr("周几")} texts={WEEKDAYS.map(nthWeekdayCircle)} name={(_, i) => nthWeekdayLong(i)} value={shownDays} onChange={(d) => pick(d, true)} />
              </Controls>
            )}
            {skippable && skipRegion && (
              <Switch
                label={skipRegion === "CN" ? tr("跳过放假") : tr("{{v1}}（{{v2}}）", { v1: tr("跳过放假"), v2: regionName(skipRegion) })}
                sub={tr("落在放假的日子时推到下一次，周末不算")}
                on={skip !== null}
                onChange={(to) => setSkip(to ? skipRegion : null)}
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
                  reveal();
                }}
              />
            )}
            {lunar ? (
              <Controls name={tr("几号")}>
                <Days label={tr("几号")} lunar texts={LUNAR_DAYS} name={(t) => t} value={shownDays} onChange={setDays} />
              </Controls>
            ) : (
              on === "month" && (
                <Controls name={tr("几号")}>
                  <Days label={tr("几号")} texts={[...MONTHDAYS, tr("最后一天")]} name={(t, i) => (i < 30 ? tr("{{t}} 号", { t }) : t)} value={shownDays} onChange={(d) => pick(d, false)} />
                </Controls>
              )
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
      <div className="due-mode">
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
      </div>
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

/** The days a repeat falls on, seven a line: Monday 1 to Sunday 7, the 1st to the 30th and the last, or 初一 to 三十
 * of a `lunar` month. `texts` are on the buttons, `name` says them in full. The last one picked stays. */
function Days(p: { label: string; lunar?: boolean; texts: string[]; name(text: string, i: number): string; value: number[]; onChange(days: number[]): void }) {
  return (
    <span className={p.lunar ? "days lunar" : "days"} role="group" aria-label={p.label}>
      {p.texts.map((text, i) => {
        const on = p.value.includes(i + 1);
        return (
          <button
            key={text}
            aria-pressed={on}
            aria-label={p.name(text, i)}
            disabled={on && p.value.length === 1}
            onClick={() => p.onChange(on ? p.value.filter((d) => d !== i + 1) : [...p.value, i + 1].sort((a, b) => a - b))}
          >
            <span>{text}</span>
          </button>
        );
      })}
    </span>
  );
}
