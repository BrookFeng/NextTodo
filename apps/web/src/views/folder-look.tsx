// A folder's colour, a preset or one of the user's own, and its icon, a preset, shown on its icon and,
// as the settings have it, on its tasks' marks (docs/ui.md#文件夹的颜色和图标); and the dialog that
// chooses them.

import {
  Baby,
  Bike,
  BookOpen,
  Briefcase,
  Calculator,
  Camera,
  Car,
  Code,
  Coffee,
  Dumbbell,
  FileText,
  Flag,
  FlaskConical,
  Folder as FolderDefault,
  FolderRoot,
  FolderUsers,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  HeartPulse,
  House,
  Laptop,
  Leaf,
  Lightbulb,
  type LucideIcon,
  MapPin,
  Music,
  Palette,
  PawPrint,
  PenLine,
  PiggyBank,
  Pill,
  Plane,
  Rocket,
  Shirt,
  ShoppingCart,
  Star,
  Target,
  Trophy,
  Users,
  Utensils,
  Wallet,
  Wrench,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Folder } from "../api/types/Folder";
import type { FolderColor } from "../api/types/FolderColor";
import type { FolderIcon } from "../api/types/FolderIcon";
import type { FolderId } from "../api/types/FolderId";
import type { Task } from "../api/types/Task";
import type { Board } from "../domain/board";
import { type Hex, parseHex, roles } from "../domain/color";
import { BLUE, FOLDER_COLORS, OWN_PALETTE, type FolderPalette, folderColor, folderColors, hexOfColor } from "../domain/folder-color";
import { leadEmoji } from "../domain/text";
import { useTaskColorsOn } from "../prefs";
import { useCommit, useSetPrefs, useUndo, useView } from "../session";
import { useFolderPalette } from "../theme";
import { Modal, useFeedback } from "../ui/feedback";
import { ColorPicker } from "../ui/color-picker";
import { Swatch } from "../ui/controls";
import { useReveal } from "../ui/reveal";
import { Icon } from "../ui/icons";
import { tint } from "../ui/tint";
import { tr } from "../i18n";

/** The user's own colour, if `color` is one. */
const ownColor = (color: FolderColor | null) => (color?.startsWith("#") ? parseHex(color) : null);

const ICONS: [FolderIcon, LucideIcon, string][] = [
  ["briefcase", Briefcase, tr("公文包")],
  ["graduation-cap", GraduationCap, tr("学士帽")],
  ["book", BookOpen, tr("书")],
  ["pen", PenLine, tr("笔")],
  ["file", FileText, tr("文档")],
  ["laptop", Laptop, tr("笔记本电脑")],
  ["code", Code, tr("代码")],
  ["flask", FlaskConical, tr("烧瓶")],
  ["calculator", Calculator, tr("计算器")],
  ["lightbulb", Lightbulb, tr("灯泡")],
  ["target", Target, tr("靶心")],
  ["house", House, tr("房子")],
  ["cart", ShoppingCart, tr("购物车")],
  ["utensils", Utensils, tr("餐具")],
  ["coffee", Coffee, tr("咖啡")],
  ["shirt", Shirt, tr("衣服")],
  ["baby", Baby, tr("婴儿")],
  ["paw", PawPrint, tr("爪印")],
  ["heart", Heart, tr("心")],
  ["gift", Gift, tr("礼物")],
  ["dumbbell", Dumbbell, tr("哑铃")],
  ["bike", Bike, tr("自行车")],
  ["heart-pulse", HeartPulse, tr("心跳")],
  ["pill", Pill, tr("药丸")],
  ["wallet", Wallet, tr("钱包")],
  ["piggy-bank", PiggyBank, tr("存钱罐")],
  ["plane", Plane, tr("飞机")],
  ["car", Car, tr("汽车")],
  ["map-pin", MapPin, tr("地点")],
  ["music", Music, tr("音乐")],
  ["camera", Camera, tr("相机")],
  ["palette", Palette, tr("调色板")],
  ["gamepad", Gamepad2, tr("游戏手柄")],
  ["star", Star, tr("星")],
  ["flag", Flag, tr("旗")],
  ["rocket", Rocket, tr("火箭")],
  ["trophy", Trophy, tr("奖杯")],
  ["wrench", Wrench, tr("扳手")],
  ["leaf", Leaf, tr("叶子")],
  ["users", Users, tr("人群")],
];

