import { runInNewContext } from "node:vm";
import { afterAll, expect, test } from "vitest";
import { goBy } from "./zoned-date";

const { TZ } = process.env;
afterAll(() => {
  if (TZ === undefined) delete process.env.TZ;
  else process.env.TZ = TZ;
});

/** A page of its own on a device in `zone`. */
function page(zone: string) {
  process.env.TZ = zone;
  return runInNewContext("globalThis") as typeof globalThis;
}

/** What a page tells of the local time all through 2026, each change of the clocks in it, and of dates written in it. */
function told({ Date, Intl }: typeof globalThis) {
  const said: unknown[] = [Intl.DateTimeFormat().resolvedOptions().timeZone, Date.parse("2026/3/8 2:30"), typeof Date()];
  const short = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });
  for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2027, 0, 1); ms += 13 * 3_600_000 + 600_000) {
    const d = new Date(ms);
    said.push([d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes(), d.getTimezoneOffset()].join());
    said.push(d.toString().replace(/\(.*/, ""), d.toDateString(), short.format(d));
    // Each quarter of an hour of the day in the zone, those the clocks skip or go through twice too.
    const [year, month, day, quarter] = [d.getFullYear(), d.getMonth(), d.getDate(), (ms / 600_000) % 96];
    const two = (n: number) => `${n}`.padStart(2, "0");
    said.push(+new Date(year, month, day, 0, quarter * 15), +new Date(`${year}-${two(month + 1)}-${two(day)}T${two(quarter % 24)}:15`));
    d.setHours(quarter % 24, 45);
    d.setDate(d.getDate() + 1);
    said.push(+d);
  }
  said.push(new Date(0).toLocaleString("en-US"), +new Date("2026-03-08"), +new Date("2026-03-08T02:30:00+08:00"), +new Date("not a date"), `${new Date(NaN)}`);
  return said;
}

test.each(["America/New_York", "Australia/Lord_Howe", "Asia/Kathmandu"])("a page going by %s tells what one on a device there does", (zone) => {
  const there = told(page(zone));
  const here = page("America/Los_Angeles");
  goBy(zone, here);
  expect(told(here)).toEqual(there);
});
