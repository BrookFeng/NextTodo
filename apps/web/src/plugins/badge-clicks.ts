// Clicks on what plugins draw their badges as, on an element with `data-action` (docs/design/plugins/runtime.md#事项上的内容),
// for each plugin's background: kept on this device for a moment, the background running in another window maybe, the
// main one for the menu bar panel and the desktop widgets.

import type { PluginId } from "../api/types/PluginId";
import type { TaskId } from "../api/types/TaskId";
import { forgetOthers, keep, onKept } from "../kept";

interface Click {
  plugin: PluginId;
  task: TaskId;
  action: string;
  at: number;
}

const PREFIX = "badge-clicks:";
/** How long one waits for the background: the user waits on it, and nothing should come of it much later. */
const WAIT_MS = 30_000;

function waiting(user: string): Click[] {
  const all: Click[] = JSON.parse(localStorage.getItem(PREFIX + user) ?? "[]");
  return all.filter((c) => c.at > Date.now() - WAIT_MS);
}

const save = (user: string, list: Click[]) => keep(PREFIX + user, list.length ? JSON.stringify(list) : null);

export const clickBadge = (user: string, click: Omit<Click, "at">) => save(user, [...waiting(user), { ...click, at: Date.now() }]);

/** Plugin `plugin`'s clicks still waiting, taken off the list. */
export function takeClicks(user: string, plugin: PluginId): Omit<Click, "plugin" | "at">[] {
  const all = waiting(user);
  save(user, all.filter((c) => c.plugin !== plugin));
  return all.filter((c) => c.plugin === plugin).map(({ task, action }) => ({ task, action }));
}

/** Calls `f` as clicks are kept, here or in another window; returns how to stop. */
export const onClicks = (user: string, f: () => void) => onKept((key) => (key === null || key === PREFIX + user) && f());

export const forgetClicks = (user: string) => localStorage.removeItem(PREFIX + user);

export const forgetOtherClicks = (users: string[]) => forgetOthers(PREFIX, users);
