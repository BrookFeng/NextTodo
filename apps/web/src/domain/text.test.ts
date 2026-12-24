import { expect, test } from "vitest";
import cases from "../../../../fixtures/text.json";
import { checkDescription, checkFileName, checkFolderName, checkJobText, checkNoteText, checkTag, checkTitle, conflicted, cutTitle, leadEmoji, linesIn, oneLine, tooLongTitle, type Checked } from "./text";

const checks: Record<string, (s: string) => Checked> = {
  title: checkTitle,
  folder_name: checkFolderName,
  description: checkDescription,
  file_name: checkFileName,
  job_text: checkJobText,
  note_text: checkNoteText,
  tag: checkTag,
};

// The server takes what the app makes of the text as it is, and turns down the same; it turns down
// what the app cleans, as `server_error` says (crates/core/tests/text.rs).
test.each(cases)("text is checked as the fixtures say: $name", (c) => {
  const input = c.input.repeat(c.times ?? 1);
  expect(checks[c.kind](input)).toEqual("error" in c ? { ok: false, error: c.error } : { ok: true, value: c.value ?? input });
});

test.each([
  ["👔工作", "👔", "工作"],
  ["⏰ 工作待办", "⏰", "工作待办"],
  ["❤️健康", "❤️", "健康"],
  ["👩🏽‍💻代码", "👩🏽‍💻", "代码"],
  ["☝🏽第一", "☝🏽", "第一"],
  ["🇨🇳旅行", "🇨🇳", "旅行"],
  ["1️⃣先做", "1️⃣", "先做"],
])("%s has its own icon", (name, emoji, rest) => {
  expect(leadEmoji(name)).toEqual({ emoji, rest });
});

// The emoji alone or not first; drawn as text; no emoji at all.
test.each(["👔", "工作👔", "☀天气", "★重点", "©版权", "1 收集", "#收集", "工作"])("%s has none", (name) => {
  expect(leadEmoji(name)).toBeNull();
});

test("a copy kept beside an attachment is marked before its extension, as long as a name may be", () => {
  expect([conflicted("报价单.xlsx"), conflicted(".bashrc"), conflicted("说明")]).toEqual(["报价单（冲突）.xlsx", ".bashrc（冲突）", "说明（冲突）"]);
  const long = conflicted(`${"長".repeat(200)}.docx`);
  expect([long.endsWith("（冲突）.docx"), checkFileName(long).ok]).toEqual([true, true]);
});

test("text pasted or shared as a title goes on one line, and past the longest a title may be is cut there", () => {
  expect(oneLine("周会\r\n\n  改到周四\n")).toBe("周会 改到周四 ");
  expect(oneLine("a\t\tb  c")).toBe("a\t\tb  c");
  const long = oneLine(`${"字".repeat(150)}\n${"文".repeat(100)}`);
  expect(tooLongTitle(long)).toBe(true);
  expect(cutTitle(long)).toBe(`${"字".repeat(150)} ${"文".repeat(49)}`);
  expect(tooLongTitle("\u0007".repeat(300) + "短")).toBe(false);
});

test("a list pasted is an item a line, without what marks them, those ticked left out", () => {
  expect(linesIn("- 选酒店\n- 订机票\n\n  * 办签证  ")).toEqual(["选酒店", "订机票", "办签证"]);
  expect(linesIn("1. 选题\r\n2、查文献\n（3）写提纲\n④ 初稿\n5) 2.5 小时改稿")).toEqual(["选题", "查文献", "写提纲", "初稿", "2.5 小时改稿"]);
  expect(linesIn("- [ ] 买菜\n- [x] 洗碗\n☐ 做饭\n✅ 拖地")).toEqual(["买菜", "做饭"]);
  expect(linesIn("1.5 米的桌子\n3月交报告\n-5 度")).toEqual(["1.5 米的桌子", "3月交报告", "-5 度"]);
});

test("a single line, one left of several, or a whole document is no list", () => {
  expect(linesIn("买菜")).toBeNull();
  expect(linesIn("买菜\n\n - \n")).toBeNull();
  expect(linesIn("a\n".repeat(101))).toBeNull();
});
