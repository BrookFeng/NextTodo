import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { pathLink } from "../attach";
import { USER_SECTIONS } from "../plugins/readme";
import { Description } from "./Markdown";
import { scheme } from "./schemes";

// Where elements were written is said for placing the cursor, not looked at here.
const shown = (source: string) =>
  renderToStaticMarkup(createElement(Description, { source, attachments: [], onChange() {}, onAttachment() {}, onPath() {} })).replace(/ data-(from|to)="\d+"/g, "");

test("a line break typed in a description is one shown, in lists and checklists too, not in code", () => {
  expect(shown("买菜\n做饭")).toBe("<p>买菜<br/>\n做饭</p>");
  expect(shown("买菜\r做饭")).toBe("<p>买菜<br/>\n做饭</p>");
  expect(shown("- 鸡蛋\n  两盒")).toContain("<li>鸡蛋<br/>\n两盒</li>");
  expect(shown("- [ ] 签合同\n  带上身份证")).toContain("签合同<br/>\n带上身份证");
  expect(shown("```\na\nb\n```")).toContain("<code>a\nb\n</code>");
  // A blank line still starts a paragraph.
  expect(shown("一\n\n二")).toBe("<p>一</p>\n<p>二</p>");
});

test("ticking an item strikes through its own words, not the items under it", () => {
  // What is in its own runs, beside the lists in it: these hold no checklist items of their own.
  const own = (source: string) => {
    const html = shown(source);
    return [...html.slice(html.indexOf('<li class="ck on">')).matchAll(/<div class="ck-own">(.*?)<\/div>/gs)].map((m) => m[1]).join();
  };
  expect(own("- [x] 搬家\n  - 订车\n  - 打包")).not.toMatch(/订车|打包/);
  expect(own("- [x] 搬家\n  - 订车\n\n  周六上午")).toMatch(/搬家.*周六上午/s);
  // Blank lines between items put each in a paragraph, the box too.
  expect(own("- [x] 搬家\n\n- [ ] 订车")).toContain("搬家");
});

test("a link to a path on a computer keeps it, for the desktop app to show, with no address to open past it; other links stay as they were", () => {
  expect(shown("[北京](D:\\资料\\北京)")).toContain('title="D:\\资料\\北京"');
  expect(shown("[共享](\\\\\\\\nas\\合同)")).toContain('title="\\\\nas\\合同"');
  expect(shown("[下载](~/Downloads)")).toContain('title="~/Downloads"');
  expect(shown("<file:///Users/me/a.pdf>")).toContain('title="file:///Users/me/a.pdf"');
  expect(shown("[北京](D:\\资料\\北京)")).not.toContain("href");
  expect(shown("[官网](https://example.com)")).toContain('target="_blank"');
  expect(shown("[手册](//example.com/manual)")).toContain('target="_blank"');
  expect(shown("![图](file://nas/a.png)")).not.toContain("nas");
});

test("a link put in for a picked file or folder shows that path, named as it, whatever its characters", () => {
  const html = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const button = (path: string, name: string) => `<button type="button" class="md-link" title="${html(path)}">${html(name)}</button>`;
  for (const [path, name] of [
    ["/Users/me/项目 资料/合同 (终版).pdf", "合同 (终版).pdf"],
    ["D:\\资料\\北京", "北京"],
    ["C:\\a\\!b\\[x]&<y>", "[x]&<y>"],
    ["D:\\", "D:"],
    ["\\\\nas\\合同", "合同"],
    ["/tmp/AB%20CD%.pdf", "AB%20CD%.pdf"],
    ["/tmp/a&copy;\\b.pdf", "a&copy;\\b.pdf"],
    ["/tmp/_a_ *b* `c` ~~d~~ <a@example.com>", "_a_ *b* `c` ~~d~~ <a@example.com>"],
  ]) expect(shown(pathLink(path))).toContain(button(path, name));
  expect(shown(pathLink("/tmp/a\nb"))).toContain(button("/tmp/a\nb", "a b"));
  expect(shown(`${pathLink("/a")}\n${pathLink("/b")}`)).toMatch(/title="\/a".*<br\/>\n.*title="\/b"/);
});

test("links and pictures written without an address are to the base given, a plugin's repository; with none, the words alone", () => {
  const base = { links: "https://github.com/a/b/blob/HEAD/README.md", pictures: "https://github.com/a/b/raw/HEAD/" };
  const readme = (source: string) => renderToStaticMarkup(createElement(Description, { source, onPath() {}, base }));
  expect(readme("[English](README.en.md)")).toContain('href="https://github.com/a/b/blob/HEAD/README.en.md"');
  expect(readme("[用法](#usage)")).toContain('href="https://github.com/a/b/blob/HEAD/README.md#usage"');
  expect(readme("[作者](/a)")).toContain('href="https://github.com/a"');
  expect(readme("![计时](docs/timer.png)")).toContain('src="https://github.com/a/b/raw/HEAD/docs/timer.png"');
  // Not an address at all, with the base or without: the words.
  expect(readme("[文档](https://)")).not.toContain("href");
  expect(shown("[English](README.en.md)")).toBe("<p><span>English</span></p>");
  expect(shown("![计时](docs/timer.png)")).toBe("<p></p>");
});

