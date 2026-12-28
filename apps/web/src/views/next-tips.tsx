// The tips over “接下来” (docs/ui/dialogs.md): that a task due at a time doesn't remind of itself, for a user who has never set
// a reminder, while one there is due at a time to come (docs/design/dates.md#提醒); and that a start time keeps a repeating task
// out of “接下来” until near its due date, while one there without a start, done before, is not due for its next time today
// (docs/design/dates.md#可做时间); and that the starred tasks can have a page of their own, for one with a task starred and no
// such page (docs/design/tags.md#星标). One at a time, each gone for good on this device, for each user, once a button on it is
// pressed or what it tells of is set here.

import { useState, useSyncExternalStore } from "react";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { deadline, formatDue, isoDate } from "../domain/dates";
import { neverReminded } from "../domain/reminders";
import { keep, onKept } from "../kept";
import { defaultReminders } from "../remind-settings";
import { useCommit, usePrefs, useView } from "../session";
import { DatesEditor } from "./due";
import { STARRED, ownFilter, useAddPage } from "./pages";
import { tr } from "../i18n";

const REMIND = "nexttodo.remindTipSeen:";
const START = "nexttodo.startTipSeen:";
const STAR = "nexttodo.starTipSeen:";

export const startTipSeen = (user: string) => keep(START + user, "");

/** Whether the tip kept under `key` has been seen here. */
const useSeen = (key: string) => useSyncExternalStore(onKept, () => localStorage.getItem(key) !== null);

/** A tip: what it says, the button that does something about it, and what it is kept under once seen. */
type Tip = { key: string; says: string; act: string; onAct(): void };

/** The first tip to fit one of the `ready` tasks, about the first it fits, and the dialog of dates it opens. */
export function NextTips({ ready, now }: { ready: Task[]; now: Date }) {
  const { board } = useView();
  const commit = useCommit();
  const addPage = useAddPage();
  const filters = usePrefs().filters ?? [];
  const [remindSeen, startSeen, starSeen] = [useSeen(REMIND + board.me), useSeen(START + board.me), useSeen(STAR + board.me)];
  const [editing, setEditing] = useState<{ task: TaskId; tab: "due" | "start" } | null>(null);
  const today = isoDate(now);
  const silent = remindSeen || !neverReminded(board, defaultReminders(board)) ? undefined : ready.find((t) => t.due?.time && deadline(t.due) > now);
  const early = startSeen ? undefined : ready.find((t) => t.due?.repeat && !t.start && t.due.date > today && board.completionsOf(t));
  const starred = !starSeen && ready.some((t) => t.starred) && !filters.some((f) => f.page && f.starred);
  const edit = (of: Task, tab: "due" | "start") => () => setEditing({ task: of.id, tab });
  const tip: Tip | undefined = silent
    ? { key: REMIND, says: tr("“{{title}}”{{when}} 截止，到点不会提醒：截止和提醒是分开设的。", { title: silent.title, when: formatDue(silent.due!, now) }), act: tr("设提醒"), onAct: edit(silent, "due") }
    : early
      ? { key: START, says: tr("“{{title}}”的下一次已列在此处。如不想提前看到，可设为截止前几天再显示；也可在“设置 → 列表和添加”中改为第二天再列出。", { title: early.title }), act: tr("设可做时间"), onAct: edit(early, "start") }
      : starred
        ? { key: STAR, says: tr("标了星的事项可以单独列成一页，放在左栏中，随时查看。"), act: tr("添加“标星”页面"), onAct: () => void addPage(ownFilter(board, STARRED)) }
        : undefined;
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
            <button className="text-btn" onClick={() => (seen(), tip.onAct())}>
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
