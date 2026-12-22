// Undoing a change.

import type { Due } from "../../api/types/Due";
import type { Effect } from "../../api/types/Effect";
import type { FolderId } from "../../api/types/FolderId";
import type { MutationId } from "../../api/types/MutationId";
import type { Repeat } from "../../api/types/Repeat";
import type { Role } from "../../api/types/Role";
import type { Share } from "../../api/types/Share";
import type { Tag } from "../../api/types/Tag";
import type { Task } from "../../api/types/Task";
import { tr } from "../../i18n";
import { completionKey, depKey, same } from "../data";
import { createAttachment, deleteAttachment, updateAttachment, visibleAttachment } from "./attachments";
import { checkTimes, fitStart, listed } from "./check";
import { type Cx, type OpOf, push, Rejected } from "./cx";
import { createDependency, deleteDependency, together } from "./dependencies";
import { createFolder, deleteFolder, unclaimed, updateFolder } from "./folders";
import { deleteJob, jobBack, updateJob, was } from "./jobs";
import { getJob, getTask, subtreeOf, visibleFolder, visibleTask } from "./places";
import { checkStyles } from "./prefs";
import { completionReplacement, completionsSince, deleteCompletion, recordCompletion, sameRecord, stillLast } from "./records";
import { addMember, removeMember, setRole } from "./shares";
import { createTask, deleteTask, updateTask } from "./tasks";

export function completionUndo(cx: Cx, op: OpOf<"completion.undo">) {
  const t = getTask(cx, op.task_id);
  const id = cx.lastDone(t, (c) => cx.d.completions.get(completionKey(c)));
  if (!id) throw new Rejected("conflict", tr("“{{title}}”没有能撤销的那次完成", { title: t.title }));
  undo(cx, id);
}

/** As `Cx::undo`: undoes change `id`, going into plugins' view-only and hidden folders as it did: made by no
 * plugin, only as the rules have it. */
export function undo(cx: Cx, id: MutationId) {
  const unbarred = cx.unbarred;
  cx.unbarred = cx.pluginOf(id) === null;
  undoEffects(cx, id);
  cx.unbarred = unbarred;
}

/** Restores what a mutation changed, newest change first, as the server does: removed entities
 * come back unchanged; changes whose target is already gone or back are skipped; bringing
 * something back into a folder or onto a task that is gone fails. */
