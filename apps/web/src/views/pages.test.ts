import { afterEach, expect, test } from "vitest";
import { KEPT, type KeptTabs, MORE, SIDEBAR, TABS, arranged, arrangedAs, behindAs, keyAt, panelKey, placesOf, putAt, spotAfter, tabsOf, takeOverPages } from "./page-order";

const own = ["next", "done", "calendar", "folders", "settings"];
// The sidebar has 设置 at its foot, whatever the order.
const side = own.slice(0, 4);
/** The tab bar's pages of those `here`, all shown but those `hidden` and `off`, for it kept as `k`. */
const tabs = (k: Partial<KeptTabs>, here: string[], off: string[] = []) => {
  const kept = { ...TABS, ...k };
  return tabsOf(kept, [...own, ...here], (p) => !kept.hidden.includes(p) && !off.includes(p));
};

afterEach(() => localStorage.clear());

test("the plugins' and the filters' pages are in 更多 of either place, the newest last, behind those put in order", () => {
  const here = ["a/x main", "b/y main", "filter 1"];
  expect(tabs({}, here)).toMatchObject({ first: ["next", "calendar", "folders", MORE, "settings"], more: ["done", ...here], on: true, past: [] });
  expect(tabs({ order: ["filter 1", "a/x main"] }, here).more).toEqual(["filter 1", "a/x main", "done", "b/y main"]);
  expect(arranged(SIDEBAR, [...side, ...here])).toEqual({ first: ["next", "done", "calendar", MORE, "folders"], more: here });
});

test("till turned on or off, the tab bar has 更多 for a plugin's page shown, not for the filters'", () => {
  const on = (here: string[], k: Partial<KeptTabs> = {}) => tabs(k, here).on;
  expect(on(["a/x main"])).toBe(true);
  expect(on(["filter 1"])).toBe(false);
  expect(on(["a/x main"], { hidden: ["a/x main"] })).toBe(false);
  expect(on(["a/x main"], { more: false })).toBe(false);
  expect(on(["filter 1"], { more: true })).toBe(true);
});

test("更多 on a tab bar without room for it takes the place of the last page of a plugin or a filter, or of 已完成", () => {
  const first = ["next", "calendar", "filter 1", "folders", MORE, "settings"];
  expect(tabs({ first }, ["filter 1", "a/x main"])).toMatchObject({ first: ["next", "calendar", "folders", MORE, "settings"], more: ["filter 1", "done", "a/x main"], on: true, past: ["filter 1"] });
  expect(tabs({ first: ["next", "done", "calendar", "folders", MORE, "settings"], hidden: [] }, ["a/x main"]).past).toEqual(["done"]);
});

test("the pages behind 更多 sorted, the one it took the place of still has its own on the tab bar, unless it was moved among them", () => {
  const kept = { ...TABS, first: ["next", "done", "calendar", "folders", MORE, "settings"], hidden: ["b/y main"] };
  const here = [...own, "a/x main", "b/y main", "c/z main"];
  const at = tabsOf(kept, here, (k) => !kept.hidden.includes(k));
  expect(at.more).toEqual(["done", "a/x main", "b/y main", "c/z main"]);
  expect(behindAs(kept, here, at, ["done", "c/z main", "a/x main"])).toEqual({ first: kept.first, order: ["done", "c/z main", "b/y main", "a/x main"] });
  expect(behindAs(kept, here, at, ["a/x main", "done", "c/z main"])).toEqual({ first: ["next", "calendar", "folders", MORE, "settings"], order: ["a/x main", "done", "b/y main", "c/z main"] });
});

test("a page fits on the tab bar while that shows fewer than five, of which are neither those hidden or off nor 更多 with none behind it", () => {
  const first = ["next", "calendar", "folders", "filter 1", MORE, "settings"];
  const fits = (key: string, k: Partial<KeptTabs>, here: string[], off?: string[]) => tabs(k, here, off).fits(key);
  expect(fits("done", { first, more: false }, ["filter 1"])).toBe(false);
  expect(fits("done", { first, more: false, hidden: ["calendar", "done"] }, ["filter 1"])).toBe(true);
  expect(fits("done", { first, more: false }, ["filter 1"], ["next"])).toBe(true);
  expect(fits("done", { more: true }, [])).toBe(true);
  expect(fits("done", {}, ["a/x main"])).toBe(false);
  // The only one behind 更多, which goes as it comes on.
  expect(fits("a/x main", {}, ["a/x main"])).toBe(true);
  expect(fits("a/x main", {}, ["a/x main", "b/y main"])).toBe(false);
});

