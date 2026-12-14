import { describe, expect, it } from "vitest";
import type { Device } from "../api/types/Device";
import type { Op } from "../api/types/Op";
import type { PluginId } from "../api/types/PluginId";
import { type Base, apply, fromSnapshot, toSnapshot } from "./apply";
import { type Enabling, onlyOwn, seenBy, turned } from "./plugins";

const on = (on: Enabling["on"]): Enabling => ({ on });

const device = (id: string, kind: Device["kind"]): Device => ({ id, name: id, app: kind === "phone" ? "ios" : "browser", kind, pin: false, locked: false });
const [phone, tablet, mac, pc] = [device("1", "phone"), device("2", "phone"), device("3", "computer"), device("4", "computer")];
const devices = [phone, tablet, mac];

describe("turning a plugin on or off on this device", () => {
  it("adds this one to those it was on, whose kind may not be this one's", () => {
    expect(turned(on("phones"), mac.id, "computer", [...devices, pc], true)).toEqual(["1", "2", "3"]);
    expect(turned(on(["2"]), phone.id, "phone", devices, true)).toEqual(["1", "2"]);
  });

  it("turns one back on for all devices, those to come too, once it is on every one", () => {
    expect(turned(on(["1", "2"]), mac.id, "computer", devices, true)).toBe("all");
    expect(turned(on("phones"), mac.id, "computer", devices, true)).toBe("all");
  });

  it("turns one off nowhere on for all devices, and one for a single device for this one alone", () => {
    expect(turned(on("none"), mac.id, "computer", devices, true)).toBe("all");
    expect(turned({ on: "none", single: true }, mac.id, "computer", devices, true)).toEqual(["3"]);
  });

  it("leaves the others on, as they were, as it turns off here", () => {
    expect(turned(on("all"), tablet.id, "phone", devices, false)).toEqual(["1", "3"]);
    expect(turned(on("phones"), tablet.id, "phone", devices, false)).toEqual(["1"]);
    expect(turned(on(["2"]), tablet.id, "phone", devices, false)).toBe("none");
    expect(turned(on("all"), mac.id, "computer", [mac], false)).toBe("none");
  });

  it("changes nothing where it is so already, and what the server runs everywhere or nowhere", () => {
    expect(turned(on("phones"), phone.id, "phone", devices, true)).toBe("phones");
    expect(turned({ on: "all", server: true }, mac.id, "computer", devices, false)).toBe("none");
    expect(turned({ on: "none", server: true }, phone.id, "phone", devices, true)).toBe("all");
  });
});

describe("what a plugin sees and changes of the user's todos", () => {
  const ME = "019a4b2c-0000-7000-8000-0000000000ee";
  const id = (n: number) => `019a4b2c-0000-7000-8000-${String(n).padStart(12, "0")}`;
  const [POMODORO, MOOD] = ["file/pomodoro", "file/mood"];
  const [work, code, inbox, habits, run, weekly, sum, mood, happy] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id);

  /** The user's 工作 and a task at the root; Pomodoro's hidden 习惯 and view-only 周报; Mood's hidden 心情. */
  function world(): Base {
    const d = fromSnapshot({ folders: [], tasks: [], dependencies: [], completions: [], attachments: [], ai_jobs: [], shares: [], people: [], prefs: {}, plugins: [], plugin_data: [], plugin_badges: [], reminder_handles: [] });
    const by = (plugin: PluginId | undefined, ops: Op[]) =>
      apply(d, ops, { me: ME, plugin, now: 1000, local: { today: "2026-11-20" }, effectsOf: () => undefined, effectsAfter: () => [], pluginOf: () => null, lastDone: () => undefined });
    by(undefined, [
      { op: "folder.create", id: work, name: "工作" },
      { op: "task.create", id: code, title: "写代码", folder_id: work },
      { op: "task.create", id: inbox, title: "买菜" },
    ]);
    by(POMODORO, [
      { op: "folder.create", id: habits, name: "习惯", access: "hidden" },
      { op: "task.create", id: run, title: "跑步", folder_id: habits, due: { date: "2026-11-20", repeat: { every: 1, unit: "day", from: "due" } } },
      { op: "folder.create", id: weekly, name: "周报", access: "view" },
      { op: "task.create", id: sum, title: "总结", folder_id: weekly },
    ]);
    by(MOOD, [
      { op: "folder.create", id: mood, name: "心情", access: "hidden" },
      { op: "task.create", id: happy, title: "开心", folder_id: mood },
    ]);
    return toSnapshot(d);
  }
  const names = (s: Base) => [s.folders.map((f) => f.name), s.tasks.map((t) => t.title)];

  it("sees its own folders without read, and with it all but other plugins' hidden ones", () => {
    const s = world();
    expect(names(seenBy(s, POMODORO, false))).toEqual([["习惯", "周报"], ["跑步", "总结"]]);
    expect(names(seenBy(s, POMODORO, true))).toEqual([["工作", "习惯", "周报"], ["写代码", "买菜", "跑步", "总结"]]);
    expect(names(seenBy(s, MOOD, false))).toEqual([["心情"], ["开心"]]);
  });

  it("changes its own folders and what is in them without write, those it makes on the way too", () => {
    const s = world();
    const own: Op[] = [
      { op: "task.update", id: run, done: true },
      { op: "completion.update", task_id: run, due: "2026-11-20", again: 0, done: "2026-11-19" },
      { op: "folder.create", id: id(10), name: "读书", access: "hidden" },
      { op: "task.create", id: id(11), title: "三体", folder_id: id(10) },
      { op: "dep.add", before: id(11), after: sum },
      { op: "folder.create", id: id(12), name: "周记", parent_id: id(10), access: "view" },
      { op: "folder.update", id: id(12), parent_id: null },
    ];
    expect(onlyOwn(own, s, POMODORO)).toBe(true);
    expect(onlyOwn(own, s, MOOD)).toBe(false);
  });

  it("needs write for anything reaching out of its folders", () => {
    const s = world();
    const out: Op[][] = [
      [{ op: "task.update", id: code, title: "改了" }],
      [{ op: "task.create", id: id(10), title: "新的" }],
      [{ op: "task.update", id: run, folder_id: work }],
      [{ op: "folder.update", id: weekly, parent_id: work }],
      [{ op: "dep.add", before: run, after: code }],
      [{ op: "folder.create", id: id(10), name: "读书" }],
    ];
    for (const ops of out) expect(onlyOwn(ops, s, POMODORO), JSON.stringify(ops)).toBe(false);
  });
});
