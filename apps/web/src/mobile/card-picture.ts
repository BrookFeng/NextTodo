// A plugin's card as a picture, for HarmonyOS's cards, which hold no web page, nor has their extension one to draw it in
// while the app isn't running (docs/harmonyos.md#小组件): drawn here in the app's page, as Android draws them in a WebView
// (`CardPicture.kt`).

import { cleanContent } from "../plugins/plugin-html";

const XHTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";

/** The characters HTML may hold and XML not: with one the picture is none. */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** A card to draw: its `html`, `width` by `height`, with the style sheet `sheet` and the `variables` plugins know the look by,
 * everything in it `scale` times its size. */
interface ToDraw {
  html: string;
  sheet: string;
  variables: Record<string, string>;
  width: number;
  height: number;
  scale: number;
}

/** What draws it: its styles, and the card. */
function parts({ html, sheet, variables, width, height, scale }: ToDraw): [string, Element] {
  const styles = `:root { ${Object.entries(variables).map(([name, value]) => `${name}: ${value};`).join(" ")} --nt-card-padding-x: 14px; --nt-card-padding-y: 12px; }
    .nt-card { box-sizing: border-box; width: ${width / scale}px; height: ${height / scale}px; zoom: ${scale}; padding: 12px 14px; overflow: hidden;
      color: var(--nt-text); font: var(--nt-font-weight) 15px/1.5 var(--nt-font); }
    .nt-own { height: 100%; container-type: inline-size; }
    ${sheet}`;
  const card = document.createElementNS(XHTML, "div");
  card.setAttribute("class", "nt-card");
  const own = card.appendChild(document.createElementNS(XHTML, "div"));
  own.setAttribute("class", "nt-own");
  own.append(cleanContent(html));
  return [styles, card];
}

/** A picture of it: a PNG as a `data:` address, see-through where the card draws nothing. */
export async function cardPicture(of: ToDraw): Promise<string> {
  const { width, height } = of;
  const drawing = document.createElementNS(SVG, "svg");
  drawing.setAttribute("width", String(width));
  drawing.setAttribute("height", String(height));
  const page = document.createElementNS(SVG, "foreignObject");
  page.setAttribute("width", "100%");
  page.setAttribute("height", "100%");
  const [styles, card] = parts(of);
  const style = document.createElementNS(XHTML, "style");
  style.textContent = styles;
  page.append(style, card);
  drawing.append(page);
  const image = new Image(width, height);
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(drawing).replace(NOT_XML, ""))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * devicePixelRatio);
  canvas.height = Math.round(height * devicePixelRatio);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/** A button on it opening a page of its plugin's, the window of a shortcut or a task, all that one can do there
 * (docs/harmonyos.md#小组件), or the plugin, for what it would do otherwise: what it opens, what it is read out as, and its left,
 * top, right and bottom, as shares of the card's sides. */
export interface PictureButton {
  page: string | null;
  item: string | null;
  shortcut: string | null;
  task: string | null;
  label: string;
  at: [number, number, number, number];
}

/** Those buttons, where they show, cut off by what they are in: laid out in a page of its own, as the picture is, out of sight. */
export function cardButtons(of: ToDraw): PictureButton[] {
  const frame = document.body.appendChild(document.createElement("iframe"));
  frame.style.cssText = `position: fixed; left: 0; top: 0; width: ${of.width}px; height: ${of.height}px; border: 0; visibility: hidden; pointer-events: none;`;
  const page = frame.contentDocument!;
  // Else it goes by the rules of pages from before there were any.
  page.open();
  page.write("<!doctype html>");
  page.close();
  const [styles, card] = parts(of);
  const sheet = new (page.defaultView as Window & typeof globalThis).CSSStyleSheet();
  sheet.replaceSync(`html, body { margin: 0; } ${styles}`);
  page.adoptedStyleSheets = [sheet];
  page.body.append(card);
  const whole = card.getBoundingClientRect();
  const buttons = [...page.querySelectorAll("[data-open], [data-shortcut], [data-task], [data-done], [data-action]")].flatMap((e): PictureButton[] => {
    let { left, top, right, bottom } = e.getBoundingClientRect();
    for (let on = e.parentElement; on; on = on.parentElement) {
      if (getComputedStyle(on).overflow === "visible") continue;
      const box = on.getBoundingClientRect();
      [left, top, right, bottom] = [Math.max(left, box.left), Math.max(top, box.top), Math.min(right, box.right), Math.min(bottom, box.bottom)];
    }
    if (left >= right || top >= bottom || getComputedStyle(e).visibility !== "visible") return [];
    const at: PictureButton["at"] = [(left - whole.left) / whole.width, (top - whole.top) / whole.height, (right - whole.left) / whole.width, (bottom - whole.top) / whole.height];
    const [page, item, shortcut, task] = ["open", "item", "shortcut", "task"].map((of) => e.getAttribute(`data-${of}`));
    return [{ page, item, shortcut, task, label: e.getAttribute("aria-label") || e.textContent.trim(), at }];
  });
  frame.remove();
  return buttons;
}
