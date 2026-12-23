// The app's pages (docs/ui/pages.md): its own, “接下来”, 日历, 文件夹 and 设置, the plugins' pages here and those of the
// filters kept, in the two parts this device keeps for each user (page-order.ts).

import { CalendarOff, CalendarRange, Inbox, Star, Sunrise } from "lucide-react";
import { useCallback, useLayoutEffect, useRef } from "react";
import { Redirect, useLocation, useSearchParams } from "wouter";
import { inCard } from "../api/http";
import type { FilterPageId } from "../api/types/FilterPageId";
import { inPanel } from "../desktop";
import { type PluginPageOf, usePluginPages } from "../plugins/here";
import { tr } from "../i18n";
import { keep, useKept } from "../kept";
import { type PagedFilter, pagedFilters } from "../next-filter";
import { useBuiltIn, usePrefs, useView } from "../session";
import { useWide } from "../ui/hooks";
import { CalendarDays, CircleCheck, Folder, Icon, ListFilter, Settings, Tag, Today } from "../ui/icons";
import { filterAt, filterUrl, folderUrl, pluginPageUrl, settingsUrl } from "./nav";
import { type Kept, MORE, OWN, type Own, PAGES, arranged, arrangedAs, filterKey, keyAt } from "./page-order";
import { PluginIcon, keyOf, named } from "./PluginPages";

/** A page here: NextTodo's own, a plugin's, or a filter's. */
export type Page = Own | PluginPageOf | PagedFilter;

/** In the first part: a page, or on a computer the group 更多. */
export type Entry = Page | typeof MORE;

const ICONS: Record<Own, typeof Folder> = { next: CircleCheck, calendar: CalendarDays, folders: Folder, settings: Settings };
const DUE_ICONS = { today: Today, tomorrow: Sunrise, week: CalendarRange, none: CalendarOff };

export const isPlugins = (p: Entry): p is PluginPageOf => typeof p !== "string" && "plugin" in p;

export const pageKey = (e: Entry): string => (typeof e === "string" ? e : isPlugins(e) ? keyOf(e) : filterKey(e.page));

export function pageUrl(p: Page): string {
  if (typeof p !== "string") return isPlugins(p) ? pluginPageUrl(p.plugin.id, p.page.id) : filterUrl(p.page);
  return p === "next" ? "/" : p === "calendar" ? "/calendar" : p === "folders" ? folderUrl(null) : settingsUrl();
}

export function pageTitle(p: Page): string {
  if (typeof p !== "string") return isPlugins(p) ? named(p).title : p.name;
  return p === "next" ? tr("接下来") : p === "calendar" ? tr("日历") : p === "folders" ? tr("文件夹") : tr("设置");
}

/** A filter's icon, by the first of what it picks by that has one (docs/ui/pages.md#图标). */
function filterIcon({ due, folders, direct, starred, tags }: PagedFilter) {
  if (due) return DUE_ICONS[due];
  if (direct && (!folders?.length || (folders.length === 1 && folders[0] === null))) return Inbox;
  return starred ? Star : tags?.length ? Tag : ListFilter;
}

export function PageIcon({ p, size }: { p: Page; size: number }) {
  if (typeof p === "string") return <Icon of={ICONS[p]} size={size} />;
  return isPlugins(p) ? <PluginIcon k={p.plugin.package!} path={p.page.icon} size={size} /> : <Icon of={filterIcon(p)} size={size} />;
}

const read = (kept: string | null): Kept => ({ order: [], hidden: [], ...(kept && JSON.parse(kept)) });

function useKeptPages(): [Kept, (change: Partial<Kept>) => void] {
  const { board } = useView();
  const key = PAGES + board.me;
  // Onto what is kept as it is changed: another window may have changed something else just before.
  const change = useCallback((change: Partial<Kept>) => keep(key, JSON.stringify({ ...read(localStorage.getItem(key)), ...change })), [key]);
  return [read(useKept(key)[0]), change];
}

/** The pages here as this device arranges them, with those turned off or hidden, as the settings list them; and those
 * `shown`, on the tab bar and in the sidebar, 更多 only with any shown in it. `home`, the address of the first shown but
 * 设置, the tab bar's before the others; 文件夹 without any. */
export function usePages() {
  const wide = useWide();
  const plugins = usePluginPages();
  const filters = pagedFilters(usePrefs().filters);
  const [kept, change] = useKeptPages();
  const next = useBuiltIn("next");
  const calendar = useBuiltIn("calendar");
  // The sidebar has 设置 at its foot, whatever the order.
  const pages = new Map(([...OWN.filter((o) => !wide || o !== "settings"), ...plugins, ...filters] as Page[]).map((p) => [pageKey(p), p]));
  const here = [...pages.keys()];
  const { bar, more } = arranged(kept, here, wide);
  const on = (k: string) => (k === "next" ? next : k === "calendar" ? calendar : true);
  const shows = (k: string) => on(k) && !kept.hidden.includes(k);
  const page = (k: string) => pages.get(k)!;
  const shownMore = more.filter(shows);
  const shownBar = bar.filter((k) => (k === MORE ? shownMore.length > 0 : shows(k)));
  const all = wide ? shownBar.flatMap((k) => (k === MORE ? shownMore : [k])) : [...shownBar, ...shownMore];
  const entry = (k: string): Entry => (k === MORE ? MORE : page(k));
  return {
    kept,
    change,
    here,
    bar: bar.map(entry),
    more: more.map(page),
    shown: { bar: shownBar.map(entry), more: shownMore.map(page) },
    home: pageUrl(page(all.find((k) => k !== "settings") ?? "folders")),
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
  return !next && keyAt(location, { next, calendar }) === "next" && !inPanel && !inCard;
}

/** In place of “接下来” off here: home, with the address's parameters; quick add, to the root's. */
export function NextGone() {
  const [params] = useSearchParams();
  const { home } = usePages();
  const search = params.toString();
  return <Redirect to={params.has("add") ? `${folderUrl(null)}?${search}` : search ? `${home}?${search}` : home} replace />;
}
