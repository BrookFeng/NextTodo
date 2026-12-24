import { afterEach, expect, test } from "vitest";
import { MORE, PAGES, TAB, arranged, arrangedAs, joinsBar, keyAt, panelKey, placesOf, putAt, spotAfter, takeOverPages } from "./page-order";

const own = ["next", "calendar", "folders", "settings"];
// A computer's sidebar has 设置 at its foot, whatever the order.
const wide = own.slice(0, 3);
const kept = (k: { bar?: string[]; order?: string[] } = {}) => ({ order: [], hidden: [], ...k });

afterEach(() => localStorage.clear());

test("the plugins' and the filters' pages are behind 更多, the newest last, behind those put in order", () => {
  const here = [...own, "a/x main", "b/y main", "filter 1"];
  const bar = ["next", "calendar", "folders", TAB, "settings"];
  expect(arranged(kept(), here, false)).toEqual({ bar, more: ["a/x main", "b/y main", "filter 1"], tab: true, past: [] });
  expect(arranged(kept({ order: ["filter 1", "a/x main"] }), here, false).more).toEqual(["filter 1", "a/x main", "b/y main"]);
  expect(arranged(kept(), [...wide, "a/x main"], true)).toMatchObject({ bar: ["next", "calendar", MORE, "folders"], more: ["a/x main"] });
});

test("till turned on or off, the tab bar has 更多 for a plugin's page shown, not for the filters' or a panel", () => {
  const tab = (here: string[], k = {}) => arranged({ ...kept(), ...k }, [...own, ...here], false).tab;
  expect(tab(["a/x main"])).toBe(true);
  expect(tab(["filter 1", panelKey("a/x mini")])).toBe(false);
  expect(tab(["a/x main"], { hidden: ["a/x main"] })).toBe(false);
  expect(tab(["a/x main"], { tab: false })).toBe(false);
  expect(tab(["filter 1"], { tab: true })).toBe(true);
});

test("on a full tab bar 更多 takes the place of the last page of a plugin or a filter, first behind it, and gives it back turned off", () => {
  // As 1.3 kept it, which had no 更多 on the tab bar.
  const k = kept({ bar: ["filter 1", "next", "calendar", MORE, "folders", "settings"], order: ["a/x main"] });
  const here = [...own, "filter 1", "a/x main"];
  expect(arranged(k, here, false)).toEqual({ bar: [TAB, "next", "calendar", "folders", "settings"], more: ["filter 1", "a/x main"], tab: true, past: ["filter 1"] });
  expect(arranged({ ...k, tab: false }, here, false)).toMatchObject({ bar: ["filter 1", "next", "calendar", "folders", TAB, "settings"], more: ["a/x main"], past: [] });
  // Room for it: before 设置, nothing else moved.
  expect(arranged(kept({ bar: ["next", "filter 1", MORE, "settings"], order: ["calendar", "folders", "a/x main"] }), here, false)).toMatchObject({ bar: ["next", "filter 1", TAB, "settings"], past: [] });
});

test("a page moved off the tab bar is where it was put; one of a plugin off keeps its place", () => {
  const here = [...own, "a/x main"];
  const k = kept({ bar: ["gone/p main", "a/x main", MORE, "folders", TAB, "settings"], order: ["next", "calendar"] });
  expect(arranged(k, here, false)).toMatchObject({ bar: ["a/x main", "folders", TAB, "settings"], more: ["next", "calendar"], tab: false });
  expect(arranged(k, [...here, "gone/p main"], false).bar).toEqual(["gone/p main", "a/x main", "folders", TAB, "settings"]);
});

test("a plugin back on finding the tab bar full puts its page first of the others", () => {
  const k = { ...kept({ bar: ["next", "a/x main", "filter 1", "folders", MORE, TAB, "settings", "b/y main"], order: ["calendar"] }), tab: false };
  expect(arranged(k, [...own, "a/x main", "filter 1", "b/y main"], false)).toMatchObject({ bar: ["next", "a/x main", "filter 1", "folders", TAB, "settings"], more: ["b/y main", "calendar"] });
});

test("the sidebar takes any number of pages, of which a narrow window's tab bar has the first it has room for", () => {
  const pages = ["filter 1", "filter 2", "a/x main"];
  const now = arrangedAs(kept(), [...wide, ...pages], { bar: ["next", ...pages, "calendar", MORE, "folders"], more: [] });
  expect(arranged(kept(now), [...wide, ...pages], true)).toMatchObject({ bar: ["next", ...pages, "calendar", MORE, "folders"], more: [] });
  expect(arranged(kept(now), [...own, ...pages], false)).toMatchObject({ bar: ["next", "calendar", "folders", TAB, "settings"], more: pages });
});

test("arranged on a computer, what it doesn't list keeps its place, and the folders are in the sidebar wherever the tab bar has them", () => {
  const k = kept({ bar: ["settings", TAB, "next", MORE, "calendar"], order: ["folders", "a/x main"] });
  const here = [...wide, "a/x main"];
  expect(arranged(k, here, true)).toMatchObject({ bar: ["next", MORE, "calendar", "folders"], more: ["a/x main"] });
  const now = arrangedAs(k, here, { bar: ["next", "a/x main", MORE, "calendar", "folders"], more: [] });
  expect(now).toEqual({ bar: [TAB, "next", "a/x main", MORE, "calendar", "folders", "settings"], order: [] });
});

