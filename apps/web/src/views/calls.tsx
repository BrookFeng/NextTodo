// What of an AI job plugins are to do, on screen (docs/ai.md#确认和执行): each action to be taken or left, and those taken done, which can
// be undone.

import { useState } from "react";
import type { AiJob } from "../api/types/AiJob";
import type { Op } from "../api/types/Op";
import type { PluginCall } from "../api/types/PluginCall";
import type { PluginId } from "../api/types/PluginId";
import type { RunId } from "../api/types/RunId";
import { runCalls } from "../calls";
import type { Board } from "../domain/board";
import { argsOf, callsLeft, endedSaid, failureOf, hasInstead } from "../domain/calls";
import { firstLine } from "../domain/jobs";
import { noteRun } from "../ai-notices";
import { useCommit, useUndo, useView } from "../session";
import { Box } from "../ui/controls";
import { forUser, Modal, useFeedback } from "../ui/feedback";
import { installedName } from "./plugin-switches";
import { tr } from "../i18n";

/** What the user calls plugin `id`: as it is installed, else its ID. */
export function pluginNamed(board: Board, id: PluginId): string {
  const k = board.snapshot.plugins.find((p) => p.id === id)?.package;
  return tr("插件“{{name}}”", { name: k ? installedName(k.manifest) : id });
}

/** Has calls of a job done, after the changes `ops`, `count` parts of a tidying's suggestions, and says how that went. */
export function useRunCalls() {
  const { board } = useView();
  const undo = useUndo();
  const { snack } = useFeedback();
  return async (j: AiJob, calls: PluginCall[], ops: Op[] = [], count = 0) => {
    noteRun(board.me, j.id);
    try {
      const { change, done, failed, stayed } = await runCalls(j, calls, ops);
      const failing = failed !== undefined && calls[done] ? { call: calls[done], why: failed } : undefined;
      const text = failed !== undefined && !failing ? failed : !failing && count ? tr("已应用 {{count}} 处修改", { count: count + done }) : endedSaid({ done: calls, failed: failing });
      snack({ text: stayed === undefined ? text : tr("{{text}}；原事项无法删除：{{why}}", { text, why: stayed }), ...(change && { action: tr("撤销"), onAction: () => undo(change) }) });
    } catch (e) {
      snack(forUser(tr("执行插件动作"), e));
    }
  };
}

/** What can be done with an organizing's part for plugins besides having it done. */
export function useCallActions() {
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  return {
    /** Adds the tasks there would be without the plugins. */
    asTasks(j: AiJob) {
      const ops = j.plugins!.instead!;
      const r = commit([...ops, { op: "ai_job.delete", id: j.id }]);
      if (r) snack({ text: tr("已添加 {{count}} 项", { count: ops.filter((op) => op.op === "task.create").length }), action: tr("撤销"), onAction: () => undo(r.id) });
    },
  };
}

/** Which of `calls` the user has done: all but those that may have been already, unless told otherwise. */
export function usePickedCalls(calls: PluginCall[]) {
  const [picked, setPicked] = useState(() => new Map<RunId, boolean>());
  const isPicked = (c: PluginCall) => picked.get(c.id) ?? !failureOf(c)?.unsure;
  return { picked: calls.filter(isPicked), isPicked, toggle: (c: PluginCall) => setPicked((m) => new Map(m).set(c.id, !isPicked(c))) };
}

/** `calls`, those of each plugin together, each a box to tick; and what the plugins can't do. */
export function CallParts({ job: j, calls, board, isPicked, toggle, disabled }: { job: AiJob; calls: PluginCall[]; board: Board; isPicked(c: PluginCall): boolean; toggle(c: PluginCall): void; disabled?: boolean }) {
  const plugins = [...new Set(calls.map((c) => c.plugin))];
  return (
    <>
      {plugins.map((id) => (
        <section key={id} className="suggestion">
          <h2 className="group-title">{pluginNamed(board, id)}</h2>
          <div className="group">
            {calls
              .filter((c) => c.plugin === id)
              .map((c) => (
                <button key={c.id} className="row suggestion-part" role="checkbox" aria-checked={isPicked(c)} disabled={disabled} onClick={() => toggle(c)}>
                  <div className="row-inner">
                    <Box checked={isPicked(c)} />
                    <CallText call={c} board={board} />
                  </div>
                </button>
              ))}
          </div>
        </section>
      ))}
      {j.plugins?.cannot?.map((what) => (
        <p key={what} className="group-note">
          {tr("插件无法处理：{{what}}", { what })}
        </p>
      ))}
    </>
  );
}

/** What call `c` does, with what it is given, the tasks that go once it is done, and why it wasn't when it was tried. */
function CallText({ call: c, board }: { call: PluginCall; board: Board }) {
  const args = argsOf(c, board.snapshot.plugins);
  const moved = (c.moved ?? []).flatMap((id) => board.task(id) ?? []);
  const failure = failureOf(c);
  return (
    <span className="suggestion-text">
      {c.summary}
      {args.length > 0 && <small className="suggestion-args">{args.join(" · ")}</small>}
      {moved.length > 0 && <small className="suggestion-args">{tr("完成后删除原事项：{{titles}}", { titles: moved.map((t) => `#${t.number} ${t.title}`).join(tr("、")) })}</small>}
      {failure && <span className="suggestion-now">{failure.unsure ? failure.why : tr("上次执行失败：{{why}}", { why: failure.why })}</span>}
    </span>
  );
}

/** An organizing's part for plugins, to be had done, or added as tasks. */
export function Calls({ job: j, board, onRemove, onClose }: { job: AiJob; board: Board; onRemove(): void; onClose(): void }) {
  const calls = callsLeft(j);
  const { picked, isPicked, toggle } = usePickedCalls(calls);
  const run = useRunCalls();
  const { asTasks } = useCallActions();
  const running = j.state === "running";
  return (
    <Modal
      title={tr("插件动作")}
      onClose={onClose}
      footer={
        <>
          <button className={calls.length ? "text-btn danger-text" : "text-btn"} onClick={() => (onRemove(), onClose())}>
            {calls.length ? tr("删除") : tr("知道了")}
          </button>
          {hasInstead(j) && (
            <button className="tonal-btn" disabled={running} onClick={() => (asTasks(j), onClose())}>
              {tr("改为事项")}
            </button>
          )}
          {calls.length > 0 && (
            <button className="filled-btn" disabled={running || !picked.length} onClick={() => (void run(j, picked), onClose())}>
              {running ? tr("正在执行") : picked.length < 2 ? tr("执行") : tr("执行 {{count}} 个", { count: picked.length })}
            </button>
          )}
        </>
      }
    >
      <p className="empty">{calls.length ? tr("以下由插件完成，确认后执行，执行后可撤销。") : tr("插件无法完成原文中的要求。")}</p>
      {firstLine(j) && <p className="group-note">{tr("原文：{{text}}", { text: j.text.trim() })}</p>}
      <CallParts job={j} calls={calls} board={board} isPicked={isPicked} toggle={toggle} disabled={running} />
    </Modal>
  );
}
