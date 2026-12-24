// A plugin's card as a picture, for HarmonyOS's cards, which hold no web page, nor has their extension one to draw it in
// while the app isn't running (docs/harmonyos.md#小组件): drawn here in the app's page, as Android draws them in a WebView
// (`CardPicture.kt`).

import { cleanContent } from "../plugins/plugin-html";

const XHTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";

/** The characters HTML may hold and XML not: with one the picture is none. */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

/** Card `html`, `width` by `height`, with the style sheet `sheet` and the `variables` plugins know the look by, everything
 * in it `scale` times its size: a PNG as a `data:` address, see-through where the card draws nothing. */
export async function cardPicture(html: string, sheet: string, variables: Record<string, string>, width: number, height: number, scale: number): Promise<string> {
  const drawing = document.createElementNS(SVG, "svg");
  drawing.setAttribute("width", String(width));
  drawing.setAttribute("height", String(height));
  const page = document.createElementNS(SVG, "foreignObject");
  page.setAttribute("width", "100%");
  page.setAttribute("height", "100%");
  const style = document.createElementNS(XHTML, "style");
  style.textContent = `:root { ${Object.entries(variables).map(([name, value]) => `${name}: ${value};`).join(" ")} --nt-card-padding-x: 14px; --nt-card-padding-y: 12px; }
    .nt-card { box-sizing: border-box; width: ${width / scale}px; height: ${height / scale}px; zoom: ${scale}; padding: 12px 14px; overflow: hidden;
      color: var(--nt-text); font: var(--nt-font-weight) 15px/1.5 var(--nt-font); }
    .nt-own { height: 100%; container-type: inline-size; }
    ${sheet}`;
  const card = document.createElementNS(XHTML, "div");
  card.setAttribute("class", "nt-card");
  const own = card.appendChild(document.createElementNS(XHTML, "div"));
  own.setAttribute("class", "nt-own");
  own.append(cleanContent(html));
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
