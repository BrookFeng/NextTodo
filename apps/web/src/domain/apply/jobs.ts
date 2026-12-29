// Changes to requests to AI.

import type { AiJob } from "../../api/types/AiJob";
import type { FolderId } from "../../api/types/FolderId";
import type { PluginCall } from "../../api/types/PluginCall";
import type { RunId } from "../../api/types/RunId";
import { tr } from "../../i18n";
import { same } from "../data";
import { RECAP_DAYS } from "../recap";
import { deleteAttachment } from "./attachments";
import { type Cx, type OpOf, push, Rejected } from "./cx";
import { areaAt, getFolder, getJob, spaceOf } from "./places";

export function aiJobCreate(cx: Cx, op: OpOf<"ai_job.create">) {
  if (cx.d.ai_jobs.has(op.id)) throw new Rejected("conflict", tr("请求 ID 已存在"));
  const folder = op.folder_id ?? null;
  if (folder) getFolder(cx, folder);
  const of = op.recap;
  if (of && (Date.parse(of.to) - Date.parse(of.from)) / 86_400_000 >= RECAP_DAYS) throw new Rejected("invalid", tr("回顾总结最多 366 天"));
  createJob(cx, {
    id: op.id,
    folder_id: folder,
    kind: op.kind ?? "organize",
    text: op.text,
    local_time: op.local_time,
    ...(op.day && { day: op.day }),
    ...(op.time && { time: op.time }),
    ...(op.from_time && { from_time: op.from_time }),
    ...(op.apply && { apply: true }),
    ...(op.tasks?.length && { tasks: op.tasks }),
    ...(op.reminders && { reminders: op.reminders }),
    ...(of && { recap: of }),
    state: "waiting",
    error: null,
    suggestions: null,
    created_at: cx.now,
    updated_at: cx.now,
  });
}

export function aiJobRetry(cx: Cx, op: OpOf<"ai_job.retry">) {
  const before = getJob(cx, op.id);
  // It would add again the tasks it has added.
  if (before.kind === "organize" && before.plugins) throw new Rejected("conflict", tr("该请求中的事项已添加，无法重新整理"));
  if (before.state === "running") throw new Rejected("conflict", tr("正在整理，请稍后再修改"));
  if (before.state === "waiting") throw new Rejected("conflict", tr("这条请求已在等待整理"));
  // Left for changing the tasks there are, it stays so: asked again, it is all to be new ones (docs/ai.md#添加).
  const { reminders: _, plugins: _plugins, ...kept } = before;
  const j: AiJob = { ...kept, state: "waiting", error: null, suggestions: null, ...(op.reminders && { reminders: op.reminders }) };
  if (op.text !== undefined) j.text = op.text;
  if (op.folder_id !== undefined) {
    if (op.folder_id) getFolder(cx, op.folder_id);
    j.folder_id = op.folder_id;
  }
  updateJob(cx, before, j);
}

export function aiJobDelete(cx: Cx, op: OpOf<"ai_job.delete">) {
  const j = getJob(cx, op.id);
  if (op.if_updated_at !== undefined && op.if_updated_at !== j.updated_at) throw new Rejected("conflict", tr("整理结果已更新"));
  deleteJob(cx, j);
}

export function deleteJob(cx: Cx, j: AiJob) {
  for (const a of [...cx.d.attachments.values()]) if (a.job_id === j.id) deleteAttachment(cx, a);
  push(cx, { kind: "ai_job", before: j, after: null });
}

/** Job `j` back as it was, gone since, in its folder if that is still there. */
export function jobBack(cx: Cx, j: AiJob) {
  if (j.folder_id !== null && !cx.d.folders.has(j.folder_id)) throw new Rejected("not_found", tr("AI 整理请求原所在的文件夹已删除"));
  spaceOf(cx, j.folder_id);
  createJob(cx, was(j, cx.now));
}

function createJob(cx: Cx, j: AiJob) {
  checkJobTarget(cx, j.folder_id);
  push(cx, { kind: "ai_job", before: null, after: j });
}

export function updateJob(cx: Cx, before: AiJob, after: AiJob) {
  if (same(before, after)) return;
  if (after.folder_id !== before.folder_id) checkJobTarget(cx, after.folder_id);
  push(cx, { kind: "ai_job", before, after: { ...after, updated_at: cx.now } });
}

/** As `Cx::job_target`: AI's results don't go in a plugin's hidden folder. */
function checkJobTarget(cx: Cx, f: FolderId | null) {
  if (areaAt(cx, f)?.access === "hidden") throw new Rejected("invalid", tr("AI 整理不能用在插件隐藏的文件夹里"));
}

/** Job `j` as it was before what is undone: what was being organized, failed, as what came of it was
 * thrown away or is undone now; its suggestions to look at, not to be taken again; plugins' actions being done, to do again. */
export function was(j: AiJob, now: number): AiJob {
  const { apply: _, ...rest } = j.state !== "running" ? j : j.plugins ? { ...j, state: "ready" as const, suggestions: [], plugins: { ...j.plugins, calls: j.plugins.calls.map(toDo) } } : { ...j, state: "failed" as const, error: "已撤销" };
  return { ...rest, updated_at: now };
}

const toDo = (c: PluginCall): PluginCall => (c.state === "running" ? { ...c, state: "waiting" } : c);

/** What of a job's calls a change did, undone but for what those made (`Cx::undo_calls`): the ones it had done, began or left out, to
 * do again. */
export function undoCalls(cx: Cx, before: AiJob, after: AiJob) {
  const cur = cx.d.ai_jobs.get(after.id);
  if (!cur) return jobBack(cx, before);
  // Asked again since, it has others.
  if (!cur.plugins) return;
  const of = (j: AiJob, id: RunId) => j.plugins?.calls.find((c) => c.id === id)?.state;
  const back = was(before, cx.now);
  const calls = back.plugins!.calls.flatMap((c) => {
    const now = of(cur, c.id);
    if (now === undefined) return of(after, c.id) === undefined ? [c] : [];
    return [same(now, of(after, c.id)) ? c : { ...c, state: now }];
  });
  // Those the change didn't have, others left out before it, stay where they were.
  const all = cur.plugins.calls.map((c) => calls.find((x) => x.id === c.id) ?? c);
  for (const [i, c] of calls.entries()) if (!all.some((x) => x.id === c.id)) all.splice(all.findIndex((x) => x.id === calls[i - 1]?.id) + 1, 0, c);
  updateJob(cx, cur, { ...cur, state: "ready", error: null, suggestions: after.suggestions === null ? back.suggestions : cur.suggestions, plugins: { ...cur.plugins, calls: all } });
}