test("arranged on a phone, the sidebar's 更多 stays before what it was before for a window turned wide", () => {
  const here = [...own, "filter 1"];
  expect(arrangedAs(kept(), here, { bar: [TAB, "next", "filter 1", "calendar", "folders"], more: ["settings"] }).bar).toEqual([TAB, "next", "filter 1", "calendar", MORE, "folders"]);
  expect(arrangedAs(kept(), here, { bar: ["next", TAB], more: ["calendar", "folders", "filter 1", "settings"] }).bar).toEqual(["next", TAB, MORE]);
});

// The settings' rows: the first part's heading (0), its pages, the other heading, the others; places in the rows without the one dragged.
const others = ["a/x main", "filter 2"];

test("a page goes anywhere, over the first heading too, and 更多 stays in the first part", () => {
  expect(placesOf(["next", "folders", MORE], others, 3, true, false)).toEqual([0, 1, 2, 3]);
  expect(placesOf(["next", "folders", TAB], others, 3, false, true)).toEqual([0, 1, 2, 3]);
  expect(placesOf(["next", "folders", "settings"], others, 1, false, true)).toEqual([0, 1, 2, 3, 4, 5, 6]);
});

test("a page goes on to the tab bar only while it has room, which 更多 takes while on, into the sidebar always", () => {
  expect(placesOf(["next", TAB, "folders", "settings"], others, 6, false, true)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  const full = ["next", "calendar", "folders", TAB, "settings"];
  expect(placesOf(full, others, 7, false, true)).toEqual([7, 8]);
  expect(placesOf(full, others, 7, false, false)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  expect(placesOf(["next", "calendar", "filter 1", MORE, "folders"], others, 7, true, false)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test("a plugin's panel goes anywhere in the sidebar, never on the tab bar", () => {
  const panel = panelKey("a/x mini");
  const k = kept({ bar: ["next", panel, MORE, "folders", TAB, "settings"], order: ["calendar"] });
  expect(arranged(k, [...wide, panel], true).bar).toEqual(["next", panel, MORE, "folders"]);
  expect(arranged(k, [...own, panel], false)).toMatchObject({ bar: ["next", "folders", TAB, "settings"], more: ["calendar", panel] });
  expect(placesOf(["next", "folders"], ["calendar", panel], 5, false, false)).toEqual([4, 5]);
  expect(placesOf(["next", MORE, "folders"], [panel], 5, true, false)).toEqual([0, 1, 2, 3, 4, 5]);
});

test("the tree of folders stays out of 更多 in the sidebar", () => {
  expect(placesOf(["next", MORE, "folders"], others, 3, true, false)).toEqual([0, 1, 2, 3]);
});

const from12 = (was: object, wide: boolean) => {
  localStorage.setItem("nexttodo.pluginPages:me", JSON.stringify(was));
  takeOverPages(wide);
  expect(localStorage).toHaveLength(1);
  return JSON.parse(localStorage.getItem(`${PAGES}me`)!);
};

test("let go in the sidebar, a page goes after the one above it, in the same part, 更多's heading having its pages after it", () => {
  const now = { bar: ["next", "calendar", "folders", TAB, "settings"], more: ["a/x main", "b/y main"] };
  const on = (key: string, after: string | undefined, wide = false, folded = false) => putAt(now, key, spotAfter(after, now.more, wide, folded));
  expect(on("b/y main", "next")).toEqual({ bar: ["next", "b/y main", "calendar", "folders", TAB, "settings"], more: ["a/x main"] });
  expect(on("calendar", undefined).bar.slice(0, 2)).toEqual(["calendar", "next"]);
  expect(on("b/y main", MORE).more).toEqual(["b/y main", "a/x main"]);
  expect(on("calendar", "a/x main")).toEqual({ bar: ["next", "folders", TAB, "settings"], more: ["a/x main", "calendar", "b/y main"] });
  // Folded, the group takes it in on a phone, where nothing goes after it; on a computer it goes after the group.
  expect(on("calendar", MORE, false, true).more[0]).toBe("calendar");
  const computer = { bar: ["next", "calendar", MORE, "folders"], more: ["a/x main"] };
  expect(putAt(computer, "calendar", spotAfter(MORE, computer.more, true, true)).bar).toEqual(["next", MORE, "calendar", "folders"]);
  expect([joinsBar("a/x main", now.bar, false), joinsBar("a/x main", now.bar, true), joinsBar(panelKey("a/x mini"), now.bar, false)]).toEqual([true, false, false]);
});

test("a computer arranged in 1.2, which had the tree of folders last whatever the order, goes on having it so", () => {
  const was = { bar: ["next", "folders", "calendar", MORE, "settings"], order: ["a/x main"], hidden: ["a/x main"], last: null };
  expect(from12(was, true)).toEqual({ order: was.order, hidden: was.hidden, bar: ["next", "calendar", MORE, "settings", "folders"] });
});

test("a phone arranged in 1.2 goes on as it was, 更多 where it was and showing the page it showed", () => {
  const here = [...own, "a/x main", "b/y main"];
  const now = from12({ order: ["b/y main", "a/x main"], hidden: [], last: "a/x main" }, false);
  expect(now.last).toBe("a/x main");
  expect(arranged(now, here, false)).toMatchObject({ bar: ["next", "calendar", "folders", TAB, "settings"], more: ["b/y main", "a/x main"] });
  const put = { bar: ["b/y main", MORE, "next", "settings"], order: ["calendar", "folders"], hidden: [], last: null };
  expect(arranged(from12(put, false), here, false)).toMatchObject({ bar: ["b/y main", TAB, "next", "settings"], more: ["calendar", "folders", "a/x main"] });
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
