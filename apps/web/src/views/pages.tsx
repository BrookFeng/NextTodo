// The app's pages (docs/ui/settings.md#页面): its own, “接下来”, 日历, 文件夹 and 设置, and the plugins' pages here, in the
// two parts this device keeps for each user: the tab bar's, the 更多 item among them, which the sidebar lists on top too;
// and the others, in 更多.

import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { Redirect, useLocation, useSearchParams } from "wouter";
import { inCard } from "../api/http";
import { inPanel } from "../desktop";
import { type PluginPageOf, usePluginPages } from "../plugins/here";
import { tr } from "../i18n";
import { keep, useKept } from "../kept";
import { useBuiltIn, useView } from "../session";
import { Switch } from "../ui/controls";
import { Fold, FoldTitle } from "../ui/fold";
import { useWide } from "../ui/hooks";
import { CalendarDays, CircleCheck, Ellipsis, Folder, Icon, Settings } from "../ui/icons";
import { setGroupClosed, useClosedGroups } from "./closed-groups";
import { moved, nearest, rearranged, useRowDrag } from "./drag";
import { folderUrl, pluginPageUrl, settingsUrl } from "./nav";
import { DEFAULT_BAR, type Kept, MORE, OWN, type Own, arranged, keyAt, placesOf } from "./page-order";
import { PluginIcon, keyOf, named } from "./PluginPages";
import { useTurn } from "./plugin-switches";

/** A page here: NextTodo's own, or a plugin's. */
export type Page = Own | PluginPageOf;

/** On the tab bar: a page, or the 更多 item. */
export type Entry = Page | typeof MORE;

const ICONS: Record<Own, typeof Folder> = { next: CircleCheck, calendar: CalendarDays, folders: Folder, settings: Settings };

export const pageKey = (e: Entry): string => (typeof e === "string" ? e : keyOf(e));

export function pageUrl(p: Page): string {
  if (typeof p !== "string") return pluginPageUrl(p.plugin.id, p.page.id);
  return p === "next" ? "/" : p === "calendar" ? "/calendar" : p === "folders" ? folderUrl(null) : settingsUrl();
}

export function pageTitle(p: Page): string {
  if (typeof p !== "string") return named(p).title;
  return p === "next" ? tr("接下来") : p === "calendar" ? tr("日历") : p === "folders" ? tr("文件夹") : tr("设置");
}

export function PageIcon({ p, size }: { p: Page; size: number }) {
  return typeof p === "string" ? <Icon of={ICONS[p]} size={size} /> : <PluginIcon k={p.plugin.package!} path={p.page.icon} size={size} />;
}

// Named when the plugins' pages were all it kept.
const PREFIX = "nexttodo.pluginPages:";

const read = (kept: string | null): Kept => ({ order: [], hidden: [], last: null, ...(kept && JSON.parse(kept)) });

function useKeptPages(): [Kept, (change: Partial<Kept>) => void] {
  const { board } = useView();
  const key = PREFIX + board.me;
  // Onto what is kept as it is changed: another window may have changed something else just before.
  const change = useCallback((change: Partial<Kept>) => keep(key, JSON.stringify({ ...read(localStorage.getItem(key)), ...change })), [key]);
  return [read(useKept(key)[0]), change];
}

/** The pages here as this device arranges them, with those turned off or hidden, as the settings list them; and as the
 * tab bar, the sidebar and the 更多 grid show them, without those, nor the 更多 item with nothing shown in it. `opened`
 * is the page at `location` when in 更多, hidden or not, but not a built-in's turned off here, whose address goes
 * elsewhere; `tab`, the page the 更多 item shows: that one, else the one opened last there, else its only one shown.
 * `home`, the address of the first shown on the tab bar but 设置, the 更多 item's page for it; 文件夹 without any. */
export function usePages(location: string) {
  const plugins = usePluginPages();
  const [kept, change] = useKeptPages();
  const next = useBuiltIn("next");
  const calendar = useBuiltIn("calendar");
  const pages = new Map<string, Page>([...OWN.map((o) => [o, o] as const), ...plugins.map((p) => [keyOf(p), p] as const)]);
  const here = [...pages.keys()];
  const { bar, more } = arranged(kept, here);
  const on = (k: string) => (k === "next" ? next : k === "calendar" ? calendar : true);
  const shows = (k: string) => on(k) && !kept.hidden.includes(k);
  const page = (k: string) => pages.get(k)!;
  const shownMore = more.filter(shows);
  const at = keyAt(location, { next, calendar });
  const opened = more.includes(at) && on(at) ? at : null;
  const last = kept.last !== null && more.includes(kept.last) && shows(kept.last) ? kept.last : null;
  const current = opened ?? last ?? (shownMore.length === 1 ? shownMore[0] : null);
  const tab = current === null ? null : page(current);
  const shownBar: Entry[] = bar.filter((k) => (k === MORE ? shownMore.length > 0 : shows(k))).map((k) => (k === MORE ? MORE : page(k)));
  const first = shownBar.map((e) => (e === MORE ? tab : e)).find((p) => p !== null && p !== "settings");
  return {
    kept,
    change,
    here,
    bar: bar.map((k): Entry => (k === MORE ? MORE : page(k))),
    more: more.map(page),
    shown: { bar: shownBar, more: shownMore.map(page) },
    opened,
    tab,
    home: pageUrl(first ?? "folders"),
    /** Puts the pages in 更多 shown, by key, in the order `now`, in the places they had: those hidden keep theirs. */
    arrange: (now: string[]) => change({ order: rearranged(kept.order, more, now) }),
  };
}

