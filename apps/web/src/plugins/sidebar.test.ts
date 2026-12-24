import { expect, test } from "vitest";
import { readSidebar, sidebarContents, sidebarKey } from "./sidebar";

const item = { id: "a", title: "论文写作" };
const isIcon = (code: string) => code === "book";

test("what a plugin has on its page's item: a value, and items each once, looking as folders do", () => {
  const content = { value: "90 分钟", items: [{ ...item, value: "50", color: "purple" }, { id: "b", title: "背单词", icon: "book", color: "#ff8800" }] };
  expect(readSidebar(content, isIcon)).toEqual({ ok: true, value: content });
  expect(readSidebar({ value: "1", items: [], more: 1 }, isIcon)).toEqual({ ok: true, value: { value: "1" } });
  for (const bad of [
    null,
    [],
    { value: "" },
    { value: "一二三四五六七八九十一二三" },
    { value: "两\n行" },
    { items: [item, item] },
    { items: [{ id: "a" }] },
    { items: [{ ...item, value: 5 }] },
    { items: [{ ...item, color: "teal-ish" }] },
    { items: [{ ...item, icon: "no-such" }] },
    { items: Array.from({ length: 21 }, (_, i) => ({ id: `${i}`, title: "一条" })) },
  ])
    expect(readSidebar(bad, isIcon).ok, JSON.stringify(bad)).toBe(false);
});

test("as kept, by page: an item with a look of a newer version still shows, what isn't read is left out", () => {
  const data = [
    { plugin: "a/x", key: sidebarKey("main"), value: { items: [{ ...item, color: "from-1-9" }] } },
    { plugin: "a/x", key: "count", value: 3 },
    { plugin: "b/y", key: sidebarKey("main"), value: "?" },
  ];
  expect([...sidebarContents(data)]).toEqual([["a/x main", { items: [item] }]]);
});
