import { i18n } from '@kit.LocalizationKit';

/** The time where the account has fixed its time zone, `AppKept.zone` (docs/design/dates.md#时区): the system gives a
 * process no zone of its own. Read by a `Date`'s local fields, as the cards read all dates and times; the one hour a
 * year the phone's own clocks skip it can't have, and says the one after. */

const DAY_MS = 86_400_000;

/** The date and time in `zone` at `ms`, now by default; here, without one. */
export function clock(zone: string | undefined, ms: number = Date.now()): Date {
  if (zone === undefined) {
    return new Date(ms);
  }
  const t = new Date(ms + i18n.getTimeZone(zone).getOffset(ms));
  return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds());
}

/** The moment the clocks in `zone` read `hour`:`minute` that day, as `goBy` in `apps/web/src/zoned-date.ts` has it; here,
 * without one. Not of a `Date` with these fields, which can't have those the phone's own clocks skip. */
export function moment(zone: string | undefined, year: number, month: number, day: number, hour: number, minute: number): number {
  if (zone === undefined) {
    return new Date(year, month - 1, day, hour, minute).getTime();
  }
  const there = i18n.getTimeZone(zone);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const before = there.getOffset(wall - DAY_MS);
  const after = there.getOffset(wall + DAY_MS);
  return there.getOffset(wall - before) !== before && there.getOffset(wall - after) === after ? wall - after : wall - before;
}
