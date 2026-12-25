// The font chosen for the phone, by the user in a theme say or by its maker, for the page's text too: the WebView knows only
// the system's own list of fonts (docs/android.md#跟随系统的字体).

import type { ChosenFont } from "./api/types/ChosenFont";
import { appLog } from "./app-log";
import { language } from "./i18n";

declare global {
  /** The fonts an app's text is drawn in on this phone, which Android puts in before the page runs (ChosenFont.kt): where each
   * can be read, its weights as CSS says them, and the letters of a sample it draws, with their sides at 250 px, the left, top,
   * right and bottom of one after another, once or more. */
  var chosenFonts: { url: string; weight: string; text: string; drawn: number[][] }[] | undefined;
}

/** A font the page took up, `family` as it is called here, where it can be read, its weights and its characters. */
export interface ChosenFace {
  family: string;
  url: string;
  weight: string;
  unicodeRange?: string;
}

/** Those the page took up, for plugins' frames to have as well (plugins/frame.ts). */
export const chosenFaces: ChosenFace[] = [];

/** The characters of a font for Chinese alone: it has Latin letters too, which the phone draws in the other. */
const HAN = "U+2E80-9FFF, U+F900-FAFF, U+FF00-FFEF, U+20000-3FFFF";
/** Those of one for Latin alone, in Chinese: without the dashes, quotes and dots, there as wide as a character. */
const LATIN = "U+0-200F, U+2028-2E7F";

/** Has the page draw its text in those fonts, but for those it does already: the maker's own are often the system's too. */
export function followChosenFont() {
  if (!globalThis.chosenFonts) return;
  const root = document.documentElement;
  const canvas = document.createElement("canvas").getContext("2d")!;
  canvas.font = `250px ${getComputedStyle(root).getPropertyValue("--system-font")}`;
  globalThis.chosenFonts.forEach(({ url, weight, text, drawn }, nth) => {
    const log = (is: ChosenFont) => appLog({ kind: "font", nth, is });
    const sides = [...text].flatMap((letter) => {
      const m = canvas.measureText(letter);
      return [-m.actualBoundingBoxLeft, -m.actualBoundingBoxAscent, m.actualBoundingBoxRight, m.actualBoundingBoxDescent];
    });
    // Whole pixels, the same but for rounding; any two makers' fonts are over 4 apart on one side at least.
    if (drawn.some((known) => known.every((x, i) => Math.abs(x - sides[i]) <= 2))) return log("same");
    log("given");
    const [latin, han] = [/[a-z]/i.test(text), /\p{Script=Han}/u.test(text)];
    const unicodeRange = latin && han ? undefined : han ? HAN : language === "zh" ? LATIN : undefined;
    const family = `Chosen ${nth}`;
    chosenFaces.push({ family, url, weight, unicodeRange });
    const face = new FontFace(family, `url(${JSON.stringify(url)})`, { display: "swap", weight, unicodeRange });
    document.fonts.add(face);
    face.loaded.then(
      () => log("loaded"),
      () => log("failed"),
    );
  });
  if (chosenFaces.length) root.style.setProperty("--chosen-font", chosenFaces.map((f) => `"${f.family}",`).join(" "));
}
