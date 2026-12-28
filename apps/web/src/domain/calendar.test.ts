import { expect, test } from "vitest";
import type { Completion } from "../api/types/Completion";
import type { Op } from "../api/types/Op";
import type { Task } from "../api/types/Task";
import { apply } from "./apply";
import { emptySnapshot, fromSnapshot, toSnapshot } from "./data";
import { Board } from "./board";
import { agenda, completionDateOps, completionTimeOps, doneByDay, dueBetween, endedBetween, endedByDay, markedBetween, showsAll, withoutJust } from "./calendar";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const task = (n: number, title: string, extra: Partial<Task>): Task => ({
  id: id(n), number: n, folder_id: null, title, description: "", done_at: null, dropped: false, start: null, due: null, sort_key: `a${n}`,
  created_at: 0, updated_at: 0, assignees: [], created_by: ME, updated_by: ME, created_via: null, updated_via: null, ...extra,
});
const board = (tasks: Task[], completions: Completion[] = []) =>
  new Board({ ...emptySnapshot(), tasks, completions }, { today: "2026-11-20" }, ME);

test("a repeating task is due each time on, as if done on the day, up to the day it repeats until", () => {
  const b = board([
    task(1, "练卷子", { due: { date: "2026-11-18", repeat: { every: 1, unit: "day", from: "due", until: "2026-11-21" } } }),
    task(2, "换滤芯", { due: { date: "2026-11-18", time: "09:00", repeat: { every: 10, unit: "day", from: "done" } } }),
    task(3, "交报告", { due: { date: "2026-11-19" }, done_at: 1 }),
  ]);
  const due = [...dueBetween(b, "2026-11-19", "2026-12-08")].map(([day, list]) => [day, list.map((d) => `${d.task.title}${d.later ? "（以后）" : ""}`)]);
  expect(due).toEqual([
    ["2026-11-19", ["练卷子（以后）"]],
    ["2026-11-20", ["练卷子（以后）"]],
    ["2026-11-21", ["练卷子（以后）"]],
    ["2026-11-28", ["换滤芯（以后）"]],
    ["2026-12-08", ["换滤芯（以后）"]],
  ]);
});

test("those just done stay in the agenda where they were till they go, each day in the order of the calendar's list", () => {
  const meeting = { due: { date: "2026-11-20", time: "12:00", from: { date: "2026-11-20", time: "10:00" } } };
  const trip = { due: { date: "2026-11-21", from: { date: "2026-11-20" } } };
  const drink = { date: "2026-11-20", time: "11:30", repeat: { every: 1, unit: "day", from: "due", until: "2026-11-22" } } as const;
  const tasks = [
    task(1, "电话", { due: { date: "2026-11-20", time: "11:00" } }),
    task(2, "会议", meeting),
    task(3, "出差", trip),
    task(4, "喝水", { due: { ...drink, date: "2026-11-21" } }),
    task(5, "还书", { due: { date: "2026-11-19" } }),
    task(6, "交表", { due: { date: "2026-11-18" } }),
  ];
  const listed = (tasks: Task[], just: Task[], later = true) => {
    const b = board(tasks);
    const { overdue, days } = agenda(b, "2026-11-20", 7, { ...showsAll(b), later }, just);
    return [["已逾期", overdue.map((t) => t.title)], ...days.map(([day, list]) => [day.slice(8), list.map((d) => `${d.task.title}${d.later ? "（以后）" : ""}`)])];
  };
  // As it was before they were done.
  const was = tasks.map((t) => (t.number === 4 ? { ...t, due: drink } : t));
  const before = [
    ["已逾期", ["交表", "还书"]],
    ["20", ["出差", "会议", "电话", "喝水"]],
    ["21", ["出差", "喝水（以后）"]],
    ["22", ["喝水（以后）"]],
  ];
  expect(listed(was, [])).toEqual(before);
  const done = (n: number, from = tasks) => ({ ...from.find((t) => t.number === n)!, done_at: 1 });
  const just = [done(2), done(3), done(4, was), done(6)];
  const now = tasks.map((t) => (t.number !== 4 && just.some((j) => j.id === t.id) ? done(t.number) : t));
  expect(listed(now, just)).toEqual(before);
  expect(listed(now, just, false)).toEqual([before[0], before[1], ["21", ["出差"]]]);
});

