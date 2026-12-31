// What a plugin's background is told of its badges and cards (docs/design/plugins/runtime.md#卡片): one at a time, for what
// comes of a tap to count on from what the one before it left.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LATE, type Said, onTold, tell, telling } from "./told";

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
  const done: [string, string | undefined][] = [];
  // Two alike at once, as a button tapped twice is.
  for (const action of ["a", "b", "b", "c"]) void tell("u", "file/p", tap(action)).then((error) => done.push([action, error]));
  expect(told).toEqual(["a"]);
  heard(1);
  heard(2, "已有正在进行的专注");
  await Promise.resolve();
  expect([told, done]).toEqual([["a", "b", "b"], [["a", undefined], ["b", "已有正在进行的专注"]]]);
  // Said late, of one given up: the one under way isn't over by it.
  vi.advanceTimersByTime(10_000);
  expect(told).toEqual(["a", "b", "b", "c"]);
  heard(3);
  await Promise.resolve();
  expect(done.slice(2)).toEqual([["b", LATE]]);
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

test("one is told no more once nobody waits for it, behind another that takes its time", async () => {
  const told: string[] = [];
  const { next, heard } = telling("u", "file/p", () => true, ({ value }) => void told.push((value as { action: string }).action));
  const stop = onTold("u", next);
  void tell("u", "file/p", tap("a"));
  void tell("u", "file/p", tap("b"), Date.now() + 7000);
  vi.advanceTimersByTime(9000);
  heard(1);
  void tell("u", "file/p", tap("c"), Date.now() + 7000);
  expect(told).toEqual(["a", "c"]);
  stop();
});
