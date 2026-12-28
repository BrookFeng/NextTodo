// The app's pages (docs/ui/pages.md): its own, “接下来”, 日历, 文件夹 and 设置, the plugins' pages here and those of the
// filters kept, and among them in the sidebar the plugins' panels there, in the two parts this device keeps for each user
// (page-order.ts).

import { CalendarOff, CalendarRange, Inbox, Snail, Star, Sunrise, UserRound } from "lucide-react";
import { useCallback, useLayoutEffect, useRef } from "react";
import { v7 as uuidv7 } from "uuid";
import { Redirect, useLocation, useSearchParams } from "wouter";
import { beside } from "../api/http";
import type { Filter } from "../api/types/Filter";
import type { FilterPageId } from "../api/types/FilterPageId";
import { inPanel } from "../desktop";
import { type PluginPageOf, pagesOf, useRunning } from "../plugins/here";
import { tr } from "../i18n";
import { keep, useKept } from "../kept";
import type { Board } from "../domain/board";
import { MAX_FILTERS, type PagedFilter, pagedFilters, sameFilter, savedFilter } from "../next-filter";
import { prefsOf } from "../prefs";
import { useBuiltIn, usePrefs, useSetPrefs, useView } from "../session";
import { useFeedback } from "../ui/feedback";
import { useWide } from "../ui/hooks";
import { CalendarDays, CircleCheck, Folder, Hourglass, Icon, ListFilter, Settings, Tag, Today } from "../ui/icons";
import { leadEmoji } from "../domain/text";
import { EmojiGlyph } from "./folder-look";
import { filterAt, filterUrl, folderUrl, pluginPageUrl, settingsUrl } from "./nav";
import { type Kept, MORE, OWN, type Own, PAGES, TAB, arranged, arrangedAs, filterKey, isPanelKey, keyAt, panelKey } from "./page-order";
import { type PanelOf, panelsAt, useKeptPanels } from "./PluginPanels";
import { PluginIcon, keyOf, named } from "./PluginPages";

/** A page here: NextTodo's own, a plugin's, or a filter's. */
export type Page = Own | PluginPageOf | PagedFilter;

/** Among the pages: one, a plugin's panel in the sidebar, or 更多: there on a computer the group, on a phone the tab bar's item. */
export type Entry = Page | PanelOf | typeof MORE | typeof TAB;

const ICONS: Record<Own, typeof Folder> = { next: CircleCheck, calendar: CalendarDays, folders: Folder, settings: Settings };
const DUE_ICONS = { today: Today, tomorrow: Sunrise, week: CalendarRange, none: CalendarOff };

export const isPanel = (e: Entry): e is PanelOf => typeof e !== "string" && "panel" in e;
export const isPlugins = (e: Entry): e is PluginPageOf => typeof e !== "string" && "plugin" in e && !isPanel(e);
export const isPage = (e: Entry): e is Page => e !== MORE && e !== TAB && !isPanel(e);

export const pageKey = (e: Entry): string => (typeof e === "string" ? e : isPanel(e) ? panelKey(e.key) : isPlugins(e) ? keyOf(e) : filterKey(e.page));

export function pageUrl(p: Page): string {
  if (typeof p !== "string") return isPlugins(p) ? pluginPageUrl(p.plugin.id, p.page.id) : filterUrl(p.page);
  return p === "next" ? "/" : p === "calendar" ? "/calendar" : p === "folders" ? folderUrl(null) : settingsUrl();
}

/** What page `p` is called beside its icon: a filter without the emoji that is it. */
export function pageTitle(p: Page): string {
  if (typeof p !== "string") return isPlugins(p) ? named(p).title : (leadEmoji(p.name)?.rest ?? p.name);
  return p === "next" ? tr("接下来") : p === "calendar" ? tr("日历") : p === "folders" ? tr("文件夹") : tr("设置");
}