function undoEffects(cx: Cx, id: MutationId) {
  const effects = cx.effectsOf(id);
  if (!effects) throw new Rejected("not_found", tr("待撤销的改动不存在或已过期"));
  const now = cx.now;
  // A folder it made goes empty, in turn, freeing its name for one it deleted. Holding what was put
  // in it since, it waits for the end: what it made goes in turn before, what else stays, and the
  // folder with that.
  const ours = new Set(effects.flatMap((e) => (e.kind === "folder" && !e.before ? [e.after!.id] : [])));
  // Nothing in it but folders in `only`, and in them the same: no task, no AI job.
  const onlyFoldersOf = (id: FolderId, only: Set<FolderId>) => {
    const inside = subtreeOf(cx, id);
    const ids = new Set(inside.map((f) => f.id));
    return inside.every((f) => only.has(f.id)) && ![...cx.d.tasks.values(), ...cx.d.ai_jobs.values()].some((x) => x.folder_id !== null && ids.has(x.folder_id));
  };
  const made: FolderId[] = [];
  // The tasks this brings back, or sets back to how often they were done: only their records come
  // back, one back from elsewhere having those it came back with. A deletion took the records out
  // before the task, so going backwards the task comes back first; a count is known up front, as a
  // time done again before a time kept a record each had its earlier record taken out after the
  // count went up.
  const counted = new Set(effects.flatMap((e) => (e.kind === "task" && e.before && e.after && !same(e.before.completions, e.after.completions) ? [e.before.id] : [])));
  // Made by it, a task goes with its records: whatever they are now.
  const madeTasks = new Set(effects.flatMap((e) => (e.kind === "task" && !e.before && e.after ? [e.after.id] : [])));
  const edited = new Set(effects.flatMap((e, i) => {
    const record = completionReplacement(effects[i - 1], e);
    return record ? [record.task_id] : [];
  }));
  let skip: number | undefined;
  // As `Cx::undo`: undone by others than the plugin that made it, what went on in its hidden folders stays.
  const by = cx.pluginOf(id);
  const unseen = new Set(by && by.plugin !== cx.plugin ? by.hidden : []);
  for (const [i, e] of [...effects.entries()].reverse()) {
    if (i === skip || unseen.has(i)) continue;
    if (e.kind === "folder") {
      if (!e.before) {
        const id = e.after!.id;
        if (visibleFolder(cx, id)) {
          if (onlyFoldersOf(id, new Set([id]))) deleteFolder(cx, id);
          else made.push(id);
        }
      } else if (!e.after) {
        const f = e.before;
        // Its ID taken again by one it made, which still holds what was put in it since.
        if (made.includes(f.id)) throw new Rejected("conflict", tr("文件夹“{{name}}”无法恢复：取代它的文件夹中已加入内容，请先移出", { name: f.name }));
        if (cx.d.folders.has(f.id)) continue;
        if (f.parent_id !== null && !cx.d.folders.has(f.parent_id)) {
          throw new Rejected("not_found", tr("文件夹“{{name}}”原所在的文件夹已删除", { name: f.name }));
        }
        createFolder(cx, { ...unclaimed(cx, f), updated_at: now });
      } else {
        const cur = visibleFolder(cx, e.before.id);
        if (cur) {
          const restored = restore(cur, e.before, e.after, ["parent_id", "name", "sort_key", "sort_by", "color", "icon", "description"]);
          // Where it shows, which its plugin set, while it is as that left it: not one made again with its ID
          // since, nor one whose plugin is gone; a plugin's folder made the user's stays theirs.
          const shown = !!e.before.plugin && !!e.after.plugin && !same(e.before.plugin, e.after.plugin) && same(cur.plugin, e.after.plugin);
          updateFolder(cx, cur, shown ? { ...restored, plugin: e.before.plugin } : restored);
        }
      }
    } else if (e.kind === "task") {
      if (!e.before) {
        if (visibleTask(cx, e.after!.id)) deleteTask(cx, e.after!.id);
      } else if (!e.after) {
        const t = e.before;
        if (cx.d.tasks.has(t.id)) continue;
        if (t.folder_id !== null && !cx.d.folders.has(t.folder_id)) {
          throw new Rejected("not_found", tr("“{{title}}”原所在的文件夹已删除", { title: t.title }));
        }
        counted.add(t.id);
        createTask(cx, { ...t, updated_at: now, updated_by: cx.me, updated_via: null });
      } else {
        const cur = visibleTask(cx, e.before.id);
        const fields = ["folder_id", "title", "description", "done_at", "dropped", "paused", "starred", "start", "start_time", "start_reminders", "remind_at", "due_after", "unlocked_on", "completions", "sort_key"] as const;
        const { before, after } = e;
        // A date correction may reschedule a repeat even when its summary stays the same.
        const moved = edited.has(before.id) && (!same(before.due, after.due) || before.start !== after.start || before.done_at !== after.done_at);
        if (
          cur &&
          (moved || !same(before.completions, after.completions)) &&
          (!same(cur.completions, after.completions) ||
            !stillLast(before.completions, after.completions, completionsSince(cx, id, cur.id, effects.slice(i + 1))))
        ) {
          throw new Rejected("conflict", tr("“{{title}}”此后又完成或撤销过，请先撤销之后的那次", { title: cur.title }));
        }
        if (cur) {
          const restored = restore(cur, e.before, e.after, fields);
          if (before.done_at !== null && after.done_at !== null && before.dropped === after.dropped && cur.done_at !== after.done_at) {
            restored.done_at = cur.done_at;
          }
          restored.start_time = restored.start ? restored.start_time : undefined;
          // A due date `due_after` gave is given again.
          const set = (t: Task) => (t.due_after ? null : t.due);
          const undone: Task = {
            ...restored,
            // A time without its date, which was cleared since, goes too, and reminders by when it can be done
            // from with nothing to go by; so does the day prerequisites were done, without a due date
            // counting from it, and giving up one open since.
            start_reminders: fitStart(restored),
            unlocked_on: restored.due_after ? restored.unlocked_on : undefined,
            dropped: restored.dropped && restored.done_at !== null,
            due: restoreDue(set(cur), set(e.before), set(e.after)),
            assignees: restorePeople(cur.assignees, e.before.assignees, e.after.assignees),
            tags: listed(restoreTags(cur.tags ?? [], e.before.tags ?? [], e.after.tags ?? [])),
          };
          // Set back part by part, the times may no longer fit together (docs/design/history.md).
          try {
            checkTimes(undone);
          } catch (e) {
            throw e instanceof Rejected ? new Rejected("conflict", tr("之后又改了时间，无法撤销")) : e;
          }
          updateTask(cx, cur, undone);
        }
      }
    } else if (e.kind === "attachment") {
      if (!e.before) {
        const cur = visibleAttachment(cx, e.after!.id);
        if (cur) deleteAttachment(cx, cur);
      } else if (!e.after) {
        const a = e.before;
        if (cx.d.attachments.has(a.id)) continue;
        // Whether its file is still kept, only the server knows.
        if (a.task_id !== null ? !cx.d.tasks.has(a.task_id) : !cx.d.ai_jobs.has(a.job_id!)) {
          throw new Rejected("not_found", tr("附件“{{name}}”所属的事项已删除", { name: a.name }));
        }
        createAttachment(cx, a);
      } else {
        const cur = visibleAttachment(cx, e.before.id);
        // What it belongs to is one thing, in two fields, as the server has it.
        const moved = e.before.task_id !== e.after.task_id || e.before.job_id !== e.after.job_id;
        const holder = moved ? { task_id: e.before.task_id, job_id: e.before.job_id } : {};
        // The file it had, with what that is; whether it is still kept, only the server knows.
        const file = e.before.file !== e.after.file ? { file: e.before.file, type: e.before.type, size: e.before.size } : {};
        if (cur) updateAttachment(cx, cur, { ...restore(cur, e.before, e.after, ["name"]), ...holder, ...file });
      }
    } else if (e.kind === "ai_job") {
      if (!e.before) {
        if (cx.d.ai_jobs.has(e.after!.id)) deleteJob(cx, getJob(cx, e.after!.id));
      } else if (!e.after) {
        if (!cx.d.ai_jobs.has(e.before.id)) jobBack(cx, e.before);
      } else if (e.after.state === "failed" && (e.before.to_tidy || e.after.to_tidy) && e.before.folder_id === e.after.folder_id) {
        // Left for tidying with the tasks organizing added, or that undone, failed either way (not a
        // retry): as it was, while as it was left, if brought back since; back if gone, deleted or
        // handed to tidying (docs/ai.md#添加).
        const cur = cx.d.ai_jobs.get(e.after.id);
        if (!cur) jobBack(cx, e.before);
        else if (same({ ...cur, updated_at: e.after.updated_at }, e.after)) updateJob(cx, cur, was(e.before, now));
      }
      // Starting, failing and retrying are the job's own course, not undone.
    } else if (e.kind === "share") {
      const { folder_id, owner } = (e.before ?? e.after)!;
      if (owner !== cx.me) throw new Rejected("forbidden", tr("仅共享人可添加、移除成员或修改权限"));
      if (!cx.d.folders.has(folder_id)) continue;
      // Those it added go, those it took off come back as they were, and those whose role it changed
      // have it back, as far as nothing has done so since.
      const unshared: Pick<Share, "members" | "viewers"> = { members: [], viewers: [] };
      const [b, a] = [e.before ?? unshared, e.after ?? unshared];
      const share = cx.d.shares.get(folder_id);
      const [now, viewing] = [share?.members ?? [], share?.viewers ?? []];
      const role = (u: string): Role => (b.viewers.includes(u) ? "view" : "edit");
      for (const u of a.members.filter((u) => !b.members.includes(u) && now.includes(u))) removeMember(cx, folder_id, u);
      for (const u of b.members.filter((u) => !a.members.includes(u) && !now.includes(u))) {
        addMember(cx, folder_id, u);
        setRole(cx, folder_id, u, role(u));
      }
      for (const u of b.members.filter((u) => a.members.includes(u) && now.includes(u))) {
        const became = a.viewers.includes(u);
        if (b.viewers.includes(u) !== became && viewing.includes(u) === became) setRole(cx, folder_id, u, role(u));
      }
      // Names are not undone, nor are settings (docs/ui/settings.md#跟着账号的设置), but for what renaming
      // or deleting a tag changed in the tag styles and kept filters, and dragging the root's tasks in its
      // sort, each as long as it is as it left it.
      // Put back beside those set since, the styles may be too many; the filters are never taken away.
    } else if (e.kind === "prefs") {
      const cur = cx.d.prefs;
      if (!cur || !e.before || !e.after) continue;
      const prefs = {
        ...cur,
        tag_styles: putBack(cur.tag_styles, e.before.tag_styles, e.after.tag_styles, (s) => s.name),
        filters: putBack(cur.filters, e.before.filters, e.after.filters, (f) => f.name),
        root_sort_by: cur.root_sort_by === e.after.root_sort_by ? e.before.root_sort_by : cur.root_sort_by,
      };
      checkStyles(prefs, "conflict");
      if (!same(cur, prefs)) push(cx, { kind: "prefs", before: cur, after: prefs });
    } else if (keptByUndo(e)) {
      continue;
    } else if (e.kind === "next_order") {
      // Where the user had put a task deleted comes back with it; put there anew, it stays as the user's other
      // settings do.
      const was = e.before;
      if (was && !e.after && visibleTask(cx, was.task) && !cx.d.next_order.has(was.task)) push(cx, { kind: "next_order", before: null, after: was });
    } else if (e.kind === "completion") {
      const cur = cx.d.completions.get(completionKey((e.before ?? e.after)!));
      if (!e.before) {
        const added = e.after!;
        const replaced = completionReplacement(effects[i - 1], e);
        if (replaced) skip = i - 1;
        if (cur && visibleTask(cx, cur.task_id)) {
          if (!madeTasks.has(cur.task_id) && !sameRecord(cur, added)) throw new Rejected("conflict", tr("该完成记录此后又被修改，请先撤销之后的改动"));
          deleteCompletion(cx, cur);
          if (replaced) recordCompletion(cx, replaced);
        }
      } else if (!cur && counted.has(e.before.task_id) && visibleTask(cx, e.before.task_id)) recordCompletion(cx, e.before);
    } else if (!e.before) {
      const dep = cx.d.dependencies.get(depKey(e.after!.before, e.after!.after));
      if (dep && visibleTask(cx, dep.before)) deleteDependency(cx, dep);
    } else if (!e.after) {
      const dep = e.before;
      if (!visibleTask(cx, dep.before) || !visibleTask(cx, dep.after)) {
        throw new Rejected("not_found", tr("待恢复的依赖所关联的事项已删除"));
      }
      // Moved apart since, they can't be linked again.
      if (!cx.d.dependencies.has(depKey(dep.before, dep.after)) && together(cx, dep.before, dep.after)) createDependency(cx, dep);
    }
  }
  for (const id of made) if (cx.d.folders.has(id) && onlyFoldersOf(id, ours)) deleteFolder(cx, id);
}

