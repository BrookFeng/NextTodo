// Changes to attachments.

import type { Attachment } from "../../api/types/Attachment";
import type { AttachmentId } from "../../api/types/AttachmentId";
import { tr } from "../../i18n";
import { same } from "../data";
import { type Cx, type OpOf, push, Rejected } from "./cx";
import { getJob, getTask, visibleTask } from "./places";

export function attachmentAdd(cx: Cx, op: OpOf<"attachment.add">) {
  // Whether its file is there, and is the user's, only the server knows.
  if (cx.d.attachments.has(op.id)) throw new Rejected("conflict", tr("附件 ID 已存在"));
  if ((op.task_id === undefined) === (op.job_id === undefined)) {
    throw new Rejected("invalid", tr("附件须属于一个事项或一条 AI 整理请求：task_id 和 job_id 须且只能指定一个"));
  }
  const a: Attachment = {
    id: op.id,
    task_id: op.task_id ?? null,
    job_id: op.job_id ?? null,
    name: op.name,
    type: op.type,
    size: op.size,
    created_at: cx.now,
    file: op.id,
  };
  createAttachment(cx, a);
}

export function attachmentUpdate(cx: Cx, op: OpOf<"attachment.update">) {
  const before = getAttachment(cx, op.id);
  if (op.task_id !== undefined && op.job_id !== undefined) {
    throw new Rejected("invalid", tr("附件只能改属一个事项或一条 AI 整理请求：task_id 和 job_id 只能指定一个"));
  }
  const a = { ...before };
  if (op.name !== undefined) a.name = op.name;
  if (op.task_id !== undefined) [a.task_id, a.job_id] = [op.task_id, null];
  if (op.job_id !== undefined) {
    if (getJob(cx, op.job_id).state === "running") throw new Rejected("conflict", tr("正在整理，请稍后再修改"));
    [a.task_id, a.job_id] = [null, op.job_id];
  }
  updateAttachment(cx, before, a);
}

export function attachmentSave(cx: Cx, op: OpOf<"attachment.save">) {
  // Whether its file is there, and is the user's, only the server knows.
  if (cx.d.attachments.has(op.file)) throw new Rejected("conflict", tr("附件 ID 已存在"));
  const before = [...cx.d.attachments.values()].find((a) => a.file === op.was);
  const saved = { file: op.file, type: op.type, size: op.size };
  if (before) updateAttachment(cx, before, { ...before, ...saved });
  else createAttachment(cx, { id: op.file, task_id: op.task_id, job_id: null, name: op.name, created_at: cx.now, ...saved });
}

export function attachmentDelete(cx: Cx, op: OpOf<"attachment.delete">) {
  deleteAttachment(cx, getAttachment(cx, op.id));
}

function getAttachment(cx: Cx, id: AttachmentId): Attachment {
  const a = visibleAttachment(cx, id);
  if (!a) throw new Rejected("not_found", tr("附件不存在"));
  return a;
}

/** What `a` belongs to, which has to be there. */
function checkHolder(cx: Cx, a: Attachment) {
  if (a.task_id !== null) getTask(cx, a.task_id);
  else getJob(cx, a.job_id!);
}

export function createAttachment(cx: Cx, a: Attachment) {
  checkHolder(cx, a);
  push(cx, { kind: "attachment", before: null, after: a });
}

export function updateAttachment(cx: Cx, before: Attachment, after: Attachment) {
  if (same(before, after)) return;
  checkHolder(cx, before);
  if (after.task_id !== before.task_id || after.job_id !== before.job_id) checkHolder(cx, after);
  push(cx, { kind: "attachment", before, after });
}

export function deleteAttachment(cx: Cx, a: Attachment) {
  checkHolder(cx, a);
  push(cx, { kind: "attachment", before: a, after: null });
}

/** As `Cx::visible_attachment`: attachment `id`, as `visibleTask` has its task. */
export function visibleAttachment(cx: Cx, id: AttachmentId): Attachment | undefined {
  const a = cx.d.attachments.get(id);
  return a && (a.task_id === null ? cx.d.ai_jobs.has(a.job_id!) : visibleTask(cx, a.task_id)) ? a : undefined;
}