test("what was done on a day is without what is shown where it was still: of a repeating task that time alone, not those before", () => {
  const daily = { every: 1, unit: "day", from: "due" } as const;
  const at = new Date(2026, 10, 20, 9).getTime();
  const drink = task(1, "喝水", { due: { date: "2026-11-21", repeat: daily } });
  const last = task(2, "练卷子", { due: { date: "2026-11-21" }, done_at: at });
  // Each done twice on the 20th, the second for good the last time.
  const b = board(
    [{ ...drink, due: { date: "2026-11-22", repeat: daily } }, last, task(3, "交报告", { done_at: at }), task(4, "买菜", { done_at: at })],
    [1, 2].flatMap((n) => ["2026-11-20", "2026-11-21"].map((due) => ({ task_id: id(n), due, done: "2026-11-20", again: 0 }))),
  );
  const left = withoutJust(b, doneByDay(b).get("2026-11-20")!, [{ ...drink, done_at: at }, last, b.task(id(3))!]);
  expect(left.map((d) => [d.task.title, d.record?.due ?? null])).toEqual([
    ["买菜", null],
    ["喝水", "2026-11-20"],
    ["练卷子", "2026-11-20"],
  ]);
});

test("the calendar can leave out the times repeating tasks will be due later, and what has ended", () => {
  const b = board(
    [
      task(1, "浇花", { tags: ["家里"], due: { date: "2026-11-20", repeat: { every: 1, unit: "day", from: "due" } } }),
      task(2, "交房租", { tags: ["家里"], due: { date: "2026-11-21" }, done_at: 1 }),
    ],
    [{ task_id: id(1), due: "2026-11-19", done: "2026-11-19", again: 0 }],
  );
  const shows = { ...showsAll(b), later: false, ended: false };
  expect([...dueBetween(b, "2026-11-19", "2026-11-23", shows)].map(([day, list]) => [day, list.map((d) => d.task.title)])).toEqual([["2026-11-20", ["浇花"]]]);
  expect(endedBetween(b, "2026-11-19", "2026-11-23", shows).size).toBe(0);
  expect([...markedBetween(b, "2026-11-19", "2026-11-23", ["家里"], shows).keys()]).toEqual(["2026-11-20"]);
  expect([...markedBetween(b, "2026-11-19", "2026-11-23", ["家里"], showsAll(b)).keys()].sort()).toEqual(["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"]);
});

test("what was done on a day: tasks on the day done, and times repeating ones were done; the last of these as the task, on the day recorded", () => {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour).getTime();
  const b = board(
    [
      task(1, "交报告", { done_at: at(19, 21) }),
      task(2, "浇花", { due: { date: "2026-11-21", repeat: { every: 1, unit: "day", from: "due" } } }),
      // Done for good the last time, twice on the day.
      task(3, "练卷子", { due: { date: "2026-11-20" }, done_at: at(19, 21) }),
      // Done for good offline, the server taking it the day after.
      task(4, "背单词", { due: { date: "2026-11-18" }, done_at: at(20, 8) }),
      // Done for good the last time, which had been done the day before as well.
      task(5, "喝水", { due: { date: "2026-11-19" }, done_at: at(19, 21) }),
    ],
    [
      { task_id: id(2), due: "2026-11-18", done: "2026-11-19", again: 0 },
      { task_id: id(2), due: "2026-11-20", done: "2026-11-19", again: 0 },
      { task_id: id(3), due: "2026-11-19", done: "2026-11-19", again: 0 },
      { task_id: id(3), due: "2026-11-20", done: "2026-11-19", again: 0 },
      { task_id: id(4), due: "2026-11-18", done: "2026-11-19", again: 0 },
      { task_id: id(5), due: "2026-11-19", done: "2026-11-18", again: 0 },
      { task_id: id(5), due: "2026-11-19", done: "2026-11-19", again: 1 },
    ],
  );
  const done = doneByDay(b);
  const on = (day: string) => done.get(day)?.map((d) => [d.task.title, d.record?.due ?? null]);
  expect(on("2026-11-19")).toEqual([
    ["交报告", null],
    ["练卷子", null],
    ["背单词", null],
    ["喝水", null],
    ["浇花", "2026-11-18"],
    ["浇花", "2026-11-20"],
    ["练卷子", "2026-11-19"],
  ]);
  expect(on("2026-11-18")).toEqual([["喝水", "2026-11-19"]]);
  expect(on("2026-11-20")).toBeUndefined();
});

