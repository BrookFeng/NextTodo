// The colours folders can have (docs/ui.md#文件夹的颜色和图标), and the one tasks in a folder take
// (docs/ui.md#事项的颜色).

import type { FolderColor } from "../api/types/FolderColor";
import { Contrast, Hct, TonalPalette, argbFromHex } from "@material/material-color-utilities";
import type { ColorPreset } from "../api/types/ColorPreset";
import type { FolderId } from "../api/types/FolderId";
import type { Board } from "./board";
import { type Hex, hexOfArgb, parseHex, roles } from "./color";
import { tr } from "../i18n";

/** Where a colour of one's own starts from, when the folder has none to start from. */
export const BLUE: Hex = "#2071f3";

/** In the order the dialog lists them. */
export const FOLDER_COLORS: [ColorPreset, string, Hex][] = [
  ["red", tr("红"), "#f52027"],
  ["orange", tr("橙"), "#fb7c05"],
  ["amber", tr("琥珀"), "#f1a201"],
  ["yellow", tr("黄"), "#e5d513"],
  ["lime", tr("草绿"), "#96d507"],
  ["green", tr("绿"), "#05b047"],
  ["teal", tr("青绿"), "#0eb09e"],
  ["cyan", tr("青"), "#03b5e4"],
  ["blue", tr("蓝"), BLUE],
  ["indigo", tr("靛蓝"), "#5e44e6"],
  ["purple", tr("紫"), "#a23de4"],
  ["pink", tr("粉"), "#f43d99"],
  ["brown", tr("棕"), "#8c5c3a"],
  ["gray", tr("灰"), "#868686"],
];

const PRESET_HEX = new Map<string, Hex>(FOLDER_COLORS.map(([key, , hex]) => [key, hex]));

/** `v`, a preset's name or `#rrggbb`, as a folder's colour; none if it is neither. */
export function readFolderColor(v: unknown): FolderColor | null {
  if (typeof v !== "string") return null;
  return FOLDER_COLORS.find(([key]) => key === v)?.[0] ?? (v.startsWith("#") ? parseHex(v) : null);
}

/** The presets' colours a plugin's theme gives, in place of NextTodo's own (docs/design/plugins/theme.md). */
export type FolderPalette = ReadonlyMap<string, Hex>;
/** NextTodo's own presets alone. */
export const OWN_PALETTE: FolderPalette = new Map();

/** The presets in the order the dialog lists them, as `palette` has them. */
export const folderColors = (palette: FolderPalette): [ColorPreset, string, Hex][] => FOLDER_COLORS.map(([key, name, hex]) => [key, name, palette.get(key) ?? hex]);

/** The hues of the data in charts, apart and in order: of the presets. */
const CHART = ["blue", "orange", "green", "purple", "pink"].map((key) => PRESET_HEX.get(key)!);

/** The colours plugins draw data in (docs/design/plugins/theme.md), on a light surface or a `dark` one, as the page's
 * variables: a chart's, each as light or dark as text there needs; and the presets', as folders' icons have them. */
export function dataColors(palette: FolderPalette, dark: boolean): Record<string, Hex> {
  const chart = (hex: Hex) => {
    const hct = Hct.fromInt(argbFromHex(hex));
    return hexOfArgb(TonalPalette.fromHueAndChroma(hct.hue, Math.max(hct.chroma, 48)).tone(dark ? 75 : 50));
  };
  return Object.fromEntries([
    ...CHART.map((hex, i) => [`--chart-${i + 1}`, chart(hex)]),
    ...folderColors(palette).map(([key, , hex]) => [`--preset-${key}`, roles(hex)[dark ? "dark" : "light"]]),
  ]);
}

/** The colour `color` is, as `#rrggbb`, a preset's as `palette` has it: none for a preset of a newer version than this. */
export const hexOfColor = (color: string, palette: FolderPalette) => palette.get(color) ?? PRESET_HEX.get(color) ?? (color.startsWith("#") ? parseHex(color) : null);

/** The colour tasks in folder `f` take: the nearest one chosen, up from it, as `palette` has the presets. */
export function folderColor(board: Board, f: FolderId | null, palette: FolderPalette): Hex | null {
  for (let id = f; id; ) {
    const folder = board.folder(id);
    const hex = folder?.color && hexOfColor(folder.color, palette);
    if (hex) return hex;
    id = folder?.parent_id ?? null;
  }
  return null;
}

/** The tone of a block's ground in the calendar, light and dark, of whatever hue. */
const GROUND = { light: 90, dark: 30 };

/** What is overdue is written in on such a ground, at `night` the dark one: the theme's `error`, lighter or darker where text
 * wouldn't be clear on it (docs/ui.md#颜色). */
export function lateOn(error: Hex, night: boolean): Hex {
  const { hue, chroma, tone } = Hct.fromInt(argbFromHex(error));
  const least = night ? Contrast.lighterUnsafe(GROUND.dark, 4.6) : Contrast.darkerUnsafe(GROUND.light, 4.6);
  return (night ? tone >= least : tone <= least) ? error : hexOfArgb(Hct.from(hue, chroma, least).toInt());
}

/** The colours a block in the calendar of a task in colour `hex` takes, light and dark: the tones
 * primary-container and the text on it have, that of a waiting one's ground, nearer the surface's, and that of its
 * text and of a later time's, of its hue and, up to 48, its chroma. */
export function blockTones(hex: Hex) {
  const hct = Hct.fromInt(argbFromHex(hex));
  const p = TonalPalette.fromHueAndChroma(hct.hue, Math.min(hct.chroma, 48));
  const at = (tone: number) => hexOfArgb(p.tone(tone));
  // What has ended keeps a trace of it: paler, near the surface's tones.
  const faint = TonalPalette.fromHueAndChroma(hct.hue, Math.min(hct.chroma, 16));
  return {
    light: at(GROUND.light), onLight: at(10), textLight: at(40), waitLight: at(95), faintLight: hexOfArgb(faint.tone(94)),
    dark: at(GROUND.dark), onDark: at(90), textDark: at(80), waitDark: at(22), faintDark: hexOfArgb(faint.tone(20)),
  };
}
