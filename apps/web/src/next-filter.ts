// What “接下来” lists, and apart from it what the calendar shows, picked on this device for each user
// (docs/ui/next.md#接下来的筛选): the tasks in some folders, the root being all of them, but those taken out of
// them, and of those the starred ones if so, with any of some tags, none being any, and with any of some badges of each
// plugin picked by, but those with any of some others. The menu bar panel goes by the page it shows; the panel hears
// them change in the main window by `storage`. Each widget lists by its own: a desktop one by its window's,
// an Android one by the filter it keeps (`widgetFilter`).

import { useMemo, useSyncExternalStore } from "react";
import type { Filter } from "./api/types/Filter";
import type { FolderId } from "./api/types/FolderId";
import type { PluginId } from "./api/types/PluginId";
import type { Tag } from "./api/types/Tag";
import type { Task } from "./api/types/Task";
import type { Board } from "./domain/board";
import type { Shows } from "./domain/calendar";
import { dueKind } from "./domain/dates";
import { widgetLabel } from "./desktop";
import { keep, onKept } from "./kept";
import { pluginsHere } from "./plugins/on-device";
import { type Paused, pausedNow, usePaused } from "./plugins/safety";
import { tr } from "./i18n";

/** Which folders are picked, each with the folders inside it, by the nearest of them on the way up
 * (`Board.picks`): those ticked, `[null]`, the root, for all of them, and those taken out. */
export interface FolderPicks {
  folders: (FolderId | null)[];
  except_folders: FolderId[];
}

export interface NextFilter extends FolderPicks {
  /** Only the tasks starred (docs/design/tags.md#星标). */
  starred: boolean;
  /** None for any. */
  tags: Tag[];
  except_tags: Tag[];
  /** The texts of badges picked, by plugin, none of one picked by not in it, and those taken out; only of
   * the plugins here that filter by them, none in a widget (docs/design/plugins/runtime.md). */
  badges?: BadgePicks;
  except_badges?: BadgePicks;
}

export type BadgePicks = Record<PluginId, string[]>;

/** The filter letting all through. */
export const ALL: NextFilter = { folders: [null], except_folders: [], starred: false, tags: [], except_tags: [] };

/** Whether `folders` ticked are the root alone, all of them. */
const everywhere = (folders: readonly (FolderId | null)[]) => folders.length === 1 && folders[0] === null;

/** How `f` and the folders inside it are ticked by `picks`: all, some or none (docs/ui/next.md#接下来的筛选). */
export function folderTick(board: Board, picks: FolderPicks, f: FolderId | null): boolean | "mixed" {
  const inside = (marks: readonly (FolderId | null)[]) => marks.some((m) => m !== f && m !== null && board.inSubtree(m, f));
  if (board.picks(f, picks.folders, picks.except_folders, false)) return inside(picks.except_folders) ? "mixed" : true;
  return inside(picks.folders) && "mixed";
}

/** `picks` with `f` and the folders inside it all ticked, `on`, or none, by as few as tell it. */
export function tickFolder(board: Board, picks: FolderPicks, f: FolderId | null, on: boolean): FolderPicks {
  if (f === null) return on ? { folders: [null], except_folders: [] } : { folders: [], except_folders: [] };
  const outside = <T extends FolderId | null>(marks: T[]) => marks.filter((m) => !board.inSubtree(m, f));
  const left = { folders: outside(picks.folders), except_folders: outside(picks.except_folders) };
  if (board.picks(f, left.folders, left.except_folders, false) === on) return left;
  return on ? { ...left, folders: [...left.folders, f] } : { ...left, except_folders: [...left.except_folders, f] };
}

/** What a filter picks of the tags, or of a plugin's badges: those ticked, `only`, none for all, and those
 * taken out; `null` for none at all, a step on the way to ticking some. */
export type Ticks<T> = { only: T[]; except: T[] } | null;

/** How `xs` are ticked in `ticks`: all, some or none. */
export function listTick<T>(ticks: Ticks<T>, xs: T[]): boolean | "mixed" {
  const n = ticks ? xs.filter((x) => (!ticks.only.length || ticks.only.includes(x)) && !ticks.except.includes(x)).length : 0;
  return n === xs.length || (n > 0 && "mixed");
}

/** `ticks` with `xs` all ticked, `on`, or none, by as few as tell it: those taken out of all of them, or
 * those picked. */
