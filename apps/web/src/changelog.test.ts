// Which releases a device is told of after an update, which goes by what the device had stored when
// the app opened, and how the changes of several are listed together.

import { beforeEach, expect, test, vi } from "vitest";
import type { Release } from "./changelog";
import { newer } from "./updates";

beforeEach(() => {
  localStorage.clear();
  // A release build. Taken away rather than set to false: in tests, env values are strings.
  vi.stubEnv("WEB_DEV", undefined);
  // Later than any release, so that all of them are out by now.
  vi.stubEnv("WEB_VERSION", "99.0.0");
});

/** The app as it opens with `stored` on the device. */
async function open(stored: Record<string, string>) {
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
  vi.resetModules();
  return import("./changelog");
}

test("a device updated from a version that noted none is told of those since 0.1.201", async () => {
  const { releases, unseen } = await open({ "nexttodo.count": "1" });
  const news = (await unseen())!;
  expect(news.since).toBe("0.1.201");
  expect(news.releases[0].version).toBe((await releases())[0].version);
  expect(news.releases.map((r) => r.version)).not.toContain("0.1.201");
});

test("a device opening the app for the first time is told of none, signed in to meanwhile or not", async () => {
  const { unseen } = await open({});
  expect(await unseen()).toBeNull();
  localStorage.setItem("nexttodo.count", "1");
  expect(await unseen()).toBeNull();
});

test("what the next release brings is told of only once it is out", async () => {
  const { released } = await open({});
  const changelog = "# 更新日志\n\n## 未发布\n\n### 新功能\n\n#### 事项\n\n- a\n\n## 1.0.0 · 2026-12-11\n\n### 修复\n\n#### 日历\n\n- b\n";
  expect(released(changelog)).toEqual([{ version: "1.0.0", date: "2026-12-11", changes: [{ kind: "修复", area: "日历", text: "b", version: "1.0.0" }] }]);
});

test("the changelogs in both languages tell of the same releases on the same days, and of the same to come, each change under the same kind and area", async () => {
  const { HEADINGS, parse } = await open({});
  const places = (changelog: string, { kinds, areas }: (typeof HEADINGS)["zh"]) =>
    parse(changelog).map(({ version, date, changes }) => ({
      // 未发布 and Unreleased, for what is to come.
      version: date && version,
      date,
      // None only for releases from before areas.
      changes: changes.map((c) => ({ kind: kinds.indexOf(c.kind), area: !c.area && newer("1.0.822", version) ? "" : areas.indexOf(c.area) })),
    }));
  const zh = places((await import("../../../CHANGELOG.md?raw")).default, HEADINGS.zh);
  const en = places((await import("../../../CHANGELOG.en.md?raw")).default, HEADINGS.en);
  expect(en).toEqual(zh);
  expect([...zh, ...en].flatMap((r) => r.changes).filter(({ kind, area }) => kind < 0 || area === -1)).toEqual([]);
});

test("the changelog in English is written in English signs, straight quotes among them", async () => {
  const text = (await import("../../../CHANGELOG.en.md?raw")).default;
  expect(text.split("\n").filter((line) => /[“”‘’\u3000-\u303f\uff00-\uffef]/.test(line))).toEqual([]);
});

test("the changes of several releases are listed by kind, then by area in its order, those of no area last, the latest release first in each", async () => {
  const { byKind } = await open({});
  const release = (version: string, changes: [string, string, string][]): Release => ({
    version,
    date: "",
    changes: changes.map(([kind, area, text]) => ({ kind, area, text, version })),
  });
  const listed = byKind([
    release("1.0.3", [["修复", "提醒", "c"], ["新功能", "插件", "e"]]),
    release("1.0.2", [["新功能", "事项", "a"], ["改进", "日历", "b"], ["修复", "提醒", "d"]]),
    release("0.1.9", [["新功能", "", "f"]]),
  ]);
  expect(listed.map(({ kind, count, areas }) => [kind, count, areas.map(({ name, changes }) => [name, changes.map((c) => `${c.text} ${c.version}`)])])).toEqual([
    ["新功能", 3, [["事项", ["a 1.0.2"]], ["插件", ["e 1.0.3"]], ["", ["f 0.1.9"]]]],
    ["改进", 1, [["日历", ["b 1.0.2"]]]],
    ["修复", 2, [["提醒", ["c 1.0.3", "d 1.0.2"]]]],
  ]);
});