const GLYPHS = new Map(ICONS.map(([key, icon]) => [key, icon]));

/** Whether `code` is an icon folders can have, of this version. */
export const isFolderIcon = (code: string): code is FolderIcon => GLYPHS.has(code as FolderIcon);

/** The icon of a folder that looks as `look` says, `plain` the one it has unless it does. */
const glyph = (look: Pick<Folder, "icon">, plain: LucideIcon): LucideIcon => (look.icon && GLYPHS.get(look.icon)) || plain;

/** The icon a folder has unless one is chosen: a folder, with two people when it is shared. */
const plainIcon = (shared: boolean) => (shared ? FolderUsers : FolderDefault);

/** The colour of a task's marks (docs/ui.md#事项的颜色): its folder's, unless the settings say not, or
 * the theme's. */
export function useTaskColor(): (t: Task) => Hex | null {
  const { board } = useView();
  const on = useTaskColorsOn();
  const palette = useFolderPalette();
  return (t) => (on ? folderColor(board, t.folder_id, palette) : null);
}

/** How the root looks, as the user's settings have it (docs/ui.md#文件夹的颜色和图标). */
const rootLook = (board: Board): Look => ({ color: board.snapshot.prefs?.root_color ?? null, icon: board.snapshot.prefs?.root_icon ?? null });

/** How folder `f` looks, or the root. */
const lookOf = (board: Board, f: FolderId | null): Partial<Look> | undefined => (f ? board.folder(f) : rootLook(board));

/** What gives an element of `className` folder `f`'s colour, as `palette` has the presets. */
const folderTint = (board: Board, f: FolderId | null, className: string, palette: FolderPalette) => {
  const color = lookOf(board, f)?.color;
  return tint(className, color ? hexOfColor(color, palette) : null);
};

/** The icon folder `f` shows: the one chosen, else a folder, with two people when it is shared, or the
 * root's own. */
const folderIcon = (board: Board, f: FolderId | null): LucideIcon => {
  const look = lookOf(board, f);
  if (!look) return FolderDefault;
  return glyph({ icon: look.icon ?? null }, f ? plainIcon(board.sharedRoot(f) === f) : FolderRoot);
};

/** The emoji folder `f`'s name starts with, its icon unless one is chosen, and the name after it. */
const emojiOf = (board: Board, f: FolderId | null) => (lookOf(board, f)?.icon ? null : leadEmoji(board.folderName(f)));

/** Folder `f`'s name as it goes beside `FolderGlyph`, without the emoji drawn there. */
export const besideGlyph = (board: Board, f: FolderId | null): string => emojiOf(board, f)?.rest ?? board.folderName(f);

/** Likewise the way to it, `Board.place`. */
export const placeBesideGlyph = (board: Board, f: FolderId | null): string => board.place(f).slice(0, -board.folderName(f).length) + besideGlyph(board, f);

/** Whether folder `f` has a colour or icon chosen that shows beside its whole name: no colour does on an emoji. */
export const styled = (board: Board, f: FolderId | null): boolean => {
  const look = lookOf(board, f);
  return !!(look?.icon || (look?.color && hexOfColor(look.color, OWN_PALETTE) && !emojiOf(board, f)));
};

/** An emoji in the place of an icon `size` wide: the fonts draw one about a quarter wider than its size. */
export const EmojiGlyph = ({ of, size }: { of: string; size: number }) => (
  <span className="emoji-glyph" style={{ width: size, height: size, fontSize: size * 0.8 }} aria-hidden>
    {of}
  </span>
);

