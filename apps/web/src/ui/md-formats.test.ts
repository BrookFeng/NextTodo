import { expect, test } from "vitest";
import type { Format } from "./md-edit";
import type { Edit } from "./md-lists";
import { toggleFormat } from "./md-formats";

const after = (text: string, e: Edit) => text.slice(0, e.from) + e.text + text.slice(e.to);
/** All of `text` selected. */
const all = (text: string, format: Format) => after(text, toggleFormat(text, 0, text.length, format)!);

/** `text` after the button of `format`, what is selected, or where the cursor is, between `[` and `]`, or at `|`; null where it does nothing. */
const press = (format: Format, text: string) => {
  const caret = text.indexOf("|");
  const [from, to] = caret >= 0 ? [caret, caret] : [text.indexOf("["), text.indexOf("]") - 1];
  const plain = caret >= 0 ? text.replace("|", "") : text.replace("[", "").replace("]", "");
  const e = toggleFormat(plain, from, to, format);
  if (!e) return null;
  const now = after(plain, e);
  const [a, b] = e.select;
  return a === b ? `${now.slice(0, a)}|${now.slice(a)}` : `${now.slice(0, a)}[${now.slice(a, b)}]${now.slice(b)}`;
};

/** Pressed once and once more: back to what it was. */
const twice = (format: Format, text: string, once: string) => {
  expect(press(format, text)).toBe(once);
  expect(press(format, once)).toBe(text);
};

test("the words selected are put between the format's marks, and out of them pressed again", () => {
  twice("bold", "带[身份证]去", "带**[身份证]**去");
  twice("mark", "带[身份证]去", "带==[身份证]==去");
  twice("strike", "[旧地址]", "~~[旧地址]~~");
  twice("italic", "看[附件]", "看*[附件]*");
  twice("underline", "[签字]页", "<u>[签字]</u>页");
});

test("right beside words in the format it is one with them, and out of them again", () => {
  twice("bold", "**一**[二]", "**一[二]**");
  twice("mark", "[一]==二==三", "==[一]二==三");
});

test("within another format only the one goes, the other's marks going around as they have to", () => {
  twice("bold", "**甲*[乙]*丙**", "**甲***[乙]***丙**");
  twice("italic", "*甲**[乙]**丙*", "*甲***[乙]***丙*");
  expect(press("bold", "**甲 *[乙]* 丙**")).toBe("**甲** *[乙]* **丙**");
  expect(press("bold", "**甲<u>乙[丙]</u>**")).toBe("**甲<u>乙</u>**<u>[丙]</u>");
});

test("code, links and addresses are formatted whole, and nothing in the middle of them", () => {
  twice("bold", "看 [`code`] 吧", "看 **[`code`]** 吧");
  expect(press("bold", "看 `c[o]de` 吧")).toBe("看 **[`code`]** 吧");
  const link = "见[手册](https://example.com/manual)，先看";
  const at = link.indexOf("manual");
  expect(after(link, toggleFormat(link, at, at + 6, "mark")!)).toBe("见==[手册](https://example.com/manual)==，先看");
  expect(toggleFormat(link, at, at, "bold")).toBeNull();
  const address = "**https://example.com/a** 带身份证";
  expect(after(address, toggleFormat(address, 4, 9, "bold")!)).toBe("https://example.com/a 带身份证");
  expect(all("[手册][1]\n\n[1]: https://example.com", "bold")).toBe("**[手册][1]**\n\n[1]: https://example.com");
  // Unless some of its own words are formatted: they are by themselves then.
  const linked = "见[**手册**](https://example.com)";
  expect(after(linked, toggleFormat(linked, 4, 6, "bold")!)).toBe("见[手册](https://example.com)");
  expect(all(linked, "bold")).toBe("**见**[**手册**](https://example.com)");
  expect(all("**见**[**手册**](https://example.com)", "bold")).toBe("见[手册](https://example.com)");
  // A mark right after an address written bare would be part of it.
  expect(press("mark", "[资料 https://example.com/a]")).toBe("==[资料 <https://example.com/a>]==");
});

