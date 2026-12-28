import { expect, test } from "vitest";
import type { Remind } from "../api/types/Remind";
import type { ReminderHandle } from "../api/types/ReminderHandle";
import type { Task } from "../api/types/Task";
import { Board } from "./board";
import notes from "../../../../fixtures/notes.json";
import { HIDDEN, alike, deviceReminders, digestText, digests, neverReminded, noteOf, remindLater, remindTogether, remindable, reminders, toCome } from "./reminders";
import { emptySnapshot } from "./data";

/** The user whose data it is. */
const ME = "019a4b2c-0000-7000-8000-0000000000ee";

const FOLDER = "019a4b2c-0000-7000-8000-000000000f00";
const SHARED = "019a4b2c-0000-7000-8000-000000000f01";

function task(n: number, extra: Partial<Task>): Task {
  return {
    id: `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`,
    number: n,
    folder_id: null,
    title: `t${n}`,
    description: "",
    done_at: null,
    dropped: false,
    start: null,
    due: null,
    sort_key: `a${n}`,
    created_at: 0,
    updated_at: 0,
    assignees: [],
    created_by: ME,
    updated_by: ME,
    created_via: null,
    updated_via: null,
    ...extra,
  };
}

test("reminders come at the times set, for the user's pending tasks, earliest first, past ones too, each moment of a task once", () => {
  const [alice, bob] = ["019a4b2c-0000-7000-8000-0000000000a1", "019a4b2c-0000-7000-8000-0000000000b0"];
  const board = new Board(
    {
      ...emptySnapshot(),
      folders: [
        { id: FOLDER, parent_id: null, name: "学习", sort_key: "a0", color: null, icon: null, description: "", created_at: 0, updated_at: 0 },
        { id: SHARED, parent_id: null, name: "装修", sort_key: "a0", color: null, icon: null, description: "", created_at: 0, updated_at: 0 },
      ],
      tasks: [
        task(1, { due: { date: "2026-11-03", time: "18:00", reminders: [{ days: 1, time: "20:00" }, { before: 30 }] }, folder_id: FOLDER }),
        task(2, { due: { date: "2026-11-03", time: "12:00", reminders: [{ before: 0 }], repeat: { every: 1, unit: "week", from: "due" } }, completions: { count: 12, last: "2026-10-27" } }),
        task(3, { due: { date: "2026-11-03", time: "09:10", reminders: [{ before: 15 }] } }), // already past
        task(4, { due: { date: "2026-11-04", time: "08:00" } }), // no reminder
        task(5, { due: { date: "2026-11-05", time: "08:00", reminders: [{ before: 60 }] }, done_at: 1 }),
        // In a folder Alice shares: Bob's to do, and anyone's.
        task(6, { due: { date: "2026-11-05", time: "08:00", reminders: [{ before: 60 }] }, folder_id: SHARED, assignees: [bob] }),
        task(7, { due: { date: "2026-11-05", time: "09:00", reminders: [{ before: 0 }] }, folder_id: SHARED }),
        // On a date alone; and two at one moment.
        task(8, { due: { date: "2026-11-04", reminders: [{ days: 0, time: "09:00" }] } }),
        task(9, { due: { date: "2026-11-05", time: "09:00", reminders: [{ before: 0 }, { days: 0, time: "09:00" }] } }),
      ],
      shares: [{ folder_id: SHARED, owner: alice, members: [bob, ME].sort(), viewers: [] }],
      people: [
        { id: alice, username: "alice", display_name: "Alice" },
        { id: bob, username: "bob", display_name: "Bob" },
        { id: ME, username: "me", display_name: "我" },
      ],
    },
    { today: "2026-11-03" },
    ME,
  );
  const now = new Date("2026-11-03T00:00").getTime();
  expect(reminders(board, "brief", now).map((r) => [r.task.number, r.at.getDate(), r.at.getHours(), r.at.getMinutes(), r.body])).toEqual([
    [1, 2, 20, 0, "明天 18:00 截止 · 学习"],
    [3, 3, 8, 55, "今天 09:10 截止"],
    [2, 3, 12, 0, "今天 12:00 截止 · 已完成 12 次"],
    [1, 3, 17, 30, "今天 18:00 截止 · 学习"],
    [8, 4, 9, 0, "今天截止"],
    [7, 5, 9, 0, "今天 09:00 截止 · Alice 的装修"],
    [9, 5, 9, 0, "今天 09:00 截止"],
  ]);
  // A repeating task's are of its time now; a task that does not repeat has only the one.
  expect(reminders(board, "brief", now).flatMap((r) => (r.occurrence ? [[r.task.number, r.occurrence]] : []))).toEqual([[2, { due: "2026-11-03", completions: 12 }]]);
  // Hidden, they say only that there is something.
  expect(new Set(reminders(board, "hidden", now).map((r) => `${r.title}|${r.body}`))).toEqual(new Set([`${HIDDEN}|`]));
});

