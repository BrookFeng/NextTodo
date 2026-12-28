// The tips over “接下来” (docs/ui/dialogs.md): that a task due at a time doesn't remind of itself, for a user who has never set
// a reminder, while one there is due at a time to come (docs/design/dates.md#提醒); and that a start time keeps a repeating task
// out of “接下来” until near its due date, while one there without a start, done before, is not due for its next time today
// (docs/design/dates.md#可做时间). One at a time, each gone for good on this device, for each user, once a button on it is
// pressed or what it tells of is set here.

import { useState, useSyncExternalStore } from "react";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { deadline, formatDue, isoDate } from "../domain/dates";
import { neverReminded } from "../domain/reminders";
import { keep, onKept } from "../kept";
import { defaultReminders } from "../remind-settings";
import { useCommit, useView } from "../session";
import { DatesEditor } from "./due";
import { tr } from "../i18n";

const REMIND = "nexttodo.remindTipSeen:";
const START = "nexttodo.startTipSeen:";

export const startTipSeen = (user: string) => keep(START + user, "");

/** Whether the tip kept under `key` has been seen here. */
const useSeen = (key: string) => useSyncExternalStore(onKept, () => localStorage.getItem(key) !== null);

/** The first tip to fit one of the `ready` tasks, about the first it fits, and the dialog of dates it opens. */
export function NextTips({ ready, now }: { ready: Task[]; now: Date }) {
  const { board } = useView();
  const commit = useCommit();
  const [remindSeen, startSeen] = [useSeen(REMIND + board.me), useSeen(START + board.me)];
  const [editing, setEditing] = useState<{ task: TaskId; tab: "due" | "start" } | null>(null);
  const today = isoDate(now);
  const silent = remindSeen || !neverReminded(board, defaultReminders(board)) ? undefined : ready.find((t) => t.due?.time && deadline(t.due) > now);
  const early = startSeen ? undefined : ready.find((t) => t.due?.repeat && !t.start && t.due.date > today && board.completionsOf(t));
  const tip = silent
    ? { of: silent, key: REMIND, tab: "due" as const, act: tr("设提醒"), says: tr("“{{title}}”{{when}} 截止，到点不会提醒：截止和提醒是分开设的。", { title: silent.title, when: formatDue(silent.due!, now) }) }
    : early && { of: early, key: START, tab: "start" as const, act: tr("设可做时间"), says: tr("“{{title}}”的下一次已列在此处。如不想提前看到，可设为截止前几天再显示。", { title: early.title }) };
  const seen = () => keep(tip!.key + board.me, "");
  const task = editing && board.task(editing.task);
  return (
    <>
      {tip && (
        <div className="tip-card">
          <p>{tip.says}</p>
          <div className="tip-actions">
            <button className="text-btn" onClick={seen}>
              {tr("知道了")}
            </button>
            <button className="text-btn" onClick={() => (seen(), setEditing({ task: tip.of.id, tab: tip.tab }))}>
              {tip.act}
            </button>
          </div>
        </div>
      )}
      {task && (
        <DatesEditor
          task={task}
          tab={editing.tab}
          prereqs={board.before(task).length > 0}
          endedAs={null}
          onSave={(f) => commit([{ op: "task.update", id: task.id, ...f }])}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
