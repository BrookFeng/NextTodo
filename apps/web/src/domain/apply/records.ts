// The records of repeating tasks' times done, and which change did the last of them.

import type { Completion } from "../../api/types/Completion";
import type { Effect } from "../../api/types/Effect";
import type { MutationId } from "../../api/types/MutationId";
import type { Task } from "../../api/types/Task";
import type { TaskId } from "../../api/types/TaskId";
import { completionKey, same } from "../data";
import { type Cx, push } from "./cx";
import { getTask } from "./places";

/** The `again` of a new record of the time task `id` was due on `due`: after those it has. */
export function nextAgain(cx: Cx, id: TaskId, due: string) {
  let next = 0;
  for (const c of cx.d.completions.values()) if (c.task_id === id && c.due === due) next = Math.max(next, c.again + 1);
  return next;
}

/** Records a time its task was done. */
export function recordCompletion(cx: Cx, c: Completion) {
  getTask(cx, c.task_id);
  push(cx, { kind: "completion", before: null, after: c });
}

export function deleteCompletion(cx: Cx, c: Completion) {
  getTask(cx, c.task_id);
  push(cx, { kind: "completion", before: c, after: null });
}

/** How often task `task` was done, as each change after mutation `id` changed it (`counted`), in order, then as `before`,
 * what this one did before undoing it, did. */
export const completionsSince = (cx: Cx, id: MutationId, task: TaskId, before: Effect[]) =>
  [...cx.effectsAfter(id), before].map((batch) => counted(batch, task));

export function completionReplacement(previous: Effect | undefined, next: Effect): Completion | undefined {
  if (previous?.kind !== "completion" || !previous.before || previous.after || next.kind !== "completion" || next.before || !next.after) return;
  const [b, a] = [previous.before, next.after];
  if (completionKey(b) === completionKey(a) && (b.done !== a.done || !b.deleted !== !a.deleted)) return b;
}

/** How `effects`, one change, took how often task `id` was done, in order: before each time it changed that and after. */
function counted(effects: Effect[], id: TaskId): [Task["completions"], Task["completions"]][] {
  return effects.flatMap((e): [Task["completions"], Task["completions"]][] =>
    e.kind === "task" && e.before && e.after?.id === id && !same(e.before.completions, e.after.completions) ? [[e.before.completions, e.after.completions]] : [],
  );
}

/** Whether a change that took how often a task was done from `before` to `after` is still the last that counts, as `later`,
 * how each change since took it step by step, has it (docs/design/history.md). As `still_last` in
 * crates/server/src/mutate/records.rs; both are checked against fixtures/undo-done.json. */
export const stillLast = <T>(before: T, after: T, later: [T, T][][]): boolean => lastCounting([[[before, after]], ...later]) === 0;

/** Of `changes`, how each in order took how often a task was done, step by step, the last that still counts. One undoing the
 * last takes it back, with what that had taken back counting again; what else a change did counts, as one. */
function lastCounting<T>(changes: [T, T][][]): number | undefined {
  interface Turn {
    at: number;
    from: T;
    to: T;
    /** The last that counted before it. */
    before?: Turn;
  }
  let last: Turn | undefined;
  for (const [at, steps] of changes.entries()) {
    const before = last;
    for (const [from, to] of steps) {
      if (last?.at === at) last.to = to;
      else if (last && same([last.to, last.from], [from, to])) last = last.before;
      else last = { at, from: steps[0][0], to, before };
    }
  }
  return last?.at;
}

/** The change of `log` (in order, with what each did) whose undoing takes back the last time task `t` was done,
 * as "撤销上一次完成" (docs/ui/dialogs.md) and `completion.undo` do: the last that did it once more and still
 * counts, as undoing checks it, of that task alone, as undoing one of several done together would take back what
 * was done to the others since, too; not one that made the task, undoing which deletes it. Once the task is done
 * for good, only the one that did that: taking back an earlier time would not bring it back to repeating. What of
 * a change undoing it leaves (`unseen`: in another plugin's hidden folders) is no other change. The records it
 * left are as it left them, which `record` gives now: else undoing it fails. */
export function lastDone(
  log: [MutationId, Effect[]][],
  t: Task,
  unseen: (id: MutationId) => number[],
  record: (c: Completion) => Completion | undefined,
): MutationId | undefined {
  if (t.done_at === null ? t.due?.repeat === undefined : t.dropped) return;
  const changes = log.map(([, effects]) => counted(effects, t.id));
  const last = lastCounting(changes);
  if (last === undefined) return;
  const [id, effects] = log[last];
  const [was, now] = changes[last].at(-1)!;
  const its = (e: Effect) =>
    (e.kind === "task" && e.before && e.after?.id === t.id) ||
    (e.kind === "completion" && (e.before ?? e.after)!.task_id === t.id) ||
    (e.kind === "reminder_handle" && (e.before ?? e.after)!.task === t.id);
  const left = unseen(id);
  if ((now?.count ?? 0) <= (was?.count ?? 0) || !same(now, t.completions) || !effects.every((e, i) => left.includes(i) || its(e))) return;
  const records = new Map<string, Completion | null>();
  for (const e of effects) if (e.kind === "completion" && (e.before ?? e.after)!.task_id === t.id) records.set(completionKey((e.before ?? e.after)!), e.after);
  if (![...records.values()].every((c) => !c || sameRecord(record(c), c))) return;
  return t.done_at === null || id === doneBy(log, t.id) ? id : undefined;
}

/** The change of `log` that marked task `task` done as it is now, the last of its being done and reopened that
 * still counts: undoing reopening it takes that back, as undoing the last time it was done takes that back, told
 * apart by how often it was done changing with it; changing when it was done changes it with the one that marked
 * it done then. */
function doneBy(log: [MutationId, Effect[]][], task: TaskId): MutationId | undefined {
  const turns: { id: MutationId; was: number | null; now: number | null; counted: boolean }[] = [];
  for (const [id, effects] of log) {
    for (const e of effects) {
      if (e.kind !== "task" || !e.before || e.after?.id !== task) continue;
      const [was, now, counted] = [e.before.done_at, e.after.done_at, !same(e.before.completions, e.after.completions)];
      const top = turns.at(-1);
      if (was !== null && now !== null) {
        if (top?.now === was) top.now = now;
      } else if (was !== now) {
        if (top && top.was === now && top.now === was && top.counted === counted) turns.pop();
        else turns.push({ id, was, now, counted });
      }
    }
  }
  const top = turns.at(-1);
  return top?.was === null ? top.id : undefined;
}

/** Whether record `now` is still as `was`: there, on the same day, deleted or not alike. */
export const sameRecord = (now: Completion | undefined, was: Completion) => now?.done === was.done && !now.deleted === !was.deleted;
