// Plugins' themes on this device (docs/design/plugins.md#主题变量和组件): those of plugins installed, turned on here and
// of an API this NextTodo has, while loading plugins isn't paused. The one picked on this device is kept for
// every page to load in, but those that find loading plugins paused (theme.ts). In developer mode, the plugin a
// dev server serves has its themes as the server read them from there, shown on this page alone.

import { useEffect } from "react";
import type { FileId } from "../api/types/FileId";
import type { Localized } from "../api/types/Localized";
import type { ThemeFont } from "../api/types/ThemeFont";
import type { Board } from "../domain/board";
import { keep } from "../kept";
import { PLUGIN_THEME, usePluginThemePicked } from "../prefs";
import { type Session, useSession, useView } from "../session";
import { type PluginLook, setDevLook, setThemePictures } from "../theme";
import { setThemeSound } from "../ui/sounds";
import { type Dev, type DevBuild, devFile, serves } from "./dev";
import { onDevice } from "./on-device";
import { readPackage } from "./package";
import type { ThemeFontFile } from "./protocol";
import { type Paused, usePaused } from "./safety";

/** Where a theme's files are: in its package, or on the dev server it was read from. */
export type From = FileId | DevBuild;

/** A plugin's theme that can be used here, with its name, and its sound and fonts among the files `from` has. */
export type ThemeHere = { look: PluginLook; name: Localized; from: From; sound?: string; fonts: ThemeFont[] };

/** Those that can be used here; in developer mode (`dev`), of the plugin the dev server serves, its themes as the
 * dev server has them in place of those of the same IDs installed, and those it adds. */
export function themesHere(board: Board, paused: Paused, dev?: Dev): ThemeHere[] {
  if (paused) return [];
  return board.snapshot.plugins.flatMap((p) => {
    if (!onDevice(board, p)) return [];
    const installed = (p.package!.manifest.themes ?? []).map((t) => [t, p.package!.file] as const);
    const build = serves(dev, p) && dev.themes && "themes" in dev.themes ? dev.themes : undefined;
    const served = build ? build.themes.map((t) => [t, build] as const) : [];
    const added = served.filter(([t]) => !installed.some(([i]) => i.id === t.id));
    return [...installed.map((i) => served.find(([t]) => t.id === i[0].id) ?? i), ...added].map(([t, from]) => ({
      look: { plugin: p.id, theme: t.id, base: t.base, light: t.light, dark: t.dark, style: t.style, images: t.images, folders: t.folders },
      name: t.name,
      from,
      sound: t.sound,
      fonts: t.fonts ?? [],
    }));
  });
}

/** The fonts of the plugin's theme this page is in, once read, for its frames to have too. */
let fonts: ThemeFontFile[] = [];
const heard = new Set<() => void>();
export const themeFonts = () => fonts;
export const onThemeFonts = (f: () => void) => (heard.add(f), () => void heard.delete(f));

/** Reads `path` of the files `from` has, handing `got` it, or nothing where it can't be read; until what it gives
 * is called. */
export function readFrom(session: Session, from: From, path: string, got: (bytes: Uint8Array<ArrayBuffer> | undefined) => void) {
  if (typeof from === "string") return readPackage(session, from, path, got);
  let live = true;
  void devFile(from, path).then(
    (bytes) => live && got(bytes),
    () => live && got(undefined),
  );
  return () => void (live = false);
}

/** Reads `paths` of the files `from` has, each once, handing `got` what it has of them once all are read; until
 * what it gives is called. */
function readAll(session: Session, from: From, paths: string[], got: (bytes: (Uint8Array<ArrayBuffer> | undefined)[]) => void) {
  const read = new Map<string, Uint8Array<ArrayBuffer> | undefined>();
  const each = [...new Set(paths)];
  const stops = each.map((path) =>
    readFrom(session, from, path, (bytes) => {
      read.set(path, bytes);
      if (read.size === each.length) got(paths.map((p) => read.get(p)));
    }),
  );
  return () => stops.forEach((stop) => stop());
}

/** Keeps the theme picked where it can be used here; none where it can't, for the base picked with it. In
 * developer mode (`dev`, the main window's), shows it as the dev server has it instead, on this page alone. Has its
 * sound read for this page while loading plugins isn't paused here. */
export function KeptPluginTheme({ dev }: { dev?: Dev }) {
  const { board } = useView();
  const session = useSession();
  const picked = usePluginThemePicked();
  const pick = (themes: ThemeHere[]) => picked && themes.find(({ look: l }) => l.plugin === picked.plugin && l.theme === picked.theme);
  const here = pick(themesHere(board, null));
  const kept = here ? JSON.stringify(here.look) : null;
  useEffect(() => keep(PLUGIN_THEME, kept), [kept]);
  const tried = pick(themesHere(board, null, dev));
  const shown = tried && typeof tried.from !== "string" ? JSON.stringify(tried.look) : null;
  useEffect(() => setDevLook(shown), [shown]);
  useEffect(() => () => setDevLook(null), []);
  const used = usePaused() ? undefined : tried;
  const from = used?.from;
  const sound = used?.sound;
  useEffect(() => {
    if (!from || !sound) return;
    const stop = readFrom(session, from, sound, (bytes) => setThemeSound(bytes ?? null));
    return () => {
      stop();
      setThemeSound(null);
    };
  }, [session, from, sound]);
  const [light, dark] = [used?.look.images?.light, used?.look.images?.dark];
  useEffect(() => {
    if (!from || !light || !dark) return;
    const stop = readAll(session, from, [light, dark], ([l, d]) => {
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
  }, [session, from, light, dark]);
  const faces = used?.fonts.length ? JSON.stringify(used.fonts) : null;
  useEffect(() => {
    if (!from || !faces) return;
    const wanted = JSON.parse(faces) as ThemeFont[];
    let added: FontFace[] = [];
    const stop = readAll(
      session,
      from,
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
  }, [session, from, faces]);
  return null;
}
