// How a device arranges the app's pages (docs/ui/pages.md#排列), which views/pages.tsx shows: apart, to be tested
// on its own. In two parts: on a phone those on the tab bar and the others, behind its item 更多 while that is on; on a
// computer those in the sidebar itself and those in its group 更多. Kept as one for both, for a window turned narrow or wide.

import { keysFrom, read } from "../kept";
import { addedAt, attachmentsAt, filterAt } from "./nav";

/** NextTodo's own pages. */
export type Own = "next" | "calendar" | "folders" | "settings";

/** A computer's sidebar's group of the pages in 更多, kept among those in the sidebar itself. */
export const MORE = "more";

/** The tab bar's item 更多, for the pages not on it: kept among those on it, on or off. */
export const TAB = "tab";

/** The most the tab bar has, its item 更多 among them; the sidebar has room for any. */
export const MAX = 5;

export const OWN: Own[] = ["next", "calendar", "folders", "settings"];

const isOwn = (k: string) => (OWN as string[]).includes(k);

/** The key of a plugin's panel in the sidebar, kept as `key` (PluginPanels.tsx): among the pages there, but no page. */
export const panelKey = (key: string) => `panel ${key}`;
export const isPanelKey = (k: string) => k.startsWith("panel ");

/** The page of the filter whose page's id is `page`. */
export const filterKey = (page: string) => `filter ${page}`;

const isPlugins = (k: string) => !isOwn(k) && !isPanelKey(k) && !k.startsWith(filterKey(""));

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
 * changed; the order of the others, of those not here now too, which keep their place; those hidden; whether the tab bar
 * has 更多, till turned on or off as `tabOf` has it; and the page behind it opened last, which it shows. */
export interface Kept {
  bar?: string[];
  order: string[];
  hidden: string[];
  tab?: boolean;
  last?: string;
}

/** The first part till arranged. */
const STANDARD = ["next", "calendar", MORE, "folders", TAB, "settings"];

const barOf = (kept: Kept) => kept.bar ?? STANDARD;

/** Whether the tab bar has 更多, for the `others`, not on it: till turned on or off, with a plugin's page among them. */
const tabOf = (kept: Kept, others: string[]) => kept.tab ?? others.some((k) => isPlugins(k) && !kept.hidden.includes(k));

/** The keys of the pages `here`, and of the panels among them, in the two parts `kept` has them: the tab bar's, at most
 * `MAX`, no panel, 更多 among them, which counts only while the bar has it (`tab`); or `wide`, the sidebar's, with its own
 * 更多; and the others in their order, those never put in it last.
 * Those `past` the tab bar's room, the last of the plugins' and the filters', go first in the other part: put there in
 * a wide window, of a plugin back on here, or making room for 更多. Never put anywhere, 更多 is where one of them was, or before 设置. The app's own
 * with no place yet are in the first part, last: 设置, which the sidebar doesn't list (it is not `here` then); and so are the
 * folders, in it wherever they are on the tab bar. */
export function arranged(kept: Kept, here: string[], wide: boolean): { bar: string[]; more: string[]; tab: boolean; past: string[] } {
  const put = barOf(kept);
  const known = [...put, ...OWN.filter((k) => !put.includes(k) && (!kept.order.includes(k) || (wide && k === "folders")))];
  const listed = known.filter((k) => (k === MORE ? wide : k === TAB ? !wide : here.includes(k) && (wide || !isPanelKey(k))));
  const at = (k: string) => (kept.order.includes(k) ? kept.order.indexOf(k) : kept.order.length);
  const more = here.filter((k) => !listed.includes(k)).sort((a, b) => at(a) - at(b));
  if (wide) return { bar: listed, more, tab: false, past: [] };
  const pages = listed.filter((k) => k !== TAB);
  const over = (room: number) => (pages.length <= room ? [] : pages.filter((k) => !isOwn(k)).slice(room - pages.length));
  const tab = tabOf(kept, [...over(MAX), ...more]);
  const past = over(tab ? MAX - 1 : MAX);
  const bar = listed.filter((k) => !past.includes(k));
  if (!listed.includes(TAB)) {
    const before = tab && past.length ? pages.slice(pages.indexOf(past[0]) + 1) : ["settings"];
    bar.splice(placeBefore(bar, before), 0, TAB);
  }
  return { bar, more: [...past, ...more], tab, past };
}

/** Where in `bar` the first of `keys` in it is; its end, with none. */
function placeBefore(bar: string[], keys: string[]): number {
  const at = bar.findIndex((k) => keys.includes(k));
  return at < 0 ? bar.length : at;
}

