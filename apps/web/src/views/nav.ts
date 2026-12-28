// Where the user is. The selected task is `?t=<id>` on top of the page's address, so that the back
// button (Android's too) closes its details.

import { useEffect, useSyncExternalStore } from "react";
import { useLocation, useSearchParams } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";
import type { AiJob } from "../api/types/AiJob";
import type { ChannelKind } from "../api/types/ChannelKind";
import type { FilterPageId } from "../api/types/FilterPageId";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import type { PluginId } from "../api/types/PluginId";
import type { MutationId } from "../api/types/MutationId";
import type { TaskId } from "../api/types/TaskId";
import type { Board } from "../domain/board";
import { keepAdded } from "../added";
import { inCard } from "../api/http";
import { pluginsHere } from "../plugins/on-device";
import { pausedNow } from "../plugins/safety";
import { inWidget, openMain } from "../desktop";
import { scale } from "../zoom";

/** A section of the settings, a page of its own (views/Settings.tsx). */
export type SettingsSection =
  | "account"
  | "local"
  | "log"
  | "lock"
  | "appearance"
  | "pages"
  | "lists"
  | "sounds"
  | "tags"
  | "reminders"
  | "widget"
  | "system"
  | "plugins"
  | "ai"
  | "agent"
  | "server"
  | "about";

export const settingsUrl = (section?: SettingsSection) => (section ? `/settings/${section}` : "/settings");

/** The change log, what was deleted searched for `text` (views/Log.tsx). */
export const deletedUrl = (text: string) => `${settingsUrl("log")}?${new URLSearchParams({ deleted: "", q: text })}`;

/** The page of a way reminders also go out by, under “提醒” (views/Channels.tsx). */
export const channelUrl = (kind: ChannelKind) => `${settingsUrl("reminders")}/${kind}`;

/** A plugin's page, under “插件” (views/PluginSettings.tsx); not ending in the repository's name, which may have a dot
 * (docs/web.md#部署). */
export const pluginUrl = (id: PluginId) => `${settingsUrl("plugins")}/${id}/details`;

/** An installed plugin's own settings, under its page. */
export const pluginSettingsUrl = (id: PluginId) => `${settingsUrl("plugins")}/${id}/settings`;

/** Where plugins are added: no plugin's id. */
export const addPluginUrl = `${settingsUrl("plugins")}/add`;

/** The link that installs a plugin, `?repo=` saying which (docs/ui/settings.md#插件): no plugin's page. */
export const ADD_PLUGIN_LINK = "/plugins/add";

/** The address `page` of a plugin's page, by `item` of it in the sidebar if any (docs/design/plugins/runtime.md#左栏). */
export const byItem = (page: string, item?: string | null) => (item == null ? page : `${page}?item=${encodeURIComponent(item)}`);

/** A plugin's page (views/PluginPages.tsx), opened by `item` of it in the sidebar. */
export const pluginPageUrl = (id: PluginId, page: string, item?: string | null) => byItem(`/plugins/${id}/${page}`, item);

/** What a button of a plugin's card opens (docs/design/plugins/runtime.md#卡片): a page of the plugin's, on an item of its own. */
export interface CardOpens {
  page: string | null;
  item: string | null;
}

/** Where plugin `id` opens, as a tap on one of its cards does: the page a button of it `opens`, else its first page,
 * or its page under “插件” where it has none on this device. */
export function pluginStart(board: Board, id: PluginId, opens?: CardOpens) {
  const pages = pluginsHere(board, pausedNow()).find((p) => p.id === id)?.package!.manifest.pages ?? [];
  const page = pages.find((p) => p.id === opens?.page);
  if (page) return pluginPageUrl(id, page.id, opens?.item);
  return pages.length ? pluginPageUrl(id, pages[0].id) : pluginUrl(id);
}

/** Task `id`'s details in the main window, on the page of the panel's or a widget's at `location`: the
 * calendar for its views. */
export const inMainWindow = (location: string, id: TaskId) => `${location.startsWith("/calendar/") || location === "/agenda" ? "/calendar" : location}?open=${id}`;

/** Whether this window has the room for the details and the day's list: a widget smaller than 300 × 400,
 * as its window is sized, has the main window show them, as Android's widgets do
 * (docs/desktop.md#桌面小组件). */
export const opensHere = () => !inWidget || (sized(visualViewport!.width, 300) && sized(visualViewport!.height, 400));

/** Whether `css` pixels of the page are `size` of the window or more, zoomed, to a hundredth of a pixel:
 * the rest is rounding. */
const sized = (css: number, size: number) => Math.round(css * scale() * 100) >= size * 100;

export function useSelection(): { selected: TaskId | null; select(id: TaskId): void; close(): void } {
  const [params] = useSearchParams();
  const [location, navigate] = useLocation();
  const selected = params.get("t");
  // A plugin's page stays by the item of the sidebar it was opened by.
  const item = params.get("item");
  const page = byItem(location, item);
  return {
    selected,
    select(id) {
      if (!opensHere()) return void openMain(inMainWindow(location, id));
      // The app opens there (views/Card.tsx).
      if (inCard) return navigate(`/?open=${id}`);
      // Opening pushes an entry for back to close; switching to another task replaces it.
      navigate(`${page}${item === null ? "?" : "&"}t=${id}`, selected ? { replace: true, state: history.state } : { state: { sheet: true } });
    },
    close() {
      if (history.state?.sheet) history.back();
      else navigate(page, { replace: true });
    },
  };
}

