// How a device arranges the app's pages (docs/ui/settings.md#页面), which views/pages.tsx shows: apart, to be tested
// on its own.

import { addedAt, attachmentsAt } from "./nav";

/** NextTodo's own pages. */
export type Own = "next" | "calendar" | "folders" | "settings";

/** The tab bar's item for the pages in 更多, kept among the pages on it. */
export const MORE = "more";

/** The most the tab bar has, the 更多 item among them. */
export const MAX = 5;

export const OWN: Own[] = ["next", "calendar", "folders", "settings"];

/** The key of the page the main window shows at `location`, its own pages' too: 已完成 and the tasks just added are
 * “接下来”'s, or with it off here 文件夹's; at an address of no page here, the calendar's while it is off among them,
 * “接下来”, which goes home while it is off too (views/pages.tsx). */
export function keyAt(location: string, on: { next: boolean; calendar: boolean }): string {
  if (location === "/done" || addedAt(location) !== undefined) return on.next ? "next" : "folders";
  if (location === "/calendar" && on.calendar) return "calendar";
  if (location.startsWith("/folders") || attachmentsAt(location) !== undefined) return "folders";
  if (location.startsWith("/settings")) return "settings";
  const [, plugin, page] = /^\/plugins\/(.+)\/([^/]+)$/.exec(location) ?? [];
  return plugin ? `${plugin} ${page}` : "next";
}

/** What is kept of the pages on this device for each user, each by `pageKey`: those on the tab bar, as `DEFAULT_BAR`
 * till changed; the order of the others, of those not here now too, which keep their place; the plugins' pages
 * hidden; the one in 更多 opened last, which its item shows. */
export interface Kept {
  bar?: string[];
  order: string[];
  hidden: string[];
  last: string | null;
}

export const DEFAULT_BAR = ["next", "calendar", "folders", MORE, "settings"];

/** The keys of the pages `here` in the two parts `kept` has them: the tab bar's, the 更多 item among them, at most
 * `MAX`; and the others in their order, those never put in it last. A plugin back on here may find its page on a full
 * bar: past the room, it goes first in 更多. */
export function arranged(kept: Kept, here: string[]): { bar: string[]; more: string[] } {
  const listed = (kept.bar ?? DEFAULT_BAR).filter((k) => k === MORE || here.includes(k));
  const plugins = listed.filter((k) => k !== MORE && !(OWN as string[]).includes(k));
  const over = listed.length > MAX ? plugins.slice(MAX - listed.length) : [];
  const at = (k: string) => (kept.order.includes(k) ? kept.order.indexOf(k) : kept.order.length);
  const more = here.filter((k) => !listed.includes(k)).sort((a, b) => at(a) - at(b));
  return { bar: listed.filter((k) => !over.includes(k)), more: [...over, ...more] };
}

/** Where row `from` of the settings' list may go, as places in the list without it: the list being the tab bar's
 * heading, its keys `bar`, 更多's heading and `more` others. Not above the first heading; the 更多 item on the tab bar
 * alone; another into it only while it has room. */
export function placesOf(bar: string[], more: number, from: number): number[] {
  const onBar = from <= bar.length;
  // The other heading, in the list without the row: the places up to it are the tab bar's.
  const heading = onBar ? bar.length : bar.length + 1;
  return [...Array(bar.length + more + 2).keys()].slice(1).filter((p) => (bar[from - 1] === MORE ? p <= heading : p > heading || onBar || bar.length < MAX));
}