/** `cur` with the people added between `before` and `after` taken off again and those taken off put
 * back, leaving those changed since. */
function restorePeople(cur: string[], before: string[], after: string[]): string[] {
  const kept = cur.filter((u) => !after.includes(u) || before.includes(u));
  return [...new Set([...kept, ...before.filter((u) => !after.includes(u))])].sort();
}

/** As in mutate/undo.rs: `cur` with a change from `before` to `after` undone, as it was when none
 * changed since. */
function restoreTags(cur: Tag[], before: Tag[], after: Tag[]): Tag[] {
  if (same(cur, after)) return before;
  return [...new Set([...cur.filter((t) => !after.includes(t) || before.includes(t)), ...before.filter((t) => !after.includes(t))])];
}

/** `cur` with the fields that changed from `before` to `after` set back to `before`, so that undoing
 * a change leaves later changes to other fields alone. */
function restore<T extends object>(cur: T, before: T, after: T, fields: readonly (keyof T)[]): T {
  const restored = { ...cur };
  for (const f of fields) if (!same(before[f], after[f])) restored[f] = before[f];
  return restored;
}

/** `cur`'s due date with what changed from `before` to `after` set back, part by part: the date, the
 * time with the reminders, the start of its span with the reminders by it, and the repeat, the day this
 * time was moved from going with the date under the same repeat. Undoing moving a repeating task on so
 * keeps reminders or a repeat changed since, or cleared since with the due date; without a date to go on,
 * the other parts have nothing to come back to. The parts may not fit together, changed since
 * (`checkTimes`). As `restore_due` in Rust. */
