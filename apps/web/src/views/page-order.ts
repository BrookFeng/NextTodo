// How a device arranges the app's pages (docs/ui/pages.md#排列), which views/pages.tsx shows: apart, to be tested
// on its own. One order for a computer's sidebar and a phone's tab bar, of which each shows what it has room for.

import { keysFrom, read } from "../kept";
import { addedAt, attachmentsAt, filterAt } from "./nav";

/** NextTodo's own pages. */
export type Own = "next" | "calendar" | "folders" | "settings";

/** The tab bar's item for the pages in 更多, kept among the pages on it; the sidebar's group of them. */
export const MORE = "more";

/** The most the tab bar has, the 更多 item among them; the sidebar has room for any. */
export const MAX = 5;

export const OWN: Own[] = ["next", "calendar", "folders", "settings"];

const isOwn = (k: string) => (OWN as string[]).includes(k);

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

/** What is kept of the pages on this device for each user, each by `pageKey`: those on the tab bar or in the sidebar
 * itself, as `standard` till changed; the order of the others, of those not here now too, which keep their place;
 * those hidden; the one in 更多 opened last, which its item shows. */
export interface Kept {
  bar?: string[];
  order: string[];
  hidden: string[];
  last: string | null;
}

/** Where the pages are till arranged: on a phone the folders before 更多, a page among them; `wide`, their tree last. */
const standard = (wide: boolean) => (wide ? ["next", "calendar", MORE, "folders"] : ["next", "calendar", "folders", MORE, "settings"]);

const barOf = (kept: Kept, wide: boolean) => kept.bar ?? standard(wide);

/** The keys of the pages `here` in the two parts `kept` has them: the tab bar's, the 更多 item among them, at most
 * `MAX`, or `wide`, the sidebar's; and the others in their order, those never put in it last. Past the tab bar's
 * room, the plugins' and the filters' go first in 更多, the last ones first: one put there in a wide window, or a
 * plugin's back on here. The app's own with no place yet are on the bar, last: 设置, which the sidebar doesn't list
 * (it is not `here` then); and so are the folders, in it wherever they are on the tab bar. */
export function arranged(kept: Kept, here: string[], wide: boolean): { bar: string[]; more: string[] } {
  const put = barOf(kept, wide);
  const known = [...put, ...OWN.filter((k) => !put.includes(k) && (!kept.order.includes(k) || (wide && k === "folders")))];
  const listed = known.filter((k) => k === MORE || here.includes(k));
  const over = wide || listed.length <= MAX ? [] : listed.filter((k) => k !== MORE && !isOwn(k)).slice(MAX - listed.length);
  const at = (k: string) => (kept.order.includes(k) ? kept.order.indexOf(k) : kept.order.length);
  const more = here.filter((k) => !listed.includes(k)).sort((a, b) => at(a) - at(b));
  return { bar: listed.filter((k) => !over.includes(k)), more: [...over, ...more] };
}

/** What to keep for the pages `here` to be in these two parts from now on: those not here keep theirs, after the others. */
export function arrangedAs(kept: Kept, here: string[], wide: boolean, now: { bar: string[]; more: string[] }): Pick<Kept, "bar" | "order"> {
  const absent = (keys: string[]) => keys.filter((k) => k !== MORE && !here.includes(k));
  return { bar: [...now.bar, ...absent(barOf(kept, wide))], order: [...now.more, ...absent(kept.order)] };
}

/** Where row `from` of the settings' list may go, as places in the list without it: the list being the tab bar's
 * heading, its keys `bar`, 更多's heading and `more` others. Not above the first heading; the 更多 item in the first
 * part alone, and so `wide` the folders, whose tree is no page to list in 更多; another into it only while it has room. */
export function placesOf(bar: string[], more: number, from: number, wide: boolean): number[] {
  const onBar = from <= bar.length;
  // The other heading, in the list without the row: the places up to it are the tab bar's.
  const heading = onBar ? bar.length : bar.length + 1;
  const stays = bar[from - 1] === MORE || (wide && bar[from - 1] === "folders");
  return [...Array(bar.length + more + 2).keys()].slice(1).filter((p) => (stays ? p <= heading : p > heading || onBar || wide || bar.length < MAX));
}

/** Where they are kept, before the user's id. */
export const PAGES = "nexttodo.pages:";

/** Till 1.2, when it was named for the plugins' pages. */
const WAS = "nexttodo.pluginPages:";

/** Takes over how each user here arranged the pages till 1.2, once. A computer's sidebar had the tree of folders last
 * then, wherever they were put: there it goes on so. */
export function takeOverPages(wide: boolean) {
  for (const key of keysFrom(WAS)) {
    const { bar, ...kept } = read<Kept>(key)!;
    const last = wide && bar?.includes("folders") ? [...bar.filter((k) => k !== "folders"), "folders"] : bar;
    localStorage.setItem(PAGES + key.slice(WAS.length), JSON.stringify({ ...kept, bar: last }));
    localStorage.removeItem(key);
  }
}
