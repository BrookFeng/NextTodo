// Changes to requests to AI.

import type { AiJob } from "../../api/types/AiJob";
import type { FolderId } from "../../api/types/FolderId";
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
  if (before.state === "running") throw new Rejected("conflict", tr("正在整理，请稍后再修改"));
  if (before.state === "waiting") throw new Rejected("conflict", tr("这条请求已在等待整理"));
  const { reminders: _, to_tidy: _toTidy, ...kept } = before;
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
 * thrown away or is undone now; its suggestions to look at, not to be taken again. */
export function was(j: AiJob, now: number): AiJob {
  const { apply: _, ...rest } = j.state === "running" ? { ...j, state: "failed" as const, error: "已撤销" } : j;
  return { ...rest, updated_at: now };
}
