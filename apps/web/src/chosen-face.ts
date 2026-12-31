/** A font the phone draws its text in and the page took up (chosen-font.ts), `family` as it is called here, where it can be read, and
 * what it is, as CSS says it. For the page and for plugins' frames, which read it anew. */
export interface ChosenFace {
  family: string;
  url: string;
  weight: string;
  /** How wide the phone draws it: a page would draw one of several widths at 100%. */
  stretch?: string;
  unicodeRange?: string;
}

export const faceOf = ({ family, url, ...is }: ChosenFace, display: FontDisplay) => new FontFace(family, `url(${JSON.stringify(url)})`, { display, ...is });
