import { expect, test } from "vitest";
import type { AiJob } from "../api/types/AiJob";
import type { Region } from "../api/types/Region";
import type { Repeat } from "../api/types/Repeat";
import type { Task } from "../api/types/Task";
import { apply, fromSnapshot, toSnapshot } from "../domain/apply";
import { Board } from "../domain/board";
import { originalTaskOps, readdable } from "../domain/jobs";

const me = "019a4b2c-0000-7000-8000-000000000001";
const jobId = "019a4b2c-0000-7000-8000-000000000002";
const taskId = "019a4b2c-0000-7000-8000-000000000003";

test.each([
  { day: "2026-11-30", time: "13:00", due: { date: "2026-11-30", time: "13:00", reminders: [{ before: 30 }] } },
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
  const snapshot = { folders: [], tasks: [], dependencies: [], completions: [], attachments: [], ai_jobs: [job], shares: [], people: [], plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], plugin_cards: [], reminder_handles: [], next_order: [], prefs: { reminders: { timed: [{ before: 30 }], dated: [{ days: 1, time: "09:00" }] } } };
  const local = { today: "2026-11-05" };
  const board = new Board(snapshot, local, me);
  const data = fromSnapshot(snapshot);
  apply(data, originalTaskOps(job, board, taskId).ops, { me, now: 0, local, effectsOf: () => undefined, effectsAfter: () => [], pluginOf: () => null, lastDone: () => undefined });
  const after = toSnapshot(data);
  expect(after.tasks.map((task) => ({ title: task.title, due: task.due }))).toEqual([{ title: job.text, due }]);
  expect(after.ai_jobs).toEqual([]);
});

test.each([
  { repeat: { legal: true, days: [1, 3], region: "HK" }, region: undefined, readdable: false },
  { repeat: { legal: true, days: [1, 3], region: "HK" }, region: "HK", readdable: true },
  { repeat: { legal: true, days: [1, 2, 3, 4, 5] }, region: "HK", readdable: false },
  { repeat: { legal: true, days: [1, 2, 3, 4, 5] }, region: undefined, readdable: true },
  { repeat: { days: [1, 3] }, region: "HK", readdable: true },
] satisfies { repeat: Partial<Repeat>; region?: Region; readdable: boolean }[])(
  "AI add makes a repeat by the user's days off now, so one by another region's can't go back to it: $repeat, $region",
  ({ repeat, region, readdable: expected }) => {
    const t: Task = {
      id: taskId,
      number: 1,
      folder_id: null,
      title: "交周报",
      description: "",
      done_at: null,
      dropped: false,
      start: null,
      due: { date: "2026-12-21", repeat: { every: 1, unit: "week", from: "due", ...repeat } },
      sort_key: "a1",
      created_at: 0,
      updated_at: 0,
      assignees: [],
      created_by: me,
      updated_by: me,
      created_via: null,
      updated_via: null,
    };
    const snapshot = { folders: [], tasks: [t], dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], plugins: [], plugin_data: [], plugin_badges: [], plugin_marks: [], plugin_cards: [], reminder_handles: [], next_order: [], prefs: { holiday_region: region } };
    expect(readdable(new Board(snapshot, { today: "2026-12-20" }, me), t)).toBe(expected);
  },
);
