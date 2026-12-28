// Copying tasks, to do much the same again (docs/design.md#事项), and a folder with all in it, to use
// a flow again (docs/design.md#文件夹).

import { v7 as uuidv7 } from "uuid";
import type { Attachment } from "../api/types/Attachment";
import type { Folder } from "../api/types/Folder";
import type { FolderId } from "../api/types/FolderId";
import type { Op } from "../api/types/Op";
import type { Task } from "../api/types/Task";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "./board";
import { rekey } from "./reorder";
import { tr } from "../i18n";
import { MAX_NAME } from "./text";

/** What a copy of a folder named `name` is called where `taken` says which names are in use: its own
 * name, else "名字 副本", "名字 副本 2" and on, in the interface's language. As `copy_name` in
 * crates/server/src/tools/write/copy.rs. */
export function copyName(name: string, taken: (n: string) => boolean): string {
  // A long name is cut short to leave room for what tells the copy apart.
  const copy = (mark: string) => [...name].slice(0, MAX_NAME - [...mark].length).join("") + mark;
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? name : copy(` ${n === 1 ? tr("副本") : tr("副本 {{n}}", { n })}`);
    if (!taken(candidate)) return candidate;
  }
}

/** Where a copy of `f` goes unless said: beside it, out of an archived folder, or, shared with the user, at their root. */
export function copyPlace(board: Board, f: FolderId): FolderId | null {
  if (board.sharedWithMe().some((s) => s.id === f)) return null;
  let place = board.parent(f);
  for (let away = board.archived(place); away; away = board.archived(place)) place = board.parent(away);
  return place;
}

/** The changes that copy folder `f` into `parent` as folder `root`, named `name`, at `sort_key`
 * there: its subfolders, its tasks open again, the dependencies between them, and their attachments;
 * and the attachments whose files are to be copied, each with the one it copies. As `copy` in
 * crates/server/src/tools/write/copy.rs. */
export function copyFolder(
  board: Board,
  f: FolderId,
  parent: FolderId | null,
  root: { id: FolderId; name: string; sort_key: string },
): { ops: Op[]; files: [string, Attachment][] } {
  /** What a copy keeps of a folder besides its name. */
  const kept = ({ sort_by, color, icon, description }: Folder) => ({ ...(sort_by && { sort_by }), ...(color && { color }), ...(icon && { icon }), ...(description && { description }) });
  const ops: Op[] = [{ op: "folder.create", ...root, ...kept(board.folder(f)!), ...(parent && { parent_id: parent }) }];
  const tasks: [Task, TaskId, FolderId][] = [];
  const stack: [FolderId, FolderId][] = [[f, root.id]];
  while (stack.length) {
    const [old, folder] = stack.pop()!;
    tasks.push(...board.contents(old).map((t): [Task, TaskId, FolderId] => [t, uuidv7(), folder]));
    for (const sub of board.subfolders(old)) {
      const id = uuidv7();
      ops.push({ op: "folder.create", id, name: sub.name, parent_id: folder, sort_key: sub.sort_key, ...kept(sub) });
      stack.push([sub.id, id]);
    }
  }
  const copied = new Map(tasks.map(([t, id]) => [t.id, id]));
  const files: [string, Attachment][] = [];
  const adds: Op[] = [];
  for (const [t, id, folder] of tasks) {
    // Still in the shared folder it was in, a task keeps who it is assigned to.
    const copy = taskCopy(board, t, { id, folder_id: folder, sort_key: t.sort_key }, board.sharedRoot(t.folder_id) === board.sharedRoot(parent));
    ops.push(copy.create);
    adds.push(...copy.adds);
    files.push(...copy.files);
  }
  return { ops: [...ops, ...dependencyCopies(board, copied), ...adds], files };
}

/** The changes that copy `tasks`, open again, each in its folder, with the dependencies between them and no others: made in
 * the order given; and in the manual order they are in, right after the last of those there that wait for none of the others
 * there. And the attachments whose files are to be copied, each with the one it copies; and the copies, as `tasks` has them. */
export function copyTasks(board: Board, tasks: Task[]): { copies: TaskId[]; ops: Op[]; files: [string, Attachment][] } {
  const copied = new Map(tasks.map((t): [TaskId, TaskId] => [t.id, uuidv7()]));
  const keys = new Map<string, string>();
  for (const folder of new Set(tasks.map((t) => t.folder_id))) {
    const chosen = board.sort(tasks.filter((t) => t.folder_id === folder));
    const last = chosen.filter((t) => !board.before(t).some((p) => p.folder_id === folder && copied.has(p.id))).at(-1)!;
    const wanted: { id: string; sort_key: string | null }[] = board.sort([...board.contents(folder)]);
    wanted.splice(wanted.findIndex((x) => x.id === last.id) + 1, 0, ...chosen.map((t) => ({ id: copied.get(t.id)!, sort_key: null })));
    for (const { id, sort_key } of rekey(wanted, "")) keys.set(id, sort_key);
  }
  const made = tasks.map((t) => {
    const id = copied.get(t.id)!;
    return taskCopy(board, t, { id, folder_id: t.folder_id, sort_key: keys.get(id)! }, true);
  });
  const copies = [...copied.values()];
  const moved = [...keys].flatMap(([id, sort_key]): Op[] => (copies.includes(id) ? [] : [{ op: "task.update", id, sort_key }]));
  return {
    copies,
    ops: [...moved, ...made.map((m) => m.create), ...dependencyCopies(board, copied), ...made.flatMap((m) => m.adds)],
    files: made.flatMap((m) => m.files),
  };
}

/** The dependencies between the tasks `copied` has, each with its copy, between the copies. */
const dependencyCopies = (board: Board, copied: Map<TaskId, TaskId>): Op[] =>
  [...copied].flatMap(([id, before]) =>
    board.after(board.task(id)!).flatMap((a): Op[] => (copied.has(a.id) ? [{ op: "dep.add", before, after: copied.get(a.id)! }] : [])),
  );

/** Task `t` made again, open, as `to.id` in `to.folder_id`, with copies of its attachments, which are
 * to be added after it, and the attachments whose files are to be copied; `assignees` keeps who it is
 * assigned to. As `copy` in crates/server/src/tools/write/copy.rs. */
function taskCopy(board: Board, t: Task, to: { id: TaskId; folder_id: FolderId | null; sort_key: string }, assignees: boolean) {
  let description = t.description;
  const files: [string, Attachment][] = [];
  const adds: Op[] = [];
  for (const a of board.attachments(t.id)) {
    const copy = uuidv7();
    files.push([copy, a]);
    adds.push({ op: "attachment.add", id: copy, name: a.name, type: a.type, size: a.size, task_id: to.id });
    description = description.replaceAll(`attachment:${a.id}`, `attachment:${copy}`);
  }
  const create: Op = {
    op: "task.create",
    id: to.id,
    title: t.title,
    ...(to.folder_id && { folder_id: to.folder_id }),
    ...(description && { description }),
    ...(t.start && { start: t.start }),
    ...(t.start_time && { start_time: t.start_time }),
    ...(t.start_reminders && { start_reminders: t.start_reminders }),
    ...(t.remind_at && { remind_at: t.remind_at }),
    ...(t.tags && { tags: t.tags }),
    ...(t.starred && { starred: true }),
    // One due after its prerequisites counts anew (docs/design/dates.md#前置完成后的截止).
    ...(t.due_after ? { due_after: t.due_after } : t.due && { due: t.due }),
    sort_key: to.sort_key,
    ...(assignees && t.assignees.length && { assignees: t.assignees }),
  };
  return { create, adds, files };
}