function restoreDue(cur: Due | null, before: Due | null, after: Due | null): Due | null {
  if (!before || !after) return same(before, after) ? cur : before;
  const date = before.date !== after.date ? before.date : cur?.date;
  if (!date) return null;
  const at = before.time !== after.time || !same(before.reminders, after.reminders) ? before : cur;
  const from = !same(before.from, after.from) ? before.from : cur?.from;
  const rule = (d: Due | null): Repeat | undefined => {
    if (!d?.repeat) return undefined;
    const { moved_from: _, ...r } = d.repeat;
    return r;
  };
  const moved = (d: Due | null) => [d?.date, d?.repeat?.moved_from];
  const dated = before.date !== after.date;
  // The day it was moved from comes back with its date, or alone unless changed since.
  const back = dated || (!same(moved(before), moved(after)) && same(moved(cur), moved(after)));
  const repeat =
    !same(rule(before), rule(after)) || (back && same(rule(cur), rule(before))) ? before.repeat : dated ? rule(cur) : cur?.repeat;
  return {
    date,
    ...(at?.time && { time: at.time }),
    ...(at?.reminders && { reminders: at.reminders }),
    ...(repeat && { repeat }),
    ...(from && { from }),
  };
}

/** As `put_back` in crates/core/src/model/prefs.rs: `now`, with what a change made of `before` into `after`
 * put back entry by entry, told apart by `key`: each it changed that is still as it left it. One it took
 * away comes back where it was: after the one before it then that is still there, else first. None stand
 * for an empty list. */
