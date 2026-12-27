// Short-lived marks after completing a task: its check pops, it stays in place a moment before
// folding away, and the tasks it unlocked flash.

import { type ReactNode, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { MutationId } from "../api/types/MutationId";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import { openMain } from "../desktop";
import type { Dated } from "../domain/board";
import { useView } from "../session";
import { pace } from "../theme";
import { tr } from "../i18n";
import type { Snack } from "../ui/feedback";
import { addedUrl, opensHere, useSelection } from "./nav";

interface Marks {
  /** Ticked, for as long as what ticking does takes. */
  pop: Set<TaskId>;
  /** Each with the deadline of a task after it that it was listed by in “接下来” (`Board.dueBy`):
   * once done it has none, and completing it may have fixed or ended those after it. */
  linger: ReadonlyMap<TaskId, Dated | undefined>;
  /** Of those lingering, repeating ones: the time just done, as it was, shown in its place meanwhile, the next
   * time once it has gone (docs/ui.md#交互细节). */
  was: ReadonlyMap<TaskId, Task>;
  /** Folding away now: those lingering, once they have, and those of a chain folded up. */
  leaving: Set<TaskId>;
  /** Fading in where they are: the next time of a repeating task just done, and those of a chain unfolded again. */
  fresh: Set<TaskId>;
  flash: Set<TaskId>;
  /** Those unlocked, asked for from the snackbar telling of them, in a dialog (views/unlocked.tsx). */
  listed: TaskId[] | null;
}

interface Marking {
  pop(id: TaskId): void;
  /** `was`: a repeating task's time done, as it was. */
  completed(id: TaskId, unlocked: TaskId[], by: Dated | undefined, was?: Task): void;
  /** Tasks just unlocked, by a repeating task moving on or by several completed at once. */
  flash(ids: TaskId[]): void;
  /** Tasks of a chain folded `up`, or unfolded again. */
  folded(ids: TaskId[], up: boolean): void;
  /** 查看 on the snackbar of what unlocked these: the one's details, or a dialog listing them; in the main window from
   * a widget with no room for it. None without any. */
  viewing(unlocked: Task[]): Snack["more"];
  /** Likewise of what `change` added: the one's details, or the page listing them. */
  viewingAdded(change: MutationId, added: TaskId[]): Snack["more"];
  /** Puts that dialog away. */
  unlist(): void;
}

const NONE: Marks = { pop: new Set(), linger: new Map(), was: new Map(), leaving: new Set(), fresh: new Set(), flash: new Set(), listed: null };
const MarksContext = createContext(NONE);
const MarkingContext = createContext<Marking>(null!);

export const useMarks = () => useContext(MarksContext);
export const useMarking = () => useContext(MarkingContext);

/** The tasks done a moment ago and still shown where they were, each as it was then: a repeating one with the time done. */
export function useJustDone(): Task[] {
  const { board } = useView();
  const { linger, was } = useMarks();
  return [...linger.keys()].map((id) => was.get(id) ?? board.task(id)).filter((t): t is Task => !!t && t.done_at !== null);
}

/** How long a task done stays where it was, ticked, before it goes; the reminder card's too. Long enough to
 * see the tick drawn and the title struck through as the sound plays, and to take it in. */
export const LINGER_MS = 1200;
/** As long as `.task.leaving` takes to fade and fold (styles/lists.css). */
const LEAVE_MS = 400;
/** As long as `.task.fresh` takes to fade in (styles/lists.css). */
const FRESH_MS = 200;
const FLASH_MS = 1700;
/** As long as the longest of what ticking does takes (styles/themes.css), at NextTodo's own pace. */
const POP_MS = 550;

export function MarksProvider({ children }: { children: ReactNode }) {
  const { board } = useView();
  const [marks, setMarks] = useState(NONE);
  const user = board.me;
  const [, navigate] = useLocation();
  const { select: selectNow } = useSelection();
  // As the page is when a snackbar's 查看 is clicked, which may be another than when it showed.
  const select = useRef(selectNow);
  useEffect(() => {
    select.current = selectNow;
  });
  const [marking, undone] = useMemo(() => {
    const change = (key: "pop" | "leaving" | "fresh" | "flash", ids: TaskId[], add: boolean) =>
      setMarks((m) => {
        const set = new Set(m[key]);
        for (const id of ids) {
          if (add) set.add(id);
          else set.delete(id);
        }
        return { ...m, [key]: set };
      });
    const linger = (id: TaskId, add: boolean, by?: Dated, was?: Task) =>
      setMarks((m) => {
        const linger = new Map(m.linger);
        const times = new Map(m.was);
        if (add) linger.set(id, by);
        else linger.delete(id);
        if (add && was) times.set(id, was);
        else times.delete(id);
        return { ...m, linger, was: times };
      });
    /** The lingering tasks' timers. */
    const timers = new Map<TaskId, ReturnType<typeof setTimeout>[]>();
    /** The ticked tasks' timers: one ticked again keeps its mark the longer, others theirs. */
    const ticks = new Map<TaskId, ReturnType<typeof setTimeout>>();
    const pop = (id: TaskId) => {
      clearTimeout(ticks.get(id));
      change("pop", [id], true);
      ticks.set(id, setTimeout(() => (ticks.delete(id), change("pop", [id], false)), POP_MS * pace()));
    };
    const flash = (ids: TaskId[]) => {
      if (!ids.length) return;
      change("flash", ids, true);
      setTimeout(() => change("flash", ids, false), FLASH_MS);
    };
    const marking: Marking = {
      pop,
      flash,
      folded(ids, up) {
        const [key, other] = up ? (["leaving", "fresh"] as const) : (["fresh", "leaving"] as const);
        change(other, ids, false);
        change(key, ids, true);
        setTimeout(() => change(key, ids, false), up ? LEAVE_MS : FRESH_MS);
      },
      viewing(unlocked) {
        const ids = unlocked.map((t) => t.id);
        // A small widget has no room to list several.
        if (!ids.length || (ids.length > 1 && !opensHere())) return;
        return { label: tr("查看"), onClick: () => (ids.length === 1 ? select.current(ids[0]) : setMarks((m) => ({ ...m, listed: ids }))) };
      },
      viewingAdded(change, added) {
        if (!added.length) return;
        const list = () => {
          const url = addedUrl(user, change, added);
          if (opensHere()) navigate(url);
          else void openMain(url);
        };
        return { label: tr("查看"), onClick: () => (added.length === 1 ? select.current(added[0]) : list()) };
      },
      unlist: () => setMarks((m) => ({ ...m, listed: null })),
      completed(id, unlocked, by, was) {
        pop(id);
        // Completed again after an undo, it starts over.
        for (const t of timers.get(id) ?? []) clearTimeout(t);
        change("leaving", [id], false);
        change("fresh", [id], false);
        linger(id, true, by, was);
        timers.set(id, [
          setTimeout(() => {
            change("leaving", [id], true);
            if (was) change("fresh", [id], true);
          }, LINGER_MS),
          setTimeout(() => (timers.delete(id), linger(id, false), change("leaving", [id], false)), LINGER_MS + LEAVE_MS),
          // In a folder it comes as the time done goes, in “接下来” once that has folded away.
          ...(was ? [setTimeout(() => change("fresh", [id], false), LINGER_MS + LEAVE_MS + FRESH_MS)] : []),
        ]);
        flash(unlocked);
      },
    };
    const undone = (id: TaskId) => {
      for (const t of timers.get(id) ?? []) clearTimeout(t);
      timers.delete(id);
      linger(id, false);
      change("leaving", [id], false);
      change("fresh", [id], false);
    };
    return [marking, undone] as const;
  }, [user, navigate]);
  // A time just done taken back while it lingers, by its undo, from the history or on another device: the
  // task as it is again.
  useLayoutEffect(() => {
    for (const [id, was] of marks.was) if ((board.task(id)?.completions?.count ?? 0) <= (was.completions?.count ?? 0)) undone(id);
  }, [board, marks.was, undone]);
  return (
    <MarkingContext value={marking}>
      <MarksContext value={marks}>{children}</MarksContext>
    </MarkingContext>
  );
}