export function tickList<T>(ticks: Ticks<T>, xs: T[], on: boolean): Ticks<T> {
  if (!ticks) return on ? { only: xs, except: [] } : null;
  const besides = (list: T[]) => list.filter((x) => !xs.includes(x));
  if (!ticks.only.length) return { only: [], except: on ? besides(ticks.except) : [...besides(ticks.except), ...xs] };
  if (on) return { only: [...besides(ticks.only), ...xs], except: besides(ticks.except) };
  return besides(ticks.only).length ? { only: besides(ticks.only), except: ticks.except } : null;
}

/** For a “接下来” widget, what is to be made within so many days from today, overdue too, by the groups of
 * “接下来” and as the `next` tool's `within`: 0 is today, 7 the next 7 days; none for any time
 * (docs/android/widgets.md#小组件的设置). */
export type Within = 0 | 7;

/** What a widget lists: a filter, by no badges, and for a “接下来” one, `within`. */
export interface WidgetFilter extends Omit<NextFilter, "badges" | "except_badges"> {
  within?: Within;
}

/** Whose filter: “接下来”'s, the calendar's or the recap's. */
export type FilterPage = "next" | "calendar" | "recap";

/** What the calendar may leave out besides by its filter, the times repeating tasks will be due later and
 * what has ended (docs/ui/calendar.md). */
export type Shown = "later" | "ended";
const SHOWN: Record<Shown, boolean> = { later: true, ended: true };

const PAGES: FilterPage[] = ["next", "calendar", "recap"];
// The calendar's not `calendar-folders:`, which is what Android writes into the phone's calendar (`mobile.ts`).
const PREFIX: Record<FilterPage, string> = { next: "next", calendar: "calendar-filter", recap: "recap-filter" };

type Part = keyof Required<NextFilter>;

/** Where each part of a filter is kept, by user: each page's; the desktop widget `label`'s own, whatever it
 * shows, with its `within` (docs/desktop.md#桌面小组件). */
const key = (part: Part | "within" | Shown, page: FilterPage, user: string, label: string | null) =>
  label ? `widget-${part}:${label}:${user}` : `${PREFIX[page]}-${part}:${user}`;

/** Calls `l` whenever a filter changes, in this window or another. */
export const onFilters = (l: () => void) =>
  onKept((key) => (key === null || /^(next|calendar-filter|recap-filter|widget)-((except_)?(folders|tags|badges)|starred|within|later|ended):/.test(key)) && l());

function stored(page: FilterPage, user: string, label = widgetLabel) {
  const get = (part: Part) => localStorage.getItem(key(part, page, user, label));
  // A widget's by no badges.
  return {
    folders: get("folders"),
    except_folders: get("except_folders"),
    starred: get("starred"),
    tags: get("tags"),
    except_tags: get("except_tags"),
    badges: label ? null : get("badges"),
    except_badges: label ? null : get("except_badges"),
  };
}

type Kept = ReturnType<typeof stored>;

/** The plugins here whose badges the lists can be filtered by. */
export const badgeFilters = (board: Board, paused: Paused) => pluginsHere(board, paused).filter((p) => p.package!.manifest.badges?.filter);

/** The filter as kept, without the folders deleted, no longer shared with the user or out of the folder
 * tree, all of them when none ticked is left, or when the root is with none taken out; tags no task has any
 * more stay (docs/design/tags.md#筛选), and so do badges, but not those of a plugin not filtering by them
 * here, as while it is off or loading plugins is `paused`. */
function live(board: Board, f: NextFilter, paused: Paused): NextFilter {
  const kept = f.folders.filter((x) => board.inTree(x));
  const except_folders = f.except_folders.filter((x) => board.inTree(x));
  const by = badgeFilters(board, paused);
  // Each text once, as an agent may give one twice.
  const picked = (badges: BadgePicks = {}) => {
    const left = Object.entries(badges)
      .filter(([p, texts]) => texts.length > 0 && by.some((b) => b.id === p))
      .map(([p, texts]) => [p, [...new Set(texts)]]);
    return left.length > 0 ? Object.fromEntries(left) : undefined;
  };
  const badges = picked(f.badges);
  const except_badges = picked(f.except_badges);
  return {
    folders: !kept.length || (kept.includes(null) && !except_folders.length) ? [null] : kept,
    except_folders,
    starred: f.starred,
    tags: f.tags,
    except_tags: f.except_tags,
    ...(badges && { badges }),
    ...(except_badges && { except_badges }),
  };
}

const parsed = (k: Kept): NextFilter => ({
  folders: JSON.parse(k.folders ?? "[null]") as (FolderId | null)[],
  except_folders: JSON.parse(k.except_folders ?? "[]") as FolderId[],
  starred: k.starred !== null,
  tags: JSON.parse(k.tags ?? "[]") as Tag[],
  except_tags: JSON.parse(k.except_tags ?? "[]") as Tag[],
  ...(k.badges !== null && { badges: JSON.parse(k.badges) as BadgePicks }),
  ...(k.except_badges !== null && { except_badges: JSON.parse(k.except_badges) as BadgePicks }),
});

