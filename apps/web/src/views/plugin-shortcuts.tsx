// The plugins' shortcuts (docs/ui/plugins.md#快捷入口): each a small window of the plugin's for one thing, opened without NextTodo,
// from the menu of the app's icon on a phone, over the app in use on Android; from the tray's on a computer, in its panel; and from a
// button of the plugin's cards.

import { useEffect, useEffectEvent, useState } from "react";
import type { Page } from "../api/types/Page";
import type { Plugin } from "../api/types/Plugin";
import { ApiError, app, inCard } from "../api/http";
import { invoke, NextTodo } from "../native";
import { tr } from "../i18n";
import { usePluginsHere } from "../plugins/here";
import { packageFiles } from "../plugins/package";
import { type ShortcutOf, inMenu, shortcutKey, shortcutsHere } from "../plugins/shortcuts";
import { type Levels, PluginBlock, levelNames } from "../plugins/shown";
import { useConnection, useSession } from "../session";
import { forUser, Modal, useFeedback } from "../ui/feedback";
import { useKeptPanels } from "./PluginPanels";
import { said } from "./plugin-switches";

/** The plugin on this device `of` is of, and it; none once turned off, removed, or without it. */
export function useShortcut(of: ShortcutOf): { plugin: Plugin; shortcut: Page } | null {
  const plugin = usePluginsHere().find((p) => p.id === of.plugin);
  const shortcut = plugin?.package!.manifest.shortcuts?.find((s) => s.id === of.shortcut);
  return plugin && shortcut ? { plugin, shortcut } : null;
}

/** Shortcut `of`'s window, titled as it is, or as the level of its it is at; asked for where there is none, it says so. */
export function PluginShortcut({ of, onClose }: { of: ShortcutOf; onClose(): void }) {
  const [levels, setLevels] = useState<Levels | null>(null);
  const found = useShortcut(of);
  const { snack } = useFeedback();
  const gone = useEffectEvent(() => {
    const text = tr("该快捷入口已不可用，插件可能已停用");
    // To be read once the card has closed.
    if (inCard) void NextTodo.toast({ text });
    else snack(text);
    onClose();
  });
  useEffect(() => {
    if (!found) gone();
  }, [found]);
  if (!found) return null;
  const { plugin, shortcut } = found;
  return (
    <Modal title={levelNames(said(shortcut.title), levels).at(-1)!} onClose={onClose} onBack={levels ? () => levels.back() : undefined}>
      <PluginBlock plugin={plugin} at={{ place: "shortcut", id: shortcut.id }} on={{ item: of.item }} onClose={onClose} fit onLevels={setLevels} />
    </Modal>
  );
}

/** How many pixels across a shortcut's icon is drawn: launchers show it smaller. */
const ICON = 192;

/** The shape of SVG `icon`, as a PNG in base64, for Android to colour on a launcher icon's tile; none of one no browser draws. */
async function shape(icon: Uint8Array<ArrayBuffer>): Promise<string | undefined> {
  const url = URL.createObjectURL(new Blob([icon], { type: "image/svg+xml" }));
  const image = new Image();
  image.src = url;
  const drawn = await image.decode().then(
    () => true,
    () => false,
  );
  URL.revokeObjectURL(url);
  if (!drawn) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ICON;
  const { naturalWidth: wide, naturalHeight: high } = image;
  const by = ICON / Math.max(wide, high);
  canvas.getContext("2d")!.drawImage(image, (ICON - wide * by) / 2, (ICON - high * by) / 2, wide * by, high * by);
  return canvas.toDataURL("image/png").split(",")[1];
}

/** How long the menu waits for the icon of a package that isn't on this device yet: from then on the app's own stands in for it
 * until it comes, what else changed not held up. */
const SOON_MS = 2000;

/** Nothing, where the server was not reached. */
function unreached(e: unknown): undefined {
  if (!(e instanceof ApiError)) throw e;
}

/** Keeps the system's menu with the shortcuts of the plugins on this device, but those turned off, in the order they were installed: empty
 * once this goes, signed out. */
export function ShortcutMenu() {
  const { files } = useSession();
  const { snack } = useFeedback();
  const [{ hidden }] = useKeptPanels();
  const online = useConnection() === "online";
  const listed = usePluginsHere().flatMap((plugin) =>
    shortcutsHere(plugin)
      .filter((s) => !hidden.includes(shortcutKey(plugin, s.id)))
      .map((s) => {
        const [title, name] = [said(s.title), said(plugin.package!.manifest.name)];
        return { plugin: plugin.id, id: s.id, title, ...(name !== title && { of: name }), file: plugin.package!.file, icon: s.icon };
      }),
  );
  const list = JSON.stringify(listed);
  useEffect(() => {
    if (!inMenu) return;
    let turn = 0;
    const put = async () => {
      const mine = ++turn;
      const late: Promise<unknown>[] = [];
      const shortcuts = await Promise.all(
        (JSON.parse(list) as typeof listed).map(async ({ file, icon, ...s }) => {
          // The others' menus take none of an app's own making.
          if (app !== "android") return s;
          const drawn = packageFiles(files, file).then((f) => shape(f.get(icon)!), unreached);
          const shown = await Promise.race([drawn, new Promise<null>((r) => setTimeout(r, SOON_MS, null))]);
          if (shown === null) late.push(drawn);
          return { ...s, icon: shown ?? undefined };
        }),
      );
      if (mine !== turn) return;
      if (app === "desktop") await invoke<void>("set_plugin_shortcuts", { shortcuts });
      else await NextTodo.setShortcuts({ shortcuts: JSON.stringify(shortcuts) });
      for (const drawn of late) drawn.then(() => (mine === turn ? put() : undefined)).catch(failed);
    };
    const failed = (e: unknown) => turn > 0 && snack(forUser(tr("更新快捷入口"), e));
    put().catch(failed);
    return () => void (turn = -Infinity);
  }, [list, online, files, snack]);
  useEffect(
    () => () => {
      if (app === "desktop") void invoke<void>("set_plugin_shortcuts", { shortcuts: [] });
      else if (inMenu) void NextTodo.setShortcuts({ shortcuts: "[]" });
    },
    [],
  );
  return null;
}