/** Folder `f`'s icon in its colour, or the root's; or the emoji its name starts with. */
export function FolderGlyph({ board, id, size = 18, className = "" }: { board: Board; id: FolderId | null; size?: number; className?: string }) {
  const palette = useFolderPalette();
  const named = emojiOf(board, id);
  if (named) return <span className={`folder-glyph${className && ` ${className}`}`}><EmojiGlyph of={named.emoji} size={size} /></span>;
  return (
    <span {...folderTint(board, id, `folder-glyph${className && ` ${className}`}`, palette)}>
      <Icon of={folderIcon(board, id)} size={size} />
    </span>
  );
}

/** An icon as folders have, in a colour as theirs, or a dot of the colour alone: a plugin's item's in the sidebar. */
export function LookGlyph({ icon, color, size = 18 }: { icon?: FolderIcon; color?: FolderColor; size?: number }) {
  const palette = useFolderPalette();
  const of = icon && GLYPHS.get(icon);
  const hex = color ? hexOfColor(color, palette) : null;
  if (of) return <span {...tint("folder-glyph", hex)}><Icon of={of} size={size} /></span>;
  return hex && <span className="look-dot-box"><span {...tint("look-dot", hex)} /></span>;
}

/** A colour or an icon a folder had, by its code, drawn and named, as the change log shows it: one of
 * the user's own colours by its `#rrggbb`. A newer server's that this version doesn't know shows by its
 * code. */
export function LookValue({ field, code }: { field: "color" | "icon"; code: string }) {
  const palette = useFolderPalette();
  if (field === "color") {
    const hex = hexOfColor(code, palette);
    return (
      <span className="look-value">
        {hex && <span {...tint("look-dot", hex)} />}
        {FOLDER_COLORS.find(([key]) => key === code)?.[1] ?? code}
      </span>
    );
  }
  const found = ICONS.find(([key]) => key === code);
  return (
    <span className="look-value">
      {found && <Icon of={found[1]} size={16} />}
      {found?.[2] ?? code}
    </span>
  );
}

/** The dialog choosing folder `f`'s colour and icon: one change, which can be undone. */
export function FolderLookDialog({ board, folder: f, onClose }: { board: Board; folder: Folder; onClose(): void }) {
  const commit = useCommit();
  const undo = useUndo();
  const { snack } = useFeedback();
  // Only what the user picked: the rest stays as it is by then, changed meanwhile on another device, say.
  const save = ({ color, icon }: Look) => {
    onClose();
    if (color === f.color && icon === f.icon) return;
    const r = commit([{ op: "folder.update", id: f.id, ...(color !== f.color && { color }), ...(icon !== f.icon && { icon }) }]);
    if (r) snack({ text: tr("已修改“{{name}}”的颜色和图标", { name: f.name }), action: tr("撤销"), onAction: () => undo(r.id) });
  };
  return <LookDialog name={f.name} named={leadEmoji(f.name)} look={f} plain={plainIcon(board.sharedRoot(f.id) === f.id)} onSave={save} onClose={onClose} />;
}

/** The dialog choosing the root's colour and icon, which the account's settings keep and its tasks don't take
 * (docs/ui.md#文件夹的颜色和图标): settings, not undone. */
export function RootLookDialog({ board, onClose }: { board: Board; onClose(): void }) {
  const setPrefs = useSetPrefs();
  const { snack } = useFeedback();
  const look = rootLook(board);
  const name = board.folderName(null);
  const save = ({ color, icon }: Look) => {
    onClose();
    if (color === look.color && icon === look.icon) return;
    if (setPrefs({ ...(color !== look.color && { root_color: color }), ...(icon !== look.icon && { root_icon: icon }) })) snack(tr("已修改“{{name}}”的颜色和图标", { name }));
  };
  return <LookDialog name={name} named={leadEmoji(name)} look={look} plain={FolderRoot} onSave={save} onClose={onClose} />;
}

