// The home-screen widgets: how each is set, and what they are handed (docs/android/widgets.md).

import { inCard } from "../api/http";
import type { PluginId } from "../api/types/PluginId";
import type { Tag } from "../api/types/Tag";
import { builtInHere, markedRegion } from "../builtins";
import type { Board } from "../domain/board";
import type { FolderPalette } from "../domain/folder-color";
import { countdownTags, markedTags } from "../domain/tags";
import type { NativeLook } from "../domain/widget-look";
import { type PlacedWidget, widgetsHere } from "../mobile";
import { NextTodo } from "../native";
import { type WidgetFilter, chosenFilter, nextFilter, widgetFilter } from "../next-filter";
import { pluginsHere } from "../plugins/on-device";
import { pausedNow } from "../plugins/safety";
import { prefsOf, weekStartOf } from "../prefs";
import { installedName } from "../views/plugin-switches";
import { inTurn, session } from "./session";
import { type Calendars, labelledFrom, nativeColors, serverFilter, widgetCards, widgetDays, widgetLists } from "./widget-data";

/** Has the “插件卡片” widget `id` show card `name` of `plugin`. */
export async function setWidgetCard(id: PlacedWidget["id"], plugin: PluginId, name: string) {
  await NextTodo.setWidgetCard({ id, plugin, name });
}

/** Has the widget `id` list what `filter` lets through, and hands it its list. */
export async function setWidgetFilter(board: Board, id: PlacedWidget["id"], filter: WidgetFilter) {
  await NextTodo.setWidgetFilter({ id, filter: chosenFilter(filter), ...serverFilter(board, filter) });
  session()?.changed();
}

/** A tag renamed `from` → `to` keeps its place in the widgets' filters, as in the app's (`retagFilter`).
 * Returns how to put them back as they were, as the renaming is undone, each unless changed since. A
 * failure goes to `failed`. */
export function retagWidgets(board: Board, from: Tag, to: Tag, failed: (e: unknown) => void): () => void {
  if (!widgetsHere) return () => {};
  const renamed = (tags: Tag[], a: Tag, b: Tag) => [...new Set(tags.map((g) => (g === a ? b : g)))];
  const retag = (f: WidgetFilter, a: Tag, b: Tag) => ({ ...f, tags: renamed(f.tags, a, b), except_tags: renamed(f.except_tags, a, b) });
  // In turn, as another renaming may follow before this one is through.
  const done = inTurn(async () => {
    const { widgets } = await NextTodo.widgets();
    const had = widgets.filter((w) => {
      const f = widgetFilter(board, w.filter);
      return f.tags.includes(from) || f.except_tags.includes(from);
    });
    for (const w of had) await setWidgetFilter(board, w.id, retag(widgetFilter(board, w.filter), from, to));
    return had;
  });
  done.catch(failed);
  return () =>
    void inTurn(async () => {
      const had = await done;
      const now = new Map((await NextTodo.widgets()).widgets.map((w) => [w.id, w.filter]));
      for (const w of had) if (now.get(w.id) === chosenFilter(retag(widgetFilter(board, w.filter), from, to))) await setWidgetFilter(board, w.id, widgetFilter(board, w.filter));
    }).catch(failed);
}

/** The widgets with their filters, those put there before they each had one taking “接下来”'s
 * (docs/android/widgets.md#小组件的设置). */
async function placedWidgets(board: Board): Promise<PlacedWidget[]> {
  const { widgets } = await NextTodo.widgets();
  const next = nextFilter(board);
  for (const w of widgets) if (w.inherits) await NextTodo.setWidgetFilter({ id: w.id, filter: chosenFilter(next), ...serverFilter(board, next) });
  return widgets.map((w) => (w.inherits ? { id: w.id, kind: w.kind, filter: chosenFilter(next) } : w));
}

/** The look here, light and dark, and the presets' colours, the widgets take their colours from: given as the app
 * starts. */
let look: () => NativeLook;
let palette: () => FolderPalette;

/** The widgets take their colours from `read` and `presets`, anew each time the look `changes`, as it is being picked
 * too. */
export function paintWith(read: () => NativeLook, presets: () => FolderPalette, changes: (l: () => void) => void) {
  look = read;
  palette = presets;
  changes(() => session()?.changed());
}

/** Hands the widgets what they show of `board`, the local copy as of the change `seq`: what lasts them longer
 * than the lists do, only as it changes. */
export function widgetFeed() {
  // What the widgets were last given to write with the days: from which day, and whether marking days off.
  let labelled: string | undefined;
  // And the colours they were last given, as JSON.
  let painted: string | undefined;
  // And which due dates they were last told to write as the days left, as JSON.
  let counted: string | undefined;
  return async (board: Board, seq: number) => {
    const start = board.nextStart();
    const widgets = await placedWidgets(board);
    // The widgets fetch with the plugins whose badges and marks they draw: only those that have some, for a server
    // from before, which turns `plugins` down, to be asked as before where there are none.
    const plugins = pluginsHere(board, pausedNow());
    const drawn = plugins.filter((p) => board.snapshot.plugin_badges.some((b) => b.plugin === p.id && b.place === "title") || board.snapshot.plugin_marks.some((m) => m.plugin === p.id));
    await NextTodo.updateWidgets({
      lists: JSON.stringify(widgetLists(board, widgets, plugins)),
      cards: JSON.stringify(widgetCards(board, plugins)),
      // All of them: one may put a card up on another device.
      names: JSON.stringify(Object.fromEntries(plugins.map((p) => [p.id, installedName(p.package!.manifest)]))),
      seq,
      nextStart: start ? [start.date, start.time].filter(Boolean).join(" ") : undefined,
      plugins: drawn.map((p) => p.id),
    });
    // Not the quick add card, whose copy may be behind the app's: the days last the widgets 400 days.
    if (inCard) return;
    const prefs = prefsOf(board);
    const calendars: Calendars = { region: markedRegion(board), lunar: builtInHere(board, "lunar"), week_start: weekStartOf(prefs) };
    const from = labelledFrom(board.now.today, calendars.week_start);
    const marks = markedTags(prefs.tag_styles ?? []);
    const days = JSON.stringify({ from, ...calendars, marks });
    if (days !== labelled) {
      await NextTodo.updateDays({ days: JSON.stringify({ ...widgetDays(from, calendars), marks }) });
      labelled = days;
    }
    const colors = JSON.stringify(nativeColors(board, look(), palette()));
    if (colors !== painted) {
      await NextTodo.updateColors({ colors });
      painted = colors;
    }
    const counting = builtInHere(board, "countdown");
    const countdown = { on: counting && prefs.countdown_all === true, tags: counting ? countdownTags(prefs.tag_styles ?? []) : [] };
    if (JSON.stringify(countdown) !== counted) {
      await NextTodo.updateCountdown(countdown);
      counted = JSON.stringify(countdown);
    }
  };
}