/** As the main window opens at `/`, the app's address without more, home, which may be another page than “接下来”. */
export function OpenHome() {
  const [location, navigate] = useLocation();
  const [params] = useSearchParams();
  const { home } = usePages(location);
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
  const { home } = usePages("/");
  const search = params.toString();
  return <Redirect to={params.has("add") ? `${folderUrl(null)}?${search}` : search ? `${home}?${search}` : home} replace />;
}

/** Keeps the page at `location`, when in 更多, as the one opened there last, which its item shows: as this window opens
 * it, not again as another window keeps its own. */
export function useKeepLast(location: string) {
  const { opened, change } = usePages(location);
  useEffect(() => {
    if (opened) change({ last: opened });
  }, [opened, change]);
}

/** “页面” in the plugins' settings: the pages, in which part, in what order, which are shown. */
export function PageSettings() {
  const { board } = useView();
  const wide = useWide();
  const { bar, more } = usePages("");
  const open = !useClosedGroups(board.me).has("plugins-pages");
  const count = bar.length - 1 + more.length;
  return (
    <>
      <FoldTitle label={tr("页面", { context: "group" })} open={open} count={tr("{{count}} 个", { count, context: "pages" })} onToggle={() => setGroupClosed(board.me, "plugins-pages", open)} />
      <Fold open={open}>
        <PageRows />
        <p className="group-note">{wide ? tr("长按拖动可调整顺序，左栏最多 5 项。仅对这台设备生效") : tr("长按拖动可调整顺序，底部栏最多 5 项。仅对这台设备生效")}</p>
      </Fold>
    </>
  );
}

function PageRows() {
  const wide = useWide();
  const { bar, more, kept, change, here } = usePages("");
  const [next, calendar] = [useBuiltIn("next"), useBuiltIn("calendar")];
  const [turnNext, turnCalendar] = [useTurn("next"), useTurn("calendar")];
  const list = useRef<HTMLDivElement>(null);
  const barKeys = bar.map(pageKey);
  const moreKeys = more.map(pageKey);
  // The headings are the rows without keys.
  const rows = [null, ...barKeys, null, ...moreKeys];
  const placesFor = (from: number) => placesOf(barKeys, moreKeys.length, from).map((at) => ({ at, rows: () => moved(rows.length, from, at) }));
  // Those not here keep their parts, after the others.
  const absent = (keys: string[]) => keys.filter((k) => k !== MORE && !here.includes(k));
  useRowDrag(list, ".row", {
    places: placesFor,
    drop(from, to) {
      const places = placesFor(from);
      if (to < places[0].at || to > places.at(-1)!.at) return;
      const now = moved(rows.length, from, nearest(places, to).at).map((i) => rows[i]);
      const heading = now.indexOf(null, 1);
      change({ bar: [...(now.slice(1, heading) as string[]), ...absent(kept.bar ?? DEFAULT_BAR)], order: [...(now.slice(heading + 1) as string[]), ...absent(kept.order)] });
    },
    canInto: () => false,
    into() {},
  });
  // Hidden, it is no longer what 更多 shows either.
  const show = (key: string, on: boolean) => change(on ? { hidden: kept.hidden.filter((k) => k !== key) } : { hidden: [...kept.hidden, key], last: kept.last === key ? null : kept.last });
  const row = (e: Entry) => {
    if (e === MORE) return <Plain key={MORE} icon={<Icon of={Ellipsis} size={20} />} label={tr("更多")} />;
    const icon = <PageIcon p={e} size={20} />;
    if (e === "next") return <Switch key={e} icon={icon} label={pageTitle(e)} on={next} onChange={turnNext} />;
    if (e === "calendar") return <Switch key={e} icon={icon} label={pageTitle(e)} on={calendar} onChange={turnCalendar} />;
    if (typeof e === "string") return <Plain key={e} icon={icon} label={pageTitle(e)} />;
    const { title, name } = named(e);
    const key = keyOf(e);
    return <Switch key={key} icon={icon} label={title} sub={name === title ? undefined : name} on={!kept.hidden.includes(key)} onChange={(on) => show(key, on)} />;
  };
  return (
    <div className="group settings reorderable" ref={list}>
      <div className="row part" data-fixed="">
        {wide ? tr("左栏") : tr("底部栏")}
      </div>
      {bar.map(row)}
      <div className="row part" data-fixed="">
        {tr("更多")}
      </div>
      {more.map(row)}
    </div>
  );
}

/** A row without a switch: a page that is always there. */
function Plain({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="row">
      <div className="row-inner">
        {icon}
        <span className="folder-main">
          <span>{label}</span>
        </span>
      </div>
    </div>
  );
}