/** A colour and an icon, as folders have them. */
export type Look = { color: FolderColor | null; icon: FolderIcon | null };

/** The dialog that chooses a colour and an icon for `name`, from `look`, as folders have them, for a folder or a
 * plugin (`nt.ui.pickLook`): `onSave` given them, `onClose` cancelled. `plain`, the icon it has unless one is chosen; of a
 * folder, `named` by an emoji or not, that one instead. */
export function LookDialog({
  name,
  named,
  look,
  plain = FolderDefault,
  onSave,
  onClose,
}: {
  name: string;
  named?: ReturnType<typeof leadEmoji>;
  look: Look;
  plain?: LucideIcon;
  onSave(look: Look): void;
  onClose(): void;
}) {
  const [picked, setPicked] = useState<Partial<Look>>({});
  const color = picked.color === undefined ? look.color : picked.color;
  const icon = picked.icon === undefined ? look.icon : picked.icon;
  const palette = useFolderPalette();
  // One of a newer version than this shows as the default, as it does elsewhere.
  const hex = color && hexOfColor(color, palette);
  const own = ownColor(color);
  const [picking, setPicking] = useState(false);
  const [custom, reveal] = useReveal<HTMLDivElement>();
  const setColor = (c: FolderColor | null) => setPicked((p) => ({ ...p, color: c }));
  const setIcon = (i: FolderIcon | null) => setPicked((p) => ({ ...p, icon: i }));
  const usual = (size: number) => (named ? <EmojiGlyph of={named.emoji} size={size} /> : <Icon of={plain} size={size} />);
  const iconChoice = (value: FolderIcon | null, label: string, face: ReactNode) => (
    <button key={String(value)} type="button" className="look-icon" aria-label={label} aria-pressed={value === icon} title={label} onClick={() => setIcon(value)}>
      {face}
    </button>
  );
  return (
    <Modal
      title={tr("颜色和图标")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="text-btn" onClick={onClose}>
            {tr("取消")}
          </button>
          <button type="button" className="filled-btn" onClick={() => onSave({ color, icon })}>
            {tr("保存")}
          </button>
        </>
      }
    >
      <div className="look-preview">
        <span {...tint("folder-glyph", hex)}>{icon ? <Icon of={glyph({ icon }, plain)} size={28} /> : usual(28)}</span>
        <span className="truncate">{icon ? name : (named?.rest ?? name)}</span>
      </div>
      <h2 className="look-title">{tr("颜色")}</h2>
      <div className="color-choices">
        <Swatch label={tr("默认")} chosen={!hex} onChoose={() => (setColor(null), setPicking(false))} />
        {folderColors(palette).map(([key, name, hex]) => (
          <Swatch key={key} label={name} color={hex} on={roles(hex).on} chosen={color === key} onChoose={() => (setColor(key), setPicking(false))} />
        ))}
        <Swatch
          label={tr("自定义")}
          color={own ?? undefined}
          on={own ? roles(own).on : undefined}
          rainbow
          chosen={own !== null}
          // From the colour there was, to change a little.
          onChoose={() => {
            if (own && picking) return setPicking(false);
            if (!own) setColor(hex || BLUE);
            setPicking(true);
            reveal();
          }}
        />
      </div>
      {/* Folded away, it keeps where it was dragged to: black or grey has no hue of its own. */}
      {own && (
        <div ref={custom} hidden={!picking}>
          <ColorPicker value={own} onChange={setColor} />
        </div>
      )}
      <h2 className="look-title">{tr("图标")}</h2>
      <div className="look-icons">
        {iconChoice(null, tr("默认"), usual(24))}
        {ICONS.map(([key, face, name]) => iconChoice(key, name, <Icon of={face} />))}
      </div>
      {named !== undefined && <p className="group-note">{tr("名称以表情符号开头时，默认以它为图标")}</p>}
    </Modal>
  );
}
