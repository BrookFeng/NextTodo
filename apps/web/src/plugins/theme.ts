// Plugins' themes on this device (docs/design/plugins.md#主题变量和组件): those of plugins installed, turned on here and
// of an API this NextTodo has, while loading plugins isn't paused. The one picked on this device is kept for
// every page to load in, but those that find loading plugins paused (theme.ts).

import { useEffect } from "react";
import type { FileId } from "../api/types/FileId";
import type { Localized } from "../api/types/Localized";
import type { ThemeFont } from "../api/types/ThemeFont";
import type { Board } from "../domain/board";
import { keep } from "../kept";
import { PLUGIN_THEME, usePluginThemePicked } from "../prefs";
import { type Session, useSession, useView } from "../session";
import { type PluginLook, setThemePictures } from "../theme";
import { setThemeSound } from "../ui/sounds";
import { onDevice } from "./on-device";
import { readPackage } from "./package";
import type { ThemeFontFile } from "./protocol";
import { type Paused, usePaused } from "./safety";

/** A plugin's theme that can be used here, with its name, and its sound and fonts in package `file`. */
export type ThemeHere = { look: PluginLook; name: Localized; file: FileId; sound?: string; fonts: ThemeFont[] };

export function themesHere(board: Board, paused: Paused): ThemeHere[] {
  if (paused) return [];
  return board.snapshot.plugins.flatMap((p) =>
    onDevice(board, p)
      ? (p.package!.manifest.themes ?? []).map((t) => ({
          look: { plugin: p.id, theme: t.id, base: t.base, light: t.light, dark: t.dark, style: t.style, images: t.images },
          name: t.name,
          file: p.package!.file,
          sound: t.sound,
          fonts: t.fonts ?? [],
        }))
      : [],
  );
}

/** The fonts of the plugin's theme this page is in, once read, for its frames to have too. */
let fonts: ThemeFontFile[] = [];
const heard = new Set<() => void>();
export const themeFonts = () => fonts;
export const onThemeFonts = (f: () => void) => (heard.add(f), () => void heard.delete(f));

/** Reads `paths` of package `file`, each once, handing `got` what it has of them once all are read; until what
 * it gives is called. */
function readAll(session: Session, file: FileId, paths: string[], got: (bytes: (Uint8Array<ArrayBuffer> | undefined)[]) => void) {
  const read = new Map<string, Uint8Array<ArrayBuffer> | undefined>();
  const each = [...new Set(paths)];
  const stops = each.map((path) =>
    readPackage(session, file, path, (bytes) => {
      read.set(path, bytes);
      if (read.size === each.length) got(paths.map((p) => read.get(p)));
    }),
  );
  return () => stops.forEach((stop) => stop());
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
  const used = usePaused() ? undefined : here;
  const file = used?.file;
  const sound = used?.sound;
  useEffect(() => {
    if (!file || !sound) return;
    const stop = readPackage(session, file, sound, (bytes) => setThemeSound(bytes ?? null));
    return () => {
      stop();
      setThemeSound(null);
    };
  }, [session, file, sound]);
  const [light, dark] = [used?.look.images?.light, used?.look.images?.dark];
  useEffect(() => {
    if (!file || !light || !dark) return;
    const stop = readAll(session, file, [light, dark], ([l, d]) => {
      const picture = (bytes: Uint8Array<ArrayBuffer> | undefined) => {
        if (!bytes) return;
        const blob = new Blob([bytes]);
        return { blob, url: URL.createObjectURL(blob) };
      };
      const shown = picture(l);
      setThemePictures({ light: shown, dark: light === dark ? shown : picture(d) });
    });
    return () => {
      stop();
      setThemePictures(undefined);
    };
  }, [session, file, light, dark]);
  const faces = used?.fonts.length ? JSON.stringify(used.fonts) : null;
  useEffect(() => {
    if (!file || !faces) return;
    const wanted = JSON.parse(faces) as ThemeFont[];
    let added: FontFace[] = [];
    const stop = readAll(
      session,
      file,
      wanted.map((f) => f.file),
      (read) => {
        fonts = wanted.flatMap((f, i) => (read[i] ? [{ family: f.family, weight: String(f.weight ?? 400), style: f.style ?? "normal", bytes: read[i] }] : []));
        added = fonts.map((f) => new FontFace(f.family, f.bytes, { weight: f.weight, style: f.style }));
        for (const f of added) document.fonts.add(f);
        for (const f of heard) f();
      },
    );
    return () => {
      stop();
      for (const f of added) document.fonts.delete(f);
      fonts = [];
      for (const f of heard) f();
    };
  }, [session, file, faces]);
  return null;
}
