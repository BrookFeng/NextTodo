// Having AI change some tasks by what is asked of them (docs/ai.md#ai-修改): asked for in a dialog, done in the background as a
// tidying of those alone is, and applied as it comes, so that it can be undone.

import { type ReactNode, useState } from "react";
import { v7 as uuidv7 } from "uuid";
import { useLocation } from "wouter";
import type { Task } from "../api/types/Task";
import { aiReady } from "../ai";
import { MAX_EDITED, aiEdits, editOps } from "../domain/jobs";
import { tr } from "../i18n";
import { useCommit, useSession } from "../session";
import { useFeedback } from "../ui/feedback";
import { AiRequest } from "./ai-request";
import { settingsUrl } from "./nav";

/** Asks what AI is to do with tasks, or opens the settings where a model is chosen till one is; `panel` is the dialog. `done` once
 * it has been asked for. */
export function useAiEdit(done = () => {}): { start(tasks: Task[]): void; panel: ReactNode } {
  const { user, store } = useSession();
  const commit = useCommit();
  const { snack } = useFeedback();
  const [, navigate] = useLocation();
  const [asking, setAsking] = useState<Task[] | null>(null);
  const start = async (tasks: Task[]) => {
    if (tasks.length > MAX_EDITED) return snack(tr("一次最多修改 {{MAX_EDITED}} 项", { MAX_EDITED }));
    if (!(await aiReady(user.id))) {
      snack(tr("请先选择 AI 整理使用的模型"));
      return navigate(settingsUrl("ai"));
    }
    setAsking(tasks);
  };
  const submit = (text: string, apply: boolean) => {
    const { board } = store.getView();
    // Not those done, deleted or no longer to be changed meanwhile; and each place's on its own, one refused holding up no other.
    const tasks = asking!.flatMap((t) => board.task(t.id) ?? []).filter((t) => aiEdits(board, t));
    if (!tasks.length) return snack(tr("所选事项已完成、已删除或只能查看"));
    if (!editOps(board, tasks, text, new Date(), apply, uuidv7).map((op) => commit([op])).every(Boolean)) return;
    snack(tasks.length > 1 && !apply ? tr("已提交，完成后在列表顶部确认建议") : tr("已交给 AI 修改"));
    done();
  };
  const one = asking?.length === 1;
  return {
    start: (tasks) => void start(tasks),
    panel: asking && (
      <AiRequest
        title={tr("AI 修改")}
        note={one ? asking[0].title : tr("{{count}} 项事项", { count: asking.length })}
        placeholder={tr("如：改到周五下午三点，拆成几步。不填则按标题和描述重新整理一遍")}
        hint={(apply) => (apply ? tr("改完直接生效，可撤销") : tr("改完逐条确认后生效"))}
        ok={tr("修改")}
        applies={one}
        onSubmit={submit}
        onClose={() => setAsking(null)}
      />
    ),
  };
}
