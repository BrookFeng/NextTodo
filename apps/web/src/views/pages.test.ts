import { afterEach, expect, test } from "vitest";
import { MORE, PAGES, arranged, arrangedAs, keyAt, panelKey, placesOf, takeOverPages } from "./page-order";

const own = ["next", "calendar", "folders", "settings"];
// A computer's sidebar has 设置 at its foot, whatever the order.
const wide = own.slice(0, 3);
const kept = (k: { bar?: string[]; order?: string[] } = {}) => ({ order: [], hidden: [], ...k });

afterEach(() => localStorage.clear());

test("the plugins' and the filters' pages are in the sidebar alone, the newest last, behind those put in order", () => {
  const here = [...own, "a/x main", "b/y main", "filter 1"];
  expect(arranged(kept(), here, false)).toEqual({ bar: own, more: ["a/x main", "b/y main", "filter 1"] });
  expect(arranged(kept({ order: ["filter 1", "a/x main"] }), here, false).more).toEqual(["filter 1", "a/x main", "b/y main"]);
  expect(arranged(kept(), [...wide, "a/x main"], true)).toEqual({ bar: ["next", "calendar", MORE, "folders"], more: ["a/x main"] });
});

test("a page moved off the tab bar is where it was put; one of a plugin off keeps its place", () => {
  const here = [...own, "a/x main"];
  const k = kept({ bar: ["gone/p main", "a/x main", MORE, "folders", "settings"], order: ["next", "calendar"] });
  expect(arranged(k, here, false)).toEqual({ bar: ["a/x main", "folders", "settings"], more: ["next", "calendar"] });
  expect(arranged(k, [...here, "gone/p main"], false).bar).toEqual(["gone/p main", "a/x main", "folders", "settings"]);
});

test("a plugin back on finding the tab bar full puts its page first of the others", () => {
  const k = kept({ bar: ["next", "a/x main", "filter 1", "folders", MORE, "settings", "b/y main"], order: ["calendar"] });
  expect(arranged(k, [...own, "a/x main", "filter 1", "b/y main"], false)).toEqual({ bar: ["next", "a/x main", "filter 1", "folders", "settings"], more: ["b/y main", "calendar"] });
});

test("the sidebar takes any number of pages, of which a narrow window's tab bar has the first it has room for", () => {
  const pages = ["filter 1", "filter 2", "a/x main"];
  const now = arrangedAs(kept(), [...wide, ...pages], { bar: ["next", ...pages, "calendar", MORE, "folders"], more: [] });
  expect(arranged(kept(now), [...wide, ...pages], true)).toEqual({ bar: ["next", ...pages, "calendar", MORE, "folders"], more: [] });
  expect(arranged(kept(now), [...own, ...pages], false)).toEqual({ bar: ["next", "filter 1", "calendar", "folders", "settings"], more: ["filter 2", "a/x main"] });
});

test("arranged on a computer, what it doesn't list keeps its place, and the folders are in the sidebar wherever the tab bar has them", () => {
  const k = kept({ bar: ["settings", "next", MORE, "calendar"], order: ["folders", "a/x main"] });
  const here = [...wide, "a/x main"];
  expect(arranged(k, here, true)).toEqual({ bar: ["next", MORE, "calendar", "folders"], more: ["a/x main"] });
  const now = arrangedAs(k, here, { bar: ["next", "a/x main", MORE, "calendar", "folders"], more: [] });
  expect(now).toEqual({ bar: ["next", "a/x main", MORE, "calendar", "folders", "settings"], order: [] });
});

test("arranged on a phone, 更多 stays before what it was before in the sidebar of a window turned wide", () => {
  const here = [...own, "filter 1"];
  expect(arrangedAs(kept(), here, { bar: ["next", "filter 1", "calendar", "folders", "settings"], more: [] }).bar).toEqual(["next", "filter 1", "calendar", MORE, "folders", "settings"]);
  expect(arrangedAs(kept(), here, { bar: ["next"], more: ["calendar", "folders", "filter 1", "settings"] }).bar).toEqual(["next", MORE]);
});

// The settings' rows: the first part's heading (0), its pages, the other heading, the others; places in the rows without the one dragged.
const others = ["a/x main", "filter 2"];

test("a page goes anywhere, over the first heading too, and in the sidebar 更多 stays in its first part", () => {
  expect(placesOf(["next", "folders", MORE], others, 3, true)).toEqual([0, 1, 2, 3]);
  expect(placesOf(["next", "folders", "settings"], others, 1, false)).toEqual([0, 1, 2, 3, 4, 5, 6]);
});

test("a page goes on to the tab bar only while it has room, into the sidebar always", () => {
  expect(placesOf(["next", "folders", "settings"], others, 5, false)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(placesOf(["next", "calendar", "folders", "filter 1", "settings"], others, 7, false)).toEqual([7, 8]);
  expect(placesOf(["next", "calendar", "filter 1", MORE, "folders"], others, 7, true)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test("a plugin's panel goes anywhere in the sidebar, never on the tab bar", () => {
  const panel = panelKey("a/x mini");
  const k = kept({ bar: ["next", panel, MORE, "folders", "settings"], order: ["calendar"] });
  expect(arranged(k, [...wide, panel], true).bar).toEqual(["next", panel, MORE, "folders"]);
  expect(arranged(k, [...own, panel], false)).toEqual({ bar: ["next", "folders", "settings"], more: ["calendar", panel] });
  expect(placesOf(["next", "folders"], ["calendar", panel], 5, false)).toEqual([4, 5]);
  expect(placesOf(["next", MORE, "folders"], [panel], 5, true)).toEqual([0, 1, 2, 3, 4, 5]);
});

test("the tree of folders stays out of 更多 in the sidebar", () => {
  expect(placesOf(["next", MORE, "folders"], others, 3, true)).toEqual([0, 1, 2, 3]);
});

const from12 = (was: object, wide: boolean) => {
  localStorage.setItem("nexttodo.pluginPages:me", JSON.stringify(was));
  takeOverPages(wide);
  expect(localStorage).toHaveLength(1);
  return JSON.parse(localStorage.getItem(`${PAGES}me`)!);
};

test("a computer arranged in 1.2, which had the tree of folders last whatever the order, goes on having it so", () => {
  const was = { bar: ["next", "folders", "calendar", MORE, "settings"], order: ["a/x main"], hidden: ["a/x main"], last: null };
  expect(from12(was, true)).toEqual({ order: was.order, hidden: was.hidden, bar: ["next", "calendar", MORE, "settings", "folders"] });
});

test("on a phone the page 1.2's 更多 item showed takes its place on the tab bar", () => {
  const here = [...own, "a/x main", "b/y main"];
  const now = from12({ order: ["a/x main", "b/y main"], hidden: [], last: "b/y main" }, false);
  expect(arranged(now, here, false)).toEqual({ bar: ["next", "calendar", "folders", "b/y main", "settings"], more: ["a/x main"] });
  // None opened yet, or hidden since: the others are in the sidebar.
  expect(arranged(from12({ order: [], hidden: [], last: null }, false), here, false).bar).toEqual(own);
  expect(arranged(from12({ order: [], hidden: ["b/y main"], last: "b/y main" }, false), here, false).bar).toEqual(own);
  // Put on the bar itself since.
  const put = { bar: ["b/y main", "next", MORE, "settings"], order: ["calendar", "folders"], hidden: [], last: "b/y main" };
  expect(arranged(from12(put, false), here, false).bar).toEqual(["b/y main", "next", "settings"]);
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