/** A filter's icon, by the first of what it picks by that has one (docs/ui/pages.md#图标). */
function filterIcon({ due, folders, direct, starred, tags, state, idle, assignee }: PagedFilter) {
  if (due) return DUE_ICONS[due];
  if (direct && (!folders?.length || (folders.length === 1 && folders[0] === null))) return Inbox;
  if (starred) return Star;
  if (tags?.length) return Tag;
  return state === "waiting" ? Hourglass : assignee !== undefined ? UserRound : idle ? Snail : ListFilter;
}

export function PageIcon({ p, size }: { p: Page; size: number }) {
  if (typeof p === "string") return <Icon of={ICONS[p]} size={size} />;
  if (isPlugins(p)) return <PluginIcon k={p.plugin.package!} path={p.page.icon} size={size} />;
  const named = leadEmoji(p.name);
  return named ? <EmojiGlyph of={named.emoji} size={size} /> : <Icon of={filterIcon(p)} size={size} />;
}

const read = (kept: string | null): Kept => ({ order: [], hidden: [], ...(kept && JSON.parse(kept)) });

function useKeptPages(): [Kept, (change: Partial<Kept>) => void] {
  const { board } = useView();
  const key = PAGES + board.me;
  // Onto what is kept as it is changed: another window may have changed something else just before.
  const change = useCallback((change: Partial<Kept>) => keep(key, JSON.stringify({ ...read(localStorage.getItem(key)), ...change })), [key]);
  return [read(useKept(key)[0]), change];
}

/** The pages here as this device arranges them, a plugin's panels in the sidebar after its pages till moved, with those
 * turned off or hidden, as the settings list them, and whether the tab bar has 更多, `tab`; and those `shown`, on the tab
 * bar and in the sidebar, 更多 only with any shown in it. `last`, the page 更多 shows on the tab bar while none in it is
 * open: the one opened last, else the one it took the place of, else its only one. `home`, the address of the first page
 * shown but 设置, the tab bar's, `last` for 更多, before the others; 文件夹 without any. */
export function usePages() {
  const wide = useWide();
  const plugins = useRunning();
  const [{ hidden: off }] = useKeptPanels();
  const filters = pagedFilters(usePrefs().filters);
  const [kept, change] = useKeptPages();
  const next = useBuiltIn("next");
  const calendar = useBuiltIn("calendar");
  // The sidebar has 设置 at its foot, whatever the order.
  const own = OWN.filter((o) => !wide || o !== "settings");
  const theirs = plugins.flatMap((p) => [...pagesOf(p), ...panelsAt([p], "sidebar", [])]);
  const pages = new Map([...own, ...theirs, ...filters].map((p) => [pageKey(p), p]));
  const here = [...pages.keys()];
  const { bar, more, tab, past } = arranged(kept, here, wide);
  const shows = (k: string) => (k === "next" ? next : k === "calendar" ? calendar : isPanelKey(k) ? !off.some((key) => panelKey(key) === k) : !kept.hidden.includes(k));
  const page = (k: string) => pages.get(k)!;
  const shownMore = more.filter(shows);
  const behind = shownMore.filter((k) => !isPanelKey(k));
  const shownBar = bar.filter((k) => (k === MORE ? shownMore.length > 0 : k === TAB ? tab && behind.length > 0 : shows(k)));
  const last = [kept.last, past[0]].find((k) => k !== undefined && behind.includes(k)) ?? (behind.length === 1 ? behind[0] : undefined);
  const all = [...shownBar.flatMap((k) => (k === MORE ? shownMore : k === TAB ? (last ?? []) : k)), ...shownMore];
  const entry = (k: string): Entry => (k === MORE || k === TAB ? k : page(k));
  return {
    kept,
    change,
    here,
    bar: bar.map(entry),
    more: more.map(page),
    tab,
    last: last === undefined ? undefined : (page(last) as Page),
    shown: { bar: shownBar.map(entry), more: shownMore.map(page) },
    home: pageUrl(all.map(page).find((p) => isPage(p) && p !== "settings") ?? "folders"),
    /** Puts the pages behind 更多 shown, by key, in the order `now`: those hidden and the panels keep their places. */
    arrange: (now: string[]) => {
      const next = now.values();
      change(arrangedAs(kept, here, { bar, more: more.map((k) => (now.includes(k) ? next.next().value! : k)) }));
    },
  };
}

