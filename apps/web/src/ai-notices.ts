// How AI organizing went, told in a notification as a job asked for on this device ends while the app is out of sight
// (docs/ai.md#整理请求), and a recap's report (docs/ui/recap.md#ai-总结): kept on this device for each account, handed
// to it with the plugins' (plugins/here.ts).

import { app } from "./api/http";
import type { AiJob } from "./api/types/AiJob";
import type { AiJobId } from "./api/types/AiJobId";
import type { Effect } from "./api/types/Effect";
import type { LogEntry } from "./api/types/LogEntry";
import type { MutationId } from "./api/types/MutationId";
import { tr } from "./i18n";
import { forgetOthers, keep, onKept } from "./kept";
import { can } from "./plugins/can";
import type { DeviceNotice } from "./plugins/here";
import { nextMade } from "./plugins/notices";
import { callsLeft, ended, restSaid } from "./domain/calls";
import { AI_ACTOR } from "./domain/jobs";
import { daysName } from "./domain/recap";
import { addedUrl, reportUrl } from "./views/nav";

const ASKED = "ai-asked:";
const PREFIX = "ai-notices:";
/** How many of the jobs asked for here are watched, and of their notifications kept. */
const KEEP = 20;
/** How many of the tasks added the notification names. */
const NAMED = 3;

/** A job's notification: `added`, how many tasks it added and the change that did, for 撤销; none where it failed. */
interface Notice {
  job: AiJobId;
  /** When it was told. */
  at: number;
  made: number;
  title: string;
  body: string;
  /** The page tapping it opens. */
  page: string;
  added?: { count: number; change: MutationId };
  /** The change 撤销 undoes, of plugins' actions. */
  ran?: MutationId;
}

/** Where the device shows these notifications: not on the web, nor on HarmonyOS, whose are calendar events, only
 * ever for times to come (docs/harmonyos.md#提醒). */
const shownHere = can.notify && app !== "harmony";

const asked = (user: string): AiJobId[] => JSON.parse(localStorage.getItem(ASKED + user) ?? "[]");
const kept = (user: string): Notice[] => JSON.parse(localStorage.getItem(PREFIX + user) ?? "[]");
const save = (user: string, list: Notice[]) => keep(PREFIX + user, list.length ? JSON.stringify(list.slice(-KEEP)) : null);

/** Watches `jobs`, asked for here. */
const watch = (user: string, jobs: AiJobId[]) => keep(ASKED + user, JSON.stringify([...asked(user).filter((j) => !jobs.includes(j)), ...jobs].slice(-KEEP)));

const addedTitle = (count: number) => tr("AI 整理完成，已{{where}}添加 {{count}} 项{{v1}}", { where: "", count, v1: "" });

/** Watches the jobs to organize, and the reports, that `effects`, of a change made on this device, put in line: asked
 * for, or again. */
export function noteAsked(user: string, effects: Effect[]) {
  const jobs = effects.flatMap((e) => (e.kind === "ai_job" && e.after?.kind !== "tidy" && e.after?.state === "waiting" ? [e.after.id] : []));
  if (jobs.length) watch(user, jobs);
}

/** Watches job `id`, whose calls the user has done here: that they wait is told no more. */
export function noteRun(user: string, id: AiJobId) {
  watch(user, [id]);
  save(
    user,
    kept(user).filter((n) => n.job !== id),
  );
}

/** Of the jobs asked for here, those `entries`, the user's just arrived, end by adding tasks, writing the report or
 * failing: each told once, by whichever window hears of it first; in a notification where the app is `away` there,
 * else by the snackbar of what arrived, which tells of the reports returned. Not on the web, nor on HarmonyOS, where
 * nothing is told out of sight, but the reports. */
export function tellEnded(user: string, entries: LogEntry[], away: boolean): AiJob[] {
  const reports: AiJob[] = [];
  for (const e of entries) {
    if (e.user !== user || e.actor !== AI_ACTOR || e.plugin) continue;
    for (const x of e.effects) {
      // Ended: gone with the tasks it added, or failed, then with some added only where it left a part to tidy; or a
      // report written; or left with what plugins are to do, or done with that.
      if (x.kind !== "ai_job" || !x.before || (x.after && x.after.state !== "failed" && !(x.after.state === "ready" && (x.after.kind === "recap" || x.after.plugins)))) continue;
      const job = x.before.id;
      const watched = asked(user);
      if (!watched.includes(job)) continue;
      keep(ASKED + user, watched.length > 1 ? JSON.stringify(watched.filter((j) => j !== job)) : null);
      const report = x.after?.kind === "recap" ? x.after : null;
      if (report && !away) reports.push(report);
      if (!away || !shownHere) continue;
      save(user, [...kept(user), { job, at: Date.now(), made: nextMade(), ...(report ? reported(report) : organized(user, e, x.after ?? null)) }]);
    }
  }
  return reports;
}

