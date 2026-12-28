// What of an AI job plugins are to do (docs/ai.md#确认和执行), as data: which actions are left, what each is called and works on, and how
// having them done went.

import type { AiJob } from "../api/types/AiJob";
import type { CallState } from "../api/types/CallState";
import type { Json } from "../plugins/api";
import type { LogEntry } from "../api/types/LogEntry";
import type { Manifest } from "../api/types/Manifest";
import type { MutationId } from "../api/types/MutationId";
import type { Plugin } from "../api/types/Plugin";
import type { PluginCall } from "../api/types/PluginCall";
import type { PluginId } from "../api/types/PluginId";
import { AI_ACTOR } from "./jobs";
import { tr } from "../i18n";

const isDone = (c: PluginCall) => typeof c.state === "object" && "done" in c.state;

/** Why `c` was not done when it was tried, if it was; `unsure`, it may have been all the same. */
export const failureOf = (c: PluginCall): { why: string; unsure: boolean } | null => (typeof c.state === "object" && "failed" in c.state ? c.state.failed : null);

/** The changes to undo with the one that ended a call as `state`: what it made, and what was made before it. */
export function madeBy(state: CallState): MutationId[] {
  if (typeof state !== "object") return [];
  return "done" in state ? state.done.made : (state.failed.made ?? []);
}

/** The calls of `j` not done yet, in their order. */
export const callsLeft = (j: AiJob): PluginCall[] => j.plugins?.calls.filter((c) => !isDone(c)) ?? [];

/** Whether the tasks there would be in place of `j`'s calls can still be had: none of those done, which one of them may be. */
export const hasInstead = (j: AiJob) => !!j.plugins?.instead?.length && !j.plugins.calls.some(isDone);

/** Whether plugins of manifest `m` have actions that change something, for the app's AI to use. */
export const acts = (m: Manifest) => !!m.agent?.actions.some((a) => a.changes !== false);

/** The plugins the app's AI may use, as `mentioned` in crates/server/src/ai/actions.rs has them but for being named. */
export const acting = (plugins: Plugin[]): Plugin[] =>
  plugins.filter((p) => p.package && !p.package.unconfirmed && !p.package.blocked && acts(p.package.manifest) && p.on !== "none" && p.ai !== "off");

/** Whether plugin `id` of the user's `plugins` has its actions done without asking. */
export const actsAtOnce = (plugins: Plugin[], id: PluginId) => plugins.some((p) => p.id === id && p.ai === "run");

/** What call `c` gives its action, each as `name 喝水`, by what the action's `params` call it: a list or an object as JSON. */
export function argsOf(c: PluginCall, plugins: Plugin[]): string[] {
  const action = plugins.find((p) => p.id === c.plugin)?.package?.manifest.agent?.actions.find((a) => a.id === c.action);
  const properties = (action?.params.properties ?? {}) as Record<string, { title?: unknown } | undefined>;
  return Object.entries(c.args).map(([key, v]) => {
    const title = properties[key]?.title;
    return `${typeof title === "string" ? title : key} ${typeof v === "string" ? v : JSON.stringify(v as Json)}`;
  });
}

/** How the calls ended that `entry`, made by the app's AI, ended: those done, and the one that wasn't; and whether undoing it takes
 * anything back. None for another change. */
export function ended(entry: LogEntry): { job: AiJob; done: PluginCall[]; failed?: { call: PluginCall; why: string }; undoes: boolean } | null {
  if (entry.actor !== AI_ACTOR || entry.plugin) return null;
  for (const e of entry.effects) {
    if (e.kind !== "ai_job" || e.before?.state !== "running" || !e.after?.plugins || !e.before.plugins) continue;
    const going = new Set(e.before.plugins.calls.filter((c) => c.state === "running").map((c) => c.id));
    const calls = e.after.plugins.calls.filter((c) => going.has(c.id));
    const failed = calls.find((c) => failureOf(c));
    const done = calls.filter(isDone);
    return { job: e.after, done, ...(failed && { failed: { call: failed, why: failureOf(failed)!.why } }), undoes: !!done.length || calls.some((c) => madeBy(c.state).length) };
  }
  return null;
}

/** The job that `entry`, made by the app's AI, left something of for plugins as it was organized, and how many tasks it added. */
export function handedOver(entry: LogEntry): { job: AiJob; added: number } | null {
  if (entry.actor !== AI_ACTOR || entry.plugin) return null;
  const left = entry.effects.flatMap((e) => (e.kind === "ai_job" && e.after?.kind === "organize" && e.after.plugins && !e.before?.plugins ? [e.after] : []))[0];
  return left ? { job: left, added: entry.effects.filter((e) => e.kind === "task" && !e.before).length } : null;
}

/** What is said, after how many tasks were added, of what `j` leaves for plugins to do, or can't have them do; nothing as they are at it. */
export function restSaid(j: AiJob): string {
  if (j.state !== "ready" || !j.plugins) return "";
  return callsLeft(j).length ? tr("，另有插件动作待确认") : tr("，插件无法处理：{{what}}", { what: j.plugins.cannot![0] });
}

/** How that went, to the user. */
export function endedSaid({ done, failed }: { done: PluginCall[]; failed?: { call: PluginCall; why: string } }): string {
  if (failed) return tr("“{{what}}”执行失败：{{why}}", { what: failed.call.summary, why: failed.why });
  return done.length === 1 ? tr("已完成：{{what}}", { what: done[0].summary }) : tr("已完成 {{count}} 个插件动作", { count: done.length });
}
