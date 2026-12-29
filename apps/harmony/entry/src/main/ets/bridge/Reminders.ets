import { calendarManager } from '@kit.CalendarKit';
import { Occurrence } from '../widgets/Kept';
import { allowed, ask, deleteCalendar, deleteCalendars, deleteEvents, identifiers, makeCalendar, ownCalendars, writeEvents } from './Calendars';
import { words } from './Words';
import { log } from '../widgets/RunLog';

/** A reminder as `deviceReminders` in `apps/web/src/domain/reminders.ts` gives it, `at` in ms. The rest of it is
 * for marking the task done from the reminder, which the calendar can't offer (docs/harmonyos.md#提醒). */
interface Reminder {
  task: string;
  at: number;
  occurrence?: Occurrence;
  title: string;
  body: string;
  note?: string;
  /** When it was put off to, elsewhere. */
  until?: number;
}

/** The daily digests as `apps/web/src/mobile.ts` gives them, and whether they hide what they are of. */
interface Digests {
  hide: boolean;
  list: Digest[];
}

interface Digest {
  at: number;
  tasks: Left[];
}

interface Left {
  title: string;
}

/** A plugin's notification as `deviceNotices` in `apps/web/src/plugins/here.ts` gives it: `key`, which it is;
 * `from`, the plugin's name, none where the content is hidden. Tapping it opens the calendar, not `open`. */
interface Notice {
  key: string;
  at: number;
  title: string;
  body: string;
  from?: string;
}

/** The name the reminders' calendar is found by; the user sees its display name. */
const ACCOUNT = 'NextTodo reminders';

/** The app icon's green. */
export const GREEN = '#2E8E6C';

/** How many times a task's reminder comes again after its time, `again` minutes apart, should it be on: fewer than
 * Android's 5, as seeing it doesn't stop it, the calendar not telling. */
const AGAIN_TIMES = 3;

/** A reminder as an event in the reminders' calendar: at its time, the calendar reminding then, and `again`
 * minutes apart after it, should it be given, as the calendar does for a negative time. */
function event(identifier: string, at: number, title: string, description: string, again?: number): calendarManager.Event {
  const times: number[] = [0];
  if (again !== undefined) {
    for (let i = 1; i <= AGAIN_TIMES; i++) {
      times.push(-again * i);
    }
  }
  return {
    type: calendarManager.EventType.NORMAL,
    identifier,
    title,
    description,
    startTime: at,
    endTime: at,
    reminderTime: times,
  };
}

/** Writes the reminders, daily digests and plugins' notifications in the reminders' calendar, which shows
 * them as they come (docs/harmonyos.md#提醒): those to come; those no longer listed go. A task's comes `again`
 * should the setting be on; several of one moment are one event, for the calendar to remind once. The first time there are
 * some, asks for the calendar. */
export async function setReminders(list: Reminder[], digests: Digests, notices: Notice[], again?: number): Promise<void> {
  const count = list.length + digests.list.length + notices.length;
  if (count > 0 && !allowed()) {
    await ask();
  }
  log(`reminders for the calendar: ${count}, allowed ${allowed()}`);
  if (!allowed()) {
    return;
  }
  const own = await ownCalendars(ACCOUNT);
  if (own.length === 0 && count === 0) {
    return;
  }
  const say = words();
  const calendars = own.length > 0 ? own : [await makeCalendar(ACCOUNT, say.getStringSync($r('app.string.reminders_calendar').id), GREEN, true)];
  const now = Date.now();
  const written: Set<string>[] = [];
  for (const c of calendars) {
    written.push(await identifiers(c));
  }
  const wanted = new Map<string, calendarManager.Event>();
  const moments = new Map<number, Reminder[]>();
  for (const r of list) {
    const at = r.until ?? r.at;
    moments.set(at, [...(moments.get(at) ?? []), r]);
  }
  moments.forEach((those: Reminder[], at: number) => {
    const together = `together ${at}`;
    // Shown already, they stay the event or events they were, however many are left: one written now would come too late.
    if (at > now ? those.length > 1 : written.some((ids) => ids.has(together))) {
      // All alike with their content hidden.
      const lines = new Set(those.map((r) => r.body === '' ? r.title : `${r.title} · ${r.body}`));
      const title = say.getPluralStringValueSync($r('app.plural.reminders_together').id, those.length);
      wanted.set(together, event(together, at, title, Array.from(lines).join('\n'), again));
      return;
    }
    for (const r of those) {
      const id = `${of(r.task, r.occurrence)}${r.at}`;
      wanted.set(id, event(id, at, r.title, r.note === undefined ? r.body : `${r.body}\n${r.note}`, again));
    }
  });
  for (const d of digests.list) {
    const id = `digest ${d.at}`;
    // Not getIntPluralStringValueSync, which HarmonyOS 5 has not.
    const title = say.getPluralStringValueSync($r('app.plural.digest_title').id, d.tasks.length);
    const titles = digests.hide ? '' : d.tasks.map((t) => t.title).join(say.getStringSync($r('app.string.list_separator').id));
    wanted.set(id, event(id, d.at, title, titles));
  }
  for (const n of notices) {
    const id = `notice ${n.at} ${n.key}`;
    wanted.set(id, event(id, n.at, n.title, n.from === undefined ? n.body : `${n.from}\n${n.body}`.trim()));
  }
  // A reminder past its time is too late to write, but one written stays where it is, rewritten should it change
  // (its content hidden since, say), and so does what the calendar's notification made of it (put off till
  // later, say), in a copy too. The others go in the first; a copy left holding none goes.
  const home = (w: calendarManager.Event): number =>
    w.startTime > now ? 0 : Math.max(0, written.findIndex((ids) => w.identifier !== undefined && ids.has(w.identifier)));
  const all = Array.from(wanted.values());
  for (let i = 0; i < calendars.length; i++) {
    const here = all.filter((w) => home(w) === i);
    if (i > 0 && here.length === 0) {
      await deleteCalendars([calendars[i]]);
    } else {
      await writeEvents(calendars[i], here, (w) => i === 0 && w.startTime > now);
    }
  }
}

/** How the identifiers of the reminders of `task` start, of its time `at` should it repeat: those of its
 * next time differ, though they may come at the same time. */
const of = (task: string, at?: Occurrence): string => at === undefined ? `${task} ` : `${task} ${at.due} ${at.completions} `;

/** Takes away the reminders of `task` done from a card (docs/android.md#原生发出的改动), of its time `at`
 * should it repeat: not those of its next time, which the app may have written meanwhile. One written with others of
 * its moment goes as the app next hands them over. */
export async function forgetReminders(task: string, at?: Occurrence): Promise<void> {
  if (!allowed()) {
    return;
  }
  // In copies of the calendar too, which only an update with all the reminders takes away.
  for (const calendar of await ownCalendars(ACCOUNT)) {
    await deleteEvents(calendar, (e) => e.identifier?.startsWith(of(task, at)) === true);
  }
}

/** Takes away the reminders' calendar and every reminder in it; while the calendar is not allowed, the
 * next session's first update does. */
export async function clearReminders(): Promise<void> {
  if (allowed()) {
    await deleteCalendar(ACCOUNT);
  }
}
