// The plugins' shortcuts (docs/design/plugins/runtime.md#快捷入口): what tells one, its address, and which are in the system's menu here.
// Their windows and the menu itself are in views/plugin-shortcuts.tsx.

import { app, desktopOs } from "../api/http";
import type { Page } from "../api/types/Page";
import type { Plugin } from "../api/types/Plugin";
import type { PluginId } from "../api/types/PluginId";
import { tr } from "../i18n";

/** A shortcut: which of which plugin's, opened on `item`, an item of its own, by a button of a card or a page. */
export interface ShortcutOf {
  plugin: PluginId;
  shortcut: string;
  item?: string;
}

/** The address of shortcut `of`'s window over the page at `path`; and the one an address asks for. */
export const shortcutUrl = (path: string, { plugin, shortcut, item }: ShortcutOf) => `${path}?${new URLSearchParams({ plugin, shortcut, ...(item !== undefined && { item }) })}`;
export function shortcutAsked(params: URLSearchParams): ShortcutOf | null {
  const [plugin, shortcut, item] = [params.get("plugin"), params.get("shortcut"), params.get("item")];
  return plugin && shortcut ? { plugin, shortcut, ...(item !== null && { item }) } : null;
}

/** Whether the system has a menu the shortcuts go in: the launchers' on Android and iOS, a computer's tray's; HarmonyOS lets an app
 * add none itself. */
export const inMenu = app === "android" || app === "ios" || app === "desktop";

/** Plugin `plugin`'s shortcuts that go in this device's menu. */
export const shortcutsHere = (plugin: Plugin): Page[] => (inMenu ? (plugin.package!.manifest.shortcuts ?? []) : []);

/** How shortcut `id` of `plugin` is kept among the panels turned off here: no panel's id has a colon. */
export const shortcutKey = (plugin: Plugin, id: string) => `${plugin.id} shortcut:${id}`;

/** Where a shortcut called `name` goes, as its switch says. */
export const shortcutLabel = (name: string) =>
  app !== "desktop" ? tr("在长按图标的菜单中显示“{{name}}”", { name }) : desktopOs === "macOS" ? tr("在菜单栏图标的菜单中显示“{{name}}”", { name }) : tr("在托盘图标的菜单中显示“{{name}}”", { name });
