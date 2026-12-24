// How a device arranges the app's pages (docs/ui/pages.md#排列), which views/pages.tsx shows: apart, to be tested
// on its own. In two parts: on a phone those on the tab bar and those in the sidebar alone, which lists them all; on a
// computer those in the sidebar itself and those in its group 更多. Kept as one for both, for a window turned narrow or wide.

import { keysFrom, read } from "../kept";
import { addedAt, attachmentsAt, filterAt } from "./nav";

/** NextTodo's own pages. */
export type Own = "next" | "calendar" | "folders" | "settings";

/** A computer's sidebar's group of the pages in 更多, kept among those in the sidebar itself. */
export const MORE = "more";

/** The most pages the tab bar has; the sidebar has room for any. */
export const MAX = 5;

export const OWN: Own[] = ["next", "calendar", "folders", "settings"];

const isOwn = (k: string) => (OWN as string[]).includes(k);

/** The key of a plugin's panel in the sidebar, kept as `key` (PluginPanels.tsx): among the pages there, but no page. */
export const panelKey = (key: string) => `panel ${key}`;
export const isPanelKey = (k: string) => k.startsWith("panel ");

/** The page of the filter whose page's id is `page`. */
export const filterKey = (page: string) => `filter ${page}`;

/** The key of the page the main window shows at `location`, its own pages' too: 已完成 and the tasks just added are
 * “接下来”'s, or with it off here 文件夹's; at an address of no page here, the calendar's while it is off among them,
 * “接下来”, which goes home while it is off too (views/pages.tsx). */
export function keyAt(location: string, on: { next: boolean; calendar: boolean }): string {
  if (location === "/done" || addedAt(location) !== undefined) return on.next ? "next" : "folders";
  if (location === "/calendar" && on.calendar) return "calendar";
  if (location.startsWith("/folders") || attachmentsAt(location) !== undefined) return "folders";
  if (location.startsWith("/settings")) return "settings";
  const filter = filterAt(location);
  if (filter !== undefined) return filterKey(filter);
  const [, plugin, page] = /^\/plugins\/(.+)\/([^/]+)$/.exec(location) ?? [];
  return plugin ? `${plugin} ${page}` : "next";
}

/** What is kept of the pages on this device for each user, each by `pageKey`: those in the first part, as `STANDARD` till
 * changed; the order of the others, of those not here now too, which keep their place; those hidden. */
export interface Kept {
  bar?: string[];
  order: string[];
  hidden: string[];
}

/** The first part till arranged. */
const STANDARD = ["next", "calendar", MORE, "folders", "settings"];

const barOf = (kept: Kept) => kept.bar ?? STANDARD;

/** The keys of the pages `here`, and of the panels among them, in the two parts `kept` has them: the tab bar's, at most
 * `MAX`, no panel, or `wide`, the sidebar's, 更多 among them; and the others in their order, those never put in it last.
 * Past the tab bar's room, the plugins' and the filters' go first in the other part, the last ones first: one put there in
 * a wide window, or a plugin's back on here. The app's own with no place yet are in the first part, last: 设置, which the sidebar doesn't list (it is not
 * `here` then); and so are the folders, in it wherever they are on the tab bar. */
export function arranged(kept: Kept, here: string[], wide: boolean): { bar: string[]; more: string[] } {
  const put = barOf(kept);
  const known = [...put, ...OWN.filter((k) => !put.includes(k) && (!kept.order.includes(k) || (wide && k === "folders")))];
  const listed = known.filter((k) => (k === MORE ? wide : here.includes(k) && (wide || !isPanelKey(k))));
  const over = wide || listed.length <= MAX ? [] : listed.filter((k) => !isOwn(k)).slice(MAX - listed.length);
  const at = (k: string) => (kept.order.includes(k) ? kept.order.indexOf(k) : kept.order.length);
  const more = here.filter((k) => !listed.includes(k)).sort((a, b) => at(a) - at(b));
  return { bar: listed.filter((k) => !over.includes(k)), more: [...over, ...more] };
}

/** `bar` with 更多 in it, before the first of those it was before in `was`. */
function withMore(bar: string[], was: string[]): string[] {
  const after = was.slice(was.indexOf(MORE) + 1);
  const at = bar.findIndex((k) => after.includes(k));
  return at < 0 ? [...bar, MORE] : [...bar.slice(0, at), MORE, ...bar.slice(at)];
}

/** What to keep for the pages `here` to be in these two parts from now on: those not here keep theirs, after the others;
 * and so, arranged on a phone, does 更多, for the window turned wide. */
export function arrangedAs(kept: Kept, here: string[], now: { bar: string[]; more: string[] }): Pick<Kept, "bar" | "order"> {
  const absent = (keys: string[]) => keys.filter((k) => k !== MORE && !here.includes(k));
  const bar = [...now.bar, ...absent(barOf(kept))];
  return { bar: now.bar.includes(MORE) ? bar : withMore(bar, barOf(kept)), order: [...now.more, ...absent(kept.order)] };
}

/** Where row `from` of the settings' list may go, as places in the list without it: the list being the first part's
 * heading, its keys `bar`, the other heading and the others, `more`; over the first heading, 0, is first under it. `wide`,
 * 更多 and the folders, whose tree is no page to list in it, in the first part alone; on to a phone's tab bar only while it
 * has room, and no panel. */
export function placesOf(bar: string[], more: string[], from: number, wide: boolean): number[] {
  const onBar = from <= bar.length;
  // The other heading, in the list without the row: the places up to it are the first part's.
  const heading = onBar ? bar.length : bar.length + 1;
  const stays = wide && (bar[from - 1] === MORE || bar[from - 1] === "folders");
  const joins = onBar || wide || (bar.length < MAX && !isPanelKey(more[from - bar.length - 2]));
  return [...Array(bar.length + more.length + 2).keys()].filter((p) => (stays ? p <= heading : p > heading || joins));
}

/** Where they are kept, before the user's id. */
export const PAGES = "nexttodo.pages:";

/** Till 1.2, when it was named for the plugins' pages. */
const WAS = "nexttodo.pluginPages:";

/** Takes over how each user here arranged the pages till 1.2, once. A computer's sidebar had the tree of folders last
 * then, wherever they were put: there it goes on so. A phone's tab bar had an item for the pages in 更多, showing the one
 * opened last, `last`: that one takes its place. */
export function takeOverPages(wide: boolean) {
  for (const key of keysFrom(WAS)) {
    const { bar: was, last, order, hidden } = read<Kept & { last: string | null }>(key)!;
    let bar = was;
    if (wide) {
      if (bar?.includes("folders")) bar = [...bar.filter((k) => k !== "folders"), "folders"];
    } else if (last !== null && !hidden.includes(last) && !bar?.includes(last)) {
      bar = withMore((bar ?? ["next", "calendar", "folders", MORE, "settings"]).map((k) => (k === MORE ? last : k)), STANDARD);
    }
    localStorage.setItem(PAGES + key.slice(WAS.length), JSON.stringify({ order: order.filter((k) => !bar?.includes(k)), hidden, bar }));
    localStorage.removeItem(key);
  }
}
