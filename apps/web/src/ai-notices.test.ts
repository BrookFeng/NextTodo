import { beforeEach, expect, test, vi } from "vitest";
import type { AiJob } from "./api/types/AiJob";
import type { Effect } from "./api/types/Effect";
import type { ForPlugins } from "./api/types/ForPlugins";
import type { LogEntry } from "./api/types/LogEntry";
import type { PluginCall } from "./api/types/PluginCall";
import type { Task } from "./api/types/Task";
import { aiNotices, aiTap, noteAsked, noteRun, tellEnded, undoes } from "./ai-notices";

// A phone, whose notifications have buttons.
vi.mock(import("./plugins/can"), async (original) => {
  const { can } = await original();
  return { can: { ...can, notify: true, notifyActions: true } };
});

const ME = "019a4b2c-0000-7000-8000-0000000000ee";
const job = (id: string, state: AiJob["state"], error: string | null = null): AiJob => ({
  id,
  folder_id: null,
  kind: "organize",
  text: "买菜，交电费",
  local_time: "2026-12-19T10:00:00+08:00",
  state,
  error,
  suggestions: null,
  created_at: 0,
  updated_at: 0,
});
const task = (id: string, title: string): Task => ({
  id,
  number: 1,
  folder_id: null,
  title,
  description: "",
  done_at: null,
  dropped: false,
  start: null,
  due: null,
  sort_key: "a0",
  created_at: 0,
  updated_at: 0,
  assignees: [],
  created_by: ME,
  updated_by: ME,
  created_via: "AI 整理",
  updated_via: "AI 整理",
});
const entry = (id: string, effects: Effect[], actor: string | null = "AI 整理"): LogEntry => ({ seq: 1, id, user: ME, actor, plugin: null, effects, created_at: Date.now() });
/** Asked for here, as a change made on this device puts it in line. */
const ask = (id: string) => noteAsked(ME, [{ kind: "ai_job", before: null, after: job(id, "waiting") }]);
const added = (id: string, j: string, ...titles: string[]) =>
  entry(id, [...titles.map((t, i): Effect => ({ kind: "task", before: null, after: task(`${id}-${i}`, t) })), { kind: "ai_job", before: job(j, "running"), after: null }]);

beforeEach(() => localStorage.clear());

test("a job asked for here that adds tasks while the app is out of sight is told once, naming the first few, with 撤销", () => {
  ask("j1");
  const e = added("m1", "j1", "买菜", "交电费", "写周报", "跑步");
  tellEnded(ME, [e], true);
  // Heard in another window too, it is told no more.
  tellEnded(ME, [e], true);
  const [n, ...more] = aiNotices(ME, false);
  expect(more).toEqual([]);
  expect([n.title, n.body, n.open.startsWith("nexttodo://page/added/m1?"), n.actions?.map((a) => a.title), n.card]).toEqual(["AI 整理完成，已添加 4 项", "买菜、交电费、写周报…", true, ["撤销"], false]);
  // Hidden, only how many.
  expect(aiNotices(ME, true).map((h) => [h.title, h.body])).toEqual([["AI 整理完成，已添加 4 项", ""]]);
});

test("one task added opens it", () => {
  ask("j1");
  tellEnded(ME, [added("m1", "j1", "买菜")], true);
  expect(aiNotices(ME, false)[0].open).toMatch(/^nexttodo:\/\/page\/\?open=m1-0&ai=j1&made=\d+$/);
});

test("failing, it says why and opens 接下来 to retry, without 撤销", () => {
  ask("j1");
  tellEnded(ME, [entry("m1", [{ kind: "ai_job", before: job("j1", "running"), after: job("j1", "failed", "余额不足") }])], true);
  const [n] = aiNotices(ME, false);
  expect([n.title, n.body, n.open.startsWith("nexttodo://page/?ai=j1&"), n.actions]).toEqual(["AI 整理失败", "余额不足", true, undefined]);
  expect(aiNotices(ME, true).map((h) => [h.title, h.body])).toEqual([["AI 整理失败", ""]]);
});

