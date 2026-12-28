import { expect, test } from "vitest";
import type { Task } from "../api/types/Task";
import { type Base, emptySnapshot } from "./data";
import { type Counted, type Counts, countAt, countedFrom } from "./badge";
import { Board, nowOf } from "./board";
import { nextFilter, readyIn } from "../next-filter";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const OTHER = "019a4b2c-0000-7000-8000-000000000f00";

const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;

function task(n: number, extra: Partial<Task>): Task {
  return {
    id: id(n),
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

const at = (date: number, hour: number) => new Date(2026, 10, date, hour).getTime();

function snapshot(tasks: Task[], deps: [number, number][]): Base {
  return {
    ...emptySnapshot(),
    folders: [{ id: OTHER, parent_id: null, name: "其他", sort_key: "a0", color: null, icon: null, description: "", created_at: 0, updated_at: 0 }],
    tasks,
    dependencies: deps.map(([before, after]) => ({ before: id(before), after: id(after), created_at: 0 })),
    people: [{ id: ME, username: "me", display_name: "我" }],
  };
}

test("the icon counts the tasks of “接下来” by their deadline there, each from when it comes to count", () => {
  const board = new Board(
    snapshot(
      [
        task(1, { due: { date: "2026-11-02" } }),
        task(2, { due: { date: "2026-11-03", time: "18:00" } }),
        task(3, { due: { date: "2026-11-04" } }),
        task(4, {}),
        // Ready this afternoon.
        task(5, { start: "2026-11-03", start_time: "14:00", due: { date: "2026-11-03" } }),
        // Waits for 7, which is to make its deadline.
        task(6, { due: { date: "2026-11-02" } }),
        task(7, {}),
        task(8, { due: { date: "2026-11-02" }, paused: true }),
        task(9, { due: { date: "2026-11-02" }, done_at: 1 }),
        // Not in this device's “接下来”.
        task(10, { due: { date: "2026-11-02" }, folder_id: OTHER }),
      ],
      [[7, 6]],
    ),
    { today: "2026-11-03", time: "10:00" },
    ME,
  );
  const ready = (b: Board) => b.next().filter((t) => t.folder_id !== OTHER);
  const counts = (from: Counted[]) => [at(3, 10), at(3, 14), at(3, 18), at(4, 0), at(5, 0)].map((now) => countAt(from, now));
  // 1 and 7 overdue now, 2 at six, 5 and 3 as their days end.
  expect(counts(countedFrom(board, "overdue", ready, at(3, 10)))).toEqual([2, 2, 3, 4, 5]);
  // 1, 2 and 7 now, 5 once started, 3 tomorrow.
  expect(counts(countedFrom(board, "today", ready, at(3, 10)))).toEqual([3, 4, 4, 5, 5]);
  // 1, 2, 3, 4 and 7 now, 5 once started.
  expect(counts(countedFrom(board, "next", ready, at(3, 10)))).toEqual([5, 6, 6, 6, 6]);
});

test("one before a span counts by the span's start: overdue once it has started, a date alone from the start of the day", () => {
  const board = new Board(
    snapshot(
      [
        task(1, {}),
        // A night shift, tonight at ten to two.
        task(2, { due: { date: "2026-11-04", time: "02:00", from: { date: "2026-11-03", time: "22:00" } } }),
        task(3, {}),
        // A trip from tomorrow.
        task(4, { due: { date: "2026-11-06", from: { date: "2026-11-04" } } }),
      ],
      [
        [1, 2],
        [3, 4],
      ],
    ),
    { today: "2026-11-03", time: "10:00" },
    ME,
  );
  const ready = (b: Board) => b.next();
  const counts = (from: Counted[]) => [at(3, 10), at(3, 22), at(4, 0), at(4, 1)].map((now) => countAt(from, now));
  expect(counts(countedFrom(board, "overdue", ready, at(3, 10)))).toEqual([0, 1, 2, 2]);
  expect(counts(countedFrom(board, "today", ready, at(3, 10)))).toEqual([1, 1, 2, 2]);
});

test("one counted stops being counted as a repeating task before it holds it up again, as “接下来” has it then", () => {
  const board = new Board(
    snapshot(
      [
        // Done today, back tomorrow at nine.
        task(1, { start: "2026-11-04", start_time: "09:00", due: { date: "2026-11-04", time: "10:00", repeat: { every: 1, unit: "day", from: "due" } }, completions: { count: 1, last: "2026-11-03" } }),
        task(2, { due: { date: "2026-11-04", time: "12:00" } }),
      ],
      [[1, 2]],
    ),
    { today: "2026-11-03", time: "10:00" },
    ME,
  );
  const ready = (b: Board) => b.next();
  const counted = countedFrom(board, "next", ready, at(3, 10));
  const moments = [at(3, 10), at(3, 23), at(4, 8), at(4, 9), at(4, 11), at(4, 13), at(5, 9)];
  // As a board of each moment has it.
  expect(moments.map((now) => countAt(counted, now))).toEqual(moments.map((now) => ready(new Board(board.snapshot, nowOf(new Date(now)), ME)).length));
  expect(moments.map((now) => countAt(counted, now))).toEqual([1, 1, 1, 1, 1, 1, 1]);
  expect(counted.map((c) => [c.task, c.at, c.until])).toEqual([
    [id(2), 0, at(4, 9)],
    [id(1), at(4, 9), undefined],
  ]);
});

test("a repeating task done today counts as “接下来” has it, from midnight where the user has it rest till then, and is overdue as its next time passes", () => {
  const counts = (by: Counts, rest_repeats = false) => {
    const board = new Board(
      { ...snapshot([task(1, { due: { date: "2026-11-04", time: "10:00", repeat: { every: 1, unit: "day", from: "due" } }, completions: { count: 1, last: "2026-11-03" } })], []), prefs: { rest_repeats } },
      { today: "2026-11-03", time: "21:00" },
      ME,
    );
    const counted = countedFrom(board, by, (b) => readyIn(b, nextFilter(b)), at(3, 21));
    return [at(3, 21), at(4, 0), at(4, 10)].map((now) => countAt(counted, now));
  };
  expect([counts("next"), counts("next", true)]).toEqual([[1, 1, 1], [0, 1, 1]]);
  expect(counts("overdue")).toEqual([0, 0, 1]);
});
