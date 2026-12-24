// What a plugin's background is told of its badges and cards (docs/design/plugins/runtime.md#卡片): one at a time, for what
// comes of a tap to count on from what the one before it left.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Said, onTold, tell, telling } from "./told";

vi.stubGlobal("addEventListener", () => {});

const tap = (action: string): Said => ({ event: "card.action", value: { card: "today", action } });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

test("the next is told once the one before is done, or was given long enough", async () => {
  const told: string[] = [];
  const { next, heard } = telling("u", "file/p", () => true, ({ value }) => void told.push((value as { action: string }).action));
  // As a page does, which hears of each being kept and of its being taken.
  const stop = onTold("u", next);
  const done: string[] = [];
  // Two alike at once, as a button tapped twice is.
  for (const action of ["a", "b", "b", "c"]) void tell("u", "file/p", tap(action)).then(() => done.push(action));
  expect(told).toEqual(["a"]);
  heard(1);
  heard(2);
  await Promise.resolve();
  expect([told, done]).toEqual([["a", "b", "b"], ["a", "b"]]);
  // Said late, of one given up: the one under way isn't over by it.
  vi.advanceTimersByTime(10_000);
  expect(told).toEqual(["a", "b", "b", "c"]);
  heard(3);
  await Promise.resolve();
  expect(done).toEqual(["a", "b", "b"]);
  stop();
});

test("one that waited too long comes to nothing", () => {
  const told: string[] = [];
  let ready = false;
  const { next } = telling("u", "file/p", () => ready, ({ value }) => void told.push((value as { action: string }).action));
  void tell("u", "file/p", tap("old"));
  vi.advanceTimersByTime(31_000);
  void tell("u", "file/p", tap("new"));
  ready = true;
  next();
  expect(told).toEqual(["new"]);
});
