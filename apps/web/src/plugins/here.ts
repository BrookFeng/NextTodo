// The community's plugins that run on this device (docs/design/plugins.md#启用和设备): installed, turned on
// here, asking for a version of the API this NextTodo has; none while loading them is paused.

import { app, desktopOs, inCard, phoneApp } from "../api/http";
import { inPanel, inReminderCard, inWidget } from "../desktop";
import type { FolderId } from "../api/types/FolderId";
import type { Page } from "../api/types/Page";
import type { PanelAt } from "../api/types/PanelAt";
import type { Board } from "../domain/board";
import { reach } from "../domain/plugins";
import type { Plugin } from "../api/types/Plugin";
import { useView } from "../session";
import { useInSight } from "../ui/hooks";
import { pluginPageUrl, pluginUrl } from "../views/nav";
import { said } from "../views/plugin-switches";
import { type Tap, kept, onNotices, tap } from "./notices";
import { onDevice, pluginsHere } from "./on-device";
import { onPaused, pausedHere, usePaused } from "./safety";

/** Whether plugins run in this window: not in the desktop app's menu bar panel, widget and reminder card, nor in
 * Android's quick add card (docs/design/plugins.md#不做); in the menu bar panel, their panels there alone. */
const runsPlugins = !inPanel && !inReminderCard && !inCard;
const inTray = inPanel && !inWidget;

/** The plugins for this device, as `pluginsHere`. */
export const usePluginsHere = () => pluginsHere(useView().board, usePaused());

/** Those running in this window. */
export function useRunning(): Plugin[] {
  const here = usePluginsHere();
  return runsPlugins ? here : [];
}

/** Those whose panels at `at` run in this window: those in the menu bar panel there alone, while it shows. */
export function usePanelPlugins(at: PanelAt): Plugin[] {
  const here = usePluginsHere();
  const seen = useInSight();
  if (at === "tray") return inTray && seen ? here : [];
  return runsPlugins ? here : [];
}

/** A plugin's page, with its plugin. */
export interface PluginPageOf {
  plugin: Plugin;
  page: Page;
}

/** The views of folder `folder` the plugins running here add: none at the root, nor by a plugin whose scope leaves it
 * out. */
export function usePluginViews(folder: FolderId | null): PluginPageOf[] {
  const running = useRunning();
  const { all } = useView();
  if (folder === null) return [];
  return running.filter((p) => reach(all, p)(folder)).flatMap((plugin) => (plugin.package!.manifest.views ?? []).map((page) => ({ plugin, page })));
}

/** The pages of the plugins running here. */
export function usePluginPages(): PluginPageOf[] {
  return useRunning().flatMap((plugin) => (plugin.package!.manifest.pages ?? []).map((page) => ({ plugin, page })));
}

/** What plugins can do on this device, `nt.context.can` (docs/design/plugins.md#这台设备). */
export const can = {
  notify: phoneApp || app === "desktop",
  // Desktop notifications have their 打开 alone; HarmonyOS's are the calendar's.
  notifyActions: app === "android" || app === "ios",
  // Android's WebView never lets a page read it, its native part does; ArkWeb's and WebKitGTK's ask nobody, nor do
  // the apps.
  paste: app === "android" || (app !== "harmony" && !(app === "desktop" && desktopOs === "Linux") && "clipboard" in navigator && "readText" in navigator.clipboard),
  // Android's WebView and ArkWeb have no Web Share: their native parts.
  share: app === "android" || app === "harmony" || "share" in navigator,
  // WebKit has none: iOS's native part; ArkWeb's is not known to work. A computer has nothing to vibrate.
  vibrate: app === "ios" || app === "harmony" || (app !== "desktop" && "vibrate" in navigator),
  keepAwake: "wakeLock" in navigator,
};

/** A plugin's notification as the apps hand it to the device: `key`, which it is; `made`, when it was scheduled, for
 * the app to tell one scheduled for now from one handed over before; `from`, the plugin's name, none where the content
 * is hidden, it being the title then; `open`, the address tapping it opens; `actions`, its buttons, each opening its
 * own, none where the content is hidden or the device shows none. */
export interface DeviceNotice {
  key: string;
  at: number;
  made: number;
  title: string;
  body: string;
  from?: string;
  open: string;
  actions?: { title: string; open: string }[];
}

/** The tap on a plugin's notification that the address a `DeviceNotice` opens has in `params`; none for another. */
export function noticeTap(params: URLSearchParams): Tap | null {
  const [id, plugin, made] = ["notification", "plugin", "made"].map((k) => params.get(k));
  return id === null || plugin === null || made === null ? null : { plugin, id, made: Number(made), action: params.get("action") };
}

/** Keeps tap `t` for its plugin's background, where it is on this device and has one (docs/design/plugins.md#运行). */
export function keepTap(board: Board, user: string, t: Tap) {
  const p = board.snapshot.plugins.find((p) => p.id === t.plugin);
  if (p && onDevice(board, p) && p.package!.manifest.background) tap(user, t);
}

/** The plugins' notifications for the app to show (docs/design/plugins.md#运行): of plugins for this device, as
 * their data still is, while loading them isn't paused; `hidden`, saying only whose they are. */
export function deviceNotices(board: Board, user: string, hidden: boolean): DeviceNotice[] {
  if (pausedHere()) return [];
  return kept(user, Date.now()).flatMap((n) => {
    const p = board.snapshot.plugins.find((p) => p.id === n.plugin);
    if (!p || !onDevice(board, p) || p.package!.generation !== n.generation || !p.package!.manifest.permissions?.includes("notify")) return [];
    const m = p.package!.manifest;
    const page = m.pages?.[0];
    // Which it is, for the tap to go to its background (`noticeTap`).
    const tapped = (action?: string) =>
      `nexttodo://page${page ? pluginPageUrl(p.id, page.id) : pluginUrl(p.id)}?${new URLSearchParams({ notification: n.id, plugin: p.id, made: String(n.made), ...(action !== undefined && { action }) })}`;
    const actions = !hidden && can.notifyActions && n.actions?.length ? { actions: n.actions.map((a) => ({ title: a.title, open: tapped(a.action) })) } : {};
    return [{ key: `${p.id} ${n.id}`, at: n.at, made: n.made, ...(hidden ? { title: said(m.name), body: "" } : { title: n.title, body: n.body, from: said(m.name) }), open: tapped(), ...actions }];
  });
}

/** Calls `f` as what `deviceNotices` gives may change but with the board: the user's notifications, or loading
 * plugins paused; returns how to stop. */
export function onDeviceNotices(user: string, f: () => void) {
  const unnoticed = onNotices(user, f);
  const unpaused = onPaused(f);
  return () => {
    unnoticed();
    unpaused();
  };
}