/** `page`'s filter, read once. */
export const filterOf = (board: Board, page: FilterPage) => live(board, parsed(stored(page, board.me)), pausedNow());

export const nextFilter = (board: Board) => filterOf(board, "next");

/** What an Android widget lists, `chosen` as `chosenFilter` gives it; all of them without
 * (docs/android/widgets.md#小组件的设置). */
export function widgetFilter(board: Board, chosen?: string): WidgetFilter {
  // Those kept before some could be taken out have none.
  const f: Partial<WidgetFilter> = chosen ? JSON.parse(chosen) : {};
  const { folders, except_folders, starred, tags, except_tags } = live(board, { ...ALL, ...f }, null);
  return { folders, except_folders, starred, tags, except_tags, ...(f.within !== undefined && { within: f.within }) };
}

/** `filter` as a widget keeps it, none for all: as the app picked it, to be handed the lists of; taking
 * none out, as before some could be. */
export function chosenFilter({ folders, except_folders, starred, tags, except_tags, within }: WidgetFilter) {
  if (!narrows({ folders, except_folders, starred, tags, except_tags }) && within === undefined) return undefined;
  return JSON.stringify({
    folders,
    ...(except_folders.length > 0 && { except_folders }),
    ...(starred && { starred }),
    tags,
    ...(except_tags.length > 0 && { except_tags }),
    ...(within !== undefined && { within }),
  });
}

/** The desktop widget `label`'s `within`, kept for `user`; none outside a widget. */
export function useWithin(user: string, label = widgetLabel): Within | undefined {
  const kept = useSyncExternalStore(onFilters, () => (label ? localStorage.getItem(key("within", "next", user, label)) : null));
  return kept === null ? undefined : (Number(kept) as Within);
}

export const setWithin = (user: string, label: string, within: Within | undefined) =>
  keep(key("within", "next", user, label), within === undefined ? null : String(within));

/** Whether task `t` is to be made `within` (`Within`) as of `now`, by the deadline it is to make
 * (docs/design/dates.md#后续的截止). */
export const madeWithin = (board: Board, within: Within | undefined, now: Date) => (t: Task) => {
  if (within === undefined) return true;
  const due = board.making(t);
  const kind = due && dueKind(due, now);
  return kind === "overdue" || kind === "today" || (within === 7 && kind === "week");
};

/** `page`'s filter; in the desktop widget `label`, the widget's. */
export function useFilter(board: Board, page: FilterPage, label = widgetLabel): NextFilter {
  const kept = useSyncExternalStore(onFilters, () => JSON.stringify(stored(page, board.me, label)));
  const paused = usePaused();
  return useMemo(() => live(board, parsed(JSON.parse(kept) as Kept), paused), [board, kept, paused]);
}

/** `to.badges` takes the place of all picked before, those of plugins not filtering here too; none for a
 * widget's. */
export function setFilter(user: string, page: FilterPage, to: Partial<NextFilter>, label = widgetLabel) {
  // Each part none when it picks all.
  const put = (part: Part, value: object | true | null) => keep(key(part, page, user, label), value && JSON.stringify(value));
  const listed = <T>(list: T[]) => (list.length ? list : null);
  if (to.folders) put("folders", everywhere(to.folders) ? null : to.folders);
  if (to.except_folders) put("except_folders", listed(to.except_folders));
  if (to.starred !== undefined) put("starred", to.starred || null);
  if (to.tags) put("tags", listed(to.tags));
  if (to.except_tags) put("except_tags", listed(to.except_tags));
  if (label) return;
  if ("badges" in to) put("badges", to.badges && Object.keys(to.badges).length ? to.badges : null);
  if ("except_badges" in to) put("except_badges", to.except_badges && Object.keys(to.except_badges).length ? to.except_badges : null);
}

/** The desktop widgets `labels` put there before each had its own filter take “接下来”'s, each user's;
 * once. */
export function splitWidgetFilters(labels: string[]) {
  if (localStorage.getItem(SPLIT) !== null) return;
  for (const k of Object.keys(localStorage)) {
    const next = /^next-(folders|tags):(.+)$/.exec(k);
    if (next) for (const label of labels) keep(key(next[1] as "folders" | "tags", "next", next[2], label), localStorage.getItem(k));
  }
  localStorage.setItem(SPLIT, "1");
}

