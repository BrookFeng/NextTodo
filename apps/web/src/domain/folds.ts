// Folding up a long chain in a folder's list to what comes next in it (docs/ui.md#收起一串).

import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "./board";
import { type Moves, moves, parents } from "./reorder";

/** How many of a chain a folder lists for folding them up to be worth a button. */
const LONG = 4;

export interface Folds {
  /** As `Board.chainOf` names it. */
  chain: TaskId;
  /** What comes next in it, all that stays when it is folded up, in the list's order: those that no other listed holds up. */
  next: Task[];
  /** The others: done before those, or waiting for them. */
  rest: Task[];
}

/** The chains among `tasks`, a folder's as it lists them, that can be folded up, or are, as `folded`. */
export function foldable(board: Board, tasks: Task[], folded: ReadonlySet<TaskId>): Folds[] {
  const listed = new Set(tasks.map((t) => t.id));
  const known = new Map<TaskId, boolean>();
  /** Whether one listed holds `t` up, directly or through others. */
  const waits = (t: Task): boolean => {
    let is = known.get(t.id);
    if (is === undefined) {
      is = board.before(t).some((p) => board.holdsUp(p) && (listed.has(p.id) || waits(p)));
      known.set(t.id, is);
    }
    return is;
  };
  const chains = new Map<TaskId, Folds>();
  for (const t of tasks) {
    const chain = board.chainOf(t);
    const of = chains.get(chain) ?? { chain, next: [], rest: [] };
    chains.set(chain, of);
    of[t.done_at === null && !waits(t) ? "next" : "rest"].push(t);
  }
  return [...chains.values()].filter(({ chain, next, rest }) => next.length && rest.length && (next.length + rest.length >= LONG || folded.has(chain)));
}

/** Where `shown[from]` may go in `shown`, what is left of `list` with some folded up, as `moves` has it for all of them. One that
 * follows one folded up goes with all of its chain. */
export function movesAmong(board: Board, list: Task[], shown: Task[], from: number): Moves {
  const place = new Map(shown.map((t, i) => [t.id, i]));
  const up = parents(board, list);
  let at = list.findIndex((t) => t.id === shown[from].id);
  while (up[at] >= 0 && !place.has(list[up[at]].id)) at = up[at];
  const all = moves(board, list, at);
  // How many of the rows but its own come before each of the other tasks, and before the end.
  const before = [0];
  list.forEach((t, i) => i !== at && before.push(before.at(-1)! + (place.has(t.id) && t.id !== shown[from].id ? 1 : 0)));
  const to = all.to.map((m) => ({ ...m, at: before[m.at], rows: () => m.rows().flatMap((i) => place.get(list[i].id) ?? []) }));
  // Those apart by ones folded up alone are one place here.
  return { ...all, to: to.filter((m, i) => m.at !== to[i - 1]?.at) };
}