test("a table stays one: each cell is formatted by itself, the line under its headings not at all", () => {
  const table = "| 事项 | 时间 |\n| --- | --- |\n| 报到 | 9 点 |";
  const bold = "| **事项** | **时间** |\n| --- | --- |\n| **报到** | **9 点** |";
  expect(all(table, "bold")).toBe(bold);
  expect(all(bold, "bold")).toBe(table);
});

test("spaces at the ends of what is selected stay outside, and blanks alone are nothing to format", () => {
  expect(press("bold", "带[ 身份证 ]去")).toBe("带 **[身份证]** 去");
  expect(press("bold", "a[  ]b")).toBeNull();
});

test("selected with its marks, or a part of it, only what is selected is in the format no more", () => {
  expect(press("bold", "带[**身份证**]去")).toBe("带[身份证]去");
  expect(press("bold", "**身份[证]和户口本**")).toBe("**身份**[证]**和户口本**");
  expect(press("mark", "==重要 [的] 事==")).toBe("==重要== [的] ==事==");
});

test("what is partly in the format is all of it after, in one", () => {
  expect(press("bold", "[今天**重要**的]事")).toBe("**[今天重要的]**事");
  expect(press("bold", "**今[天**的]事")).toBe("**今[天的]**事");
  expect(press("mark", "[==一==和==二==]")).toBe("==[一和二]==");
});

test("bold and italic are told apart by their stars, together three", () => {
  twice("italic", "**[重要]**", "***[重要]***");
  twice("bold", "*[重要]*", "***[重要]***");
  expect(press("bold", "***[都有]***")).toBe("*[都有]*");
  expect(press("italic", "***a** [b]*")).toBe("***a*** [b]");
  // Of a bold word, none of it is italic.
  expect(press("italic", "**[a]** b")).toBe("***[a]*** b");
});

test("lines are formatted each by itself, their marks at the start and blank ones left out; all so already, all not", () => {
  const lines = "- [ ] 带身份证\n\n1. 带户口本\n> # 标题";
  const e = toggleFormat(lines, 0, lines.length, "bold")!;
  const bold = after(lines, e);
  expect(bold).toBe("- [ ] **带身份证**\n\n1. **带户口本**\n> # **标题**");
  expect(bold.slice(...e.select)).toBe("带身份证**\n\n1. **带户口本**\n> # **标题");
  expect(all(bold, "bold")).toBe(lines);
  // One of them so already: the others too.
  expect(all("**一**\n二", "bold")).toBe("**一**\n**二**");
});

test("nothing is formatted in a fenced code block, nor taken for a mark in code or escaped", () => {
  expect(press("bold", "```\n[rm]\n```")).toBeNull();
  expect(press("bold", "```\nr|m\n```")).toBeNull();
  expect(press("bold", "`**` [a] `**`")).toBe("`**` **[a]** `**`");
  expect(press("bold", "\\**[a]\\**")).toBe("\\****[a]**\\**");
  expect(all("买菜\n\n```js\nconst a = 1\n```", "bold")).toBe("**买菜**\n\n```js\nconst a = 1\n```");
});

test("with nothing selected what is typed next is in the format: a pair of marks, gone again with nothing typed", () => {
  twice("bold", "带|", "带**|**");
  twice("underline", "带|去", "带<u>|</u>去");
  twice("mark", "|", "==|==");
  twice("italic", "**|**", "***|***");
  expect(press("bold", "- |[ ] 买菜")).toBe("- [ ] **|**买菜");
});

test("at the end of the format's words the cursor goes past the mark, to write on without it, and back; within them the format goes", () => {
  twice("bold", "**重要|**的事", "**重要**|的事");
  expect(press("mark", "|==重要==")).toBe("==|重要==");
  expect(press("bold", "**重|要**的事")).toBe("重|要的事");
  expect(press("italic", "***重要|***")).toBe("***重要*|**");
});