test("a plugin back on finding the tab bar full puts the last page that isn't NextTodo's own first of the others", () => {
  const first = ["next", "a/x main", "filter 1", "folders", MORE, "settings", "b/y main"];
  expect(tabs({ first, order: ["calendar"], more: false }, ["a/x main", "filter 1", "b/y main"])).toMatchObject({ first: ["next", "a/x main", "filter 1", "folders", MORE, "settings"], more: ["b/y main", "calendar", "done"] });
  expect(tabs({ first, order: ["calendar"], more: true }, ["a/x main", "filter 1", "b/y main"]).more.slice(0, 2)).toEqual(["filter 1", "b/y main"]);
});

test("arranged anew, a page not here keeps its place, after the others", () => {
  const kept = { first: ["gone/p main", "next", MORE, "folders"], order: ["gone/q main", "calendar"], hidden: [] };
  expect(arranged(kept, side)).toEqual({ first: ["next", MORE, "folders"], more: ["calendar", "done"] });
  expect(arrangedAs(kept, side, { first: ["calendar", MORE, "folders"], more: ["next", "done"] })).toEqual({ first: ["calendar", MORE, "folders", "gone/p main"], order: ["next", "done", "gone/q main"] });
});

// The settings' rows: the first part's heading (0), its pages, the other heading, the others; places in the rows without the one dragged.
const more = ["a/x main", "filter 2"];

