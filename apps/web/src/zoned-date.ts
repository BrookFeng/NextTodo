// Has `Date` and `Intl.DateTimeFormat` tell the time of a zone other than the device's (docs/design/dates.md#时区): a
// page can't be given a time zone, and what reads the time in it, libraries and plugins included, reads these.

type Realm = { Date: DateConstructor; Intl: typeof Intl };

const QUARTER = 15 * 60_000;
const DAY = 86_400_000;

/** What is read as the time here: a date with or without a time, but for an ISO date alone, which is in UTC. */
const WRITTEN = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** From here on, the local time of `realm` is that of `zone`, one its `Intl` knows, as if the device were there. */
export function goBy(zone: string, realm: Realm = globalThis) {
  const { Date: Real, Intl: intl } = realm;
  const Format = intl.DateTimeFormat;
  const real = Real.prototype;
  const { getTime, setTime, toUTCString } = real;
  const { parse } = Real;
  const offsets = new Format("en-US", { timeZone: zone, timeZoneName: "longOffset" });
  // Asked of `Intl` once for each quarter of an hour, within which no zone changes: a list or a calendar reads the
  // same few thousands of times.
  const known = new Map<number, number>();
  /** How far ahead of UTC the zone is at `ms`. */
  const ahead = (ms: number) => {
    const quarter = Math.floor(ms / QUARTER);
    let offset = known.get(quarter);
    if (offset === undefined) {
      // `1/1/2026, GMT+08:00`; UTC's is `GMT` alone.
      const [, sign, h, m, s = 0] = /GMT([+-])(\d+):(\d+)(?::(\d+))?/.exec(offsets.format(quarter * QUARTER)) ?? [];
      offset = sign ? (sign === "-" ? -1 : 1) * (+h * 3600 + +m * 60 + +s) * 1000 : 0;
      if (known.size >= 10_000) known.clear();
      known.set(quarter, offset);
    }
    return offset;
  };
  /** The moment the zone's clocks read `wall`, given as if they were UTC's; of a time they skip, as long after it as
   * they skip, and of one they go through twice, the first, as `Date` has it. */
  const moment = (wall: number) => {
    if (Number.isNaN(wall)) return wall;
    const [before, after] = [ahead(wall - DAY), ahead(wall + DAY)];
    return ahead(wall - before) !== before && ahead(wall - after) === after ? wall - after : wall - before;
  };
  /** What the zone's clocks read at `date`, as UTC's of the date given back. */
  const wall = (date: Date) => {
    const ms = getTime.call(date);
    return new Real(Number.isNaN(ms) ? ms : ms + ahead(ms));
  };

  for (const field of ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds"] as const) {
    real[`get${field}`] = function () {
      return wall(this)[`getUTC${field}`]();
    };
    real[`set${field}`] = function (...to: number[]) {
      // A date that is none can be given a year, from 1970.
      const at = field === "FullYear" && Number.isNaN(getTime.call(this)) ? new Real(0) : wall(this);
      (at[`setUTC${field}`] as (...to: number[]) => number)(...to);
      return setTime.call(this, moment(at.getTime()));
    };
  }
  real.getDay = function () {
    return wall(this).getUTCDay();
  };
  real.getTimezoneOffset = function () {
    return (getTime.call(this) - wall(this).getTime()) / 60_000;
  };

  const named = new Format("en-US", { timeZone: zone, timeZoneName: "long" });
  /** `Thu Dec 24 2026` and `18:30:00 GMT+0800 (China Standard Time)`; the one text of a date that is none. */
  const written = (date: Date): string[] => {
    const at = wall(date);
    if (Number.isNaN(at.getTime())) return [toUTCString.call(at)];
    const [, day, d, month, year, clock] = /^(\w+), (\d+) (\w+) (\S+) (\S+)/.exec(toUTCString.call(at))!;
    const minutes = Math.floor((at.getTime() - getTime.call(date)) / 60_000);
    const two = (n: number) => `${Math.floor(n)}`.padStart(2, "0");
    const offset = `${minutes < 0 ? "-" : "+"}${two(Math.abs(minutes) / 60)}${two(Math.abs(minutes) % 60)}`;
    const name = named.formatToParts(getTime.call(date)).find((p) => p.type === "timeZoneName")!.value;
    return [`${day} ${month} ${d} ${year}`, `${clock} GMT${offset} (${name})`];
  };
  real.toString = function () {
    return written(this).join(" ");
  };
  real.toDateString = function () {
    return written(this)[0];
  };
  real.toTimeString = function () {
    return written(this).at(-1)!;
  };

  const here = (options?: Intl.DateTimeFormatOptions) => ({ ...options, timeZone: options?.timeZone ?? zone });
  for (const f of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"] as const) {
    const was = real[f];
    real[f] = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      return was.call(this, locales as string, here(options));
    };
  }
  intl.DateTimeFormat = new Proxy(Format, {
    construct: (_, [locales, options]: ConstructorParameters<typeof Format>) => new Format(locales, here(options)),
    apply: (_, __, [locales, options]: ConstructorParameters<typeof Format>) => new Format(locales, here(options)),
  });

  Real.parse = (text) => {
    const ms = parse(text);
    const [, year, , month, day, h = 0, m = 0, s = 0, fraction = 0] = (!ISO_DATE.test(text) && WRITTEN.exec(text)) || [];
    return year === undefined || Number.isNaN(ms) ? ms : moment(Real.UTC(+year, +month - 1, +day, +h, +m, +s, +fraction * 1000));
  };
  realm.Date = new Proxy(Real, {
    construct(_, given: unknown[], target) {
      const [first] = given;
      const args =
        given.length > 1 ? [moment(Real.UTC(...(given as Parameters<typeof Real.UTC>)))] : typeof first === "string" ? [Real.parse(first)] : given;
      return Reflect.construct(Real, args, target) as Date;
    },
    apply: () => new Real().toString(),
  });
  real.constructor = realm.Date;
}
