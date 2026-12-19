import { expect, test } from "vitest";
import { MORE, arranged, keyAt, placesOf } from "./page-order";

const own = ["next", "calendar", "folders", "settings"];
const kept = (k: { bar?: string[]; order?: string[] } = {}) => ({ order: [], hidden: [], last: null, ...k });

test("the plugins' pages go into 更多, the newest last, behind those put in order", () => {
  const here = [...own, "a/x main", "b/y main", "c/z main"];
  expect(arranged(kept(), here)).toEqual({ bar: ["next", "calendar", "folders", MORE, "settings"], more: ["a/x main", "b/y main", "c/z main"] });
  expect(arranged(kept({ order: ["c/z main", "a/x main"] }), here).more).toEqual(["c/z main", "a/x main", "b/y main"]);
});

test("a page moved off the tab bar is in 更多 where it was put; one of a plugin off keeps its place", () => {
  const here = [...own, "a/x main"];
  const k = kept({ bar: ["gone/p main", "a/x main", "folders", MORE, "settings"], order: ["next", "calendar"] });
  expect(arranged(k, here)).toEqual({ bar: ["a/x main", "folders", MORE, "settings"], more: ["next", "calendar"] });
  expect(arranged(k, [...here, "gone/p main"]).bar).toEqual(["gone/p main", "a/x main", "folders", MORE, "settings"]);
});

test("a plugin back on finding the tab bar full puts its page first in 更多", () => {
  const k = kept({ bar: ["next", "a/x main", "folders", MORE, "settings", "b/y main"], order: ["calendar"] });
  expect(arranged(k, [...own, "a/x main", "b/y main"])).toEqual({ bar: ["next", "a/x main", "folders", MORE, "settings"], more: ["b/y main", "calendar"] });
});

// The settings' rows: the tab bar's heading (0), its pages, 更多's heading, the others; places in the rows without the one dragged.
test("the 更多 item stays on the tab bar, and nothing goes above its heading", () => {
  const bar = ["next", "folders", MORE, "settings"];
  expect(placesOf(bar, 2, 3)).toEqual([1, 2, 3, 4]);
  expect(placesOf(bar, 2, 1)).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

test("a page goes on to the tab bar only while it has room", () => {
  expect(placesOf(["next", "folders", MORE, "settings"], 2, 6)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(placesOf(["next", "calendar", "folders", MORE, "settings"], 2, 7)).toEqual([7, 8]);
});

test("what was done and just added belongs to 文件夹 with “接下来” off", () => {
  const all = { next: true, calendar: true };
  expect(keyAt("/done", all)).toBe("next");
  expect(keyAt("/done", { next: false, calendar: true })).toBe("folders");
  expect(keyAt("/added/m1", { next: false, calendar: true })).toBe("folders");
  expect(keyAt("/attachments", all)).toBe("folders");
  expect(keyAt("/plugins/someone/todo.plus/main", all)).toBe("someone/todo.plus main");
});

// Which go home with “接下来” off, as `/` does.
test("an address of no page here shows “接下来”, the calendar's with it off too", () => {
  expect(keyAt("/", { next: false, calendar: true })).toBe("next");
  expect(keyAt("/calendar", { next: true, calendar: false })).toBe("next");
  expect(keyAt("/calendar", { next: false, calendar: true })).toBe("calendar");
  expect(keyAt("/agenda", { next: false, calendar: true })).toBe("next");
});