test("已完成 lists by day the tasks ended and the times repeating ones were done, the time that ended one there as the task", () => {
  const daily = { every: 1, unit: "day", from: "due" } as const;
  const b = board(
    [
      // Done 5 times, the first 2 before records were kept, one of the records deleted since.
      task(2, "浇花", { due: { date: "2026-11-21", repeat: daily }, completions: { count: 5, last: "2026-11-20" } }),
      // Done for good the last time, offline on the 19th; the server took it on the 20th.
      task(3, "练卷子", { due: { date: "2026-11-20" }, done_at: new Date(2026, 10, 20, 9).getTime(), completions: { count: 2, last: "2026-11-19" } }),
      task(4, "买菜", { done_at: new Date(2026, 10, 20, 18).getTime() }),
      task(5, "看展", { done_at: new Date(2026, 10, 20, 8).getTime(), dropped: true }),
    ],
    [
      { task_id: id(2), due: "2026-11-18", done: "2026-11-18", again: 0 },
      { task_id: id(2), due: "2026-11-19", done: "2026-11-19", again: 0, deleted: true },
      { task_id: id(2), due: "2026-11-20", done: "2026-11-20", again: 0 },
      { task_id: id(3), due: "2026-11-19", done: "2026-11-18", again: 0 },
      { task_id: id(3), due: "2026-11-20", done: "2026-11-19", again: 0 },
    ],
  );
  const listed = endedByDay(b, () => true).map(([day, list]) => [day, list.map((d) => (d.record ? `${d.task.title} ${b.nth(d.record)}` : d.task.title))]);
  expect(listed).toEqual([
    ["2026-11-20", ["买菜", "看展", "浇花 4"]],
    ["2026-11-19", ["练卷子"]],
    ["2026-11-18", ["浇花 3", "练卷子 1"]],
  ]);
});

test("editing a completion so a repeat ends does not add a third completion to the calendar", () => {
  const t = task(1, "练卷子", {
    start: "2026-11-16",
    due: { date: "2026-11-17", repeat: { every: 2, unit: "day", from: "done", until: "2026-11-18" } },
    completions: { count: 2, last: "2026-11-15" },
  });
  const b = board([t], [
    { task_id: t.id, due: "2026-11-13", done: "2026-11-13", again: 0 },
    { task_id: t.id, due: "2026-11-15", done: "2026-11-15", again: 0 },
  ]);
  const d = fromSnapshot(b.snapshot);
  const now = new Date(2026, 10, 20, 9).getTime();
  apply(d, [{ op: "completion.update", task_id: t.id, due: "2026-11-15", again: 0, done: "2026-11-17" }], {
    me: ME, now, local: b.now, effectsOf: () => undefined, effectsAfter: () => [], pluginOf: () => null, lastDone: () => undefined,
  });
  const ended = new Board(toSnapshot(d), b.now, ME);
  expect(ended.task(t.id)?.done_at).toBe(now);
  const done = doneByDay(ended);
  expect([...done].map(([day, list]) => [day, list.length]).sort()).toEqual([["2026-11-13", 1], ["2026-11-17", 1]]);
});

test("the last repeat's timestamp and completion record stay together from either editor", () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
  const t = task(1, "练卷子", { due: { date: "2026-11-15" }, done_at: at(15, 17), completions: { count: 2, last: "2026-11-15" } });
  const previous = { task_id: t.id, due: "2026-11-14", done: "2026-11-14", again: 0 };
  const last = { task_id: t.id, due: "2026-11-15", done: "2026-11-15", again: 0 };
  const b = board([t], [previous, last]);
  const d = fromSnapshot(b.snapshot);
  const cx = { me: ME, now: at(20, 19), local: b.now, effectsOf: () => undefined, effectsAfter: () => [], pluginOf: () => null, lastDone: () => undefined };
  const edit = (ops: Op[], doneAt: number, dates: string[]) => {
    apply(d, ops, cx);
    const changed = new Board(toSnapshot(d), b.now, ME);
    const ended = changed.task(t.id)!;
    expect(ended.done_at).toBe(doneAt);
    expect(changed.snapshot.completions.map((c) => c.done).sort()).toEqual(dates);
    return { changed, ended };
  };
  const time = edit(completionTimeOps(b, t, at(16, 12, 30)), at(16, 12, 30), ["2026-11-14", "2026-11-16"]);
  const date = edit(completionDateOps(time.changed, time.ended, last, "2026-11-17"), at(17, 12, 30), ["2026-11-14", "2026-11-17"]);
  edit(completionDateOps(date.changed, date.ended, previous, "2026-11-13"), at(17, 12, 30), ["2026-11-13", "2026-11-17"]);
});

