import { expect, test } from "vitest";
import cases from "../../../../fixtures/repeat.json";
import resumes from "../../../../fixtures/resume.json";
import firsts from "../../../../fixtures/first.json";
import type { Repeat } from "../api/types/Repeat";
import { firstInTurn, firstNth, firstOnShift, firstPicked, nextDue, nextStart, resumeTo } from "./repeat";

test.each(cases)("$name", (c) => {
  expect(nextDue(c.repeat as Repeat, c.due, c.today)).toBe(c.next);
  if (c.start) expect(nextStart({ date: c.due, time: c.time, repeat: c.repeat as Repeat }, c.start, c.start_time, c.next!)).toBe(c.next_start);
});

test.each(resumes)("$name", (c) => {
  expect(resumeTo(c.repeat as Repeat, c.due, c.today)).toBe(c.resumed);
});

// The dialog moves the due date as each part of a rule is picked, by the part picked; the tools by the whole rule
// (crates/core/src/repeat.rs `first_from`).
test.each(firsts)("$name", (c) => {
  const r = c.repeat as Repeat;
  const first =
    r.unit === "week" && r.weeks
      ? firstInTurn(c.date, r.cycle_from!, r.weeks)
      : r.unit === "day" && r.days
        ? firstOnShift(c.date, r.cycle_from!, r.every, r.days)
        : r.nth
          ? firstNth(c.date, r.nth, r.days!)
          : r.days && !r.lunar
            ? firstPicked(c.date, r.unit === "week", r.days)
            : c.date;
  expect(first).toBe(c.first);
});
