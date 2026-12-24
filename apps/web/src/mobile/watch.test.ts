// When what the phone shows of the data, its reminders and widgets, is handed over.

import { expect, test, vi } from "vitest";
import { Board } from "../domain/board";
import { emptySnapshot } from "../domain/data";
import type { Session } from "../signed-in";

const page = Object.assign(new EventTarget(), { documentElement: {}, visibilityState: "visible" });
vi.stubGlobal("document", page);
vi.stubGlobal("addEventListener", () => {});

let handed = 0;
vi.mock("../native", () => ({
  NextTodo: {
    setReminders: async () => void handed++,
    takeChanges: async () => ({ changes: "[]" }),
  },
}));

const { watch } = await import("./watch");

test("a change is handed over once it settles, but at once just after the app is left, which the system may soon freeze", async () => {
  vi.useFakeTimers();
  const heard = new Set<() => void>();
  const store = {
    getView: () => ({ board: new Board(emptySnapshot(), { today: "2026-11-20" }, "019a4b2c-0000-7000-8000-0000000000ee") }),
    since: 5,
    subscribe: (f: () => void) => (heard.add(f), () => void heard.delete(f)),
    adopt() {},
  };
  const change = () => heard.forEach((f) => f());
  const turn = (to: "visible" | "hidden") => {
    page.visibilityState = to;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  /** How many times it was handed over after `ms` more. */
  const after = async (ms: number) => {
    const before = handed;
    await vi.advanceTimersByTimeAsync(ms);
    return handed - before;
  };
  watch({ store, user: { id: "u" } } as unknown as Session, { list: () => [], made: () => 0, on: () => () => {} }, async () => {}, () => {}, (e) => { throw e; });
  await after(5000);

  change();
  change();
  expect([await after(1000), await after(2000)]).toEqual([0, 1]);
  // Left with one waiting to settle; and a plugin's card, written a moment after.
  change();
  turn("hidden");
  expect(await after(0)).toBe(1);
  await after(1500);
  change();
  change();
  expect(await after(0)).toBe(1);
  // Not frozen by then, it goes on as ever.
  await after(20_000);
  change();
  expect([await after(1000), await after(2000)]).toEqual([0, 1]);
  vi.useRealTimers();
});
