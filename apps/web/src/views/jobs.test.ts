import { expect, test } from "vitest";
import type { AiJob } from "../api/types/AiJob";
import type { Task } from "../api/types/Task";
import { apply } from "../domain/apply";
import { emptySnapshot, fromSnapshot, toSnapshot } from "../domain/data";
import { Board } from "../domain/board";
import { aiEdits, editOps, originalTaskOps } from "../domain/jobs";

const me = "019a4b2c-0000-7000-8000-000000000001";
const jobId = "019a4b2c-0000-7000-8000-000000000002";
const taskId = "019a4b2c-0000-7000-8000-000000000003";

test.each([
  { day: "2026-11-30", time: "13:00", due: { date: "2026-11-30", time: "13:00", reminders: [{ before: 30 }] } },
  { day: "2026-11-30", time: "15:30", from_time: "14:00", due: { date: "2026-11-30", time: "15:30", reminders: [{ before: 30 }], from: { date: "2026-11-30", time: "14:00" } } },
  { day: "2026-11-30", due: { date: "2026-11-30", reminders: [{ days: 1, time: "09:00" }] } },
  { due: null },
])("adding the original text uses the job’s saved calendar slot, if any: $due", ({ due, ...calendar }) => {
  const job: AiJob = {
    id: jobId,
    folder_id: null,
    kind: "organize",
    text: "明天寄发票",
    local_time: "2026-11-04 16:30 星期三",
    state: "failed",
    error: "接口超时",
    suggestions: null,
    reminders: { timed: [{ before: 60 }], dated: [] },
    created_at: 0,
    updated_at: 0,
    ...calendar,
  };
  const snapshot = { ...emptySnapshot(), ai_jobs: [job], prefs: { reminders: { timed: [{ before: 30 }], dated: [{ days: 1, time: "09:00" }] } } };
  const local = { today: "2026-11-05" };
  const board = new Board(snapshot, local, me);
  const data = fromSnapshot(snapshot);
  apply(data, originalTaskOps(job, board, taskId).ops, { me, now: 0, local, effectsOf: () => undefined, effectsAfter: () => [], pluginOf: () => null, lastDone: () => undefined });
  const after = toSnapshot(data);
  expect(after.tasks.map((task) => ({ title: task.title, due: task.due }))).toEqual([{ title: job.text, due }]);
  expect(after.ai_jobs).toEqual([]);
});

test("AI is asked to change tasks in one job for each place they are in, of the closest folder that has them all", () => {
  const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
  // 10 has 11 and 12 in it; 20, shared by someone else, has 21.
  const folders = [[10, null], [11, 10], [12, 10], [20, null], [21, 20]].map(([n, up]) => ({ id: id(n!), parent_id: up === null ? null : id(up!), name: `f${n}`, sort_key: `a${n}`, color: null, icon: null, description: "", created_at: 0, updated_at: 0 }));
  const task = (n: number, folder: number | null): Task => ({
    id: id(n), number: n, folder_id: folder === null ? null : id(folder), title: `t${n}`, description: "", done_at: null, dropped: false, start: null, due: null, sort_key: `a${n}`,
    created_at: 0, updated_at: 0, assignees: [], created_by: me, updated_by: me, created_via: null, updated_via: null,
  });
  const tasks = [task(1, 11), task(2, 21), task(3, 12), task(4, 20)];
  const shares = [{ folder_id: id(20), owner: id(99), members: [me], viewers: [], created_at: 0 }];
  const board = new Board({ ...emptySnapshot(), folders, tasks, shares }, { today: "2026-12-28" }, me);
  let n = 100;
  const jobs = (of: Task[]) => editOps(board, of, "", new Date(2026, 11, 28, 9), true, () => id(n++)).map((op) => (op.op === "ai_job.create" ? [op.folder_id ?? null, op.tasks, op.apply] : op));
  expect(jobs(tasks)).toEqual([
    [id(10), [id(1), id(3)], true],
    [id(20), [id(2), id(4)], true],
  ]);
  expect(jobs([tasks[0]])).toEqual([[id(11), [id(1)], true]]);

  // Not one done, nor where no more goes: archived, or shared to look at only.
  const [archived, viewed] = [folders.map((f) => (f.id === id(10) ? { ...f, archived_at: 1 } : f)), shares.map((s) => ({ ...s, viewers: [me] }))];
  const all = [...tasks, { ...task(5, null), done_at: 1 }, task(6, null)];
  const now = new Board({ ...emptySnapshot(), folders: archived, tasks: all, shares: viewed }, { today: "2026-12-28" }, me);
  expect(all.filter((t) => aiEdits(now, t)).map((t) => t.number)).toEqual([6]);
});