test("a page goes anywhere, over the first heading too; 更多 stays in the first part, and the tree of folders in the sidebar's", () => {
  expect(placesOf("sidebar", { first: ["next", "folders", MORE], more }, 1, true)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(placesOf("sidebar", { first: ["next", "folders", MORE], more }, 3, true)).toEqual([0, 1, 2, 3]);
  expect(placesOf("sidebar", { first: ["next", MORE, "folders"], more }, 3, true)).toEqual([0, 1, 2, 3]);
  expect(placesOf("tabs", { first: ["next", MORE, "folders"], more }, 3, true)).toEqual([0, 1, 2, 3, 4, 5, 6]);
});

test("a page goes on to the tab bar only where it fits, one on it anywhere", () => {
  const first = ["next", "calendar", "folders", MORE, "settings"];
  expect(placesOf("tabs", { first, more }, 7, false)).toEqual([7, 8]);
  expect(placesOf("tabs", { first, more }, 7, true)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  expect(placesOf("tabs", { first, more }, 1, false)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test("let go in the sidebar, a page goes after the one above it, in the same part, 更多's heading having its pages after it unless folded", () => {
  const now = { first: ["next", "calendar", MORE, "folders"], more: ["a/x main", "b/y main"] };
  const on = (key: string, after: string | undefined, folded = false) => putAt(now, key, spotAfter(after, now.more, folded));
  expect(on("b/y main", "next")).toEqual({ first: ["next", "b/y main", "calendar", MORE, "folders"], more: ["a/x main"] });
  expect(on("calendar", undefined).first.slice(0, 2)).toEqual(["calendar", "next"]);
  expect(on("b/y main", MORE).more).toEqual(["b/y main", "a/x main"]);
  expect(on("calendar", "a/x main")).toEqual({ first: ["next", MORE, "folders"], more: ["a/x main", "calendar", "b/y main"] });
  expect(on("calendar", MORE, true).first).toEqual(["next", MORE, "calendar", "folders"]);
  expect(on("next", "folders").first).toEqual(["calendar", MORE, "folders", "next"]);
});

/** What is kept of the two places after taking over `was`, kept by 1.8, or by 1.2 under its name. */
const takenOver = (was: object, wide: boolean, name = "nexttodo.pages:") => {
  localStorage.setItem(`${name}me`, JSON.stringify(was));
  takeOverPages(wide);
  expect(localStorage).toHaveLength(2);
  return { tabs: JSON.parse(localStorage.getItem(`${KEPT.tabs}me`)!), side: JSON.parse(localStorage.getItem(`${KEPT.sidebar}me`)!) };
};

test("a phone that arranged both as one goes on with each as it was: the sidebar had the tab bar's first, then the others, the folders last", () => {
  const was = { bar: ["filter 1", "folders", "next", "tab", "calendar", "more", "settings"], order: ["a/x main"], hidden: ["a/x main"], tab: true, last: "a/x main" };
  expect(takenOver(was, false)).toEqual({
    tabs: { first: ["filter 1", "folders", "next", MORE, "calendar", "settings"], order: ["a/x main"], hidden: ["a/x main", "done"], more: true, last: "a/x main" },
    side: { first: ["filter 1", "next", "done", "calendar", MORE, "folders"], order: ["a/x main"], hidden: ["a/x main"] },
  });
});

test("a computer's sidebar goes on as it was, 更多 and the folders where they were put", () => {
  const was = { bar: ["next", "tab", "folders", "more", "calendar"], order: ["filter 1", "settings"], hidden: [] };
  expect(takenOver(was, true)).toEqual({
    tabs: { first: ["next", MORE, "folders", "calendar"], order: ["filter 1", "settings"], hidden: ["done"] },
    side: { first: ["next", "done", "folders", MORE, "calendar"], order: ["filter 1"], hidden: [] },
  });
});

test("one arranged but for the order of its first part has that as it comes; “接下来” put in 更多 has 已完成 along", () => {
  expect(takenOver({ order: ["b/y main"], hidden: [] }, false)).toEqual({ tabs: { ...TABS, order: ["b/y main"] }, side: { ...SIDEBAR, order: ["b/y main"] } });
  localStorage.clear();
  const { side } = takenOver({ bar: ["calendar", "more", "tab"], order: ["next", "folders", "settings"], hidden: [] }, false);
  expect(side).toMatchObject({ first: ["calendar", MORE, "folders"], order: ["next", "done"] });
});

test("what was arranged in 1.2 is taken over too: a computer had the tree of folders last whatever the order, a phone's 更多 was the sidebar's", () => {
  const was = { bar: ["next", "folders", "more", "calendar", "settings"], order: ["a/x main"], hidden: [], last: null };
  expect(takenOver(was, true, "nexttodo.pluginPages:").side.first).toEqual(["next", "done", MORE, "calendar", "folders"]);
  localStorage.clear();
  const phone = takenOver(was, false, "nexttodo.pluginPages:");
  expect([phone.tabs.first, phone.side.first]).toEqual([["next", "folders", MORE, "calendar", "settings"], ["next", "done", "calendar", MORE, "folders"]]);
  expect(phone.tabs).not.toHaveProperty("last");
});

test("without a 更多 on the tab bar yet, it goes before 设置, or on a full one where the page is that makes way for it", () => {
  const first = (bar: string[]) => takenOver({ bar, order: [], hidden: [] }, false).tabs.first;
  expect(first(["next", "calendar", "more", "folders", "settings"])).toEqual(["next", "calendar", "folders", MORE, "settings"]);
  localStorage.clear();
  const full = first(["filter 1", "next", "calendar", "more", "folders", "settings"]);
  expect(tabs({ first: full, hidden: [] }, ["filter 1", "a/x main"]).first).toEqual([MORE, "next", "calendar", "folders", "settings"]);
});

test("what was done is a page of its own where it is one, else “接下来”'s; and what was just added; with that off, 文件夹's", () => {
  const all = { next: true, calendar: true, done: false };
  expect(keyAt("/done", { ...all, done: true })).toBe("done");
  expect(keyAt("/done", all)).toBe("next");
  expect(keyAt("/done", { ...all, next: false })).toBe("folders");
  expect(keyAt("/added/m1", { ...all, next: false, done: true })).toBe("folders");
  expect(keyAt("/attachments", all)).toBe("folders");
  expect(keyAt("/plugins/someone/todo.plus/main", all)).toBe("someone/todo.plus main");
  expect(keyAt("/filters/019a4b2c", all)).toBe("filter 019a4b2c");
});

// Which go home with “接下来” off, as `/` does.
test("an address of no page here shows “接下来”, the calendar's with it off too", () => {
  const off = { next: false, calendar: true, done: true };
  expect(keyAt("/", off)).toBe("next");
  expect(keyAt("/calendar", { next: true, calendar: false, done: true })).toBe("next");
  expect(keyAt("/calendar", off)).toBe("calendar");
  expect(keyAt("/agenda", off)).toBe("next");
});

test("a plugin's panel is one of the sidebar's, kept beside its page", () => {
  const panel = panelKey("a/x mini");
  expect(arranged({ ...SIDEBAR, first: ["next", panel, MORE, "folders"] }, [...side, panel])).toEqual({ first: ["next", panel, MORE, "folders"], more: ["done", "calendar"] });
});