test("reminders by when it can be done from and at times of their own: one at each moment, saying the due date, else when it can be done from; a repeating task's at a time of its own is of none of its times", () => {
  const weekly = { every: 1, unit: "week", from: "due" } as const;
  const board = new Board(
    {
      ...emptySnapshot(),
      tasks: [
        // The due date's day before at 07:00 and the 07:00 of the day it can be done from are one moment.
        task(1, { start: "2026-11-04", start_time: "08:00", start_reminders: [{ before: 30 }, { days: 0, time: "07:00" }], due: { date: "2026-11-05", time: "18:00", reminders: [{ days: 1, time: "07:00" }] } }),
        task(2, { remind_at: [{ date: "2026-11-06", time: "10:00" }] }),
        task(3, { due: { date: "2026-11-07", time: "12:00", reminders: [{ before: 0 }], repeat: weekly }, remind_at: [{ date: "2026-11-06", time: "09:00" }, { date: "2026-11-07", time: "12:00" }] }),
        task(4, { start: "2026-11-08", start_reminders: [{ days: 1, time: "20:00" }] }),
        task(5, { due: { date: "2026-11-09", time: "12:00", reminders: [{ before: 0 }], repeat: weekly }, remind_at: [{ date: "2026-11-09", time: "08:00" }] }),
      ],
    },
    { today: "2026-11-03" },
    ME,
  );
  const now = new Date("2026-11-03T00:00").getTime();
  expect(reminders(board, "brief", now).map((r) => [r.task.number, r.at.getDate(), r.at.getHours(), r.at.getMinutes(), r.body, r.completable, r.occurrence !== undefined])).toEqual([
    [1, 4, 7, 0, "明天 18:00 截止", true, false],
    [1, 4, 7, 30, "今天 08:00 起可做", true, false],
    [3, 6, 9, 0, "明天 12:00 截止", false, false],
    [2, 6, 10, 0, "", true, false],
    // With one by the due date: still of none of its times.
    [3, 7, 12, 0, "今天 12:00 截止", false, false],
    [4, 7, 20, 0, "明天起可做", true, false],
    [5, 9, 8, 0, "今天 12:00 截止", false, false],
    [5, 9, 12, 0, "今天 12:00 截止", true, true],
  ]);
});

