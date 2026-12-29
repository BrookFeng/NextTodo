import { afterEach, expect, test } from "vitest";
import type { Dependency } from "./api/types/Dependency";
import type { Enabled } from "./api/types/Enabled";
import type { Show } from "./api/types/Show";
import type { Snapshot } from "./api/types/Snapshot";
import type { Task } from "./api/types/Task";
import { Board, type FolderPicks } from "./domain/board";
import { doneByDay } from "./domain/calendar";
import { ALL, type NextFilter, chosenFilter, doneIn, editedFilter, filterOf, filterText, folderTick, keptFilter, listTick, nextFilter, pageCounts, putOn, readyIn, sameFilter, savedFilter, savedOne, setFilter, stillPicked, takeOverWithin, takesIn, tickFolder, tickList, widgetFilter } from "./next-filter";
import { emptySnapshot } from "./domain/data";

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const of = (n: number | null) => (n === null ? null : id(n));
// Folders 10, 11 inside it, and 12 inside that.
const folders = [10, 11, 12].map((n) => ({ id: id(n), parent_id: of(n === 10 ? null : n - 1), name: `f${n}`, sort_key: `a${n}`, color: null, icon: null, description: "", created_at: 0, updated_at: 0 }));
const task = (n: number, title: string): Task => ({
  id: id(n), number: n, folder_id: null, title, description: "", done_at: null, dropped: false, start: null, due: null, sort_key: `a${n}`,
  created_at: 0, updated_at: 0, assignees: [], created_by: ME, updated_by: ME, created_via: null, updated_via: null,
});

const board = (on: Enabled) => {
  const manifest = { name: { en: "Quadrants" }, description: { en: "Important and urgent" }, author: { name: "A" }, version: "1.0.0", api: "1.2", categories: ["tool" as const], icon: "icon.svg", screens: ["phone" as const], badges: { filter: true } };
  const snapshot: Snapshot = {
    ...emptySnapshot(),
    tasks: [task(1, "交报告"), task(2, "买菜"), task(3, "读书")],
    plugins: [{ id: "file/quadrants", on, package: { manifest, file: id(90), size: 10, installed_at: 0, updated_at: 0, generation: id(90) } }],
    plugin_badges: [
      { plugin: "file/quadrants", task: id(1), text: "重要且紧急", color: "error", rank: 1 },
      { plugin: "file/quadrants", task: id(2), text: "不重要", color: "neutral", rank: 4 },
    ],
  };
  return new Board(snapshot, { today: "2026-11-12", time: "09:00" }, ME);
};

afterEach(() => localStorage.clear());

test("“接下来” lists the tasks with the badges picked of a plugin here, and goes by none of one off here, which stay picked", () => {
  setFilter(ME, "next", { badges: { "file/quadrants": ["重要且紧急"] } }, null);
  const titles = (b: Board) => readyIn(b, nextFilter(b)).map((t) => t.title);
  expect(titles(board("all"))).toEqual(["交报告"]);
  expect(titles(board("none"))).toEqual(["交报告", "买菜", "读书"]);
  expect(titles(board("all"))).toEqual(["交报告"]);
});

test("a widget's filter goes by no badges, whatever it is handed", () => {
  const b = board("all");
  const handed = JSON.stringify({ folders: [null], tags: [], badges: { "file/quadrants": ["重要且紧急"] } });
  expect(widgetFilter(b, handed)).toEqual(ALL);
  expect(readyIn(b, widgetFilter(b, handed))).toHaveLength(3);
  expect(chosenFilter({ ...ALL, ...{ badges: { "file/quadrants": ["重要且紧急"] } } })).toBeUndefined();
});

test("a widget set in 1.2 to list the days to come goes on so", () => {
  const b = board("all");
  expect(widgetFilter(b, JSON.stringify({ folders: [null], tags: [], within: 7 }))).toEqual({ ...ALL, due: "week" });
  localStorage.setItem(`widget-within:widget-2:${ME}`, "0");
  takeOverWithin();
  expect([localStorage.getItem(`widget-within:widget-2:${ME}`), localStorage.getItem(`widget-due:widget-2:${ME}`)]).toEqual([null, JSON.stringify("today")]);
});