const SPLIT = "widget-filters";

/** The desktop widget `label` is taken off: its filters go, each user's. */
export const forgetWidgetFilter = (label: string) =>
  Object.keys(localStorage)
    .filter((k) => ["folders", "except_folders", "starred", "tags", "except_tags", "within"].some((part) => k.startsWith(`widget-${part}:${label}:`)))
    .forEach((k) => keep(k, null));

/** On this device, a tag renamed keeps its place in the filters under its new name `to`, the desktop
 * widgets' too; one deleted stays, with no tasks (docs/design/tags.md#筛选). Returns how to put the filters
 * back as they were, as the renaming is undone, each unless its tags have been changed since. */
export function retagFilter(user: string, from: Tag, to: Tag): () => void {
  const parts = ["tags", "except_tags"] as const;
  const widgets = Object.keys(localStorage).filter((k) => parts.some((part) => k.startsWith(`widget-${part}:`)) && k.endsWith(`:${user}`));
  const undos = [...PAGES.flatMap((page) => parts.map((part) => key(part, page, user, null))), ...widgets].map((k) => {
    const was = localStorage.getItem(k);
    const had = JSON.parse(was ?? "[]") as Tag[];
    if (!had.includes(from)) return () => {};
    const renamed = JSON.stringify([...new Set(had.map((g) => (g === from ? to : g)))]);
    keep(k, renamed);
    return () => {
      if (localStorage.getItem(k) === renamed) keep(k, was);
    };
  });
  return () => undos.forEach((undo) => undo());
}

export const narrows = (f: NextFilter) =>
  !everywhere(f.folders) || f.except_folders.length > 0 || f.starred || f.tags.length > 0 || f.except_tags.length > 0 || f.badges !== undefined || f.except_badges !== undefined;

const starredIn = (f: NextFilter, t: Task) => !f.starred || !!t.starred;

const tagged = ({ tags, except_tags }: NextFilter, t: Task) => (!tags.length || tags.some((g) => t.tags?.includes(g))) && !except_tags.some((g) => t.tags?.includes(g));

function badged(board: Board, { badges = {}, except_badges = {} }: NextFilter, t: Task) {
  const has = ([p, texts]: [PluginId, string[]]) => board.badges(t.id).some((b) => b.plugin === p && texts.includes(b.text));
  return Object.entries(badges).every(has) && !Object.entries(except_badges).some(has);
}

/** Whether `filter` lets task `t` through. */
export const passes = (board: Board, filter: NextFilter, t: Task) =>
  board.picks(t.folder_id, filter.folders, filter.except_folders, false) && starredIn(filter, t) && tagged(filter, t) && badged(board, filter, t);

/** What the calendars show: of the tasks on the user's calendar, those the calendar's filter lets
 * through, and what it is set to show besides. */
export function useCalendarShows(board: Board): Shows {
  const filter = useFilter(board, "calendar");
  const later = useShown(board.me, "later");
  const ended = useShown(board.me, "ended");
  return { task: (t) => board.onCalendar(t) && passes(board, filter, t), later, ended };
}

/** Whether the calendar shows `part`, as `user` picked on this device; in a desktop widget, which has no
 * such choice, as it does by default. */
export const useShown = (user: string, part: Shown) => useSyncExternalStore(onFilters, () => shownHere(user, part));

/** `useShown`'s, read once. */
export function shownHere(user: string, part: Shown) {
  const kept = widgetLabel === null ? localStorage.getItem(key(part, "calendar", user, null)) : null;
  return kept === null ? SHOWN[part] : kept === "on";
}

/** Kept only when not as by default. */
export const setShown = (user: string, part: Shown, on: boolean) => keep(key(part, "calendar", user, null), on === SHOWN[part] ? null : on ? "on" : "off");

/** Whether `filter` lets ready task `t` through to “接下来”: not from within a folder hidden from it, unless
 * picked there. */
export const listedIn = (board: Board, filter: NextFilter) => (t: Task) =>
  board.picks(t.folder_id, filter.folders, filter.except_folders, true) && starredIn(filter, t) && tagged(filter, t) && badged(board, filter, t);

/** The ready tasks `filter` lets through to “接下来”. */
export const readyIn = (board: Board, filter: NextFilter): Task[] => board.next().filter(listedIn(board, filter));

/** The user's ended tasks `filter` would let through to “接下来”, but those in a plugin's folder that leaves
 * them out of it, as `Board.next` has them. */
export const endedIn = (board: Board, filter: NextFilter): Task[] =>
  board.snapshot.tasks.filter((t) => t.done_at !== null && board.mine(t) && board.shows(t.folder_id, "next")).filter(listedIn(board, filter));

