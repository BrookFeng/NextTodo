import { expect, test } from "vitest";
import type { Permission } from "../api/types/Permission";
import type { Plugin } from "../api/types/Plugin";
import type { Task } from "../api/types/Task";
import { Board } from "./board";
import { toBeDone } from "./card-done";
import { emptySnapshot } from "./data";

const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [work, home] = [id(1), id(2)];
const daily: Task["due"] = { date: "2026-11-12", repeat: { every: 1, unit: "day", from: "due" } };

/** What a button for `task`, in 工作 or at the root, of a card of a plugin with these `permissions` and this `scope` does. */
const tapped = (task: Partial<Task>, due?: string, permissions: Permission[] = ["write"], scope?: string[]) => {
  const folder = (id: string, name: string) => ({ id, parent_id: null, name, sort_key: "a0", color: null, icon: null, description: "", created_at: 0, updated_at: 0 });
  const plugin = { id: "file/p", package: { manifest: { permissions } }, ...(scope && { scope }) } as unknown as Plugin;
  const t: Task = { id: id(9), number: 9, folder_id: work, title: "跑步", description: "", due: null, start: null, starred: false, assignees: [], sort_key: "a0", created_at: 0, updated_at: 0, done_at: null, ...task } as Task;
  const all = { ...emptySnapshot(), folders: [folder(work, "工作"), folder(home, "家")], tasks: [t], plugins: [plugin] };
  const done = toBeDone({ board: new Board(all, { today: "2026-11-12", time: "09:00" }, "me"), all }, plugin, t.id, due);
  return typeof done === "string" ? done : done.title;
};

test("a card's button marks done what its plugin could by itself: with write, in the folders the user gives it now", () => {
  expect(tapped({})).toBe("跑步");
  expect(tapped({}, undefined, ["read"])).toBe("插件无修改事项的权限");
  expect(tapped({}, undefined, ["write"], [work])).toBe("跑步");
  expect(tapped({}, undefined, ["write"], [home])).toBe("插件只能修改选定的文件夹中的事项");
  expect(tapped({ folder_id: null }, undefined, ["write"], [work])).toBe("插件只能修改选定的文件夹中的事项");
});

test("of a repeating task it marks done the time the card says alone, so that a tap on a card left behind does no other", () => {
  expect(tapped({ due: daily }, "2026-11-12")).toBe("跑步");
  expect(tapped({ due: daily }, "2026-11-11")).toBe("“跑步”的这一次已完成或已改期");
  expect(tapped({ due: daily })).toBe("卡片没有写明完成“跑步”的哪一次，请打开事项完成");
  expect(tapped({ due: { date: "2026-11-12" } })).toBe("跑步");
});

test("what has ended or is paused it leaves, saying so", () => {
  expect(tapped({ done_at: 1 })).toBe("“跑步”已完成");
  expect(tapped({ done_at: 1, dropped: true })).toBe("“跑步”已放弃");
  expect(tapped({ paused: true })).toBe("“跑步”已暂停，请先恢复");
});