test("a daily digest each day from yesterday to a week on lists the open tasks due by then, earliest first, unless there are none", () => {
  const board = (tasks: Task[]) =>
    new Board({ ...emptySnapshot(), tasks }, { today: "2026-11-03" }, ME);
  const tasks = [
    task(1, { title: "交房租", due: { date: "2026-11-03", time: "18:00" } }),
    task(2, { title: "还花呗", due: { date: "2026-11-01" } }), // overdue
    task(3, { title: "写周报", due: { date: "2026-11-05" } }),
    task(4, { title: "做完了", due: { date: "2026-11-02" }, done_at: 1 }),
    task(5, { title: "没截止" }),
  ];
  const said = digests(board(tasks), "23:30").map((d) => [d.at.getDate(), d.at.getHours(), d.at.getMinutes(), digestText(d.tasks.map((t) => t.title), false)]);
  const left = (titles: string[]) => ({ title: `今天仍有 ${titles.length} 项未完成`, body: titles.join("、") });
  expect(said).toEqual([
    [2, 23, 30, left(["还花呗"])],
    [3, 23, 30, left(["还花呗", "交房租"])],
    [4, 23, 30, left(["还花呗", "交房租"])],
    ...[5, 6, 7, 8, 9].map((date) => [date, 23, 30, left(["还花呗", "交房租", "写周报"])]),
  ]);
  // Each task with its time, as its reminders have it.
  const daily = { every: 1, unit: "day", from: "due" } as const;
  expect(digests(board([...tasks, task(6, { due: { date: "2026-11-03", repeat: daily } })]), "23:30")[1].tasks.map((t) => [t.task, t.occurrence])).toEqual([
    [tasks[1].id, undefined],
    [tasks[0].id, undefined],
    [task(6, {}).id, { due: "2026-11-03", completions: 0 }],
  ]);
  // Hidden, only how many.
  expect(digestText(["还花呗", "交房租"], true)).toEqual({ title: "今天仍有 2 项未完成", body: "" });
  // Nothing due until the 5th: no digest before.
  expect(digests(board([tasks[2], tasks[3], tasks[4]]), "21:00").map((d) => d.at.getDate())).toEqual([5, 6, 7, 8, 9]);
});

// The server says the same of the description for the device to show (crates/core/tests/notes.rs).
test.each(notes)("a reminder shows the first line of the description with words on it, without its Markdown marks: $name", ({ description, note }) => {
  expect(noteOf(description)).toBe(note ?? undefined);
});

test("on HarmonyOS a task's reminder put off elsewhere goes once its next one has come, as the next takes over, though that one was seen", () => {
  const at = (time: string) => new Date(`2026-11-03T${time}`).getTime();
  const board = (handle: { at: number; until?: number }) =>
    new Board(
      {
        ...emptySnapshot(),
        tasks: [task(1, { remind_at: [{ date: "2026-11-03", time: "10:00" }, { date: "2026-11-03", time: "10:05" }] })],
        reminder_handles: [{ task: task(1, {}).id, ...handle }],
      },
      { today: "2026-11-03" },
      ME,
    );
  const listed = (b: Board, now: number, takenOver?: boolean) => deviceReminders(b, "brief", { now, takenOver }).map((r) => [new Date(r.at).getMinutes(), r.until && new Date(r.until).getHours()]);
  const putOff = board({ at: at("10:00"), until: at("11:00") });
  expect(listed(putOff, at("10:04"), false)).toEqual([[0, 11], [5, undefined]]);
  expect(listed(putOff, at("10:06"), false)).toEqual([[5, undefined]]);
  // Elsewhere each reminder is listed, the one taken over no longer put off.
  expect(listed(putOff, at("10:06"))).toEqual([[0, undefined], [5, undefined]]);
  expect(listed(board({ at: at("10:05") }), at("10:06"), false)).toEqual([]);
});

test("a reminder still to come, put off until the task's next has come or asked for whatever comes before, says when", () => {
  const on = (date: string, time: string) => new Date(`${date}T${time}`);
  const day = "2026-11-03";
  const t = task(1, { remind_at: [{ date: day, time: "10:00" }, { date: day, time: "10:30" }] });
  const board = (handles: ReminderHandle[] = []) => new Board({ ...emptySnapshot(), tasks: [t], reminder_handles: handles }, { today: day }, ME);
  const said = (b: Board, now: Date) => toCome(b, t, now)?.text;

  const putOff = board([{ task: t.id, at: on(day, "10:00").getTime(), until: on(day, "11:00").getTime() }]);
  expect(said(putOff, on(day, "10:10"))).toBe("已推迟到 11:00");
  expect(said(putOff, on(day, "10:40"))).toBeUndefined();

  // Asked for, with the latest come by then seen; of a task with none come, as of now.
  const later = (now: Date, until: Date) => {
    const { op: _, ...handle } = remindLater(board(), t, until.getTime(), now.getTime());
    return handle;
  };
  const before = later(on(day, "09:00"), on("2026-11-04", "09:00"));
  expect(before.at).toBe(on(day, "09:00").getTime());
  const asked = later(on(day, "10:10"), on(day, "11:00"));
  expect(asked.at).toBe(on(day, "10:00").getTime());
  expect(said(board([asked]), on(day, "10:40"))).toBe("11:00 提醒一次");
  expect(said(board([asked]), on(day, "11:00"))).toBeUndefined();
  expect(said(board([before]), on(day, "10:40"))).toBe("11月4日 09:00 提醒一次");
});