/** The page of a filter `location` asks for: none where it asks for none; `null` where that filter is gone or no
 * longer a page. */
export function useFilterPageAt(location: string): PagedFilter | null | undefined {
  const page = filterAt(location);
  const filters = pagedFilters(usePrefs().filters);
  return page === undefined ? undefined : (filters.find((f) => f.page === page) ?? null);
}

/** Gives the page of a filter just made one its place: on a computer in the sidebar itself, before 更多 and the
 * folders; on a phone in the sidebar alone, last, as any page new here (docs/ui/pages.md#添加). */
export function usePlacePage(): (page: FilterPageId) => void {
  const wide = useWide();
  const { bar, more, here, kept, change } = usePages();
  return (page) => {
    if (!wide) return;
    const keys = bar.map(pageKey);
    const at = keys.findIndex((k) => k === MORE || k === "folders");
    change(arrangedAs(kept, here, { bar: [...keys.slice(0, at), filterKey(page), ...keys.slice(at)], more: more.map(pageKey) }));
  };
}

/** What picks the starred tasks, as a page (docs/design/tags.md#星标). */
export const STARRED: Filter = { name: tr("标星", { context: "filter" }), starred: true };

/** The filter kept that picks what the common one `f` does, by whatever name; else `f`, named so that it can be kept. */
export function ownFilter(board: Board, f: Filter): Filter {
  const saved = prefsOf(board).filters ?? [];
  return saved.find((x) => sameFilter(savedFilter(board, x), savedFilter(board, f))) ?? { ...f, name: freeName(saved, f.name) };
}

/** `name`, or beside another of the filters `saved` so named, numbered. */
function freeName(saved: Filter[], name: string, n = 1): string {
  const numbered = n > 1 ? `${name} ${n}` : name;
  return saved.some((x) => x.name === numbered) ? freeName(saved, name, n + 1) : numbered;
}

/** Keeps filter `f` as a page, or one kept by its name already; whether it is. */
export function useAddPage() {
  const saved = usePrefs().filters ?? [];
  const setPrefs = useSetPrefs();
  const place = usePlacePage();
  const { snack } = useFeedback();
  return (f: Filter) => {
    const kept = saved.some((x) => x.name === f.name);
    if (!kept && saved.length >= MAX_FILTERS) {
      snack(tr("最多保存 {{MAX_FILTERS}} 个筛选", { MAX_FILTERS }));
      return false;
    }
    const page = uuidv7();
    if (!setPrefs({ filters: kept ? saved.map((x) => (x.name === f.name ? { ...x, page } : x)) : [...saved, { ...f, page }] })) return false;
    place(page);
    snack(tr("已将“{{name}}”添加到左栏", { name: f.name }));
    return true;
  };
}

/** As the main window opens at `/`, the app's address without more, home, which may be another page than “接下来”. */
export function OpenHome() {
  const [location, navigate] = useLocation();
  const [params] = useSearchParams();
  const { home } = usePages();
  const opened = useRef(location === "/" && !params.toString());
  useLayoutEffect(() => {
    if (opened.current && home !== "/") navigate(home, { replace: true });
    opened.current = false;
  }, [home, navigate]);
  return null;
}

/** Whether the main window at `location` goes home at once: at an address of “接下来” with it off here. What takes an
 * address's parameters waits till it is there, not to send it back. */
export function useGoingHome(location: string): boolean {
  const next = useBuiltIn("next");
  const calendar = useBuiltIn("calendar");
  return !next && keyAt(location, { next, calendar }) === "next" && !inPanel && !beside;
}

/** In place of “接下来” off here: home, with the address's parameters; quick add, to the root's. */
export function NextGone() {
  const [params] = useSearchParams();
  const { home } = usePages();
  const search = params.toString();
  return <Redirect to={params.has("add") ? `${folderUrl(null)}?${search}` : search ? `${home}?${search}` : home} replace />;
}