/** `bar` with each 更多 `was` has but it doesn't, before the first of the pages it was before in it. */
function withMore(bar: string[], was: string[]): string[] {
  const now = [...bar];
  for (const k of [MORE, TAB]) {
    const after = was.slice(was.indexOf(k) + 1).filter((p) => p !== MORE && p !== TAB);
    if (!now.includes(k) && was.includes(k)) now.splice(placeBefore(now, after), 0, k);
  }
  return now;
}

/** What to keep for the pages `here` to be in these two parts from now on: those not here keep theirs, after the others;
 * and so does the 更多 of the other layout, for the window turned narrow or wide. */
export function arrangedAs(kept: Kept, here: string[], now: { bar: string[]; more: string[] }): Pick<Kept, "bar" | "order"> {
  const absent = (keys: string[]) => keys.filter((k) => k !== MORE && k !== TAB && !here.includes(k));
  return { bar: withMore([...now.bar, ...absent(barOf(kept))], barOf(kept)), order: [...now.more, ...absent(kept.order)] };
}

/** Where row `from` of the settings' list may go, as places in the list without it: the list being the first part's
 * heading, its keys `bar`, the other heading and the others, `more`; over the first heading, 0, is first under it. 更多, and
 * `wide` the folders, whose tree is no page to list in it, in the first part alone; on to a phone's tab bar, which has 更多
 * or not (`tab`), only while it has room, and no panel. */
export function placesOf(bar: string[], more: string[], from: number, wide: boolean, tab: boolean): number[] {
  const onBar = from <= bar.length;
  // The other heading, in the list without the row: the places up to it are the first part's.
  const heading = onBar ? bar.length : bar.length + 1;
  const row = bar[from - 1];
  const stays = row === MORE || row === TAB || (wide && row === "folders");
  const joins = onBar || wide || joinsBar(more[from - bar.length - 2], bar, tab);
  return [...Array(bar.length + more.length + 2).keys()].filter((p) => (stays ? p <= heading : p > heading || joins));
}

/** Whether page `key`, not on a phone's tab bar, which is `bar` and has 更多 or not (`tab`), may go on to it. */
export const joinsBar = (key: string, bar: string[], tab: boolean) => bar.filter((k) => k !== TAB || tab).length < MAX && !isPanelKey(key);

/** Where a page goes let go in the sidebar right after row `after`, none for first: in which part, and after which page
 * there, none for its first. The rows are those of the pages, by key, and the heading of the group of the others, `more`, by
 * `MORE`: after that it is the group's first, but where the group is folded on a computer, whose other pages may go on after it. */
export function spotAfter(after: string | undefined, more: string[], wide: boolean, folded: boolean): { part: "bar" | "more"; after?: string } {
  if (after === MORE) return wide && folded ? { part: "bar", after } : { part: "more" };
  return { part: after !== undefined && more.includes(after) ? "more" : "bar", after };
}

/** The two parts with page `key` at `spot` of them. */
export function putAt(now: { bar: string[]; more: string[] }, key: string, { part, after }: ReturnType<typeof spotAfter>): { bar: string[]; more: string[] } {
  const parts = { bar: now.bar.filter((k) => k !== key), more: now.more.filter((k) => k !== key) };
  parts[part].splice(after === undefined ? 0 : parts[part].indexOf(after) + 1, 0, key);
  return parts;
}

/** Where they are kept, before the user's id. */
export const PAGES = "nexttodo.pages:";

/** Till 1.2, when it was named for the plugins' pages. */
const WAS = "nexttodo.pluginPages:";

/** Takes over how each user here arranged the pages till 1.2, once. A computer's sidebar had the tree of folders last
 * then, wherever they were put: there it goes on so. A phone's 更多 was where the sidebar's is now. */
export function takeOverPages(wide: boolean) {
  for (const key of keysFrom(WAS)) {
    const { bar: was, last, order, hidden } = read<Kept & { last: string | null }>(key)!;
    let bar = was;
    if (wide) {
      if (bar?.includes("folders")) bar = [...bar.filter((k) => k !== "folders"), "folders"];
    } else {
      bar = bar?.flatMap((k) => (k === MORE ? [MORE, TAB] : [k]));
    }
    localStorage.setItem(PAGES + key.slice(WAS.length), JSON.stringify({ order, hidden, bar, last: last ?? undefined }));
    localStorage.removeItem(key);
  }
}