/** A filter saved, or a way's (views/Channels.tsx), as one to go by, its folders deleted or no longer
 * shared left out. */
export const savedFilter = (board: Board, f: Omit<Filter, "name">): NextFilter =>
  live(
    board,
    {
      folders: f.folders?.length ? f.folders : [null],
      except_folders: f.except_folders ?? [],
      starred: !!f.starred,
      tags: f.tags ?? [],
      except_tags: f.except_tags ?? [],
      ...(f.badges && { badges: f.badges }),
      ...(f.except_badges && { except_badges: f.except_badges }),
    },
    pausedNow(),
  );

/** `filter` as one is saved: what it leaves out of all, none when nothing. */
export const keptFilter = (f: NextFilter): Omit<Filter, "name"> => ({
  ...(!everywhere(f.folders) && { folders: f.folders }),
  ...(f.except_folders.length > 0 && { except_folders: f.except_folders }),
  ...(f.starred && { starred: true }),
  ...(f.tags.length > 0 && { tags: f.tags }),
  ...(f.except_tags.length > 0 && { except_tags: f.except_tags }),
  ...(f.badges && { badges: f.badges }),
  ...(f.except_badges && { except_badges: f.except_badges }),
});

export const MAX_FILTERS = 20;

const same = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x));

const sameBadges = (a: BadgePicks = {}, b: BadgePicks = {}) => same(Object.keys(a), Object.keys(b)) && Object.entries(a).every(([p, texts]) => same(texts, b[p]));

/** Whether two filters let the same through. */
export const sameFilter = (a: NextFilter, b: NextFilter) =>
  same(a.folders, b.folders) &&
  same(a.except_folders, b.except_folders) &&
  a.starred === b.starred &&
  same(a.tags, b.tags) &&
  same(a.except_tags, b.except_tags) &&
  sameBadges(a.badges, b.badges) &&
  sameBadges(a.except_badges, b.except_badges);

const out = (what: string) => tr("不含 {{what}}", { what });

/** What `picks` picks: the names of the folders ticked, but the root, then of those taken out, as `不含 天气`. */
export const folderParts = (board: Board, picks: FolderPicks) => [
  ...picks.folders.filter((f) => f !== null).map((f) => board.folderName(f)),
  ...picks.except_folders.map((f) => out(board.folderName(f))),
];

/** What `filter` picks: the folders, then `标星`, the tags as `#早上`, then the badges' texts, each with those
 * taken out after those ticked, as `不含 #广告`. */
export const filterParts = (board: Board, filter: NextFilter) => [
  ...folderParts(board, filter),
  ...(filter.starred ? [tr("标星", { context: "filter" })] : []),
  ...filter.tags.map((g) => `#${g}`),
  ...filter.except_tags.map((g) => out(`#${g}`)),
  ...Object.values(filter.badges ?? {}).flat(),
  ...Object.values(filter.except_badges ?? {}).flat().map(out),
];

/** `within` in words: none for any time. */
export const withinName = (within: Within | undefined) => (within === undefined ? undefined : within === 7 ? tr("7 天内") : tr("今天"));

/** What a widget lists, as its row in the settings writes it: `今天 · 工作、#早上`, or `全部`. */
export const widgetFilterName = (board: Board, filter: WidgetFilter) =>
  [withinName(filter.within), filterParts(board, filter).join(tr("、"))].filter(Boolean).join(" · ") || tr("全部");

/** Of the filters `saved`, the one `filter` is, as each picks here, by badges only where the filter can be
 * `byBadges`; not one picking nothing here, which is all. */
export function savedOne(board: Board, filter: NextFilter, saved: readonly Filter[], byBadges: boolean): Filter | undefined {
  return saved.find((f) => {
    const { badges, except_badges, ...picked } = savedFilter(board, f);
    const here = byBadges ? { ...picked, ...(badges && { badges }), ...(except_badges && { except_badges }) } : picked;
    return narrows(here) && sameFilter(here, filter);
  });
}

/** What `filter` picks, in a few words: a saved one's name when it is the same, else its parts, or how
 * many when more than two (docs/design/tags.md#筛选). */
export function filterName(board: Board, filter: NextFilter, saved: readonly Filter[], byBadges: boolean): string {
  const named = savedOne(board, filter, saved, byBadges);
  if (named) return named.name;
  const parts = filterParts(board, filter);
  return parts.length > 2 ? tr("{{count}} 项筛选", { count: parts.length }) : parts.join(tr("、"));
}
