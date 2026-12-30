// What “接下来” lists, and apart from it what the calendar shows, picked on this device for each user
// (docs/ui/next.md#接下来的筛选): the tasks in some folders, the root being all of them, but those taken out of
// them, and of those what is to be made by some day, the starred ones if so, with any of some tags, none being any, and
// with any of some badges of each plugin picked by, but those with any of some others. The menu bar panel goes by the
// page it shows; the panel hears them change in the main window by `storage`. Each widget lists by its own: a desktop
// one by its window's, an Android one by the filter it keeps (`widgetFilter`); each page of a filter kept
// (docs/ui/pages.md#筛选页面) by that one (`savedFilter`).

import { useMemo, useSyncExternalStore } from "react";
import type { Filter } from "./api/types/Filter";
import type { FilterDue } from "./api/types/FilterDue";
import type { FilterPageId } from "./api/types/FilterPageId";
import type { FilterState } from "./api/types/FilterState";
import type { FolderId } from "./api/types/FolderId";
import type { Op } from "./api/types/Op";
import type { PluginCard } from "./api/types/PluginCard";
import type { PluginId } from "./api/types/PluginId";
import type { Tag } from "./api/types/Tag";
import type { Task } from "./api/types/Task";
import { Rejected, apply } from "./domain/apply";
import { Board, type FolderPicks } from "./domain/board";
import type { DoneOn, Shows } from "./domain/calendar";
import { fromSnapshot, toSnapshot } from "./domain/data";
import { day, formatToday } from "./domain/dates";
import { daysBefore, plus } from "./domain/repeat";
import { pastUntil, rescheduled } from "./domain/reschedule";
import { inWidget, widgetLabel } from "./desktop";
import { keep, keysFrom, onKept } from "./kept";
import { pluginsHere } from "./plugins/on-device";
import { type Paused, pausedNow, usePaused } from "./plugins/safety";
import { tr } from "./i18n";

export interface NextFilter extends FolderPicks {
  direct: boolean;
  /** By when it is to be done, by the deadline each task is to make (docs/design/dates.md#后续的截止); none for any time,
   * as for the calendar and the recap, which have days of their own. For `week`, how many days ahead where not 7; and
   * whether those with no deadline are picked too, where it is one of days. */
  due?: FilterDue;
  days?: number;
  undated?: boolean;
  /** Only the tasks starred (docs/design/tags.md#星标). */
  starred: boolean;
  /** None for any. */
  tags: Tag[];
  except_tags: Tag[];
  /** The texts of badges picked, by plugin, none of one picked by not in it, and those taken out; only of
   * the plugins here that filter by them, none in a widget (docs/design/plugins/runtime.md). */
  badges?: BadgePicks;
  except_badges?: BadgePicks;
  /** What only a filter's page picks by (docs/ui/pages.md#更多条件): those with all of its tags, not any; those assigned to
   * someone, `null` to nobody though they could be; those nothing of was changed in so many days; and of what the page
   * lists, what can be done now or what can't yet. */
  every_tag?: boolean;
  assignee?: string | null;
  idle?: number;
  state?: FilterState;
}

type TaskUpdate = Extract<Op, { op: "task.update" }>;

/** What only a filter's page picks by. */
const MORE = ["every_tag", "assignee", "idle", "state"] as const;
type More = Pick<NextFilter, (typeof MORE)[number]>;
const moreOf = (f: More): More => Object.fromEntries(MORE.flatMap((k) => (f[k] === undefined || (k === "every_tag" && !f[k]) ? [] : [[k, f[k]]])));

/** Whether `f` picks by what only a page does, so that the lists' own filters don't offer it. */
export const pageOnly = (f: More) => Object.keys(moreOf(f)).length > 0;

export type BadgePicks = Record<PluginId, string[]>;

/** The filter letting all through. */
export const ALL: NextFilter = { folders: [null], except_folders: [], direct: false, starred: false, tags: [], except_tags: [] };