test("what plugins are to do of it is told with what was added, or by itself, and how that went", () => {
  const call = (state: PluginCall["state"]): PluginCall => ({ id: "c1", plugin: "habits", action: "add_habit", args: {}, summary: "添加习惯“喝水”", state });
  const left = (id: string, plugins: ForPlugins): AiJob => ({ ...job(id, "ready"), suggestions: [], plugins });
  const organized = (id: string, plugins: ForPlugins, ...titles: string[]) => {
    ask(id);
    const tasks = titles.map((t, i): Effect => ({ kind: "task", before: null, after: task(`${id}-${i}`, t) }));
    tellEnded(ME, [entry(`m-${id}`, [...tasks, { kind: "ai_job", before: job(id, "running"), after: left(id, plugins) }])], true);
    return aiNotices(ME, false).at(-1)!;
  };
  const both = organized("j1", { calls: [call("waiting")] }, "交周报");
  expect([both.title, both.body]).toEqual(["AI 整理完成，已添加 1 项，另有插件动作待确认", "交周报"]);
  const alone = organized("j2", { calls: [call("waiting")] });
  expect([alone.title, alone.body]).toEqual(["AI 整理完成，有插件动作待确认", "添加习惯“喝水”"]);
  const cannot = organized("j3", { calls: [], cannot: ["没有删除习惯的动作"] });
  expect([cannot.title, cannot.body]).toEqual(["插件无法处理", "没有删除习惯的动作"]);
  // Done without asking, it is told of as that ends.
  ask("j4");
  const running: AiJob = { ...left("j4", { calls: [call("running")] }), state: "running", suggestions: null };
  tellEnded(ME, [entry("m-j4", [{ kind: "ai_job", before: job("j4", "running"), after: running }])], true);
  expect(aiNotices(ME, false)).toHaveLength(3);
  const done = left("j4", { calls: [call({ done: { made: ["m1"] } })] });
  const ends = entry("m-j4-done", [{ kind: "ai_job", before: running, after: done }, { kind: "ai_job", before: done, after: null }]);
  tellEnded(ME, [ends], true);
  const ran = aiNotices(ME, false).at(-1)!;
  expect([ran.title, ran.body, ran.actions?.map((a) => a.title)]).toEqual(["插件动作已完成", "添加习惯“喝水”", ["撤销"]]);
  expect(undoes(aiTap(ME, new URL(ran.actions![0].open).searchParams)!.notice)).toBe("m-j4-done");

  // Had done here, it waits no more; and how that goes is told out of sight too, with nothing to undo where nothing was changed.
  noteRun(ME, "j2");
  expect(aiNotices(ME, false).map((n) => n.title)).toEqual([both.title, cannot.title]);
  const going: AiJob = { ...left("j2", { calls: [call("running")] }), state: "running", suggestions: null };
  tellEnded(ME, [entry("m-j2-run", [{ kind: "ai_job", before: left("j2", { calls: [call("waiting")] }), after: going }], null)], true);
  tellEnded(ME, [entry("m-j2-end", [{ kind: "ai_job", before: going, after: left("j2", { calls: [call({ failed: { why: "名字不能用", unsure: false } })] }) }])], true);
  const failed = aiNotices(ME, false).at(-1)!;
  expect([failed.title, failed.body, failed.actions]).toEqual(["插件动作执行失败", "名字不能用", undefined]);
});

test("nothing is told in sight, by the snackbar then, nor of a job asked for elsewhere, nor of one the user deleted", () => {
  ask("j1");
  tellEnded(ME, [added("m1", "j1", "买菜")], false);
  // Told then: heard later in a window out of sight, no more.
  tellEnded(ME, [added("m1", "j1", "买菜")], true);
  tellEnded(ME, [added("m2", "j2", "交电费")], true);
  ask("j3");
  tellEnded(ME, [entry("m3", [{ kind: "ai_job", before: job("j3", "waiting"), after: null }], null)], true);
  expect(aiNotices(ME, false)).toEqual([]);
});

test("starting is no end: it is still told as it ends", () => {
  ask("j1");
  tellEnded(ME, [entry("m1", [{ kind: "ai_job", before: job("j1", "waiting"), after: job("j1", "running") }])], true);
  expect(aiNotices(ME, false)).toEqual([]);
  tellEnded(ME, [added("m2", "j1", "买菜")], true);
  expect(aiNotices(ME, false)).toHaveLength(1);
});

test("a tap takes it off, on 撤销 too, once", () => {
  ask("j1");
  tellEnded(ME, [added("m1", "j1", "买菜", "交电费")], true);
  const [n] = aiNotices(ME, false);
  const tapped = aiTap(ME, new URL(n.actions![0].open).searchParams);
  expect([tapped?.action, tapped?.notice.added]).toEqual(["undo", { count: 2, change: "m1" }]);
  expect(aiTap(ME, new URL(n.open).searchParams)).toBeNull();
  expect(aiNotices(ME, false)).toEqual([]);
});

test("a report asked for here is told once written: by a notification opening it out of sight, else by the snackbar", () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 21, 9, 30), toFake: ["Date"] });
  const report = (id: string, state: AiJob["state"]): AiJob => ({ ...job(id, state), kind: "recap", text: "", recap: { from: "2026-12-14", to: "2026-12-20" } });
  const written = (id: string) => entry(`m-${id}`, [{ kind: "ai_job", before: report(id, "running"), after: { ...report(id, "ready"), report: "## 做成了什么" } }]);
  for (const id of ["r1", "r2"]) noteAsked(ME, [{ kind: "ai_job", before: null, after: report(id, "waiting") }]);
  expect(tellEnded(ME, [written("r1")], false).map((j) => j.id)).toEqual(["r1"]);
  expect(aiNotices(ME, false)).toEqual([]);
  expect(tellEnded(ME, [written("r2")], true)).toEqual([]);
  const [n, ...more] = aiNotices(ME, false);
  expect(more).toEqual([]);
  expect([n.title, n.body]).toEqual(["AI 总结已生成", "12月14日 – 20日"]);
  expect(n.open).toMatch(/^nexttodo:\/\/page\/done\?report=r2&ai=r2&/);
  // Heard again, in another window say, it is told no more.
  expect(tellEnded(ME, [written("r1"), written("r2")], false)).toEqual([]);
  vi.useRealTimers();
});