test("a saved filter is the one a widget's is, but for the badges it picks or takes out, which a widget has none of", () => {
  const b = board("all");
  const c = new Board({ ...b.snapshot, folders }, b.now, ME);
  const saved = [{ name: "工作", folders: [id(10)], except_badges: { "file/quadrants": ["不重要"] } }];
  expect(savedOne(c, { ...ALL, folders: [id(10)] }, saved, false)).toBe(saved[0]);
  expect(savedOne(c, { ...ALL, folders: [id(10)] }, saved, true)).toBeUndefined();
});

test("a folder taken out of those ticked leaves out what is in it, the nearest ticked or taken out deciding, and so do tags", () => {
  const b = board("all");
  const [a, d, e] = b.snapshot.tasks;
  const c = new Board({ ...b.snapshot, folders, tasks: [{ ...a, folder_id: id(10) }, { ...d, folder_id: id(11) }, { ...e, folder_id: id(12), tags: ["晚上"] }] }, b.now, ME);
  const titles = (f: Partial<typeof ALL>) => readyIn(c, { ...ALL, ...f }).map((t) => t.title);
  expect(titles({ except_folders: [id(11)] })).toEqual(["交报告"]);
  expect(titles({ folders: [null, id(12)], except_folders: [id(11)] })).toEqual(["交报告", "读书"]);
  expect(titles({ except_tags: ["晚上"] })).toEqual(["交报告", "买菜"]);
});

test("only the starred ones, kept across a reload, and as a widget keeps it", () => {
  const b = board("all");
  const [a, ...rest] = b.snapshot.tasks;
  const c = new Board({ ...b.snapshot, tasks: [{ ...a, starred: true }, ...rest] }, b.now, ME);
  setFilter(ME, "next", { starred: true }, null);
  expect(readyIn(c, nextFilter(c)).map((t) => t.title)).toEqual([a.title]);
  expect(readyIn(c, { ...nextFilter(c), tags: ["晚上"] })).toEqual([]);
  const chosen = chosenFilter(nextFilter(c));
  expect(widgetFilter(c, chosen)).toEqual({ ...ALL, starred: true });
  setFilter(ME, "next", { starred: false }, null);
  expect(readyIn(c, nextFilter(c))).toHaveLength(3);
});

test("a saved filter set on the calendar, which has days of its own, filters it by all but when it is due", () => {
  const b = board("all");
  const saved = savedFilter(b, { due: "today", starred: true });
  for (const page of ["next", "calendar"] as const) setFilter(ME, page, saved, null);
  expect(keptFilter(filterOf(b, "next"))).toEqual({ due: "today", starred: true });
  expect(keptFilter(filterOf(b, "calendar"))).toEqual({ starred: true });
});

test("ticking a folder ticks or unticks all inside it, those inside it taken out or ticked again on their own", () => {
  const b = board("all");
  const c = new Board({ ...b.snapshot, folders }, b.now, ME);
  let picks: FolderPicks = { folders: [null], except_folders: [] };
  const click = (f: number | null) => (picks = tickFolder(c, picks, of(f), folderTick(c, picks, of(f)) !== true));
  const ticks = () => [null, 10, 11, 12].map((f) => folderTick(c, picks, of(f)));
  click(11);
  expect(picks).toEqual({ folders: [null], except_folders: [id(11)] });
  expect(ticks()).toEqual(["mixed", "mixed", false, false]);
  click(12);
  expect(ticks()).toEqual(["mixed", "mixed", "mixed", true]);
  click(11);
  expect(picks).toEqual({ folders: [null], except_folders: [] });
  click(null);
  expect(ticks()).toEqual([false, false, false, false]);
  click(11);
  click(12);
  expect(picks).toEqual({ folders: [id(11)], except_folders: [id(12)] });
  expect(ticks()).toEqual(["mixed", "mixed", "mixed", false]);
});

test("without what is in them, each folder is ticked by itself, the root too", () => {
  const b = board("all");
  const c = new Board({ ...b.snapshot, folders }, b.now, ME);
  let picks: FolderPicks = { folders: [id(11)], except_folders: [], direct: true };
  const ticks = () => [null, 10, 11, 12].map((f) => folderTick(c, picks, of(f)));
  expect(ticks()).toEqual([false, false, true, false]);
  picks = tickFolder(c, picks, null, true);
  expect(ticks()).toEqual([true, false, true, false]);
  picks = tickFolder(c, picks, id(11), false);
  expect(picks).toEqual({ folders: [null], except_folders: [], direct: true });
});

