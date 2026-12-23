// Changes to dependencies.

import type { Dependency } from "../../api/types/Dependency";
import type { Task } from "../../api/types/Task";
import type { TaskId } from "../../api/types/TaskId";
import { tr } from "../../i18n";
import { depKey, same } from "../data";
import { type Cx, type OpOf, push, Rejected } from "./cx";
import { areaAt, getTask, sharedRoot, spaceOf } from "./places";

export function depAdd(cx: Cx, op: OpOf<"dep.add">) {
  if (op.before === op.after) throw new Rejected("invalid", tr("事项不能依赖自己"));
  const [before, after] = [getTask(cx, op.before), getTask(cx, op.after)];
  if (spaceOf(cx, before.folder_id).hidden !== spaceOf(cx, after.folder_id).hidden) {
    throw new Rejected("invalid", tr("插件 hidden 的文件夹里的事项只能和这个插件 hidden 的文件夹里的事项相连"));
  }
  if (!together(cx, before, after)) {
    throw new Rejected("invalid", tr("只能连接同一处的事项：私人事项之间，或同一个共享文件夹中的事项之间"));
  }
  if (cx.d.dependencies.has(depKey(op.before, op.after))) throw new Rejected("conflict", tr("该依赖已存在"));
  createDependency(cx, { before: op.before, after: op.after, created_at: cx.now });
}

export function depRemove(cx: Cx, op: OpOf<"dep.remove">) {
  getTask(cx, op.before);
  const dep = cx.d.dependencies.get(depKey(op.before, op.after));
  if (!dep) throw new Rejected("not_found", tr("该依赖不存在"));
  stayCut(cx, dep);
  deleteDependency(cx, dep);
}

/** Whether tasks `a` and `b` are in the same place, where they can be linked: both private, or in
 * the same shared folder. */
export function together(cx: Cx, a: Task, b: Task): boolean {
  // As `Space` has it: the same shared folder, and the same plugin's hidden folders or none.
  const at = (t: Task) => {
    const area = areaAt(cx, t.folder_id);
    return [sharedRoot(cx, t.folder_id), area?.access === "hidden" ? area.id : null];
  };
  return same(at(a), at(b));
}

export function createDependency(cx: Cx, dep: Dependency) {
  const path = findPath(cx, dep.after, dep.before);
  if (path) {
    const titles = [dep.before, ...path].map((id) => `“${getTask(cx, id).title}”`).join(" → ");
    throw new Rejected("cycle", tr("添加该依赖将形成循环：{{titles}}", { titles }));
  }
  push(cx, { kind: "dependency", before: null, after: dep });
}

export function deleteDependency(cx: Cx, dep: Dependency) {
  push(cx, { kind: "dependency", before: dep, after: null });
}

/** As `Cx::cut_dependency`: cuts `dep`, one of its tasks moving to another place, put back once everything has moved if
 * the other came along (`relink`). */
export function cutDependency(cx: Cx, dep: Dependency) {
  cx.cut.push(dep);
  deleteDependency(cx, dep);
}

const sameLink = (a: Dependency, b: Dependency) => a.before === b.before && a.after === b.after;

/** Whether dependency `dep` is cut, to be put back if its tasks come to be in the same place. */
export const isCut = (cx: Cx, dep: Dependency) => cx.cut.some((x) => sameLink(x, dep));

/** Has dependency `dep`, if cut, stay so: taken off as such, too, it isn't put back. */
export const stayCut = (cx: Cx, dep: Dependency) => void (cx.cut = cx.cut.filter((x) => !sameLink(x, dep)));

/** As `Cx::relink`: puts back the dependencies cut whose tasks have come to be in the same place, moved one by one, as if
 * never gone: only what is left across is cut (docs/design/sharing.md). */
export function relink(cx: Cx) {
  // Those there together before make a cycle only with one added.
  const added = cx.effects.some((e) => e.kind === "dependency" && !e.before);
  // Of a link cut more than once, linked anew in between, the last is the one there was.
  for (const dep of [...cx.cut].reverse()) {
    const [before, after] = [cx.d.tasks.get(dep.before), cx.d.tasks.get(dep.after)];
    const key = depKey(dep.before, dep.after);
    if (!before || !after || !together(cx, before, after) || cx.d.dependencies.has(key) || (added && findPath(cx, dep.after, dep.before))) continue;
    cx.effects.splice(cx.effects.findIndex((e) => e.kind === "dependency" && e.before === dep), 1);
    cx.d.dependencies.set(key, dep);
  }
}

/** A shortest chain of dependencies from `from` to `to`. */
function findPath(cx: Cx, from: TaskId, to: TaskId): TaskId[] | undefined {
  const next = new Map<TaskId, TaskId[]>();
  for (const dep of cx.d.dependencies.values()) next.set(dep.before, [...(next.get(dep.before) ?? []), dep.after]);
  const prev = new Map<TaskId, TaskId | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    if (queue[i] === to) {
      const path = [];
      for (let n: TaskId | null = to; n !== null; n = prev.get(n)!) path.unshift(n);
      return path;
    }
    for (const n of next.get(queue[i]) ?? []) {
      if (!prev.has(n)) {
        prev.set(n, queue[i]);
        queue.push(n);
      }
    }
  }
  return undefined;
}
