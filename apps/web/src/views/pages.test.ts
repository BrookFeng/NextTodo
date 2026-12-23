import { afterEach, expect, test } from "vitest";
import { MORE, PAGES, arranged, arrangedAs, keyAt, placesOf, takeOverPages } from "./page-order";

const own = ["next", "calendar", "folders", "settings"];
// A computer's sidebar has 设置 at its foot, whatever the order.
const wide = own.slice(0, 3);
const kept = (k: { bar?: string[]; order?: string[] } = {}) => ({ order: [], hidden: [], last: null, ...k });

afterEach(() => localStorage.clear());

test("the plugins' pages go into 更多, the newest last, behind those put in order", () => {
  const here = [...own, "a/x main", "b/y main", "filter 1"];
  expect(arranged(kept(), here, false)).toEqual({ bar: ["next", "calendar", "folders", MORE, "settings"], more: ["a/x main", "b/y main", "filter 1"] });
  expect(arranged(kept({ order: ["filter 1", "a/x main"] }), here, false).more).toEqual(["filter 1", "a/x main", "b/y main"]);
});

test("a page moved off the tab bar is in 更多 where it was put; one of a plugin off keeps its place", () => {
  const here = [...own, "a/x main"];
  const k = kept({ bar: ["gone/p main", "a/x main", "folders", MORE, "settings"], order: ["next", "calendar"] });
  expect(arranged(k, here, false)).toEqual({ bar: ["a/x main", "folders", MORE, "settings"], more: ["next", "calendar"] });
  expect(arranged(k, [...here, "gone/p main"], false).bar).toEqual(["gone/p main", "a/x main", "folders", MORE, "settings"]);
});

test("a plugin back on finding the tab bar full puts its page first in 更多", () => {
  const k = kept({ bar: ["next", "a/x main", "folders", MORE, "settings", "b/y main"], order: ["calendar"] });
  expect(arranged(k, [...own, "a/x main", "b/y main"], false)).toEqual({ bar: ["next", "a/x main", "folders", MORE, "settings"], more: ["b/y main", "calendar"] });
});

test("the sidebar takes any number of pages, of which a narrow window's tab bar has the first it has room for", () => {
  const pages = ["filter 1", "filter 2", "a/x main"];
  const now = arrangedAs(kept(), [...wide, ...pages], true, { bar: ["next", ...pages, "calendar", MORE, "folders"], more: [] });
  expect(arranged(kept(now), [...wide, ...pages], true)).toEqual({ bar: ["next", ...pages, "calendar", MORE, "folders"], more: [] });
  expect(arranged(kept(now), [...own, ...pages], false)).toEqual({ bar: ["next", "calendar", MORE, "folders", "settings"], more: pages });
});

test("arranged on a computer, what it doesn't list keeps its place, and the folders are in the sidebar wherever the tab bar has them", () => {
  const k = kept({ bar: ["settings", "next", MORE, "calendar"], order: ["folders", "a/x main"] });
  const here = [...wide, "a/x main"];
  expect(arranged(k, here, true)).toEqual({ bar: ["next", MORE, "calendar", "folders"], more: ["a/x main"] });
  const now = arrangedAs(k, here, true, { bar: ["next", "a/x main", MORE, "calendar", "folders"], more: [] });
  expect(now).toEqual({ bar: ["next", "a/x main", MORE, "calendar", "folders", "settings"], order: [] });
});

// The settings' rows: the tab bar's heading (0), its pages, 更多's heading, the others; places in the rows without the one dragged.
test("the 更多 item stays on the tab bar, and nothing goes above its heading", () => {
  const bar = ["next", "folders", MORE, "settings"];
  expect(placesOf(bar, 2, 3, false)).toEqual([1, 2, 3, 4]);
  expect(placesOf(bar, 2, 1, false)).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

test("a page goes on to the tab bar only while it has room, into the sidebar always", () => {
  expect(placesOf(["next", "folders", MORE, "settings"], 2, 6, false)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(placesOf(["next", "calendar", "folders", MORE, "settings"], 2, 7, false)).toEqual([7, 8]);
  expect(placesOf(["next", "calendar", "filter 1", MORE, "folders"], 2, 7, true)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});

test("the tree of folders stays out of 更多 in the sidebar", () => {
  expect(placesOf(["next", MORE, "folders"], 2, 3, true)).toEqual([1, 2, 3]);
});

test("a computer arranged in 1.2, which had the tree of folders last whatever the order, goes on having it so", () => {
  const was = { bar: ["next", "folders", "calendar", MORE, "settings"], order: ["a/x main"], hidden: ["a/x main"], last: null };
  for (const [wide, bar] of [[true, ["next", "calendar", MORE, "settings", "folders"]], [false, was.bar]] as const) {
    localStorage.setItem("nexttodo.pluginPages:me", JSON.stringify(was));
    takeOverPages(wide);
    expect(JSON.parse(localStorage.getItem(`${PAGES}me`)!)).toEqual({ ...was, bar });
    expect(localStorage).toHaveLength(1);
  }
});

test("what was done and just added belongs to 文件夹 with “接下来” off", () => {
  const all = { next: true, calendar: true };
  expect(keyAt("/done", all)).toBe("next");
  expect(keyAt("/done", { next: false, calendar: true })).toBe("folders");
  expect(keyAt("/added/m1", { next: false, calendar: true })).toBe("folders");
  expect(keyAt("/attachments", all)).toBe("folders");
  expect(keyAt("/plugins/someone/todo.plus/main", all)).toBe("someone/todo.plus main");
  expect(keyAt("/filters/019a4b2c", all)).toBe("filter 019a4b2c");
});

// Which go home with “接下来” off, as `/` does.
test("an address of no page here shows “接下来”, the calendar's with it off too", () => {
  expect(keyAt("/", { next: false, calendar: true })).toBe("next");
  expect(keyAt("/calendar", { next: true, calendar: false })).toBe("next");
  expect(keyAt("/calendar", { next: false, calendar: true })).toBe("calendar");
  expect(keyAt("/agenda", { next: false, calendar: true })).toBe("next");
});