/** What takes a filter back to that, by when and its badges too, which it has only when picked by some. */
export const NO_FILTER: Partial<NextFilter> = { ...ALL, due: undefined, days: undefined, undated: undefined, badges: undefined, except_badges: undefined, every_tag: undefined, assignee: undefined, idle: undefined, state: undefined };

/** Whether `folders` ticked are the root alone, all of them unless `direct`. */
const everywhere = (folders: readonly (FolderId | null)[]) => folders.length === 1 && folders[0] === null;

/** How `f` and the folders inside it are ticked by `picks`: all, some or none (docs/ui/next.md#接下来的筛选); by those
 * ticked alone, itself. */
export function folderTick(board: Board, picks: FolderPicks, f: FolderId | null): boolean | "mixed" {
  if (picks.direct) return picks.folders.includes(f);
  const inside = (marks: readonly (FolderId | null)[]) => marks.some((m) => m !== f && m !== null && board.inSubtree(m, f));
  if (board.picks(f, picks, false)) return inside(picks.except_folders) ? "mixed" : true;
  return inside(picks.folders) && "mixed";
}

/** `picks` with `f` and the folders inside it all ticked, `on`, or none, by as few as tell it; itself, by those
 * ticked alone. */
export function tickFolder(board: Board, picks: FolderPicks, f: FolderId | null, on: boolean): FolderPicks {
  if (picks.direct) return { folders: on ? [...picks.folders, f] : picks.folders.filter((m) => m !== f), except_folders: [], direct: true };
  if (f === null) return on ? { folders: [null], except_folders: [] } : { folders: [], except_folders: [] };
  const outside = <T extends FolderId | null>(marks: T[]) => marks.filter((m) => !board.inSubtree(m, f));
  const left = { folders: outside(picks.folders), except_folders: outside(picks.except_folders) };
  if (board.picks(f, left, false) === on) return left;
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

/** By when what a filter picks is to be done, with what goes with it. */
export type ByDue = Pick<NextFilter, "due" | "days" | "undated">;

/** How far ahead `week` goes unless told. */
export const WEEK_DAYS = 7;

/** `by` with only what counts where it picks by that: a filter keeps the rest for when it does again. */
export const byDue = ({ due, days, undated }: ByDue): ByDue => ({
  ...(due && { due }),
  ...(due === "week" && days !== undefined && days !== WEEK_DAYS && { days }),
  ...(due && due !== "none" && undated && { undated }),
});

/** What was picked of when, `by`, as long as that comes to what `f` has: once `f` is changed elsewhere, what it has then. */
export const stillPicked = (by: ByDue, f: ByDue): ByDue => (sameDue(byDue(by), byDue(f)) ? by : f);

/** What a widget lists: a filter by no badges. */
export type WidgetFilter = Omit<NextFilter, "badges" | "except_badges" | keyof More>;

/** Whose filter: “接下来”'s, the calendar's or the recap's. */
export type FilterPage = "next" | "calendar" | "recap";

/** What a page shows or not besides what its filter picks: the calendar the times repeating tasks will be due later and
 * what has ended (docs/ui/calendar.md), the recap what is yet to be done and the descriptions (docs/ui/recap.md). By default, on
 * whose page. */
export type Shown = "later" | "ended" | "todo" | "descriptions";
const SHOWN: Record<Shown, [FilterPage, boolean]> = { later: ["calendar", true], ended: ["calendar", true], todo: ["recap", false], descriptions: ["recap", false] };

const PAGES: FilterPage[] = ["next", "calendar", "recap"];
// The calendar's not `calendar-folders:`, which is what Android writes into the phone's calendar (`mobile/calendar.ts`).
const PREFIX: Record<FilterPage, string> = { next: "next", calendar: "calendar-filter", recap: "recap-filter" };

type Part = Exclude<keyof Required<NextFilter>, keyof More>;

/** Where each part of a filter is kept, by user: each page's; the desktop widget `label`'s own, whatever it
 * shows (docs/desktop.md#桌面小组件). */
const key = (part: Part | Shown, page: FilterPage, user: string, label: string | null) =>
  label ? `widget-${part}:${label}:${user}` : `${PREFIX[page]}-${part}:${user}`;

/** Calls `l` whenever a filter changes, in this window or another. */
export const onFilters = (l: () => void) =>
  onKept((key) => (key === null || /^(next|calendar-filter|recap-filter|widget)-((except_)?(folders|tags|badges)|direct|due|days|undated|starred|later|ended|todo|descriptions):/.test(key)) && l());

function stored(page: FilterPage, user: string, label = widgetLabel) {
  const get = (part: Part) => localStorage.getItem(key(part, page, user, label));
  // A widget's by no badges.
  return {
    folders: get("folders"),
    except_folders: get("except_folders"),
    direct: get("direct"),
    // The calendar and the recap have days of their own.
    ...(page === "next" ? { due: get("due"), days: get("days"), undated: get("undated") } : { due: null, days: null, undated: null }),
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
 * tree, all of them when none ticked is left; nor those ticked inside the root's with none taken out, which it picks
 * already, but one hidden from “接下来”, which only ticking itself lists there. Tags no task has any more stay
 * (docs/design/tags.md#筛选), and so do badges, but not those of a plugin not filtering by them here, as while it is off
 * or loading plugins is `paused`. */
function live(board: Board, f: NextFilter, paused: Paused): NextFilter {
  const kept = f.folders.filter((x) => board.inTree(x));
  const all = { folders: [null], except_folders: [] };
  const direct = f.direct && kept.length > 0;
  const except_folders = direct ? [] : f.except_folders.filter((x) => board.inTree(x));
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
    folders: !kept.length ? [null] : kept.includes(null) && !except_folders.length && !direct ? kept.filter((x) => x === null || !board.picks(x, all, true)) : kept,
    except_folders,
    direct,
    ...(f.due && { due: f.due }),
    ...(f.days !== undefined && { days: f.days }),
    ...(f.undated && { undated: true }),
    starred: f.starred,
    tags: f.tags,
    except_tags: f.except_tags,
    ...(badges && { badges }),
    ...(except_badges && { except_badges }),
    ...moreOf(f),
  };
}

const parsed = (k: Kept): NextFilter => ({
  folders: JSON.parse(k.folders ?? "[null]") as (FolderId | null)[],
  except_folders: JSON.parse(k.except_folders ?? "[]") as FolderId[],
  direct: k.direct !== null,
  ...(k.due !== null && { due: JSON.parse(k.due) as FilterDue }),
  ...(k.days !== null && { days: JSON.parse(k.days) as number }),
  ...(k.undated !== null && { undated: true }),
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
  // One kept till 1.2 has its due as days from today; those kept before some parts were have none of them.
  const { within, ...f }: Partial<WidgetFilter> & { within?: 0 | 7 } = chosen ? JSON.parse(chosen) : {};
  const { badges: _, except_badges: __, ...filter } = live(board, { ...ALL, ...(within !== undefined && { due: within ? "week" : "today" }), ...f }, null);
  return filter;
}

/** `filter` as a widget keeps it, none for all: as the app picked it, to be handed the lists of. */
export function chosenFilter({ folders, except_folders, direct, due, days, undated, starred, tags, except_tags }: WidgetFilter) {
  if (!narrows({ folders, except_folders, direct, due, starred, tags, except_tags })) return undefined;
  return JSON.stringify({
    folders,
    ...(except_folders.length > 0 && { except_folders }),
    ...(direct && { direct }),
    ...(due && { due }),
    ...(days !== undefined && { days }),
    ...(undated && { undated }),
    ...(starred && { starred }),
    tags,
    ...(except_tags.length > 0 && { except_tags }),
  });
}

/** What a “接下来” widget shows rather than what a filter of its own picks (docs/android/widgets.md#显示内容): a filter's `page`, or the tasks
 * of a plugin's `card`. */
export type Instead = { page: FilterPageId } | { card: Pick<PluginCard, "plugin" | "name"> };

/** What it keeps for it, and what one keeping `chosen` is to show; none for one with a filter of its own. */
export const showing = (of: Instead) => JSON.stringify("page" in of ? { page: of.page } : { card: { plugin: of.card.plugin, name: of.card.name } });
export function shownIn(chosen?: string): Instead | undefined {
  const kept = JSON.parse(chosen ?? "{}") as Instead | Partial<WidgetFilter>;
  return "page" in kept || "card" in kept ? kept : undefined;
}

/** Whether what is to be made on `date`, none without a deadline, is due as `by` has it as of `today`. */
export function isDue({ due, days = WEEK_DAYS, undated }: ByDue, date: string | undefined, today: string): boolean {
  if (due === undefined) return true;
  if (date === undefined) return due === "none" || !!undated;
  if (due === "none") return false;
  return due === "tomorrow" ? date === plus(today, 1) : date <= (due === "today" ? today : plus(today, days));
}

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
  const put = (part: Part, value: object | string | number | true | null) => keep(key(part, page, user, label), value ? JSON.stringify(value) : null);
  const listed = <T>(list: T[]) => (list.length ? list : null);
  if (to.folders) put("folders", everywhere(to.folders) ? null : to.folders);
  if (to.except_folders) put("except_folders", listed(to.except_folders));
  if (to.direct !== undefined) put("direct", to.direct || null);
  // The calendar and the recap have days of their own.
  if (page === "next") for (const part of ["due", "days", "undated"] as const) if (part in to) put(part, to[part] || null);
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

/** What desktop widgets were set to in 1.2, how many days ahead to list, 0 or 7, is by when it is due now. */
export function takeOverWithin() {
  for (const k of keysFrom("widget-within:")) {
    localStorage.setItem(k.replace("within", "due"), JSON.stringify(localStorage.getItem(k) === "0" ? "today" : "week"));
    localStorage.removeItem(k);
  }
}

/** The desktop widget `label` is taken off: its filters go, each user's. */
export const forgetWidgetFilter = (label: string) =>
  Object.keys(localStorage)
    .filter((k) => ["folders", "except_folders", "direct", "due", "days", "undated", "starred", "tags", "except_tags", "later", "ended"].some((part) => k.startsWith(`widget-${part}:${label}:`)))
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

export const narrows = (f: NextFilter) => narrowsFolders(f) || narrowsWithin(f);

/** Whether it leaves some folders out. */
export const narrowsFolders = (f: NextFilter) => !everywhere(f.folders) || f.except_folders.length > 0 || f.direct;

/** Whether it leaves some out of the folders it picks. */
export const narrowsWithin = (f: NextFilter) =>
  f.due !== undefined || f.starred || f.tags.length > 0 || f.except_tags.length > 0 || f.badges !== undefined || f.except_badges !== undefined || pageOnly(f);

/** What a task added where `filter` picks is to be for it to show there, besides being in one of its folders
 * (docs/ui/next.md#接下来的筛选): due today for any day up to some, or tomorrow, starred, with its tags. */
export const addingFor = ({ due, starred, tags }: NextFilter, today: string): { day?: string; starred?: boolean; tags?: Tag[] } => ({
  ...(due && due !== "none" && { day: due === "tomorrow" ? plus(today, 1) : today }),
  starred,
  tags,
});

/** Whether a task just added can show where `filter` picks: none is waiting, assigned or long untouched yet. */
export const takesNew = (f: NextFilter) => f.state !== "waiting" && f.assignee === undefined && f.idle === undefined;

const starredIn = (f: NextFilter, t: Task) => !f.starred || !!t.starred;

const tagged = ({ tags, except_tags, every_tag }: NextFilter, t: Task) =>
  (!tags.length || (every_tag ? tags.every((g) => t.tags?.includes(g)) : tags.some((g) => t.tags?.includes(g)))) && !except_tags.some((g) => t.tags?.includes(g));

/** By who it is assigned to, and by how long it was left alone: by the days in UTC, as the server counts them. */
const others = (board: Board, { assignee, idle }: NextFilter, t: Task) =>
  (assignee === undefined || (assignee === null ? !t.assignees.length && !!board.share(t.folder_id) : t.assignees.includes(assignee))) &&
  (idle === undefined || daysBefore(new Date(t.updated_at).toISOString().slice(0, 10), board.now.today) >= idle);

function badged(board: Board, { badges = {}, except_badges = {} }: NextFilter, t: Task) {
  const has = ([p, texts]: [PluginId, string[]]) => board.badges(t.id).some((b) => b.plugin === p && texts.includes(b.text));
  return Object.entries(badges).every(has) && !Object.entries(except_badges).some(has);
}

/** Whether `filter` lets task `t` through, whenever it is due; for “接下来” (`next`), not from within a folder hidden
 * from it, unless picked there. */
export const passes = (board: Board, filter: NextFilter, t: Task, next = false) =>
  board.picks(t.folder_id, filter, next) && starredIn(filter, t) && tagged(filter, t) && badged(board, filter, t) && others(board, filter, t);

/** What the calendars show: of the tasks on the user's calendar, those the calendar's filter lets
 * through, and what it is set to show besides. */
export function useCalendarShows(board: Board): Shows {
  const filter = useFilter(board, "calendar");
  const later = useShown(board.me, "later");
  const ended = useShown(board.me, "ended");
  return { task: (t) => board.onCalendar(t) && passes(board, filter, t), later, ended };
}

/** Whether its page, or the desktop widget `label`, shows `part`, as `user` picked on this device. */
export function useShown(user: string, part: Shown, label = widgetLabel) {
  const [page, usual] = SHOWN[part];
  const kept = useSyncExternalStore(onFilters, () => localStorage.getItem(key(part, page, user, label)));
  return kept === null ? usual : kept === "on";
}

/** Kept only when not as by default. */
export function setShown(user: string, part: Shown, on: boolean, label = widgetLabel) {
  const [page, usual] = SHOWN[part];
  keep(key(part, page, user, label), on === usual ? null : on ? "on" : "off");
}

/** Whether filter `f` saved goes by folders that are all gone. */
export const foldersGone = (board: Board, f: Saved) => !!f.folders?.length && !f.folders.some((x) => board.inTree(x));

/** Filter `f` as its page goes by it, and a way reminders are sent: with its folders all gone, none, for nothing to be listed or sent
 * rather than all (docs/ui/pages.md#筛选页面). */
export const pageFilter = (board: Board, f: Saved): NextFilter => ({ ...savedFilter(board, f), ...(foldersGone(board, f) && { folders: [] }) });

/** What “接下来” is filtered by here, or filter `of` on its page. */
export function useListedBy(board: Board, of?: PagedFilter): NextFilter {
  const next = useFilter(board, "next");
  return of ? pageFilter(board, of) : next;
}

/** Whether `filter` lets a task through to “接下来”, today or, should it rest (`restsIn`), tomorrow. */
export const letsThrough = (board: Board, filter: NextFilter) => (t: Task) =>
  passes(board, filter, t, true) && isDue(filter, board.making(t)?.date, board.now.today);

/** Whether a repeating task is done with for today: its time was done today, and the next is a later day's. */
export const doneWith = (board: Board) => (t: Task) => board.doneToday(t, board.now.today) && board.making(t)!.date > board.now.today;

/** Whether a task is back in “接下来” tomorrow, with its next time: one done with for today, as the user has set, and in a `widget`
 * always; but where `filter` picks by the days to come (docs/design.md#接下来). */
export function restsIn(board: Board, filter: NextFilter, widget = inWidget) {
  const rest = (widget || board.snapshot.prefs?.rest_repeats === true) && filter.due !== "tomorrow" && filter.due !== "week";
  const done = doneWith(board);
  return (t: Task) => rest && done(t);
}

/** Whether “接下来” lists a task by `filter`; on a page, of what can be done, with what ended, or of what can't yet, put aside
 * too, as it has it. */
export function listedIn(board: Board, filter: NextFilter) {
  const [lets, rests] = [letsThrough(board, filter), restsIn(board, filter)];
  const { state } = filter;
  const held = (t: Task) => ["waiting", "paused", "archived"].includes(board.status(t));
  return (t: Task) => (state === undefined || held(t) === (state === "waiting")) && lets(t) && !rests(t);
}

/** `board` as `op`, made now, leaves it, with all that goes with it: a start put off with the deadline, what it depends on left
 * behind in another place, when it was changed; null where it can't be made. */
function afterwards(board: Board, op: TaskUpdate): Board | null {
  const d = fromSnapshot(board.snapshot);
  try {
    apply(d, [op], { me: board.me, now: Date.now(), local: board.now, effectsOf: () => undefined, effectsAfter: () => [], pluginOf: () => null, lastDone: () => undefined });
  } catch (e) {
    if (e instanceof Rejected) return null;
    throw e;
  }
  return new Board({ ...board.snapshot, ...toSnapshot(d) }, board.now, board.me);
}

/** What has the page of `filter` list task `t`, dropped on it (docs/ui/drag.md): due on its day, one overdue on today's too, and
 * what it lacks of the star, tags and folder one added there has. Null where there is nothing to change; where that isn't one
 * thing, as some day of the next 7, one of two tags or one of two folders; and where something else keeps it out still, as who
 * it is assigned to, or as the change itself does, one put off to tomorrow not being what can be done today. */
export function putOn(board: Board, filter: NextFilter, t: Task): TaskUpdate | null {
  if (!board.active(t) || !board.mine(t)) return null;
  const { due, starred, tags, every_tag, folders, direct } = filter;
  const op: TaskUpdate = { op: "task.update", id: t.id };
  if (due === "today" || due === "tomorrow") {
    const date = due === "today" ? board.now.today : plus(board.now.today, 1);
    if (pastUntil(t, date)) return null;
    Object.assign(op, rescheduled(board, t, date));
  } else if (!isDue(filter, board.making(t)?.date, board.now.today)) {
    if (due === "week" || t.due?.repeat) return null;
    op.due = null;
  }
  if (starred && !t.starred) op.starred = true;
  const lacks = tags.filter((g) => !t.tags?.includes(g));
  if (every_tag ? lacks.length : lacks.length === tags.length && lacks.length) {
    if (!every_tag && tags.length > 1) return null;
    op.tag = lacks;
  }
  if (!board.picks(t.folder_id, filter, true)) {
    // The root with what is in it is no place to go to: it is one taken out of it that keeps `t` out.
    if (folders.length !== 1 || (folders[0] === null && !direct) || !board.canPut(t, folders[0])) return null;
    op.folder_id = folders[0];
  }
  if (Object.keys(op).length <= 2) return null;
  const then = afterwards(board, op);
  return then && [...readyIn(then, filter), ...waitingIn(then, filter)].some((x) => x.id === t.id) ? op : null;
}

const judged = new WeakMap<Board, Map<string, boolean>>();

/** Whether the page of `to` lists task `t` once dropped on it (`putOn`). Held over it, that is asked at every move, and looked into
 * once: a board is made of what it would be. */
export function takesIn(board: Board, to: PagedFilter, t: Task): boolean {
  const known = judged.get(board) ?? new Map<string, boolean>();
  judged.set(board, known);
  // The filter as it is now: the page goes by no plugin's badges while plugins are paused.
  const filter = pageFilter(board, to);
  const key = JSON.stringify([t.id, filter]);
  const takes = known.get(key) ?? putOn(board, filter, t) !== null;
  known.set(key, takes);
  return takes;
}

/** The ready tasks `filter` lets through to “接下来”. */
export const readyIn = (board: Board, filter: NextFilter): Task[] => board.next().filter(listedIn(board, filter));

/** Those it lets through that can't be done yet, which its page lists too (docs/ui/pages.md#筛选页面); on one of those alone, the
 * paused ones after them. */
export const waitingIn = (board: Board, filter: NextFilter): Task[] =>
  [...board.waiting(), ...(filter.state === "waiting" ? board.paused() : [])].filter(listedIn(board, filter));

/** The user's ended tasks `filter` would let through to “接下来”, but those in a plugin's folder that leaves
 * them out of it, as `Board.next` has them. */
export const endedIn = (board: Board, filter: NextFilter): Task[] =>
  board.snapshot.tasks.filter((t) => t.done_at !== null && board.mine(t) && board.shows(t.folder_id, "next")).filter(listedIn(board, filter));

/** Of what was done, `done`, what `filter` lets through to “接下来”: a time of one repeating by when that was due. */
export const doneIn = (board: Board, filter: NextFilter, done: DoneOn[]): DoneOn[] =>
  done.filter(({ task, record }) =>
    record ? passes(board, filter, task, true) && isDue(filter, record.due, board.now.today) : listedIn(board, filter)(task),
  );

/** What a filter saved, or a way's (views/Channels.tsx), picks by. */
type Saved = Omit<Filter, "name" | "page">;

const asSaved = (f: Saved): NextFilter => ({
  folders: f.folders?.length ? f.folders : [null],
  except_folders: f.except_folders ?? [],
  direct: !!f.direct,
  due: f.due,
  days: f.days,
  undated: f.undated,
  starred: !!f.starred,
  tags: f.tags ?? [],
  except_tags: f.except_tags ?? [],
  badges: f.badges,
  except_badges: f.except_badges,
  ...moreOf(f),
});

/** Filter `f` saved as one to go by, its folders deleted or no longer shared left out. */
export const savedFilter = (board: Board, f: Saved): NextFilter => live(board, asSaved(f), pausedNow());

/** Filter `f` saved, picking by `to` now; by all else as it was saved, what is not here left out of `savedFilter` too. */
export const editedFilter = (f: Saved, to: Partial<NextFilter>): Saved => keptFilter({ ...asSaved(f), ...to });

/** How many tasks each page of the filters `pages` lists, those that can't be done yet too, by the page's id. */
export function pageCounts(board: Board, pages: readonly PagedFilter[]): ReadonlyMap<FilterPageId, number> {
  // All of them once: sorted, they take longer than going through them for each page.
  const tasks = pages.length ? [...board.next(), ...board.waiting()] : [];
  const paused = pages.some((f) => f.state === "waiting") ? board.paused() : [];
  return new Map(pages.map((f) => [f.page, [...tasks, ...(f.state === "waiting" ? paused : [])].filter(listedIn(board, pageFilter(board, f))).length]));
}

/** What the page of a filter called `name`, picking `filter`, says besides that: the day today's or tomorrow's is for, or
 * the last of the days ahead, and what else it picks by. */
export function pageLine(board: Board, name: string, filter: NextFilter): string {
  const { due, days = WEEK_DAYS, undated } = byDue(filter);
  const parts = filterParts(board, filter);
  const on = (away: number) => formatToday(day(plus(board.now.today, away)));
  if (due && due !== "none") {
    const by = due === "week" ? tr("截至 {{date}}", { date: on(days) }) : on(due === "today" ? 0 : 1);
    parts[0] = undated ? tr("{{due}}和无截止", { due: by }) : by;
  }
  const line = parts.join(" · ") || tr("全部");
  return line === name ? "" : line;
}

/** `filter` as one is saved: what it leaves out of all, none when nothing. */
export const keptFilter = (f: NextFilter): Saved => ({
  ...byDue(f),
  ...(!everywhere(f.folders) && { folders: f.folders }),
  ...(f.direct && { direct: true }),
  ...(f.except_folders.length > 0 && { except_folders: f.except_folders }),
  ...(f.starred && { starred: true }),
  ...(f.tags.length > 0 && { tags: f.tags }),
  ...(f.except_tags.length > 0 && { except_tags: f.except_tags }),
  ...(f.badges && { badges: f.badges }),
  ...(f.except_badges && { except_badges: f.except_badges }),
  ...moreOf(f),
});

/** A filter saved that is shown as a page. */
export type PagedFilter = Filter & { page: FilterPageId };

/** Those of the filters `saved` that are pages. */
export const pagedFilters = (saved: readonly Filter[] = []) => saved.filter((f): f is PagedFilter => f.page !== undefined);

export const MAX_FILTERS = 20;

const same = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x));

const sameBadges = (a: BadgePicks = {}, b: BadgePicks = {}) => same(Object.keys(a), Object.keys(b)) && Object.entries(a).every(([p, texts]) => same(texts, b[p]));

const sameDue = (a: ByDue, b: ByDue) => a.due === b.due && a.days === b.days && a.undated === b.undated;

/** Whether two filters let the same through. */
export const sameFilter = (a: NextFilter, b: NextFilter) =>
  same(a.folders, b.folders) &&
  same(a.except_folders, b.except_folders) &&
  a.direct === b.direct &&
  sameDue(byDue(a), byDue(b)) &&
  a.starred === b.starred &&
  same(a.tags, b.tags) &&
  same(a.except_tags, b.except_tags) &&
  sameBadges(a.badges, b.badges) &&
  sameBadges(a.except_badges, b.except_badges) &&
  MORE.every((k) => a[k] === b[k]);

const out = (what: string) => tr("不含 {{what}}", { what });

/** What `picks` picks: the names of the folders ticked, the root only as what is right in it, then of those taken out,
 * as `不含 天气`. */
export const folderParts = (board: Board, picks: FolderPicks) => [
  ...picks.folders.filter((f) => f !== null || picks.direct).map((f) => board.folderName(f)),
  ...(picks.direct ? [tr("不含子文件夹")] : []),
  ...picks.except_folders.map((f) => out(board.folderName(f))),
];

export const dueName = (due: FilterDue, days = WEEK_DAYS) =>
  ({ today: tr("今天"), tomorrow: tr("明天"), week: tr("{{count}} 天内", { count: days }), none: tr("无截止") })[due];

/** `7 天内`, or with those of no deadline too, `7 天内和无截止`. */
function dueParts(filter: ByDue) {
  const { due, days, undated } = byDue(filter);
  return due ? [undated ? tr("{{due}}和无截止", { due: dueName(due, days) }) : dueName(due, days)] : [];
}

export const stateName = (state: FilterState) => (state === "ready" ? tr("可做") : tr("等待中"));

/** What `filter` picks: by when it is due, the folders, then `标星`, the tags as `#早上`, all of them joined as
 * `#早上+#电话`, then the badges' texts, each with those taken out after those ticked, as `不含 #广告`; then `moreParts`. */
export const filterParts = (board: Board, filter: NextFilter) => [
  ...dueParts(filter),
  ...folderParts(board, filter),
  ...(filter.starred ? [tr("标星", { context: "filter" })] : []),
  ...(filter.every_tag ? [filter.tags.map((g) => `#${g}`).join("+")] : filter.tags.map((g) => `#${g}`)),
  ...filter.except_tags.map((g) => out(`#${g}`)),
  ...Object.values(filter.badges ?? {}).flat(),
  ...Object.values(filter.except_badges ?? {}).flat().map(out),
  ...moreParts(board, filter),
];

/** What only a filter's page picks by, in words, but for the tags: `等待中`, `我负责`, `30 天没动`. */
export const moreParts = (board: Board, { state, assignee, idle }: More) => [
  ...(state ? [stateName(state)] : []),
  ...(assignee === undefined ? [] : [assignee === null ? tr("无人负责") : assignee === board.me ? tr("我负责") : tr("{{name}}负责", { name: board.name(assignee) })]),
  ...(idle ? [tr("{{count}} 天没动", { count: idle })] : []),
];

/** What `filter` picks, all of it in words: `今天、工作、#早上`, or `全部`; what it leaves out besides, `left`, first. */
export const filterText = (board: Board, filter: NextFilter, left: string[] = []) => [...left, ...filterParts(board, filter)].join(tr("、")) || tr("全部");

/** What a calendar set not to show some of these leaves out, in words. */
export const leftOut = ({ later = true, ended = true }: { later?: boolean; ended?: boolean }) =>
  [!later && tr("不含之后的几次"), !ended && tr("不含已完成")].filter((s) => s !== false);

/** That of filter `f` saved, under its name: none where that says it already. */
export function pickedBy(board: Board, f: Filter): string | undefined {
  const text = filterText(board, savedFilter(board, f));
  return text === f.name ? undefined : text;
}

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
