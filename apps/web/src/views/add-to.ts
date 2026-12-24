// Where the quick add bars that have a folder to pick put a task (docs/ui.md#其他): the folder last
// picked, kept on this device for each user, apart for “接下来”, for the calendar and for each page of a filter; or,
// fixed in the settings, going with the account (`prefs.ts`), that one, which picking another overrides until the next
// add.

import { useSyncExternalStore } from "react";
import type { FilterPageId } from "../api/types/FilterPageId";
import type { FolderId } from "../api/types/FolderId";
import type { Board } from "../domain/board";
import type { FilterPage, PagedFilter } from "../next-filter";
import { keep, keysFrom, onKept } from "../kept";
import { prefsOf } from "../prefs";

/** The page a bar is on, or what filter's. */
export type AddsOn = FilterPage | PagedFilter;

const ofFilter = (user: string, page: FilterPageId | "") => `nexttodo.addTo:${user}:${page}`;

const picked = (page: AddsOn, user: string) => (typeof page === "string" ? `${page === "next" ? "nexttodo.addTo" : "nexttodo.calendarAddTo"}:${user}` : ofFilter(user, page.page));

const parse = (saved: string | null): FolderId | null | undefined => (saved === null ? undefined : JSON.parse(saved));

/** The folder fixed in the settings, still there or not; undefined when the bars go on from the one
 * last picked. */
export function fixedAddTo(board: Board): FolderId | null | undefined {
  const to = prefsOf(board).add_to;
  return to ? to.folder : undefined;
}

/** The folder picked on `page`, or else the one fixed, if it is still there, in the folder tree, and the user can add
 * to it; else `listed`, one the page's filter picks, for a new task to show there. On a filter's own page that goes
 * before the one fixed: a task added there is for that page. Undefined for the bar's own default. */
export function useAddTo(board: Board, page: AddsOn, listed?: FolderId | null): FolderId | null | undefined {
  const last = parse(useSyncExternalStore(onKept, () => localStorage.getItem(picked(page, board.me))));
  const fixed = fixedAddTo(board);
  return [last, ...(typeof page === "string" ? [fixed, listed] : [listed, fixed])].find((f) => f !== undefined && board.inTree(f) && board.editable(f));
}

export const pickAddTo = (user: string, page: AddsOn, f: FolderId | null) => keep(picked(page, user), JSON.stringify(f));

/** As a folder is fixed: the bars go on from it, not from the ones last picked. */
export function unpickAddTo(user: string) {
  for (const key of [picked("next", user), picked("calendar", user), ...keysFrom(ofFilter(user, ""))]) keep(key, null);
}

/** After a bar on `page` has added to `used`: a folder picked over the fixed one was for that once. Not
 * one another window has picked since. */
export function addedTo(board: Board, page: AddsOn, used: FolderId | null) {
  if (fixedAddTo(board) !== undefined && localStorage.getItem(picked(page, board.me)) === JSON.stringify(used)) keep(picked(page, board.me), null);
}