test("the page of a filter whose folders are all gone lists nothing, not all", () => {
  const b = board("all");
  const gone = { name: "旧项目", page: id(70), folders: [id(80)] };
  expect(pageCounts(b, [gone, { name: "全部", page: id(71) }])).toEqual(new Map([[id(70), 0], [id(71), 3]]));
  expect(readyIn(b, savedFilter(b, gone))).toHaveLength(3);
});

test("changing one thing a saved filter picks by leaves the others as saved, though not here now", () => {
  const gone = { folders: [id(80)], badges: { "file/off": ["重要"] } };
  expect(editedFilter(gone, { starred: true })).toEqual({ ...gone, starred: true });
  expect(editedFilter(gone, { folders: [null], except_folders: [], direct: false })).toEqual({ badges: gone.badges });
});

test("the days ahead and those with no deadline count only where a filter picks by days, and are there again once it does", () => {
  const b = new Board(emptySnapshot(), { today: "2026-11-12" }, ME);
  const picks = () => keptFilter(filterOf(b, "next"));
  setFilter(ME, "next", { due: "week", days: 14, undated: true });
  expect([picks(), filterText(b, filterOf(b, "next"))]).toEqual([{ due: "week", days: 14, undated: true }, "14 天内和无截止"]);
  setFilter(ME, "next", { due: "today" });
  expect(picks()).toEqual({ due: "today", undated: true });
  setFilter(ME, "next", { due: "none" });
  expect([picks(), filterText(b, filterOf(b, "next"))]).toEqual([{ due: "none" }, "无截止"]);
  setFilter(ME, "next", { due: "week" });
  expect(picks()).toEqual({ due: "week", days: 14, undated: true });
  // Seven days are what there is without.
  setFilter(ME, "next", { days: 7, undated: undefined });
  expect(sameFilter(filterOf(b, "next"), savedFilter(b, { due: "week" }))).toBe(true);
  // So too as a saved one is edited, till it is changed elsewhere.
  const by = { due: "none" as const, days: 14, undated: true };
  expect([stillPicked(by, { due: "none" }), stillPicked(by, { due: "tomorrow" })]).toEqual([by, { due: "tomorrow" }]);
});

test("a task dropped on a filter's page gets what it lacks to be listed there, where that is one thing", () => {
  const on = (filter: Partial<NextFilter>, t: Partial<Task> = {}) => {
    const dropped = { ...task(1, "交报告"), ...t };
    const { op: _, id: __, ...changed } = putOn(new Board({ ...emptySnapshot(), folders, tasks: [dropped] }, board("all").now, ME), { ...ALL, ...filter }, dropped) ?? {};
    return changed;
  };
  const daily = { date: "2026-11-20", repeat: { every: 1, unit: "day" as const, from: "due" as const } };
  expect(on({ due: "today" })).toEqual({ due: { date: "2026-11-12" } });
  expect(on({ due: "tomorrow" }, { due: { date: "2026-11-20", time: "18:00" } })).toEqual({ due: { date: "2026-11-13", time: "18:00" } });
  expect(on({ due: "none" }, { due: { date: "2026-11-20" } })).toEqual({ due: null });
  expect(on({ starred: true, tags: ["早上"], folders: [id(10)] })).toEqual({ starred: true, tag: ["早上"], folder_id: id(10) });
  expect(on({ tags: ["早上", "晚上"], every_tag: true }, { tags: ["早上"] })).toEqual({ tag: ["晚上"] });
  expect(on({ folders: [null], direct: true }, { folder_id: id(12) })).toEqual({ folder_id: null });
  // Overdue, today's page lists it already, but not as due today.
  expect(on({ due: "today" }, { due: { date: "2026-11-10" } })).toEqual({ due: { date: "2026-11-12" } });
  expect([on({ due: "today" }, { due: { date: "2026-11-12", time: "18:00" } }), on({ due: "week" }, { due: { date: "2026-11-15" } })]).toEqual([{}, {}]);
  // Which day, tag or folder it doesn't say, or the repeat would be lost.
  expect([on({ due: "week" }), on({ tags: ["早上", "晚上"] }), on({ folders: [id(11), id(12)] }), on({ due: "none" }, { due: daily })]).toEqual([{}, {}, {}, {}]);
  // Kept out all the same, or ended.
  expect([on({ starred: true, except_tags: ["等人"] }, { tags: ["等人"] }), on({ starred: true, except_folders: [id(10)] }, { folder_id: id(11) }), on({ starred: true }, { done_at: 1 })]).toEqual([{}, {}, {}]);
});

