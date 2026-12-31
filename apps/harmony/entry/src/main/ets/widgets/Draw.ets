import { BusinessError } from '@kit.BasicServicesKit';
import { formBindingData, formProvider } from '@kit.FormKit';
import { fileIo as fs } from '@kit.CoreFileKit';
import { clock } from './Clock';
import { Files, picture } from './Files';
import { app, AppKept, Card, card, cards } from './Kept';
import { agendaChangesAt, agendaView } from './AgendaList';
import { changesAt, nextView, Ticked } from './NextList';
import { monthView } from './MonthList';
import { cardChangesAt, cardView } from './PluginCard';
import { timelineView } from './TimelineList';
import { weekView } from './WeekList';
import { speaking } from './Say';
import { log } from './RunLog';

/** Drawing the cards, by the app's process or the extension's, whichever has something new
 * (docs/harmonyos.md#实现): from the files, both alike. */

/** The tasks being completed, by id: the app's process's, which completes them. */
export const ticking = new Map<string, Ticked>();

/** What went wrong, for the next drawing alone. */
let telling: string | undefined = undefined;

/** Has the next drawing say `message` at the bottom: a completion turned down, a refresh that failed. No
 * toast shows from the background. */
export function tell(message: string): void {
  telling = message;
}

/** A card that has gone, its file left behind as the extension was not told. */
const GONE = 16501001;

/** What the card `id`, of `c`, shows now: with the pictures in it opened into `open`, for the caller to close once they are
 * handed over, or as it is without them. */
export function shown(id: string, c: Card, kept: AppKept = app(), told?: string, open?: fs.File[]): formBindingData.FormBindingData {
  const say = speaking(Files.context.resourceManager, kept.language);
  const now = clock(kept.zone);
  const view = c.kind === 'next' ? nextView(id, c, kept, say, now, ticking, told) : c.kind === 'week' ?
    weekView(id, c, kept, say, now, ticking, told) : c.kind === 'timeline' ? timelineView(id, c, kept, say, now, ticking, told) :
    c.kind === 'month' ? monthView(id, c, kept, say, now, ticking, told) : c.kind === 'card' ? cardView(id, c, kept, say, told) :
    agendaView(id, c, kept, say, now, told);
  // By their names, which the page shows them by.
  const images: Record<string, number> = {};
  if (view.plugin?.day !== undefined && view.plugin.night !== undefined) {
    if (open === undefined) {
      view.plugin.day = undefined;
      view.plugin.night = undefined;
    } else {
      for (const name of [view.plugin.day, view.plugin.night]) {
        const file = fs.openSync(picture(name), fs.OpenMode.READ_ONLY);
        open.push(file);
        images[name] = file.fd;
      }
    }
  }
  const data: Record<string, Object> = { 'view': JSON.stringify(view), 'formImages': images };
  return formBindingData.createFormBindingData(data);
}

/** Draws the cards `ids`, all by default, as the files have them now, and has the system wake the extension
 * as what they say of the time changes, or a task starts. */
export async function draw(ids: string[] = cards()): Promise<void> {
  const kept = app();
  const told = telling;
  telling = undefined;
  const now = clock(kept.zone);
  for (const id of ids) {
    const c = card(id);
    if (c === undefined) {
      continue;
    }
    const open: fs.File[] = [];
    try {
      await formProvider.updateForm(id, shown(id, c, kept, told, open));
      // A plugin's card changes besides as the plugin changes it, which the app and the refreshes hand over.
      const says = c.kind === 'card' ? cardChangesAt(id, kept) : undefined;
      const changes = c.kind === 'next' ? changesAt(id, kept, now, ticking) :
        c.kind === 'card' ? (says === undefined ? undefined : new Date(now.getTime() + says - Date.now())) :
          agendaChangesAt(id, kept, now, c.kind !== 'agenda');
      // The time grid has the hour now in the primary colour.
      const hour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
      const at = c.kind === 'timeline' && (changes === undefined || hour.getTime() < changes.getTime()) ? hour : changes;
      if (at !== undefined) {
        // In whole minutes, five at least.
        await formProvider.setFormNextRefreshTime(id, Math.max(5, Math.ceil((at.getTime() - now.getTime()) / 60_000)));
      }
    } catch (e) {
      if ((e as BusinessError).code !== GONE) {
        throw e as Error;
      }
      log('a card is gone');
    } finally {
      open.forEach((f) => fs.closeSync(f));
    }
  }
}