function putBack<T>(now: T[] | undefined, before: T[] | undefined, after: T[] | undefined, key: (x: T) => string): T[] | undefined {
  const find = (list: T[] | undefined, k: string) => list?.find((x) => key(x) === k);
  let back = now ?? [];
  for (const k of new Set([...(before ?? []), ...(after ?? [])].map(key))) {
    const [b, a] = [find(before, k), find(after, k)];
    if (same(b, a) || !same(find(now, k), a)) continue;
    if (b === undefined) back = back.filter((x) => key(x) !== k);
    else if (find(back, k)) back = back.map((x) => (key(x) === k ? b : x));
    else {
      const earlier = before!.slice(0, before!.findIndex((x) => key(x) === k)).reverse();
      const at = earlier.map((x) => back.findIndex((y) => key(y) === key(x))).find((i) => i >= 0) ?? -1;
      back = [...back.slice(0, at + 1), b, ...back.slice(at + 1)];
    }
  }
  return same(back, now ?? []) ? now : back;
}

/** What undoing a change leaves as it is, as `Cx::undo`: who people are, the devices, what plugins have and keep, what
 * was done with reminders. */
const KEPT_KINDS = ["person", "device", "plugin", "plugin_data", "plugin_badge", "plugin_mark", "plugin_card", "reminder_handle"] as const;

const keptKinds = new Set<Effect["kind"]>(KEPT_KINDS);

export const keptByUndo = (e: Effect): e is Extract<Effect, { kind: (typeof KEPT_KINDS)[number] }> => keptKinds.has(e.kind);
