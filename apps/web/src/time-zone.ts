// The time zone everything goes by (docs/design/dates.md#时区): the one the account has fixed, kept on this device to be
// known as the page loads, or else the device's. The page goes by it as this module runs: before any other, which may
// read the time as they load. Changing it loads the page again.

import { goBy } from "./zoned-date";

const KEY = "nexttodo.timeZone";

/** The browser's own, before the page goes by another zone. */
const Format = Intl.DateTimeFormat;

/** The time zone the device is in. */
export const deviceZone = () => new Format().resolvedOptions().timeZone;

/** The zone a page goes by with the account's `fixed`: `null`, for the device's, where the browser doesn't know it, as
 * one of a list newer than its own. */
export function zoneOf(fixed: string | null): string | null {
  if (fixed === null) return null;
  try {
    new Format("en-US", { timeZone: fixed });
    return fixed;
  } catch {
    return null;
  }
}

/** The zone fixed that this page goes by; `null` for the device's. */
export const fixedZone = zoneOf(localStorage.getItem(KEY));
// In the zone the device is in too, which it may leave with the page open.
if (fixedZone !== null) goBy(fixedZone);

/** Keeps the account's fixed zone on this device, for the page to load in it. */
export function keepZone(fixed: string | null) {
  if (fixed === null) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, fixed);
}

/** Calls `f` as another window keeps another zone than this page goes by. */
export const onZoneChange = (f: () => void) => addEventListener("storage", (e) => e.key === KEY && zoneOf(e.newValue) !== fixedZone && f());
