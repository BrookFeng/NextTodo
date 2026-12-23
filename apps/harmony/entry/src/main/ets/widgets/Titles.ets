import { display } from '@kit.ArkUI';
import { narrow } from './Frame';
import { BadgeView } from './View';
import { Card } from './Kept';

/** How far a card's content keeps from its sides, and where a title starts after a circle, as `Card.ets` draws them. */
const EDGE = 14;
const CIRCLE = 36;

/** A line of a title, and of what is smaller beside or under it. */
const TITLE_LINE = 20;
const SMALL_LINE = 16;

/** A row of a card's list as it is laid out: `high` with its title on one line, which has the card's width but for
 * `beside`; none, of a day's name say. */
export interface ListRow {
  high: number;
  title?: string;
  beside: number;
}

/** How high the header is, as `Card.ets` draws it. */
export const headerHeight = (title: string | undefined, buttons: boolean): number => title !== undefined ? 46 : buttons ? 36 : 10;

/** About how wide `text` is, `size` large: what works a card out can't measure it. */
function wide(text: string | undefined, size: number): number {
  let ems = 0;
  for (const c of text ?? '') {
    ems += c.codePointAt(0)! >= 0x2E80 ? 1 : 0.56;
  }
  return ems * size;
}

/** What a text beside the title takes of its line, `space` before it. */
export const taken = (text: string | undefined, space: number, scale: number): number => text === undefined || text === '' ? 0 : space + wide(text, 12 * scale);

export const badgesTaken = (badges: BadgeView[], scale: number): number => badges.reduce((n, b) => n + taken(b.text, 6 + 12 * scale, scale), 0);

/** How wide `c` is; not known, about as much of a phone's screen as the columns its size names, of four. */
export function widthOf(c: Card): number {
  const screen = display.getDefaultDisplaySync();
  return c.width ?? (screen.width / screen.densityPixels - 32) * (narrow(c) ? 0.5 : 1);
}

/** How high the days of the “一周” card are, over its list. */
export const DAYS_HIGH = 62;

/** The row of a day's name. */
export const dayRow = (scale: number): ListRow => ({ high: (10 + SMALL_LINE) * scale + 2, beside: 0 });

/** How high a task is on the “接下来” card, its title on so many `lines`: `oneLine` for all it says, or with another under
 * it, had it nothing to say there too. */
export const nextHigh = (oneLine: boolean, lines: number, scale: number): number => ((oneLine ? 34 : 50) + (lines - 1) * TITLE_LINE) * scale;

/** How high one listed by its day is, its title on one line: `oneLine` or with more space around, its folder `under` it or
 * not, with a `circle` or not. */
export const dueHigh = (oneLine: boolean, under: boolean, circle: boolean, scale: number): number =>
  Math.max((TITLE_LINE + (under ? SMALL_LINE : 0) + (oneLine ? 6 : 8) * 2) * scale, circle ? CIRCLE : 0);

/** A task's row, itself so `high`, with a line over it: its title with `beside` taken of its line, after a `circle` or not. */
export const taskRow = (title: string, beside: number, high: number, circle: boolean): ListRow =>
  ({ high: high + 1, title: title, beside: EDGE * 2 + (circle ? CIRCLE : 0) + beside });

/** How many lines the title of each of `rows` gets on card `c`, as on Android (docs/android/widgets.md#接下来): a second for
 * those that don't fit on one, from the first on, as long as the card still holds all the rows, `over` its list so much of
 * its height; else one, cut off. */
export function titleLines(rows: ListRow[], c: Card, scale: number, over: number): number[] {
  const width = widthOf(c);
  let left = c.height - over - rows.reduce((n, r) => n + r.high, 0);
  return rows.map((r) => {
    if (r.title === undefined || left < TITLE_LINE * scale || wide(r.title, 15 * scale) <= width - r.beside) {
      return 1;
    }
    left -= TITLE_LINE * scale;
    return 2;
  });
}
