// What of the page is marked for WebView2 as its title bar, or not (`app-region`, styles/desktop.css): it goes through all the marks each time
// one of them moves. In 1.6 and 1.7 every button of a list had one, and the window stuck for 10 to 26 seconds as the list was scrolled.

import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { expect, test } from "vitest";

const css = [...readFileSync("src/index.css", "utf8").matchAll(/@import "(\.\/styles\/[\w-]+\.css)"/g)].map(([, file]) => readFileSync(`src/${file}`, "utf8"));

/** The Windows app's window with a list of `rows`. */
const page = (rows: number) => `<!doctype html><html class="windows buttons-right"><style>${css.join("\n")}</style>
  <div class="app desk"><div class="desk-cols">
    <aside class="sidebar"><div class="sb-head" data-tauri-drag-region="deep">NextTodo</div></aside>
    <button class="icon-btn side-toggle"></button>
    <main class="main"><header class="main-head" data-tauri-drag-region="deep"><h1>接下来</h1><button class="icon-btn"></button></header>
      <div class="main-scroll">${'<div class="row task"><div class="row-inner"><button class="check" role="checkbox"></button><a href="#">一项</a><button class="icon-btn"></button></div></div>'.repeat(rows)}</div>
      <div class="col-edge sidebar-edge"></div></main>
  </div></div>`;

test("the bars of the window are marked, and what is pressed on them, however long the list", async () => {
  expect(css.length).toBeGreaterThan(5);
  const browser = await chromium.launch();
  try {
    const tab = await browser.newPage();
    const marked = async (rows: number) => {
      await tab.setContent(page(rows));
      return tab.evaluate(() =>
        [...document.querySelectorAll("body *")].map((e) => [getComputedStyle(e).getPropertyValue("app-region"), e.className]).filter(([region]) => region === "drag" || region === "no-drag"),
      );
    };
    const few = await marked(1);
    expect(few).toEqual(expect.arrayContaining([["drag", "sb-head"], ["no-drag", "icon-btn side-toggle"], ["drag", "main-head"], ["no-drag", "icon-btn"], ["no-drag", "col-edge sidebar-edge"]]));
    expect(await marked(100)).toEqual(few);
  } finally {
    await browser.close();
  }
});
