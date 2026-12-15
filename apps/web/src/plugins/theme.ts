// Plugins' themes on this device (docs/design/plugins.md#主题变量和组件): those of plugins installed, turned on here and
// of an API this NextTodo has, while loading plugins isn't paused. The one picked on this device is kept for
// every page to load in, but those that find loading plugins paused (theme.ts).

import { useEffect } from "react";
import type { FileId } from "../api/types/FileId";
import type { Localized } from "../api/types/Localized";
import type { Board } from "../domain/board";
import { keep } from "../kept";
import { PLUGIN_THEME, usePluginThemePicked } from "../prefs";
import { useSession, useView } from "../session";
import type { PluginLook } from "../theme";
import { setThemeSound } from "../ui/sounds";
import { onDevice } from "./on-device";
import { readPackage } from "./package";
import { type Paused, usePaused } from "./safety";

/** A plugin's theme that can be used here, with its name, and its sound in package `file`. */
export type ThemeHere = { look: PluginLook; name: Localized; sound?: { file: FileId; path: string } };

export function themesHere(board: Board, paused: Paused): ThemeHere[] {
  if (paused) return [];
  return board.snapshot.plugins.flatMap((p) =>
    onDevice(board, p)
      ? (p.package!.manifest.themes ?? []).map((t) => ({
          look: { plugin: p.id, theme: t.id, base: t.base, light: t.light, dark: t.dark },
          name: t.name,
          sound: t.sound === undefined ? undefined : { file: p.package!.file, path: t.sound },
        }))
      : [],
  );
}

/** Keeps the theme picked where it can be used here; none where it can't, for the base picked with it. Has its
 * sound read for this page while loading plugins isn't paused here. */
export function KeptPluginTheme() {
  const { board } = useView();
  const session = useSession();
  const picked = usePluginThemePicked();
  const here = picked && themesHere(board, null).find(({ look: l }) => l.plugin === picked.plugin && l.theme === picked.theme);
  const kept = here ? JSON.stringify(here.look) : null;
  useEffect(() => keep(PLUGIN_THEME, kept), [kept]);
  const sound = usePaused() ? undefined : here?.sound;
  const file = sound?.file;
  const path = sound?.path;
  useEffect(() => {
    if (!file || !path) return;
    const stop = readPackage(session, file, path, (bytes) => setThemeSound(bytes ?? null));
    return () => {
      stop();
      setThemeSound(null);
    };
  }, [session, file, path]);
  return null;
}
