// Clicks on what plugins draw their badges as, on an element with `data-action` (docs/design/plugins/runtime.md#事项上的内容),
// for each plugin's background: kept on this device for a moment, the background running in another window maybe, the
// main one for the menu bar panel and the desktop widgets.

import type { PluginId } from "../api/types/PluginId";
import type { TaskId } from "../api/types/TaskId";
import { forgetOf, forgetOthers, keptEach } from "../kept";

interface Click {
  plugin: PluginId;
  task: TaskId;
  action: string;
  at: number;
}

const PREFIX = "badge-clicks:";
/** How long one waits for the background: the user waits on it, and nothing should come of it much later. */
const WAIT_MS = 30_000;

const clicks = keptEach<Click>(PREFIX, (c) => `${c.plugin}:${c.at}:${c.task}:${c.action}`);
const waits = (c: Click) => c.at > Date.now() - WAIT_MS;

export function clickBadge(user: string, click: Omit<Click, "at">) {
  for (const c of clicks.all(user)) if (!waits(c)) clicks.drop(user, c);
  clicks.put(user, { ...click, at: Date.now() });
}

/** Plugin `plugin`'s clicks still waiting, in order, taken away. */
export function takeClicks(user: string, plugin: PluginId): Pick<Click, "task" | "action">[] {
  const own = clicks.all(user).filter((c) => c.plugin === plugin);
  for (const c of own) clicks.drop(user, c);
  return own.filter(waits).sort((a, b) => a.at - b.at).map(({ task, action }) => ({ task, action }));
}

/** Calls `f` as clicks are kept, here or in another window; returns how to stop. */
export const onClicks = clicks.on;

export const forgetClicks = (user: string) => forgetOf(PREFIX, user);

export const forgetOtherClicks = (users: string[]) => forgetOthers(PREFIX, users);