/** The page a recap's report opens on: the recap, on its days, the report unfolded (docs/ui/recap.md#ai-总结). */
export const reportUrl = (job: Pick<AiJob, "id">) => `/done?${new URLSearchParams({ report: job.id })}`;

/** Keeps `tasks`, added in `change` by `user`, for the page that lists them (views/added.tsx), and gives
 * its address. */
export function addedUrl(user: string, change: MutationId, tasks: TaskId[]) {
  keepAdded(user, change, tasks);
  return `/added/${change}`;
}

/** The change whose added tasks `location` shows, or undefined for another page. */
export const addedAt = (location: string) => location.match(/^\/added\/([^/]+)$/)?.[1];

/** The page of a saved filter, by the page's id (docs/ui/pages.md#筛选页面), and the one `location` is of. */
export const filterUrl = (page: FilterPageId) => `/filters/${page}`;
export const filterAt = (location: string): FilterPageId | undefined => location.match(/^\/filters\/([^/]+)$/)?.[1];

export const folderUrl = (id: string | null) => (id ? `/folders/${id}` : "/folders");

/** The folder whose page is at `location`: `null` for the root's, and for any other page. */
export const folderPageAt = (location: string): FolderId | null => location.match(/^\/folders\/([^/]+)$/)?.[1] ?? null;

/** The search, with `text` in its field: on a phone over the root's list, on a computer in the sidebar. */
export const searchUrl = (text = "") => `/folders?search=${encodeURIComponent(text)}`;

/** Where the calendar's view is kept on this device (views/calendar.tsx). */
export const CALENDAR_VIEW = "nexttodo.calendarView";

/** The calendar on day `date`, in the view it shows, as it takes a link (`?view=&on=`). */
export const calendarOn = (date: string) => `/calendar?view=${localStorage.getItem(CALENDAR_VIEW) ?? "month"}&on=${date}`;

/** The page of a folder's attachments, or the root's (docs/ui/attachments.md#附件页): the root's not under
 * `/folders`, where it would read as a folder's page. */
export const attachmentsUrl = (folder: FolderId | null) => (folder ? `/folders/${folder}/attachments` : "/attachments");

/** The folder whose attachments the page at `location` lists, `null` for the root's; none when it is not
 * such a page. */
export function attachmentsAt(location: string): FolderId | null | undefined {
  const m = location.match(/^(?:\/folders\/([^/]+))?\/attachments$/);
  return m ? (m[1] ?? null) : undefined;
}

/** The history entry's state while it asks the page to show a task, “在文件夹中显示”
 * (docs/ui.md#交互细节): in the entry, so that a page slow to load still gets it and it goes with the
 * page; a new one each time it is asked, the same task again too. */
export function useRevealRequest() {
  const state = useHistoryState<{ reveal?: TaskId } | null>();
  return state?.reveal ? state : null;
}

const shown = () => history.replaceState({ ...history.state, reveal: undefined }, "");

/** The task to show in `folder`'s list or graph, and the call to say it has been. Moved away or
 * deleted meanwhile, on another device say, there is none to show. */
export function useShowing(board: Board, folder: FolderId | null): [Task | null, () => void] {
  const id = useRevealRequest()?.reveal ?? null;
  const t = id === null ? undefined : board.task(id);
  const gone = id !== null && t?.folder_id !== folder;
  useEffect(() => {
    if (gone) shown();
  }, [gone]);
  return [gone ? null : (t ?? null), shown];
}

/** The history entry's state while it asks folder `folder`'s page to edit its description, “添加描述”
 * (docs/ui.md#文件夹的描述): as `useRevealRequest`. */
export function useDescribeRequest(folder: FolderId) {
  const state = useHistoryState<{ describe?: FolderId } | null>();
  return state?.describe === folder ? state : null;
}

export const described = () => history.replaceState({ ...history.state, describe: undefined }, "");

/** Asks folder `folder`'s page to edit its description, going there, or staying when it is the page. */
export function useDescribe() {
  const [location, navigate] = useLocation();
  return (folder: FolderId) => {
    const to = folderUrl(folder);
    if (location === to) history.replaceState({ ...history.state, describe: folder }, "");
    else navigate(to, { state: { describe: folder } });
  };
}

/** How folders show: as a list, a graph, or a plugin's view, by `pluginViewKey`. */
export type FolderView = "list" | "graph" | `${PluginId} ${string}`;

export const pluginViewKey = (plugin: PluginId, view: string): FolderView => `${plugin} ${view}`;

const VIEW_KEY = "nexttodo.folderView";
const viewListeners = new Set<() => void>();

/** Whether folders show as a list or a graph, remembered on this device. */
export function useFolderView(): [FolderView, (v: FolderView) => void] {
  const view = useSyncExternalStore(
    (l) => {
      viewListeners.add(l);
      return () => viewListeners.delete(l);
    },
    () => (localStorage.getItem(VIEW_KEY) as FolderView | null) ?? "list",
  );
  const setView = (v: FolderView) => {
    localStorage.setItem(VIEW_KEY, v);
    for (const l of viewListeners) l();
  };
  return [view, setView];
}