test("a user has never been reminded with none by default and none on any task, a done one too", () => {
  const never = (tasks: Task[], timed: { before: number }[] = []) => neverReminded(new Board({ ...emptySnapshot(), tasks }, { today: "2026-11-20" }, ME), { timed, dated: [], timed_from: [] });
  const due = { date: "2026-11-20", time: "15:00" };
  const plain = task(1, { due });
  expect(never([plain])).toBe(true);
  expect(never([plain], [{ before: 0 }])).toBe(false);
  expect(never([plain, task(2, { due: { ...due, reminders: [{ before: 5 }] }, done_at: 1 })])).toBe(false);
  expect(never([plain, task(2, { remind_at: [{ date: "2026-11-20", time: "10:00" }] })])).toBe(false);
});

test("several tasks set together get the reminders of their kind, at a time or on a day alone, the other kinds left as they are", () => {
  const nine = { days: 0, time: "09:00" };
  const from = { date: "2026-11-20", time: "14:00", reminders: [{ before: 15 }] };
  const tasks = [
    task(1, { due: { date: "2026-11-20", time: "15:00", from } }),
    task(2, { due: { date: "2026-11-21", time: "18:00", reminders: [{ before: 0 }] } }),
    task(3, { due: { date: "2026-11-22" } }),
    task(4, { due_after: { days: 3 } }),
    task(5, { start: "2026-11-23", start_time: "08:00", start_reminders: [{ before: 30 }] }),
    task(6, { remind_at: [{ date: "2026-11-24", time: "10:00" }] }),
  ];
  expect(alike(tasks, true)).toEqual({ due: null, from: [{ before: 15 }], start: [{ before: 30 }] });
  expect(alike(tasks, false)).toEqual({ due: [] });
  expect([true, false].map((at) => remindable(tasks, at).map((t) => t.number))).toEqual([[1, 2, 5], [3, 4]]);
  expect(remindTogether(tasks, { timed: { due: [{ before: 10 }] }, dated: { due: [nine] } })).toEqual([
    { op: "task.update", id: tasks[0].id, due: { date: "2026-11-20", time: "15:00", reminders: [{ before: 10 }], from } },
    { op: "task.update", id: tasks[1].id, due: { date: "2026-11-21", time: "18:00", reminders: [{ before: 10 }] } },
    { op: "task.update", id: tasks[2].id, due: { date: "2026-11-22", reminders: [nine] } },
    { op: "task.update", id: tasks[3].id, due_after: { days: 3, reminders: [nine] } },
  ]);
  // Kept in the order they come, which goes by each's own time: the same all the same, and set in that order.
  const at = (time: string, ...reminders: Remind[]) => task(7, { due: { date: "2026-11-25", time, reminders } });
  const [early, late] = [at("08:00", { before: 0 }, nine), at("18:00", nine, { before: 0 })];
  expect(alike([early, late], true)).toEqual({ due: [{ before: 0 }, nine] });
  expect(remindTogether([early, late], { timed: { due: [{ before: 0 }, nine] }, dated: {} })).toEqual([]);
  expect(remindTogether([at("18:00")], { timed: { due: [{ before: 0 }, nine] }, dated: {} })).toEqual([{ op: "task.update", id: late.id, due: late.due }]);
  // None at all, for one that has some alone; and what is there already changes nothing.
  expect(remindTogether(tasks, { timed: { due: [], from: [{ before: 15 }] }, dated: {} })).toEqual([{ op: "task.update", id: tasks[1].id, due: { date: "2026-11-21", time: "18:00" } }]);
});