test("links to other apps open once asked, with no address to open past it; those running script, or tools of Windows used to attack, are their text only", () => {
  expect(shown("[笔记](obsidian://open?vault=工作)")).toBe('<p><button type="button" class="md-link" title="obsidian://open?vault=%E5%B7%A5%E4%BD%9C">笔记</button></p>');
  expect(shown("[发邮件](mailto:a@example.com)")).toContain('href="mailto:a@example.com"');
  // As a browser opening it takes the scheme: a tab or a capital letter in it changes nothing.
  for (const href of ["javascript:alert(1)", "java&#9;script:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "ms-msdt:/id", "search-ms:query=a"]) {
    expect(shown(`[坏的](${href})`)).toBe("<p><span>坏的</span></p>");
  }
});

test("the drive a path on a computer starts with is no link's scheme", () => {
  expect(["C:\\Windows\\a.exe", "c:/a.exe", "C:a.exe", "file:///C:/a.exe", "obsidian://open"].map(scheme)).toEqual([null, null, null, "file:", "obsidian:"]);
});

test("a link to another app written bare is one, to where the link ends", () => {
  const html = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;");
  const button = (href: string) => `<button type="button" class="md-link" title="${html(href)}">${html(href)}</button>`;
  for (const [source, href] of [
    ["siyuan://blocks/123", "siyuan://blocks/123"],
    ["见siyuan://blocks/123。", "siyuan://blocks/123"],
    ["（siyuan://blocks/1），再看", "siyuan://blocks/1"],
    ["(siyuan://blocks/1)后面", "siyuan://blocks/1"],
    ["(siyuan://blocks/1.)后面", "siyuan://blocks/1"],
    ["obsidian://open?file=Hello(World!).", "obsidian://open?file=Hello(World!)"],
    ["(obsidian://open?file=a.(b.).c.).", "obsidian://open?file=a.(b.).c"],
    ["See siyuan://blocks/1.", "siyuan://blocks/1"],
    ["**siyuan://blocks/1**", "siyuan://blocks/1"],
    ["- [ ] siyuan://blocks/1", "siyuan://blocks/1"],
    ["第一行\nsiyuan://blocks/1\n第三行", "siyuan://blocks/1"],
    ["[官网](https://example.com) siyuan://blocks/1", "siyuan://blocks/1"],
    ["| a |\n| - |\n| siyuan://blocks/1 |", "siyuan://blocks/1"],
    ["obsidian://open?vault=a_b_c&file=x*y*z(1)", "obsidian://open?vault=a_b_c&file=x*y*z(1)"],
    ["obsidian://open?file=a...b'c.", "obsidian://open?file=a...b'c"],
    ["things:///add?url=https://example.com/a&b=me@example.com", "things:///add?url=https://example.com/a&b=me@example.com"],
  ]) {
    expect(shown(source), source).toContain(button(href));
    expect(shown(source).match(/<button|<a /g), source).toHaveLength(source.startsWith("[官网]") ? 2 : 1);
  }
  expect(shown("obsidian://open?vault=工作")).toContain(">obsidian://open?vault=工作</button>");
  for (const source of ["`siyuan://blocks/1`", "```\nsiyuan://blocks/1\n```", "siyuan:// 开头的", "siyuan://这类链接", "Urlhttps://example.com", "abc:123", "D://资料", "javascript://alert(1)", "ms-msdt://id"]) {
    expect(shown(source), source).not.toMatch(/<button|<a /);
  }
  // One written as a link is that one alone.
  expect(shown("[siyuan://a](siyuan://b)")).toBe('<p><button type="button" class="md-link" title="siyuan://b">siyuan://a</button></p>');
  expect(shown("<siyuan://a>")).toBe(`<p>${button("siyuan://a")}</p>`);
});

test("a web address written bare ends where the Chinese after it goes on", () => {
  const found = (source: string) => [...shown(source).matchAll(/<a href="([^"]*)"[^>]*>([^<]*)</g)].map(([, href, text]) => (href === text ? href : `${text} → ${href}`));
  for (const [source, ...hrefs] of [
    ["https://example.com/a", "https://example.com/a"],
    ["网址 https://example.com/a?q=1。", "https://example.com/a?q=1"],
    ["资料https://example.com/report。结束", "https://example.com/report"],
    ["见 https://example.com/path，下一项", "https://example.com/path"],
    ["1.https://example.com/a、2.http://b.cn；3.HTTPS://c.cn/D", "https://example.com/a", "http://b.cn", "HTTPS://c.cn/D"],
    ["（https://example.com/a）后面，“https://example.com/b”", "https://example.com/a", "https://example.com/b"],
    ["(https://example.com/a_(b)). **http://localhost:8080/a**!", "https://example.com/a_(b)", "http://localhost:8080/a"],
    ["https://example.com/待办，后面", "https://example.com/待办 → https://example.com/%E5%BE%85%E5%8A%9E"],
    ["网址www.example.com/a，后面 www.b.cn。", "www.example.com/a → http://www.example.com/a", "www.b.cn → http://www.b.cn"],
    ["1.www.example.com，后面", "www.example.com → http://www.example.com"],
    ["邮箱 me@example.com。www.john@example.com，后面", "me@example.com → mailto:me@example.com", "www.john@example.com → mailto:www.john@example.com"],
    ["[官网 https://example.com/a](https://example.com/b)，后面", "官网 https://example.com/a → https://example.com/b"],
    ["<https://example.com/a，b>", "https://example.com/a，b → https://example.com/a%EF%BC%8Cb"],
    ["awww.example.com ahttps://example.com `https://example.com` https://开头的 https://[域名]/a"],
  ]) {
    expect(found(source), source).toEqual(hrefs);
  }
});

test("a plugin's README shows what comes before its sections and the sections for users only, its links' definitions kept", () => {
  const readme = (source: string) =>
    renderToStaticMarkup(createElement(Description, { source, onPath() {}, sections: USER_SECTIONS })).replace(/ data-(from|to)="\d+"/g, "");
  const shown = readme(
    "专注 25 分钟。\n\n## 怎么用 ##\n\n点开始，见[帮助][help]，注意[^lock]。\n\n## 开发\n\nnpm run build\n\n### 发布\n\n打 tag。\n\n[help]: https://example.com/help\n\n[^lock]: 先解锁屏幕。\n\n常见问题\n----\n\n没有声音？\n\n## `Settings`\n\n```md\n## 开发\n```\n",
  );
  expect(shown).toContain("专注 25 分钟。");
  expect(shown).toContain('href="https://example.com/help"');
  expect(shown).toContain("先解锁屏幕。");
  expect(shown).toContain("没有声音？");
  expect(shown).toContain(">## 开发\n</code></pre>");
  expect(shown).not.toMatch(/npm run build|发布|打 tag/);
  expect(readme('介绍。\n\n## <a id="usage"></a>怎么用\n\n点开始。\n')).toContain("点开始。");
  expect(readme("介绍。\n\n## ![怎么用](usage.svg)\n\n点开始。\n")).toContain("点开始。");
});

test("words between == are highlighted and between <u> tags underlined, with what else is in them; other HTML is text", () => {
  expect(shown("带==身份证==去")).toBe("<p>带<mark>身份证</mark>去</p>");
  expect(shown("<u>签字</u>页")).toBe("<p><u>签字</u>页</p>");
  expect(shown("==**重点** `a==b`==")).toBe("<p><mark><strong>重点</strong> <code>a==b</code></mark></p>");
  expect(shown("<u>==两样==</u>")).toBe("<p><u><mark>两样</mark></u></p>");
  expect(shown("==一行\n两行==")).toBe("<p><mark>一行<br/>\n两行</mark></p>");
  expect(shown("**==都有==**")).toBe("<p><strong><mark>都有</mark></strong></p>");
  expect(shown("<b>粗</b>")).toBe("<p>&lt;b&gt;粗&lt;/b&gt;</p>");
});

test("== with nothing to close it, with a space inside, escaped, in a row or in code is only what it is", () => {
  for (const text of ["a == b", "a==b", "== 空格 ==", "a==b == c", "====", "a === b === c"]) expect(shown(text)).toBe(`<p>${text}</p>`);
  expect(shown("\\==不是==")).toBe("<p>==不是==</p>");
  expect(shown("`==代码==`")).toBe("<p><code>==代码==</code></p>");
  expect(shown("<u>没有关")).toBe("<p>&lt;u&gt;没有关</p>");
  expect(shown("==<u>交叉==</u>")).toBe("<p><mark>&lt;u&gt;交叉</mark>&lt;/u&gt;</p>");
});

test("marks beside Chinese punctuation are read, which CommonMark takes for none", () => {
  expect(shown("**注意：**带身份证")).toBe("<p><strong>注意：</strong>带身份证</p>");
  expect(shown("请看*（附件）*第二页")).toBe("<p>请看<em>（附件）</em>第二页</p>");
  expect(shown("~~旧地址：~~新的")).toBe("<p><del>旧地址：</del>新的</p>");
  expect(shown("==注意：==带身份证")).toBe("<p><mark>注意：</mark>带身份证</p>");
  // As it was for the rest.
  expect(shown("2*3*4 和 snake_case_name")).toBe("<p>2<em>3</em>4 和 snake_case_name</p>");
});