test("a task dropped on a filter's page is taken only where the page lists it once changed", () => {
  const b = board("all");
  const on = (filter: Partial<NextFilter>, t: Partial<Task>, tasks: Task[] = [], dependencies: Dependency[] = []) => {
    const dropped = { ...task(1, "交报告"), ...t };
    return putOn(new Board({ ...emptySnapshot(), folders, tasks: [dropped, ...tasks], dependencies }, b.now, ME), { ...ALL, ...filter }, dropped) !== null;
  };
  // Its start goes with its deadline: put to today, it can be done, and is no longer waiting.
  const tomorrow = { start: "2026-11-13", due: { date: "2026-11-13" } };
  expect([on({ due: "today", state: "ready" }, tomorrow), on({ due: "today", state: "waiting" }, tomorrow)]).toEqual([true, false]);
  // One with no deadline of its own is due by what waits for it, till it has one.
  const report = { ...task(2, "开会"), due: { date: "2026-11-18" } };
  expect(on({ due: "today" }, {}, [report], [{ before: id(1), after: id(2), created_at: 0 }])).toBe(true);
  // Changed, it is no longer one left alone for days.
  expect(on({ idle: 7, tags: ["早上"] }, { updated_at: 0 })).toBe(false);
});

test("a task isn't taken into a plugin's folder kept out of 接下来, whose page lists nothing of it", () => {
  const kept = (show: Show[]) => ({ ...folders[0], id: id(13), plugin: { id: "file/quadrants", access: "edit" as const, show } });
  const on = (show: Show[]) => putOn(new Board({ ...emptySnapshot(), folders: [kept(show)], tasks: [task(1, "交报告")] }, board("all").now, ME), { ...ALL, folders: [id(13)] }, task(1, "交报告")) !== null;
  expect([on(["tree", "next"]), on(["tree"])]).toEqual([true, false]);
});

test("whether a page takes a task goes by its filter as it is now, by no badges say with plugins paused", () => {
  const b = board("all");
  const page = { name: "急", page: id(70), tags: ["工作"], badges: { "file/quadrants": ["重要且紧急"] } };
  const takes = ({ badges, ...rest }: typeof page, paused: boolean) => takesIn(b, paused ? rest : { ...rest, badges }, b.task(id(3))!);
  expect([takes(page, false), takes(page, true), takes(page, false)]).toEqual([false, true, false]);
});

test("a time of a repeating task done counts by the day it was due, not the next one", () => {
  const b = board("all");
  const daily: Task = { ...task(5, "背单词"), due: { date: "2026-11-13", repeat: { every: 1, unit: "day", from: "due" } }, completions: { count: 1, last: "2026-11-12" } };
  const c = new Board({ ...b.snapshot, tasks: [daily], completions: [{ task_id: id(5), due: "2026-11-12", done: "2026-11-12", again: 0 }] }, b.now, ME);
  const done = doneByDay(c).get("2026-11-12")!;
  expect(doneIn(c, { ...ALL, due: "today" }, done)).toHaveLength(1);
  expect(doneIn(c, { ...ALL, due: "tomorrow" }, done)).toEqual([]);
});

test("unticking a tag takes it out of all of them; once all are unticked, ticking one picks it", () => {
  const all = { only: [], except: [] };
  expect(tickList(all, ["早上"], false)).toEqual({ only: [], except: ["早上"] });
  expect(listTick({ only: [], except: ["早上"] }, ["早上", "晚上"])).toBe("mixed");
  expect(tickList(null, ["早上"], true)).toEqual({ only: ["早上"], except: [] });
  expect(tickList({ only: ["早上"], except: [] }, ["早上"], false)).toBeNull();
});
