// AI organizing's jobs as data: what a job holds, and the task its text makes as it is (docs/ai.md#整理请求).

import type { AiJob } from "../api/types/AiJob";
import type { AiJobId } from "../api/types/AiJobId";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { split } from "../attach";
import { dueWithDefaults, jobReminders } from "../remind-settings";
import { newTaskKeys } from "./keys";
import { type Board, cmp } from "./board";
import { localTime } from "./dates";
import { cutTitle } from "./text";

/** Who the server's changes for AI jobs are by, as kept (`ACTOR` in crates/server/src/ai/mod.rs). */
export const AI_ACTOR = "AI 整理";

export const firstLine = (j: AiJob) => j.text.trim().split("\n")[0];

/** Whether a job shows in “接下来” and its folder's list: not a recap's report, which the recap shows
 * (docs/ai.md#回顾总结). */
export const inLists = (j: AiJob) => j.kind !== "recap";

/** A job's files, in the order they were added. */
export const filesOf = (j: AiJob, board: Board) => board.snapshot.attachments.filter((a) => a.job_id === j.id).sort((a, b) => cmp(a.id, b.id));

/** The title a job's text makes as it is: its first line, or with none its first file's name, without
 * the extension. Empty when there is neither. */
export function asIs(j: AiJob, board: Board): string {
  const first = filesOf(j, board)[0];
  const line = firstLine(j) || (first ? split(first.name)[0] : "");
  return cutTitle(line);
}

export function originalTaskOps(j: AiJob, board: Board, id: TaskId) {
  const text = j.text.trim();
  const title = asIs(j, board);
  const ops: Op[] = [
    {
      op: "task.create",
      id,
      title,
      ...(text && text !== title && { description: text }),
      sort_key: newTaskKeys(board, j.folder_id, 1)[0],
      ...(j.folder_id && { folder_id: j.folder_id }),
      ...(j.day && { due: dueWithDefaults(board, j.day, j.time, j.from_time) }),
    },
    ...filesOf(j, board).map((a): Op => ({ op: "attachment.update", id: a.id, task_id: id })),
    { op: "ai_job.delete", id: j.id },
  ];
  return { title, ops };
}

/** The most tasks AI is asked to change at once: `MAX_JOB_TASKS` in crates/core/src/model/ai.rs. */
export const MAX_EDITED = 200;

/** Whether AI can be asked to change `t` (docs/ai.md#ai-修改): one not ended, where more can go too, as it may be split. */
export const aiEdits = (board: Board, t: Task) => t.done_at === null && board.takes(t.folder_id);

/** What has AI change `tasks` alone by `text` (docs/ai.md#ai-修改), empty for each to be made anew of what it says: a job for each
 * place they are in, only those of one being linked or numbered together, of its folder theirs or the closest they are all in; the
 * suggestions to `apply` as they come. */
export function editOps(board: Board, tasks: Task[], text: string, now: Date, apply: boolean, id: () => AiJobId): Op[] {
  const reminders = jobReminders(board);
  const places = new Map<FolderId | undefined, Task[]>();
  for (const t of tasks) places.set(board.sharedRoot(t.folder_id), [...(places.get(board.sharedRoot(t.folder_id)) ?? []), t]);
  return [...places.values()].map((of): Op => {
    let folder = of[0].folder_id;
    while (folder !== null && !of.every((t) => board.inSubtree(t.folder_id, folder))) folder = board.folder(folder)!.parent_id;
    return {
      op: "ai_job.create",
      id: id(),
      kind: "tidy",
      text,
      local_time: localTime(now),
      tasks: of.map((t) => t.id),
      ...(folder && { folder_id: folder }),
      ...(reminders && { reminders }),
      ...(apply && { apply }),
    };
  });
}