type Told = Omit<Notice, "job" | "at" | "made">;

const reported = (j: AiJob): Told => ({ title: j.state === "ready" ? tr("AI 总结已生成") : tr("AI 总结失败"), body: daysName(j.recap!, new Date()), page: reportUrl(j) });

/** Of `e`, by which a job asked for ended, `left` being what there is of it still. */
function organized(user: string, e: LogEntry, left: AiJob | null): Told {
  const calls = ended(e);
  if (calls) return { title: calls.failed ? tr("插件动作执行失败") : tr("插件动作已完成"), body: calls.failed?.why ?? calls.done.map((c) => c.summary).join(tr("、")), page: "/", ...(calls.undoes && { ran: e.id }) };
  const created = e.effects.flatMap((x) => (x.kind === "task" && !x.before && x.after ? [x.after] : []));
  const ids = created.map((t) => t.id);
  if (left && !ids.length) {
    if (left.plugins) {
      const calls = callsLeft(left);
      return { title: calls.length ? tr("AI 整理完成，有插件动作待确认") : tr("插件无法处理"), body: [...calls.map((c) => c.summary), ...(left.plugins.cannot ?? [])].join(tr("、")), page: "/" };
    }
    return { title: tr("AI 整理失败"), body: left.error ?? "", page: "/" };
  }
  const names = created.slice(0, NAMED).map((t) => t.title).join(tr("、"));
  return { title: addedTitle(ids.length) + (left ? restSaid(left) : ""), body: ids.length > NAMED ? `${names}…` : names, page: ids.length === 1 ? `/?open=${ids[0]}` : ids.length ? addedUrl(user, e.id, ids) : "/", added: { count: ids.length, change: e.id } };
}

/** The change 撤销 on `n` undoes, if it has that. */
export const undoes = (n: Notice): MutationId | undefined => n.added?.change ?? n.ran;

/** The notifications for the device to show, as `deviceNotices` gives the plugins': `hidden`, without what was added
 * and why it failed. */
export function aiNotices(user: string, hidden: boolean): DeviceNotice[] {
  return kept(user).map((n) => {
    // Which it is, for the tap to take it off (`aiTap`).
    const tapped = (action?: string) =>
      `nexttodo://page${n.page}${n.page.includes("?") ? "&" : "?"}${new URLSearchParams({ ai: n.job, made: String(n.made), ...(action && { action }) })}`;
    const actions = undoes(n) && can.notifyActions ? { actions: [{ title: tr("撤销"), open: tapped("undo") }] } : {};
    return { key: `ai ${n.job}`, at: n.at, made: n.made, title: hidden && n.added ? addedTitle(n.added.count) : n.title, body: hidden ? "" : n.body, open: tapped(), ...actions, card: false };
  });
}

/** Calls `f` as the user's notifications change, here or in another window; returns how to stop. */
export const onAiNotices = (user: string, f: () => void) => onKept((key) => (key === null || key === PREFIX + user) && f());

/** The notification the page opened by tapping it was, `params` say, on its button `action` or itself; taken off, it
 * is tapped once. None for another link. */
export function aiTap(user: string, params: URLSearchParams): { notice: Notice; action: string | null } | null {
  const all = kept(user);
  const notice = all.find((n) => n.job === params.get("ai") && String(n.made) === params.get("made"));
  if (!notice) return null;
  save(
    user,
    all.filter((n) => n !== notice),
  );
  return { notice, action: params.get("action") };
}

export const forgetAiNotices = (user: string) => {
  localStorage.removeItem(ASKED + user);
  localStorage.removeItem(PREFIX + user);
};

export const forgetOtherAiNotices = (users: string[]) => {
  forgetOthers(ASKED, users);
  forgetOthers(PREFIX, users);
};