test("a task reopened after its last repeat and done again another day keeps its time apart from the record", () => {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour).getTime();
  const t = task(1, "练卷子", { due: { date: "2026-11-24" }, done_at: at(27, 9), completions: { count: 1, last: "2026-11-24" } });
  const record = { task_id: t.id, due: "2026-11-24", done: "2026-11-24", again: 0 };
  const b = board([t], [record]);
  expect(completionTimeOps(b, t, at(27, 15))).toEqual([{ op: "task.update", id: t.id, done_at: at(27, 15) }]);
  expect(completionDateOps(b, t, record, "2026-11-23")).toEqual([{ op: "completion.update", task_id: t.id, due: "2026-11-24", again: 0, done: "2026-11-23" }]);
});

test("a day is marked with the first due of its tasks with a marked tag, open, coming again or done then, not given up", () => {
  const b = board(
    [
      task(1, "妈妈生日", { tags: ["纪念日", "家里"], due: { date: "2026-11-25", repeat: { every: 12, unit: "month", from: "due" } } }),
      task(2, "订蛋糕", { tags: ["家里"], due: { date: "2026-11-25", time: "09:00" } }),
      task(3, "结婚纪念", { tags: ["纪念日"], due: { date: "2026-11-25", time: "20:00" } }),
      task(4, "看展", { tags: ["纪念日"], due: { date: "2026-11-21" }, done_at: 1, dropped: true }),
      task(5, "交房租", { tags: ["纪念日"], due: { date: "2026-12-19", repeat: { every: 1, unit: "month", from: "due" } } }),
      task(6, "写周记", { due: { date: "2026-11-21" } }),
      // Marked on the day it ends, not the others it covers, open or done.
      task(7, "蜜月", { tags: ["纪念日"], due: { date: "2026-11-30", from: { date: "2026-11-27" } } }),
      task(8, "露营", { tags: ["纪念日"], due: { date: "2026-12-06", from: { date: "2026-12-04" } }, done_at: 1 }),
    ],
    // Done for the 19 November time early, on the 18th.
    [{ task_id: id(5), due: "2026-11-19", again: 0, done: "2026-11-18" }],
  );
  const marked = [...markedBetween(b, "2026-11-16", "2026-12-20", ["纪念日"], showsAll(b, () => true))].map(([day, m]) => [day, m.task.title, m.tag]);
  expect(marked).toEqual([
    ["2026-11-25", "结婚纪念", "纪念日"],
    ["2026-12-19", "交房租", "纪念日"],
    ["2026-11-30", "蜜月", "纪念日"],
    ["2026-12-06", "露营", "纪念日"],
    ["2026-11-19", "交房租", "纪念日"],
  ]);
});

test("of tasks due as early on a marked day, the first to do next is marked", () => {
  const tasks = [
    task(1, "交年假申请", { tags: ["纪念日"], due: { date: "2026-11-25", time: "18:00" } }),
    task(2, "写贺卡", { tags: ["纪念日"], due: { date: "2026-11-25", time: "18:00" } }),
    task(3, "寄贺卡", { due: { date: "2026-11-22" } }),
  ];
  const b = new Board(
    { ...emptySnapshot(), tasks, dependencies: [{ before: id(2), after: id(3), created_at: 0 }] },
    { today: "2026-11-20" },
    ME,
  );
  const marked = markedBetween(b, "2026-11-25", "2026-11-25", ["纪念日"], showsAll(b, () => true));
  // 写贺卡 is to be done by the 22nd, for what waits on it.
  expect(marked.get("2026-11-25")?.task.title).toBe("写贺卡");
});

test("a day with several marked tags shows the first of them in the user's order, however late it is due", () => {
  const tasks = [
    task(1, "结婚纪念", { tags: ["纪念日"], due: { date: "2026-11-25", time: "09:00" } }),
    task(2, "妈妈生日", { tags: ["家里", "生日"], due: { date: "2026-11-25", time: "20:00" } }),
  ];
  const b = new Board({ ...emptySnapshot(), tasks }, { today: "2026-11-20" }, ME);
  expect(markedBetween(b, "2026-11-25", "2026-11-25", ["生日", "纪念日"], showsAll(b, () => true)).get("2026-11-25")).toMatchObject({ tag: "生日" });
  expect(markedBetween(b, "2026-11-25", "2026-11-25", ["纪念日", "生日"], showsAll(b, () => true)).get("2026-11-25")).toMatchObject({ tag: "纪念日" });
});
